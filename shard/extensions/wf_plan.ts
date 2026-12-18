/**
 * wf_plan 扩展 —— 项目建档工具
 *
 * AI 不再给项目名：读取 <workflow.root>/current（用户在界面上输入/选择）作为工程名，
 * 在 project/<工程名>/ 下创建空工作档 <工程名>.blend，并落盘 workflow_state.json。
 * 可选 group：同时创建（已存在则复用）该几何节点组并记为当前组。
 * 可选 object_name + code：执行创建几何体的 bpy 代码并记为当前物体。
 * workflow_state.json 记 project / blend（相对工程目录的路径） / group / object，后续工具凭它定位工作档、当前组和当前物体。
 * 选哪个工程由用户在 UI 下拉框决定（写 <workflow.root>/current），本工具不自动切换。
 * 地址一律现读上一级的 py_environment.json；本文件不含任何绝对路径，可直接进 Git。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HOME, envFor, pythonOf, workflowOf } from "../lib/env.ts";
import { TOOLKIT } from "../lib/toolkit.ts";
import { toolMeta } from "../lib/schema/fields.ts";
import { runPython } from "../lib/run.ts";

/** 建组代码：组不存在则新建，已存在则复用；顺带补齐 Group Input / Group Output 两个边界节点 */
function buildGroupCode(group: string): string {
	return [
		"import bpy",
		`_n=${JSON.stringify(group)}`,
		"_ng=bpy.data.node_groups.get(_n)",
		"if _ng is None:",
		'    _ng=bpy.data.node_groups.new(_n,"GeometryNodeTree")',
		'elif _ng.bl_idname!="GeometryNodeTree":',
		'    raise RuntimeError("同名数据块已存在但不是几何节点组: "+_n)',
		// 组还没挂到任何修改器时 user 数为 0，Blender 存盘会把它当孤儿清掉
		"_ng.use_fake_user=True",
		'if not any(x.bl_idname=="NodeGroupInput" for x in _ng.nodes):',
		'    _ng.nodes.new("NodeGroupInput")',
		'if not any(x.bl_idname=="NodeGroupOutput" for x in _ng.nodes):',
		'    _ng.nodes.new("NodeGroupOutput")',
	].join("\n");
}

/** 创建物体的代码：先跑用户代码，再校验目标物体确实存在（名字对不上就报错） */
function buildObjectCode(objectName: string, code: string): string {
	const lines: string[] = [];
	if (code) lines.push(code);
	lines.push(
		"import bpy",
		`_o=bpy.data.objects.get(${JSON.stringify(objectName)})`,
		"if _o is None:",
		`    raise RuntimeError("创建代码跑完了，但场景里没有名为 " + ${JSON.stringify(objectName)} + " 的物体")`,
	);
	return lines.join("\n");
}

/** 在工程目录里创建空档 <项目名>.blend（经 gateway 开空场景并存盘），返回绝对路径 */
function createWorkBlend(project: string, env: any, outDir: string, code: string): { path: string; err?: string } {
	const PY = pythonOf(env);
	const blend = path.join(outDir, project + ".blend");
	// 超时略高于 gateway 内部默认 120s，让它的文案先说话
	const res = runPython(
		env,
		["-m", TOOLKIT.gatewayCli, "-e", code, "--read=new", `--save=${blend}`, `--cwd=${outDir}`],
		{ cwd: HOME, timeout: 150_000 },
	);
	const stdout = (res.stdout ?? "").trim();
	const stderr = (res.stderr ?? "").trim();
	if (res.error) {
		return {
			path: blend,
			err: `python 启动失败：${String(res.error)}\n（用的 python：${PY}，来自 py_environment.json）`,
		};
	}
	if (res.status !== 0) {
		return { path: blend, err: `创建空档失败(exit=${res.status ?? "?"}):\n${stdout || stderr || String(res.error || "")}` };
	}
	return { path: blend };
}

const wfPlanTool = defineTool({
	...toolMeta("wf_plan"),
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		const env = envFor(ctx.cwd);
		const ROOT = workflowOf(env);
		const group = String(params.group ?? "").trim();
		const objectName = String(params.object_name ?? "").trim();
		const code = String(params.code ?? "").trim();
		if (code && !objectName) {
			return {
				content: [{ type: "text", text: "ERROR: 给了 code 就必须同时给 object_name（跑完要校验这个物体存在）" }],
				details: { ok: false },
				isError: true,
			};
		}

		if (!ROOT) {
			return {
				content: [
					{
						type: "text",
						text: "ERROR: 找不到工程根目录（py_environment.json 里 workflow.root 为空或读不到）",
					},
				],
				details: { ok: false },
				isError: true,
			};
		}
		/* 工程名由用户在左上角输入/选择；AI 不再指定。 */
		let project = "";
		try {
			project = fs.readFileSync(path.join(ROOT, "current"), "utf8").trim();
		} catch {
			project = "";
		}
		if (!project) {
			return {
				content: [{ type: "text", text: "ERROR: 还没有工程。请先在左上角输入或选择工程名。" }],
				details: { ok: false },
				isError: true,
			};
		}
		if (/[\\/:*?"<>|]/.test(project)) {
			return {
				content: [{ type: "text", text: `ERROR: project 含非法文件名字符："${project}"` }],
				details: { ok: false },
				isError: true,
			};
		}
		const dir = path.join(ROOT, project);
		fs.mkdirSync(dir, { recursive: true });

		// 自动创建唯一工作档 <项目名>.blend（全程固定此档，AI 不再传 read/save）
		// 顺序：先建组，再跑创建物体的代码 —— 这样代码里可以直接把物体挂到这个组上
		const pyParts: string[] = [];
		if (group) pyParts.push(buildGroupCode(group));
		if (objectName) pyParts.push(buildObjectCode(objectName, code));
		const { path: blendPath, err: blendErr } = createWorkBlend(
			project,
			env,
			dir,
			pyParts.length ? pyParts.join("\n") : "pass",
		);
		if (blendErr) {
			return {
				content: [{ type: "text", text: `ERROR: ${blendErr}` }],
				details: { ok: false },
				isError: true,
			};
		}

		// 落盘 workflow_state.json（工作档相对路径 + 项目名 + 当前组 + 当前物体），后续工具靠它定位
		// blend 存相对工作区的路径：工作区整体搬走后仍能按 state 所在目录解析
		const state = {
			project,
			blend: path.relative(dir, blendPath).split(path.sep).join("/") || path.basename(blendPath),
			...(group ? { group } : {}),
			...(objectName ? { object: objectName } : {}),
		};
		const statePath = path.join(dir, "workflow_state.json");
		fs.writeFileSync(statePath, JSON.stringify(state, null, 2), "utf8");

		// 只报告选择状态，不替用户切换（选择由 UI 下拉框写入 current）
		let selected = "";
		try {
			selected = fs.readFileSync(path.join(ROOT, "current"), "utf8").trim();
		} catch {
			selected = "";
		}

		return {
			content: [
				{
					type: "text",
					text:
						`== wf_plan ${project} ==\n` +
						`工作档已创建并锁定: ${blendPath}\n` +
						(group ? `当前节点组: ${group}（不传 group 的工具默认用它）\n` : "") +
						(objectName ? `当前物体: ${objectName}（不传 object_name 的工具默认用它）\n` : "") +
						(group && objectName
							? `下一步：用 blender_build mode=bind bind_node=["${objectName}"] 绑定物体和节点组（只建组不会自动挂）。\n`
							: "") +
						`工程目录: ${dir}\n` +
						(selected === project
							? ""
							: `注意：需要用户在左上角下拉框选择“${project}”后，后续工具才会使用它。\n`) +
						`workflow_state.json 落盘。`,
				},
			],
			details: {
				project, path: statePath, blend: blendPath,
				...(group ? { group } : {}),
				...(objectName ? { object: objectName } : {}),
			},
		};
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(wfPlanTool);
}
