/**
 * blender.ts —— 通往 Blender 的 TS 前端（薄开关）
 *
 * 只做三件事：收参数 → 起 python（python -m gateway.cli）→ 把输出原样带回。
 * 读档 / 存档 / 执行全在 gateway 里，本文件不含任何绝对路径。
 * 用 cwd=shard 让 `-m gateway.cli` 找得到包；真正的工作目录用 --cwd 传下去。
 */

import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HOME, envFor, pythonOf, workspaceOf } from "../lib/env.ts";
import { TOOLKIT } from "../lib/toolkit.ts";
import { toolMeta } from "../lib/schema/fields.ts";
import { runPython } from "../lib/run.ts";

// ===== 收参数 → 起 python → 原样带回 =====
function say(text: string, isError = false) {
	return { content: [{ type: "text", text }], details: { ok: !isError }, isError };
}

function callChannel(args: string[], env: any) {
	const PY = pythonOf(env);
	const WORK = workspaceOf(env);
	// 超时略高于 channel 内部默认 120s，让它的超时文案先说话
	const r = runPython(env, ["-m", TOOLKIT.gatewayCli, ...args, `--cwd=${WORK}`], { cwd: HOME, timeout: 150_000 });
	const stdout = (r.stdout ?? "").trim();
	const stderr = (r.stderr ?? "").trim();
	const out = [stdout, stderr && `[stderr] ${stderr}`].filter(Boolean).join("\n");
	if (r.error) {
		return say(`python 启动失败：${String(r.error)}\n（用的 python：${PY}，来自 py_environment.json）`, true);
	}
	if (r.status !== 0) {
		return say(out || `gateway.cli 退出码 ${r.status}（无输出）`, true);
	}
	return say(out);
}

// ===== 工具定义 =====
const blenderRunTool = defineTool({
	...toolMeta("blender_run"),
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		const env = envFor(ctx.cwd);
		const expr = ((params.expr as string) ?? "").trim();
		if (!expr) return say("ERROR: 需要 expr（要执行的 Python 代码）", true);
		if (expr.length > 20000) return say("ERROR: expr 太长（超过 20000 字符）", true);
		return callChannel(["-e", expr], env);
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(blenderRunTool);
}
