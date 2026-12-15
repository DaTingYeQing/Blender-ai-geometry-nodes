/**
 * call 扩展 —— 给另一个 Agent 送一个 txt（可附带一个文件）并唤醒它
 *
 * 参数：wake（Agent 全名，如 GEO_Execute）、txt_name（文件名）、content（正文），
 * 可选 file（当前工作区里的文件名，会移动到对方工作区）。
 * txt 直接写进对方的工作区（<工作区根>/<Agent 名>/）；
 * 同时在发送方 .pi/outbox/ 落一个呼叫标记，前端轮询运行快照时看到标记，
 * 就会模拟人的操作：在对方节点输入框里填「请看 <txt_name> 文件」，再按运行。
 * 标记里带当前会话的线程 id（PI_FLOW_THREAD_ID）：对方被唤醒时绑定同一线程，
 * 回信时原样带回这个 id，于是回信会落回原来的会话；会话被删则自动新开一段。
 * 能呼叫哪些 Agent 由各 Agent 的提示词约定；名字写错时这里列出全部可呼叫的 Agent。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HOME, envFor, workspaceOf } from "../lib/env.ts";
import { toolMeta } from "../lib/schema/fields.ts";
import { errRes, okRes } from "../lib/result.ts";

function str(v: unknown): string {
	return v === undefined || v === null ? "" : String(v).trim();
}

/** Agent 名字（全名） → 能帮什么忙。只用于名字写错时给 AI 列可选项。 */
const ROLE_HINTS: Record<string, string> = {
	GEO_Scout: "查证 / 探测当前网格和节点状态",
	GEO_Execute: "搭几何节点、处理场、构建并验证修改器",
	GEO_Covtrace: "调用边差分，定位节点内部实现",
	Geo_Modeling: "把需求整理成视觉模型与节点方案",
	GEO_Translate: "把方案翻译成具体的几何节点工程",
};

interface AgentInfo {
	name: string;
	displayName: string;
	hint: string;
}

function manifestProjects(): Record<string, any> {
	try {
		const data = JSON.parse(fs.readFileSync(path.join(HOME, "agents.json"), "utf8"));
		return data && typeof data.projects === "object" && data.projects ? data.projects : {};
	} catch {
		return {};
	}
}

/** 可呼叫的 Agent = 工作区根下除自己以外的同级目录。 */
function listAgents(root: string, selfName: string): AgentInfo[] {
	let names: string[] = [];
	try {
		names = fs
			.readdirSync(root, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name);
	} catch {
		names = [];
	}
	const projects = manifestProjects();
	return names
		.filter((name) => name !== selfName && projects[name]?.register !== false)
		.sort()
		.map((name) => ({
			name,
			displayName: str(projects[name]?.displayName) || name,
			hint: ROLE_HINTS[name] || "",
		}));
}

function describeAgents(agents: AgentInfo[]): string {
	return agents
		.map((agent) => `- ${agent.name}（${agent.displayName}）${agent.hint ? `：${agent.hint}` : ""}`)
		.join("\n");
}

function cleanTxtName(raw: string): { name?: string; err?: string } {
	let name = str(raw);
	if (!name) return { err: "ERROR: 需要 txt_name（写到对方工作区的 txt 文件名）" };
	if (/[\\/:*?"<>|]/.test(name) || name === "." || name === ".." || name.includes("..")) {
		return { err: "ERROR: txt_name 只能是文件名，不能带路径或非法字符" };
	}
	if (!/\.txt$/i.test(name)) name += ".txt";
	return { name };
}

const SKIP_SEARCH_DIRS = new Set([".pi", ".git", "node_modules", "__pycache__"]);
const MAX_SEARCH_DEPTH = 4;

/** 移动单个文件；跨盘（EXDEV）时退化成 copy + 删除，语义仍是移动。 */
function moveFileSync(source: string, dest: string) {
	try {
		fs.renameSync(source, dest);
	} catch (error: any) {
		if (error?.code !== "EXDEV") throw error;
		fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
		fs.unlinkSync(source);
	}
}

/** 在当前工作区里找要附带的文件：先按相对路径直接找，找不到再按文件名递归找。 */
function findWorkspaceFile(workspace: string, raw: string): { path?: string; rel?: string; err?: string } {
	const name = str(raw).replace(/\\/g, "/");
	if (!name) return { err: "ERROR: file 不能为空" };
	if (path.isAbsolute(name) || name.split("/").some((part) => part === "..")) {
		return { err: `ERROR: file 只能写当前工作区里的文件名（相对路径），不能是绝对路径或包含 ..：${raw}` };
	}
	const direct = path.resolve(workspace, name);
	if (direct.startsWith(workspace + path.sep)) {
		try {
			if (fs.statSync(direct).isFile()) {
				return { path: direct, rel: path.relative(workspace, direct).split(path.sep).join("/") };
			}
		} catch {
			// 不存在就继续按名字找
		}
	}

	const wanted = path.basename(name).toLowerCase();
	const matches: string[] = [];
	const walk = (dir: string, depth: number) => {
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.isSymbolicLink()) continue;
			const abs = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				if (SKIP_SEARCH_DIRS.has(entry.name) || depth >= MAX_SEARCH_DEPTH) continue;
				walk(abs, depth + 1);
				continue;
			}
			if (entry.isFile() && entry.name.toLowerCase() === wanted) matches.push(abs);
		}
	};
	walk(workspace, 1);

	if (matches.length === 1) {
		return { path: matches[0], rel: path.relative(workspace, matches[0]).split(path.sep).join("/") };
	}
	if (matches.length > 1) {
		const list = matches.map((file) => path.relative(workspace, file).split(path.sep).join("/")).join("、");
		return { err: `ERROR: 工作区里有多个同名文件「${name}」：${list}；请把 file 写成相对路径` };
	}
	return { err: `ERROR: 当前工作区里找不到文件「${raw}」。工作区：${workspace}` };
}

const callTool = defineTool({
	...toolMeta("call"),
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		const wake = str(params.wake);
		if (!wake) {
			return errRes("ERROR: 没给 wake（要呼叫哪个 Agent），本次不呼叫；不需要呼叫就不用调用 call");
		}

		let senderWorkspace: string;
		try {
			senderWorkspace = path.resolve(workspaceOf(envFor(ctx.cwd)));
		} catch (error) {
			return errRes(`ERROR: ${String((error as any)?.message || error)}`);
		}
		const root = path.dirname(senderWorkspace);
		const selfName = path.basename(senderWorkspace);

		const agents = listAgents(root, selfName);
		const target = agents.find((agent) => agent.name.toLowerCase() === wake.toLowerCase());
		if (!target) {
			if (wake.toLowerCase() === selfName.toLowerCase()) {
				return errRes("ERROR: 不能呼叫自己；可呼叫的其他 Agent：\n" + describeAgents(agents));
			}
			if (!agents.length) return errRes("ERROR: 没有其他可呼叫的 Agent");
			return errRes(
				`ERROR: 没有这个 Agent「${wake}」。可呼叫的 Agent（wake 填全名）：\n${describeAgents(agents)}`,
			);
		}

		const named = cleanTxtName(str(params.txt_name));
		if (named.err) return errRes(named.err);
		const txtName = named.name as string;

		const content = params.content === undefined || params.content === null ? "" : String(params.content);
		if (!content.trim()) return errRes("ERROR: 需要 content（要写进 txt 的正文）");

		const threadId = str(process.env.PI_FLOW_THREAD_ID);
		if (!threadId) {
			return errRes("ERROR: 缺少当前会话 id（PI_FLOW_THREAD_ID），请通过 Pi Flow 启动运行后再呼叫");
		}

		const workspace = path.resolve(root, target.name);
		if (path.dirname(workspace) !== root) return errRes("ERROR: wake 不合法");
		const dest = path.join(workspace, txtName);
		if (path.dirname(dest) !== workspace) return errRes("ERROR: txt_name 只能是文件名，不能带路径");
		if (fs.existsSync(dest)) {
			return errRes(`ERROR: 对方工作区里已经有 ${txtName}，换个名字，不要覆盖已有文件`);
		}

		/* 可选附件：只写文件名就在发送方工作区里找；找到后直接移动到对方工作区。 */
		let attachment: { source: string; rel: string; name: string; dest: string } | null = null;
		const rawFile = str(params.file);
		if (rawFile) {
			const found = findWorkspaceFile(senderWorkspace, rawFile);
			if (found.err) return errRes(found.err);
			const source = found.path as string;
			const fileName = path.basename(source);
			const fileDest = path.join(workspace, fileName);
			if (path.dirname(fileDest) !== workspace) return errRes("ERROR: file 名字不合法");
			if (fs.existsSync(fileDest)) {
				return errRes(`ERROR: 对方工作区里已经有同名文件 ${fileName}，不能覆盖；请先改名再发送`);
			}
			attachment = { source, rel: found.rel as string, name: fileName, dest: fileDest };
		}

		let body = content.endsWith("\n") ? content : `${content}\n`;
		if (attachment) body += `\n附带文件：${attachment.name}（已移动到你的工作区）\n`;

		let moved = false;
		try {
			fs.mkdirSync(workspace, { recursive: true });
			if (attachment) {
				moveFileSync(attachment.source, attachment.dest);
				moved = true;
			}
			fs.writeFileSync(dest, body, "utf8");
		} catch (error) {
			if (moved && attachment) {
				try {
					moveFileSync(attachment.dest, attachment.source);
				} catch {
					// 回滚失败就算了，保留现场
				}
			}
			return errRes(`ERROR: 发送失败：${String((error as any)?.message || error)}`);
		}

		const agentDir = str(process.env.PI_FLOW_AGENT_DIR) || ctx.cwd;
		const outbox = path.join(agentDir, ".pi", "outbox");
		const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		const marker = {
			wake: target.name,
			txt: txtName,
			...(attachment ? { file: attachment.name } : {}),
			threadId,
			createdAt: new Date().toISOString(),
		};
		try {
			fs.mkdirSync(outbox, { recursive: true });
			fs.writeFileSync(path.join(outbox, `${id}.json`), JSON.stringify(marker, null, 2), "utf8");
		} catch (error) {
			return errRes(`ERROR: 文件已写入，但登记唤醒失败：${String((error as any)?.message || error)}`);
		}

		return okRes(
			`== call ${target.name} ==\n` +
				`已把 ${txtName} 写到对方工作区：${dest}\n` +
				(attachment
					? `已把工作区文件 ${attachment.rel} 移动到对方工作区：${attachment.dest}\n`
					: "") +
				`已登记唤醒：前端下一次轮询会把对方节点输入框改成「请看 ${txtName} 文件」并点运行。`,
			{
				target: target.name,
				file: dest,
				...(attachment ? { sentFile: attachment.name } : {}),
			},
		);
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(callTool);
}
