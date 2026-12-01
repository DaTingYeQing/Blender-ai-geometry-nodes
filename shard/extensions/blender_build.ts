/**
 * blender_build 扩展 —— 建/删/设/连/断节点 + 组边界接口
 *
 * 薄前端：收参数 → payload 写工作区 → 起 skills/execution/build/node_build.py → 原样带回。
 * 拼批次、定落盘、找工作档、经 blender_channel 进 Blender、读回业务结果、拼摘要，
 * 全在后端 node_build.py 里；本文件不碰 blender.exe，也不自己读工作档。
 * 地址一律现读上一级的 py_environment.json；本文件不含任何绝对路径，可直接进 Git。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { envFor, pythonOf, workspaceOf, SKILLS } from "../lib/env.ts";
import { TOOL_PARAMS, TOOL_DESCRIPTIONS } from "../lib/schema/fields.ts";
import { runPython } from "../lib/run.ts";
import { errRes, okRes } from "../lib/result.ts";

const NODE_BUILD = path.join(SKILLS, "execution", "build", "node_build.py");

/**
 * 写 payload 到工作区并跑 node_build.py。脚本只 print 一个 JSON：
 * 能解析出 JSON 就返回它（业务失败也是 ok:false 的 JSON，summary 已拼好人话）；
 * 连 JSON 都没有（python 崩了 / 启动失败）才报 err。
 */
function runBuild(payload: Record<string, unknown>, env: any) {
	const PY = pythonOf(env);
	const WORK = workspaceOf(env);
	const PAYLOAD = path.join(WORK, "_build_payload.json"); // payload 落工作区，不写 skill 目录
	try {
		fs.writeFileSync(PAYLOAD, JSON.stringify(payload, null, 2), "utf8");
	} catch (e) {
		return { err: `写 payload 失败: ${String((e as Error).message)}` };
	}
	// 后端内含 Blender 默认 120s，略加大罩住
	const res = runPython(env, [NODE_BUILD, PAYLOAD], { cwd: WORK, timeout: 150_000 });
	const stdout = (res.stdout ?? "").trim();
	const stderr = (res.stderr ?? "").trim();
	if (res.error) {
		return { err: `python 启动失败：${String(res.error)}\n（用的 python：${PY}，来自 py_environment.json）` };
	}
	let data: any = null;
	try {
		data = JSON.parse(stdout);
	} catch {
		// stdout 不是 JSON → 下面统一报错
	}
	if (!data) {
		return {
			err: `python 失败(exit=${res.status ?? "?"})，脚本无 JSON 输出:\n${stdout || stderr || "(无输出)"}`,
		};
	}
	return { data };
}

// ============ action → 批次字段 ============
// 每个 handler 只做一件事：把对应参数挑出来、查非空、放进批次。其余校验全在后端。

type Batch = Record<string, unknown>;

function needList(v: unknown, what: string): string[] | { err: string } {
	const arr = Array.isArray(v) ? v.map(String).filter(Boolean) : [];
	if (!arr.length) return { err: `ERROR: ${what}` };
	return arr;
}

function needObjs(v: unknown, what: string): unknown[] | { err: string } {
	const arr = Array.isArray(v) ? v : [];
	if (!arr.length) return { err: `ERROR: ${what}` };
	return arr;
}

// ============ 结构化连线 → 后端字符串 ============
// 后端 _refs.parse_wire 接受 "节点.接口 to 节点.接口"（to/→/-> 都认）。
// AI 只填四个字段，点号和连接词由这里拼——AI 永远不用碰格式。
type LinkRow = {
	from_node?: unknown; from_socket?: unknown;
	to_node?: unknown; to_socket?: unknown;
};

/** 一条结构化连线 → "A.b to C.d"。缺关键字段返回 err。 */
function linkToString(w: LinkRow, what: string): string | { err: string } {
	const fn = String(w?.from_node ?? "").trim();
	const fs = String(w?.from_socket ?? "").trim();
	const tn = String(w?.to_node ?? "").trim();
	const ts = String(w?.to_socket ?? "").trim();
	if (!fn || !fs || !tn || !ts) {
		return { err: `ERROR: ${what} 每项需要 from_node / from_socket / to_node / to_socket 四个字段，如 `
			+ '{"from_node":"Cube","from_socket":"Mesh","to_node":"Set Position","to_socket":"Geometry"}' };
	}
	return `${fn}.${fs} to ${tn}.${ts}`;
}

/** 连线数组归一化：读结构化 links，拼成后端认的串。 */
function toWires(p: Record<string, unknown>, what: string): string[] | { err: string } {
	const rows = Array.isArray(p.link_node) ? p.link_node : [];
	if (!rows.length) return { err: `ERROR: ${what} 需要 links` };
	const out: string[] = [];
	for (const row of rows) {
		const s = linkToString(row as LinkRow, what);
		if (typeof s !== "string") return s;
		out.push(s);
	}
	return out;
}

/** 断线数组归一化：读结构化 breaks（可短式）。 */
function toBreaks(p: Record<string, unknown>): string[] | { err: string } {
	const rows = Array.isArray(p.unlink_node) ? p.unlink_node : [];
	if (!rows.length) return { err: "ERROR: mode=unlink 需要 unlink_node" };
	const out: string[] = [];
	for (const row of rows) {
		const r = row as LinkRow;
		const tn = String(r?.to_node ?? "").trim();
		const ts = String(r?.to_socket ?? "").trim();
		const fn = String(r?.from_node ?? "").trim();
		const fs = String(r?.from_socket ?? "").trim();
		if (fn && fs && tn && ts) {
			// 全式：有起点四件套 → 断这一根线
			out.push(`${fn}.${fs} to ${tn}.${ts}`);
		} else if (tn && ts && !fn && !fs) {
			// 短式：只给终点 → 断该节点这个输入上的线
			out.push(`${tn}.${ts}`);
		} else {
			return { err: 'ERROR: mode=unlink 的 breaks 每项要么给全四个字段（断一根线），'
				+ '要么只给 to_node + to_socket（断该输入上的线），如 '
				+ '{"to_node":"Set Position","to_socket":"Geometry"}' };
		}
	}
	return out;
}

/** 各 action 的批次拼法；返回错误文案或批次片段 */
const ACTIONS: Record<string, (p: Record<string, unknown>) => Batch | { err: string }> = {
	add_item: (p) => {
		const items = needObjs(p.add_item_node, 'mode=add_item 需要 add_item_node：[{"zone":zone输出节点name,"socket_type":"Float/Vector/Geometry","item_name":状态名}]');
		return Array.isArray(items) ? { add_item: items } : items;
	},
	add: (p) => {
		const ids = needList(p.add_node, "mode=add 需要 add_node（节点 idname 数组），如 [\"GeometryNodeMeshCube\"]");
		return Array.isArray(ids) ? { add: ids } : ids;
	},
	del: (p) => {
		const nodes = needList(p.del_node, "mode=del 需要 del_node（节点 name 数组，先 node_find/node_full 查准名字）");
		return Array.isArray(nodes) ? { del: nodes } : nodes;
	},
	link: (p) => {
		const wires = toWires(p, "mode=link 的 link_node");
		if (!Array.isArray(wires)) return wires;
		const batch: Batch = { link: wires };
		if (Array.isArray(p.set_node) && p.set_node.length) batch.set = p.set_node; // link 可顺带 set（后端顺序 set 在 link 之前）
		return batch;
	},
	unlink: (p) => {
		const wires = toBreaks(p);
		return Array.isArray(wires) ? { unlink: wires } : wires;
	},
	set: (p) => {
		const sets = needObjs(p.set_node, 'mode=set 需要 set_node：[{"node":name,"socket":接口名,"value":值}]');
		if (!Array.isArray(sets)) return sets;
		// socket（设接口默认值）与 prop（改节点属性）二选一：前端先拦，别等 Blender
		for (const s of sets) {
			const row = (s ?? {}) as Record<string, unknown>;
			const hasSock = String(row.socket ?? "").trim() !== "";
			const hasProp = String(row.prop ?? "").trim() !== "";
			if (hasSock && hasProp) {
				return { err: "ERROR: set_node 每项的 socket 与 prop 只能填一个：设接口默认值用 socket，改节点属性用 prop" };
			}
			if (!hasSock && !hasProp) {
				return { err: 'ERROR: set_node 每项要填 socket（接口名）或 prop（属性名）之一，如 {"node":"Math","socket":"Value_001","value":2}' };
			}
		}
		const batch: Batch = { set: sets };
		// set 可顺带连线（后端顺序 set 在 link 之前）
		if (Array.isArray(p.link_node) && p.link_node.length) {
			const wires = toWires(p, "mode=set 的 link_node");
			if (!Array.isArray(wires)) return wires;
			batch.link = wires;
		}
		return batch;
	},
	interface: (p) => {
		const ifs = needObjs(p.interface_node, 'mode=interface 需要 interface_node：[{"direction":"input/output","name":接口名,"socket_type":接口类型}]');
		return Array.isArray(ifs) ? { interface: ifs } : ifs;
	},
	bind: (p) => {
		const objs = needList(p.bind_node, 'mode=bind 需要 bind_node（物体 name 数组），如 ["Cube"]');
		return Array.isArray(objs) ? { bind: objs.map((o) => ({ object: o })) } : objs;
	},
};

function handleBuild(params: Record<string, unknown>, env: any) {
	const WORK = workspaceOf(env);
	const action = ((params.mode as string) ?? "").trim();
	const handler = ACTIONS[action];
	if (!handler) {
		return errRes(`ERROR: mode 必须是以下之一：${Object.keys(ACTIONS).join("/")}`);
	}
	const group = ((params.group as string) ?? "").trim();
	if (!group) {
		return errRes("ERROR: 必须指定 group（要操作的目标节点组名）。组不存在或想新建组，先 mode=interface 用该组名建接口（会建组），再 add 等。");
	}
	const batch = handler(params);
	if ("err" in batch) return errRes(String(batch.err));

	const payload: Record<string, unknown> = {
		...batch,
		tree: group,
		// bind 只挂已有组：组名写错要报错列名单，绝不能让后端自动新建一个空组
		no_create: action === "bind",
		out_dir: WORK, // 批次 / 结果 / 快照都落工作区
		workdir: WORK, // 兼容旧参数；state 统一按 flow 查找
	};
	const r = runBuild(payload, env);
	if (r.err) return errRes(r.err);
	const d = r.data;

	const head = `[build ${action}] 组 "${d.tree ?? group}"`;
	if (!d?.ok) {
		const why = d?.summary || d?.error || "未知错误";
		// 业务失败 ≠ 没落盘：批次里已成功的动作照旧存回工作档，这里明确告知
		const savedLine = d?.saved ? `\n（本批已存回工作档：${d.saved}）` : "";
		return errRes(`${head} 失败：\n${why}${savedLine}`, { errors: d?.errors, channel: d?.channel, saved: d?.saved });
	}
	const lines = [`${head}：${d.summary ?? "全部成功"}`];
	if (d.saved) lines.push(`  已存回工作档：${d.saved}`);
	else lines.push("  未存盘（没找工作档；先 wf_plan 建档再 build 才会落盘）");
	return okRes(lines.join("\n"), {
		tree: d.tree, applied: d.applied, saved: d.saved,
		screen: d.screen_json, batch: d.batch, result: d.result_json,
	});
}

// ============ 工具定义 ============
const blenderBuildTool = defineTool({
	name: "blender_build",
	label: "Blender Build",
	description:
		TOOL_DESCRIPTIONS.blender_build,
	parameters: TOOL_PARAMS.blender_build,
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		return handleBuild(params, envFor(ctx.cwd));
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(blenderBuildTool);
}
