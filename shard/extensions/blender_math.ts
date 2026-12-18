/**
 * blender_math 扩展 —— 傻瓜式写数学表达式 → 自动建 Blender 数学节点组
 *
 * 薄前端：收参数 → payload 写工作区 → 起 skills/execution/math 的数学脚本 → 原样带回。
 *   eval ：math_eval.py 纯 Python 试算（与 Blender 同一条语义路径），不碰 Blender；
 *   build：math_compile.py 一条龙——编译、生成建节点脚本、经上一级（execution 根）
 *          blender_channel 进 Blender 建组，并按 workflow_state.json 里的工作档自动读/存（Pi Flow 查 flow，终端查工作区）。
 *          本文件不碰 blender.exe，也不自己读工作档。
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

const MATH_DIR = path.join(SKILLS, "execution", "math"); // 数学套件位置

/**
 * eval 某一行的报错 → 人话。
 * KeyError 就是「表达式里的变量没给值」，直接把变量名点出来并告诉去哪儿补；
 * 其余异常保留 Python 原文（TypeError / ZeroDivisionError 等本就够明确）。
 */
function evalRowError(row: any): string {
	const inp = JSON.stringify(row?.input ?? {});
	const err = String(row?.error ?? "未知错误").trim();
	const m = /^KeyError:\s*['"](.+)['"]$/.exec(err);
	if (m) {
		const name = m[1];
		return `输入 ${inp} 算不了：表达式里的 ${name} 没有值（inputs 里补上 ${name}，或换成常量）`;
	}
	return `输入 ${inp} 算不了：${err}`;
}

/**
 * 写 payload 到工作区并跑一个数学脚本。脚本只 print 一个 JSON：
 * 能解析出 JSON 就返回它（业务失败也是 ok:false 的 JSON，原样交给调用方格式化）；
 * 连 JSON 都没有（python 崩了 / 启动失败）才报 err。
 */
function runMath(script: string, payload: Record<string, unknown>, timeout: number, env: any) {
	const PY = pythonOf(env);
	const WORK = workspaceOf(env);
	const PAYLOAD = path.join(WORK, "math_payload.json"); // payload 落工作区，不写 skill 目录
	try {
		fs.writeFileSync(PAYLOAD, JSON.stringify(payload, null, 2), "utf8");
	} catch (e) {
		return { err: `写 payload 失败: ${String((e as Error).message)}` };
	}
	const res = runPython(env, [path.join(MATH_DIR, script), PAYLOAD], { cwd: WORK, timeout });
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
	return { data, stderr };
}

/**
 * 变量类型表 → 后端要的 {"x":"Float"}。
 * 后端 _socket_type() 是 ty == "Vector" 的死比较：写 vector 会被静默当成标量、建错接口，
 * 所以这里映射回规范值，让「Vector 必须大写」这条不再由 AI 记。
 */
function typesToCanonical(t: unknown): Record<string, string> | { err: string } {
	const rows = Array.isArray(t) ? t : [];
	const out: Record<string, string> = {};
	for (const row of rows) {
		const r = (row ?? {}) as Record<string, unknown>;
		const name = String(r.name ?? "").trim();
		if (!name) return { err: "ERROR: types 每项需要 name（变量名）" };
		const v = String(r.type ?? "").trim().toLowerCase();
		if (v === "float" || v === "scalar") out[name] = "Float";
		else if (v === "vector") out[name] = "Vector";
		else return { err: `ERROR: types 里变量 ${name} 的类型只能是 float 或 vector，收到 ${JSON.stringify(r.type)}` };
	}
	return out;
}

function handleMath(params: Record<string, unknown>, env: any) {
	const WORK = workspaceOf(env);
	const action = ((params.mode as string) ?? "").trim();
	const expr = ((params.math_expr as string) ?? "").trim();
	if (!expr) return errRes("ERROR: 需要 math_expr(数学表达式)，如 sin(x) * 2 + y");

	// inputs 只在前端做形状校验；group / node_name / 表达式的校验全在后端（报错会讲清怎么改）
	const inputs = params.inputs;
	let inputsRows: unknown[] | undefined;
	if (inputs !== undefined && inputs !== null && inputs !== "") {
		if (!Array.isArray(inputs)) {
			return errRes('ERROR: inputs 必须是 JSON 数组，如 [{"x": 0.5, "y": 1.0}]');
		}
		inputsRows = inputs;
	}

	const payload: Record<string, unknown> = {
		type: (params.type as string) || "math",
		expr,
	};

	// ---- eval：只算数值（纯 Python，不碰 Blender）----
	if (action === "eval") {
		payload.inputs = inputsRows; // 只有 eval 用 inputs；build 的类型走 socket_type
		const r = runMath("math_eval.py", payload, 60_000, env);
		if (r.err) return errRes(r.err);
		const d = r.data;
		// 结构性失败（缺输入 / 表达式非法 / 类型检查不过）：有 error 无 results
		if (d.error) return errRes(`校验/求值失败：${d.error}`);
		const typeName = d.mode === "vector_math" ? "矢量" : "标量";
		const info = `输出类型=${d.output_type}，变量=${JSON.stringify(d.types)}`;
		const okRows: any[] = d.results ?? [];
		const badRows: any[] = d.errors ?? [];
		// 有行算不出来时，「编译过了」不能说成「求值成功」——首行按实际成败分别措辞
		const lines = [
			badRows.length
				? `[math eval] ${typeName} 表达式编译成功、求值失败：${badRows.length}/${okRows.length + badRows.length} 行算不出结果（${info}）`
				: `[math eval] ${typeName} 表达式求值成功，${info}`,
		];
		for (const row of okRows) {
			lines.push(`  输入 ${JSON.stringify(row.input)} -> 结果 ${JSON.stringify(row.result)}`);
		}
		// 部分行求值报错：结果照常展示，但整体标失败，别把半截结果当成功
		if (badRows.length) {
			for (const e of badRows) lines.push(`  ${evalRowError(e)}`);
			return errRes(lines.join("\n"), { results: d.results, errors: d.errors });
		}
		return okRes(lines.join("\n"), { output_type: d.output_type, types: d.types, results: d.results });
	}

	// ---- build：编译 + 进 Blender 建节点（math_compile 一条龙）----
	const gr = currentGroup(env);
	if (gr.err) return errRes(`ERROR: ${gr.err}`);
	payload.group = gr.group;
	payload.node_name = ((params.node_name as string) ?? "").trim();
	const types = typesToCanonical(params.socket_type);
	if ("err" in types) return errRes(types.err);
	if (!Object.keys(types).length) {
		return errRes('ERROR: build 必须给 socket_type（每个变量的类型），如 [{"name":"x","type":"float"}]');
	}
	payload.types = types;
	payload.out_dir = WORK; // 生成脚本 / 结构 JSON 落工作区
	payload.workdir = WORK; // 兼容旧参数；state 统一按 flow 查找
	const r = runMath("math_compile.py", payload, 150_000, env); // 后端内含 Blender 默认 120s，略加大罩住
	if (r.err) return errRes(r.err);
	const d = r.data;
	if (!d?.ok) {
		return errRes(`编译/建节点失败：${d?.error ?? "未知错误"}`, { blender: d?.blender });
	}
	const vars: string[] = d.input_vars ?? [];
	const lines = [
		`[math build] ✓ 成功：主组 "${d.group}" 里已建好节点 "${d.node_name_actual}"`,
		`  输入接口: ${vars.join(", ") || "(无变量)"}     输出接口: ${d.output_var}`,
	];
	if (d.node_name_warn) lines.push(`  ⚠ ${d.node_name_warn}`);
	if (d.note) lines.push(`  ${d.note}`); // 存盘情况（存到哪个档 / 未存盘的原因）
	return okRes(lines.join("\n"), {
		group: d.group, tree: d.tree, node_name: d.node_name_actual,
		inputs: vars, output: d.output_var, output_type: d.output_type,
		saved: d.saved_to_disk, script: d.script, struct: d.struct,
	});
}

// ============ 工具定义 ============
const blenderMathTool = defineTool({
	name: "blender_math",
	label: "Blender Math",
	description:
		TOOL_DESCRIPTIONS.blender_math,
	parameters: TOOL_PARAMS.blender_math,
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		return handleMath(params, envFor(ctx.cwd));
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(blenderMathTool);
}
