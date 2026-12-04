/**
 * py 扩展 —— 域测试
 *
 * domain：域测试 → 导出 blend 里的命名属性 → 跑 AI 的 compute() → 逐元素对账。
 * 给 node + socket_name 时把算好的值接进该输入口（载入采样节点），几何随本次求值改变；
 * 这些临时节点只在内存里，不保存 .blend。
 * 探测 Blender 物体/节点用 bpy；交互预览网格脚本用 mesh_view。
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HOME, envFor, pythonOf, workspaceOf } from "../lib/env.ts";
import { TOOLKIT } from "../lib/toolkit.ts";
import { toolMeta } from "../lib/schema/fields.ts";
import { currentBlend, currentGroup, currentObject } from "../lib/state.ts";
import { runPython } from "../lib/run.ts";
import { errRes, okRes } from "../lib/result.ts";

const SERVICE_MODULE = TOOLKIT.meshkitService;

function str(v: unknown): string {
	return v === undefined || v === null ? "" : String(v).trim();
}

function handleDomain(params: Record<string, unknown>, env: any) {
	const PY = pythonOf(env);
	const WORK = workspaceOf(env);
	const bl = currentBlend(env);
	if (bl.err) return errRes(`ERROR: ${bl.err}`);
	const blend = bl.blend as string;
	const ob = currentObject(env);
	if (ob.err) return errRes(`ERROR: ${ob.err}`);
	const object = ob.object as string;
	const gr = currentGroup(env);
	if (gr.err) return errRes(`ERROR: ${gr.err}`);
	const modifier = gr.group as string;
	const attribute = str(params.attribute_name);
	const code = str(params.expr);

	if (!attribute) return errRes("ERROR: 域测试需要 attribute_name（存储属性节点 Name 里填的名字）");
	if (!code) return errRes("ERROR: 域测试需要 expr（定义 compute(attrs) 的 Python 代码）");

	const targetNode = str(params.node);
	const targetInput = str(params.socket_name);
	if (Boolean(targetNode) !== Boolean(targetInput)) {
		return errRes("ERROR: 写回时 node 和 socket_name 必须同时给；都不给就只对账");
	}

	// 容差固定，不暴露给 AI：调大它就能让对账"通过"，那是自欺欺人
	const atol = 1e-7;
	const rtol = 1e-5;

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
	request.atol = atol;
	request.rtol = rtol;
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
	...toolMeta("py"),
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		return handleDomain(params, envFor(ctx.cwd));
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(pyTool);
}
