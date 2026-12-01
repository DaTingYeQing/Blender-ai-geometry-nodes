/**
 * blender_screen 扩展 —— 只读查节点树（接口 / 连线 / 节点清单）
 *
 * 薄前端：收参数 → payload 写工作区 → 起 skills/execution/build/screen.py → 原样带回。
 * 找档、进 Blender、快照渲染全在后端 screen.py 里；查询只读不存盘（save=False）。
 * 地址一律现读上一级的 py_environment.json；本文件不含任何绝对路径，可直接进 Git。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { envFor, pythonOf, workspaceOf, SKILLS } from "../lib/env.ts";
import { TOOL_PARAMS, TOOL_DESCRIPTIONS } from "../lib/schema/fields.ts";
import { currentGroup } from "../lib/state.ts";
import { runPython } from "../lib/run.ts";
import { errRes, okRes } from "../lib/result.ts";

const SCREEN = path.join(SKILLS, "execution", "build", "screen.py");

/** 写 payload 到工作区并跑 screen.py。脚本只 print 一个 JSON；拿不到 JSON 才报 err。 */
function runScreen(payload: Record<string, unknown>, env: any) {
	const PY = pythonOf(env);
	const WORK = workspaceOf(env);
	const PAYLOAD = path.join(WORK, "_screen_payload.json"); // payload 落工作区，不写 skill 目录
	try {
		fs.writeFileSync(PAYLOAD, JSON.stringify(payload, null, 2), "utf8");
	} catch (e) {
		return { err: `写 payload 失败: ${String((e as Error).message)}` };
	}
	// 后端内含 Blender 默认 120s，略加大罩住
	const res = runPython(env, [SCREEN, PAYLOAD], { cwd: WORK, timeout: 150_000 });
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

function handleScreen(params: Record<string, unknown>, env: any) {
	const WORK = workspaceOf(env);
	const gr = currentGroup(env);
	if (gr.err) return errRes(`ERROR: ${gr.err}`);
	const group = gr.group as string;
	const detail = ((params.detail as string) ?? "detail").trim() || "detail";
	if (detail !== "overview" && detail !== "detail") {
		return errRes(`ERROR: detail 只能是 overview 或 detail，当前 "${detail}"`);
	}
	const nodes = Array.isArray(params.node) ? params.node.map(String).filter(Boolean) : [];

	const r = runScreen({ tree: group, detail, nodes: nodes.length ? nodes : undefined, workdir: WORK }, env);
	if (r.err) return errRes(r.err);
	const d = r.data;
	if (!d?.ok) {
		return errRes(`[screen] 查询失败：${d?.error ?? "未知错误"}`, { channel: d?.channel });
	}
	return okRes(String(d.text ?? ""), {
		tree: d.tree, node_count: d.node_count, matched: d.matched, screen: d.screen_json,
	});
}

// ============ 工具定义 ============
const blenderScreenTool = defineTool({
	name: "blender_screen",
	label: "Blender Screen",
	description:
		TOOL_DESCRIPTIONS.blender_screen,
	parameters: TOOL_PARAMS.blender_screen,
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		return handleScreen(params, envFor(ctx.cwd));
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(blenderScreenTool);
}
