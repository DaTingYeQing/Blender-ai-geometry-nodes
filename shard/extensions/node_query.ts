/**
 * node_query 扩展 —— 节点查询（idname 是节点的唯一类型名）
 *
 * 薄前端：收参数 → 起 node_information 里的 python 脚本 → 原样返回。
 * 地址一律现读上一级的 py_environment.json；本文件不含任何绝对路径，可直接进 Git。
 */

import * as path from "node:path";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { envFor, pythonOf, workspaceOf, SKILLS } from "../lib/env.ts";
import { TOOL_PARAMS, TOOL_DESCRIPTIONS } from "../lib/schema/fields.ts";
import { runPython } from "../lib/run.ts";
import { errRes, okRes } from "../lib/result.ts";

const QRY = path.join(SKILLS, "node_information");

// 统一校验：只排除控制字符
const ARG_RE = /^[^\x00-\x08\x0B\x0C\x0E-\x1F\x7F]{1,200}$/;

function runQuery(script: string, arg: string, env: any) {
	const PY = pythonOf(env);
	const WORK = workspaceOf(env);
	if (!arg || !ARG_RE.test(arg)) {
		return errRes(`ERROR: 非法参数 "${arg}"（含控制字符）`, { arg });
	}
	const res = runPython(env, [path.join(QRY, script), arg], { cwd: WORK, timeout: 60_000 });
	const stdout = (res.stdout ?? "").trim();
	const stderr = (res.stderr ?? "").trim();
	if (res.error) {
		return errRes(`python 启动失败：${String(res.error)}\n（用的 python：${PY}，来自 py_environment.json）`, { arg, stdout, stderr });
	}
	if (res.status !== 0) {
		return errRes(`${script} 失败(exit=${res.status ?? "?"}):\n${stdout || stderr || String(res.error || "")}`, { arg, stdout, stderr });
	}
	return okRes(stdout, { arg, stdout });
}

// 不知道节点叫什么名 → 用词找它的 idname
const nodeFindTool = defineTool({
	name: "node_find",
	label: "Node Find",
	description:
		TOOL_DESCRIPTIONS.node_find,
	parameters: TOOL_PARAMS.node_find,
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		return runQuery("node_id_search.py", ((params.keyword ?? "") as string).trim(), envFor(ctx.cwd));
	},
});

// 拿到 idname → 直接返回这个节点的预生成精简 JSON
const nodeFullTool = defineTool({
	name: "node_full",
	label: "Node Full",
	description:
		TOOL_DESCRIPTIONS.node_full,
	parameters: TOOL_PARAMS.node_full,
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		return runQuery("node_full_export.py", ((params.idname ?? "") as string).trim(), envFor(ctx.cwd));
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(nodeFindTool);
	pi.registerTool(nodeFullTool);
}
