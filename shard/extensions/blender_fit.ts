/**
 * blender_fit 扩展 —— 黑盒拟合：填参数单子 → Optuna 搜索 → 报告落盘
 *
 * 前端只做三件事：把表单拼成 fit.json、起 fitting.engine、从报告里抽一句摘要。
 * 完整 trial、最优参数、每轮 PLY 都在文件里，不塞进上下文。
 *
 * 单次运行：每次都是全新的 in-memory study，不读写 Optuna journal；
 * 只有「目标 / 场景 / 搜索空间 / 打分计划」完全一致时，才用 run_dir/seed.json里上次的最优参数热启动前几个 trial。
 *
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { envFor, pythonOf, workspaceOf, SKILLS } from "../lib/env.ts";
import { TOOL_PARAMS, TOOL_DESCRIPTIONS } from "../lib/schema/fields.ts";
import { runPython } from "../lib/run.ts";
import { errRes, okRes } from "../lib/result.ts";

const SHARD = path.join(SKILLS, ".."); // python -m fitting.engine 的工作目录

function str(v: unknown): string {
	return v === undefined || v === null ? "" : String(v).trim();
}
function num(v: unknown): number | undefined {
	if (v === undefined || v === null || v === "") return undefined;
	const n = Number(v);
	return Number.isFinite(n) ? n : undefined;
}
function resolveEnvPath(value: unknown, baseDir?: string): string {
	const text = str(value);
	if (!text) return "";
	return path.isAbsolute(text) ? text : path.resolve(baseDir || "", text);
}

/** 没给 blend 时，从工作区/当前 flow 的 workflow_state.json 里取工作档。 */
function blendFromState(work: string): string {
	const dirs = [
		work,
		process.env.PI_FLOW_INPUT_DIR,
		process.env.PI_FLOW_OUTPUT_DIR,
	].filter(Boolean) as string[];
	for (const dir of dirs) {
		const file = path.join(dir, "workflow_state.json");
		if (!fs.existsSync(file)) continue;
		try {
			const data = JSON.parse(fs.readFileSync(file, "utf8"));
			const blend = str(data?.blend);
			if (blend) return blend;
		} catch {
			// 坏 state 继续找下一处
		}
	}
	return "";
}

type ParamsResult =
	| { ok: true; value: Record<string, unknown> }
	| { ok: false; err: string };

/** params：对象或 JSON 字符串；不填 = 用脚本 SCHEMA 的默认值。 */
function readParams(value: unknown): ParamsResult {
	if (value === undefined || value === null || value === "") return { ok: true, value: {} };
	if (typeof value === "string") {
		try {
			const parsed = JSON.parse(value);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				return { ok: true, value: parsed as Record<string, unknown> };
			}
		} catch {
			// 落到下面的统一报错
		}
		return { ok: false, err: 'ERROR: params 要写成 JSON 对象，如 {"n":24,"eps":0.003}' };
	}
	if (typeof value === "object" && !Array.isArray(value)) {
		return { ok: true, value: value as Record<string, unknown> };
	}
	return { ok: false, err: 'ERROR: params 要写成对象，如 {"n":24,"eps":0.003}' };
}

function buildConfig(params: Record<string, unknown>, work: string, cwd: string): Record<string, unknown> | { err: string } {
	const object = str(params.object_name);
	const modifier = str(params.group);
	const node = str(params.output_node);
	if (!object) return { err: "ERROR: 需要 object_name（物体 name）" };
	if (!modifier) return { err: "ERROR: 需要 group（物体上的几何节点修改器名；没有就先用 blender_build 的 bind 建）" };
	if (!node) return { err: "ERROR: 需要 output_node（从哪个节点导出几何，也是 inputs 的默认节点）" };

	const blend = str(params.blend_path) || blendFromState(work);
	if (!blend) {
		return {
			err: "ERROR: 没给 blend_path，也没找到 workflow_state.json。"
				+ "先 wf_plan 建档 / 手放 workflow_state.json，或直接传 blend_path=<档路径>",
		};
	}
	const blendPath = path.isAbsolute(blend) ? blend : path.resolve(work, blend);

	const target = str(params.target);
	// 有 target（比如 bpy export 导出的 PLY）就以它为准，script/stage/params 全部忽略
	const scriptRaw = target ? "" : str(params.script);
	if (!target && !scriptRaw) {
		return { err: "ERROR: 需要 target（参考模型/网格文件）或 script（生成参考数据的 .py）" };
	}
	const targetPath = target
		? (path.isAbsolute(target) ? target : path.resolve(work, target))
		: "";

	// 脚本源：跑 script_stage 指定的段，落盘的段数据就是拟合目标
	let scriptPath = "";
	let scriptStageName: string | undefined;
	let scriptParams: Record<string, unknown> = {};
	if (scriptRaw) {
		const candidates = path.isAbsolute(scriptRaw)
			? [scriptRaw]
			: [path.resolve(cwd, scriptRaw), path.resolve(work, scriptRaw)];
		const abs = candidates.find((item) => fs.existsSync(item) && fs.statSync(item).isFile());
		if (!abs) {
			return { err: `ERROR: 找不到脚本 ${scriptRaw}\n试过：\n${candidates.join("\n")}` };
		}
		scriptPath = abs;
		scriptStageName = str(params.script_stage) || undefined;
		const parsed = readParams(params.params);
		if (!parsed.ok) return { err: parsed.err };
		scriptParams = parsed.value;
	}

	const inputRows = Array.isArray(params.inputs) ? params.inputs : [];
	const inputs: Record<string, unknown>[] = [];
	for (const row of inputRows) {
		const item = (row ?? {}) as Record<string, unknown>;
		const socket = str(item.socket);
		if (!socket) {
			return { err: 'ERROR: inputs 每项需要 socket（节点输入口的 identifier 或 name）' };
		}
		const out: Record<string, unknown> = { identifier: socket };
		if (str(item.node)) out.node = str(item.node);
		for (const key of ["min", "max", "step"] as const) {
			const value = num(item[key]);
			if (value !== undefined) out[key] = value;
		}
		if (item.log !== undefined) out.log = Boolean(item.log);
		if (Array.isArray(item.choices)) out.choices = item.choices;
		if (item.components && typeof item.components === "object") out.components = item.components;
		inputs.push(out);
	}

	const fixedRows = Array.isArray(params.fixed) ? params.fixed : [];
	const fixed: Record<string, unknown>[] = [];
	for (const row of fixedRows) {
		const item = (row ?? {}) as Record<string, unknown>;
		const socket = str(item.socket);
		if (!socket) {
			return { err: "ERROR: fixed 每项需要 socket（节点输入口的 identifier 或 name）" };
		}
		if (!Object.prototype.hasOwnProperty.call(item, "value")) {
			return { err: `ERROR: fixed 里的 ${socket} 需要 value（固定成多少）` };
		}
		const out: Record<string, unknown> = { identifier: socket, value: item.value };
		if (str(item.node)) out.node = str(item.node);
		fixed.push(out);
	}

	const study = "fit";
	const budget: Record<string, unknown> = { max_trials: 100, timeout_s: 1800 };

	// 落盘位置固定在工作区，AI 不用传；单次运行，无 Optuna storage
	const runDir = path.join(work, "fit_runs", study);
	const reportPath = path.join(runDir, "best.json");
	const minDiff = num(params.min_diff) ?? 5;

	const config: Record<string, unknown> = {
		...(targetPath ? { target: targetPath } : {}),
		...(scriptPath
			? {
				script: scriptPath,
				...(scriptStageName ? { stage: scriptStageName } : {}),
				...(Object.keys(scriptParams).length ? { params: scriptParams } : {}),
			}
			: {}),
		min_diff: minDiff,
		blend: blendPath,
		object,
		modifier,
		node,
		inputs,
		budget,
		study_name: study,
		report: reportPath,
		run_dir: runDir,
	};
	if (fixed.length) config.fixed = fixed;
	return config;
}

function handleFit(params: Record<string, unknown>, env: any, cwd: string) {
	const PY = pythonOf(env);
	const WORK = workspaceOf(env);
	const built = buildConfig(params, WORK, cwd);
	if ("err" in built) return errRes(String(built.err));
	const config = built as Record<string, unknown>;

	const configPath = path.join(WORK, "_fit_config.json");
	try {
		fs.writeFileSync(configPath, JSON.stringify(config, null, 2), "utf8");
	} catch (e) {
		return errRes(`写 fit.json 失败：${String((e as Error).message)}`);
	}

	const reportPath = String(config.report);
	const runDir = String(config.run_dir);
	const budgetSeconds = Number((config.budget as Record<string, unknown>).timeout_s ?? 1800);
	const waitMs = Number.isFinite(budgetSeconds) && budgetSeconds > 0
		? Math.ceil(budgetSeconds * 1000) + 300_000
		: 2_100_000;

	const args = ["-m", "fitting.engine", configPath];
	const blenderExe = resolveEnvPath(env?.blender?.exe, env?.__envDir);
	if (blenderExe && fs.existsSync(blenderExe)) args.push("--blender-exe", blenderExe);

	const res = runPython(env, args, { cwd: SHARD, timeout: waitMs });
	const stderr = (res.stderr ?? "").trim();
	const stdout = (res.stdout ?? "").trim();
	const extra = { config: configPath, report: reportPath, run_dir: runDir };

	if (res.error) {
		return errRes(
			`拟合没跑完：${String(res.error)}\n（用的 python：${PY}；配置：${configPath}）`,
			extra,
		);
	}
	if (res.status !== 0) {
		return errRes(
			`拟合失败(exit=${res.status ?? "?"})：\n${(stderr || stdout || "(无输出)").slice(0, 1200)}`,
			extra,
		);
	}

	let report: any;
	try {
		report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
	} catch (e) {
		return errRes(
			`拟合进程结束(exit=0)但读不到报告 ${reportPath}：${String((e as Error).message)}\n${stdout.slice(0, 800)}`,
			extra,
		);
	}

	const bestLoss = report?.loss;
	const trials = report?.trials || {};
	const failedCount = Number(trials.failed ?? 0);
	const verdict = report?.converged ? "已找到" : (report?.ok ? "跑完但未达目标" : "失败");
	const lines = [
		`[fit] ${verdict}：${str(report?.message) || "（无说明）"}`,
		`  最优 loss：${bestLoss ?? "—"}；trial：${trials.total ?? "?"}（失败 ${trials.failed ?? 0}），耗时 ${report?.elapsed_s ?? "?"}s`,
	];
	const warm = report?.warm_start;
	if (warm?.matched && Number(warm?.enqueued) > 0) {
		lines.push(`  热启动：沿用上次 ${warm.enqueued} 组最优参数`);
	}
	if (failedCount > 0) {
		const lastError = str(report?.last_error);
		if (lastError) lines.push(`  最近失败原因：${lastError.slice(0, 300)}`);
	}
	const fields = Array.isArray(report?.fields) ? report.fields : [];
	if (fields.length) {
		const top = fields.slice(0, 8).map((row: any) => {
			const name = String(row?.field ?? "?");
			const diff = Number(row?.diff);
			const best = row?.best;
			const target = row?.target;
			const pct = Number.isFinite(diff) ? `${(diff * 100).toFixed(1)}%` : "?";
			return `${name} ${pct}（${best} → ${target}）`;
		});
		lines.push(`  偏差最大：${top.join("，")}`);
	} else {
		lines.push(`  偏差最大：没有超过 ${((Number(report?.min_diff) || 0) * 100).toFixed(1)}% 的字段`);
	}
	lines.push(
		`  参考数据：${str(report?.target) || "（无）"}`,
		`  最优网格：${str(report?.mesh) || "（无）"}`,
		`  明细：${reportPath}`,
	);
	const seenPath = str(report?.best_seen);
	if (seenPath) lines.push(`  可提升字段：${seenPath}`);
	return okRes(lines.join("\n"), {
		...extra,
		converged: Boolean(report?.converged),
		best_loss: bestLoss ?? null,
		report_json: reportPath,
		best_mesh: str(report?.mesh) || null,
	});
}

// ============ 工具定义 ============
const blenderFitTool = defineTool({
	name: "blender_fit",
	label: "Blender Fit",
	description:
		TOOL_DESCRIPTIONS.blender_fit,
	parameters: TOOL_PARAMS.blender_fit,
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		return handleFit(params, envFor(ctx.cwd), ctx.cwd);
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(blenderFitTool);
}
