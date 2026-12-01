/**
 * py 扩展 —— Blender 内置 Python：跑任意代码 / 域测试
 *
 * run：只负责跑代码 → py_run.py → 目标解释器 → 原样返回 stdout/stderr。
 * domain：域测试 → 导出 blend 里的命名属性 → 跑 AI 的 compute() → 逐元素对账。
 * 探测 Blender 物体/节点用 bpy；交互预览网格脚本用 mesh_view。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HOME, envFor, pythonOf, workspaceOf, SKILLS } from "../lib/env.ts";
import { TOOL_PARAMS, TOOL_DESCRIPTIONS } from "../lib/schema/fields.ts";
import { runPython } from "../lib/run.ts";
import { errRes, okRes } from "../lib/result.ts";

const PY_RUN = path.join(SKILLS, "math", "py_run.py");
const SERVICE_MODULE = "meshkit.service";

function str(v: unknown): string {
	return v === undefined || v === null ? "" : String(v).trim();
}

function handlePy(params: Record<string, unknown>, env: any) {
	const PY = pythonOf(env);
	const WORK = workspaceOf(env);
	const expr = str(params.expr);
	if (!expr) return errRes("ERROR: 需要 expr（Python 代码）");
	if (expr.length > 20000) {
		return errRes("ERROR: expr 太长（超过 20000 字符），请改用脚本文件走 blender_run");
	}

	const res = runPython(env, ["-u", PY_RUN, "--timeout=320", "-e", expr], { cwd: WORK, timeout: 330_000 });
	const stdout = (res.stdout ?? "").trim();
	const stderr = (res.stderr ?? "").trim();
	const parts = [stdout];
	if (stderr) parts.push(`[stderr] ${stderr}`);
	if (res.error) {
		return errRes(
			`python 启动失败：${String(res.error)}\n（用的 python：${PY || "(空)"}，来自 py_environment.json）`,
		);
	}
	if (res.status !== 0) {
		return errRes(`python 失败(exit=${res.status ?? "?"}):\n${parts.filter(Boolean).join("\n") || "(无输出)"}`);
	}
	return okRes(parts.filter(Boolean).join("\n"), { stdout });
}

function handleDomain(params: Record<string, unknown>, env: any) {
	const PY = pythonOf(env);
	const WORK = workspaceOf(env);
	const blend = str(params.blend_path);
	const object = str(params.object_name);
	const modifier = str(params.group);
	const attribute = str(params.attribute_name);
	const code = str(params.expr);

	if (!blend) return errRes("ERROR: 域测试需要 blend_path（.blend 文件路径）");
	if (!object) return errRes("ERROR: 域测试需要 object_name（物体名）");
	if (!modifier) return errRes("ERROR: 域测试需要 group（物体上的几何节点修改器名）");
	if (!attribute) return errRes("ERROR: 域测试需要 attribute_name（存储属性节点 Name 里填的名字）");
	if (!code) return errRes("ERROR: 域测试需要 expr（定义 compute(attrs) 的 Python 代码）");

	const targetNode = str(params.node);
	const targetInput = str(params.socket_name);
	if (Boolean(targetNode) !== Boolean(targetInput)) {
		return errRes("ERROR: 写回时 node 和 socket_name 必须同时给；都不给就只对账");
	}

	const atol = params.atol === undefined || params.atol === null ? undefined : Number(params.atol);
	const rtol = params.rtol === undefined || params.rtol === null ? undefined : Number(params.rtol);
	if (atol !== undefined && !Number.isFinite(atol)) return errRes(`ERROR: atol 必须是数字，收到 ${JSON.stringify(params.atol)}`);
	if (rtol !== undefined && !Number.isFinite(rtol)) return errRes(`ERROR: rtol 必须是数字，收到 ${JSON.stringify(params.rtol)}`);

	const token = `${process.pid}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
	const requestPath = path.join(WORK, `_domain_${token}_request.json`);
	const resultPath = path.join(WORK, `_domain_${token}_result.json`);
	const request: Record<string, unknown> = {
		op: "domain_test",
		blend,
		object,
		modifier,
		attribute,
		code,
		result_path: resultPath,
	};
	if (atol !== undefined) request.atol = atol;
	if (rtol !== undefined) request.rtol = rtol;
	if (targetNode) {
		request.target_node = targetNode;
		request.target_input = targetInput;
	}

	try {
		try {
			fs.writeFileSync(requestPath, JSON.stringify(request, null, 2), "utf8");
		} catch (e) {
			return errRes(`写 request 失败：${String((e as Error).message)}`);
		}

		const res = runPython(env, ["-u", "-m", SERVICE_MODULE, requestPath], { cwd: HOME, timeout: 400_000 });
		const stdout = (res.stdout ?? "").trim();
		const stderr = (res.stderr ?? "").trim();
		if (res.error) {
			return errRes(
				`python 启动失败：${String(res.error)}\n（用的 python：${PY || "(空)"}，来自 py_environment.json）`,
			);
		}

		let result: any = null;
		try {
			result = JSON.parse(fs.readFileSync(resultPath, "utf8"));
		} catch {
			// 由下面的统一报错兜住
		}
		if (!result) {
			return errRes(
				`域测试没有产出结果(exit=${res.status ?? "?"})：\n${(stderr || stdout || "(无输出)").slice(0, 1600)}`,
			);
		}
		if (result.ok === false) {
			const detail = str(result.error) || stderr || stdout || "(无输出)";
			return errRes(`域测试失败：${detail.slice(0, 1600)}`, { mode: "domain", result });
		}
		if (res.status !== 0) {
			return errRes(`域测试退出码 ${res.status ?? "?"}：\n${(stderr || stdout).slice(0, 1600)}`, {
				mode: "domain",
				result,
			});
		}

		const attrs = (result.attributes ?? {}) as Record<string, any>;
		const nBad = Object.values(attrs).reduce((sum: number, item: any) => sum + (item?.n_bad ?? 0), 0);
		return okRes(JSON.stringify(result, null, 2), {
			mode: "domain",
			result,
			n_bad: nBad,
			writeback: result.writeback,
		});
	} finally {
		for (const file of [requestPath, resultPath]) {
			try {
				fs.unlinkSync(file);
			} catch {
				// 可能根本没写出来，删不到就算了
			}
		}
	}
}

// ============ 工具定义 ============
const pyTool = defineTool({
	name: "py",
	label: "Python",
	description:
		TOOL_DESCRIPTIONS.py,
	parameters: TOOL_PARAMS.py,
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		const mode = str(params.mode) || "run";
		const env = envFor(ctx.cwd);
		if (mode === "domain") return handleDomain(params, env);
		if (mode !== "run") {
			return errRes(`ERROR: mode 只能是 run / domain，收到 ${JSON.stringify(mode)}`);
		}
		return handlePy(params, env);
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(pyTool);
}
