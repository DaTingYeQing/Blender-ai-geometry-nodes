/**
 * bpy 扩展 —— Blender 物体 / 修改器 / 节点的几何探针
 *
 * 只递单子：写 request.json → python -m meshkit.service → 读 result.json。
 * 不执行任意 Python；跑代码用 py 工具。
 * 地址一律现读 py_environment.json；本文件不含任何绝对路径，可直接进 Git。
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { Type } from "@earendil-works/pi-ai";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HOME, envFor, pyEnv, pythonOf, workspaceOf } from "../lib/env.ts";

const SERVICE_MODULE = "meshkit.service";

function errRes(text: string, extra?: Record<string, unknown>) {
	return { content: [{ type: "text", text }], details: { ok: false, ...extra }, isError: true };
}
function okRes(text: string, extra?: Record<string, unknown>) {
	return { content: [{ type: "text", text }], details: { ok: true, ...extra } };
}

function str(v: unknown): string {
	return v === undefined || v === null ? "" : String(v).trim();
}

function resolveScript(raw: string, cwd: string, work: string): string | { err: string } {
	const candidates = path.isAbsolute(raw)
		? [raw]
		: [path.resolve(cwd, raw), path.resolve(work, raw)];
	for (const candidate of candidates) {
		if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
	}
	return { err: `ERROR: 找不到 script ${raw}\n试过：\n${candidates.join("\n")}` };
}

function handleProbe(params: Record<string, unknown>, env: any, cwd: string) {
	const PY = pythonOf(env);
	const WORK = workspaceOf(env);
	const mode = str(params.mode) || "from_blend";
	if (mode !== "from_blend" && mode !== "export") {
		return errRes("ERROR: mode 必须是 from_blend / export；跑 Python 用 py 工具");
	}

	const blend = str(params.blend_path);
	const object = str(params.object_name);
	const modifier = str(params.modifier_name);
	if (!blend) return errRes("ERROR: 需要 blend_path（.blend 文件）");
	if (!object) return errRes("ERROR: 需要 object_name（物体名）");
	if (!modifier) return errRes("ERROR: 需要 modifier_name（物体上的几何节点修改器名）");

	// script = 对比验收模式：程序化脚本产出 vs blend 节点输出，字段级对比。
	const rawScript = str(params.script);
	if (rawScript && mode !== "from_blend") {
		return errRes("ERROR: 这是对比验收模式：给了 script 就必须用 from_blend（对比 blend 节点输出与脚本结果），不能配 export");
	}
	let script = "";
	if (rawScript) {
		const resolved = resolveScript(rawScript, cwd, WORK);
		if (typeof resolved !== "string") return errRes(resolved.err);
		script = resolved;
	}
	const scriptStage = str(params.script_stage);

	// 每次调用独占一套 request/result，避免同工作区并发探测互相覆盖；用完就删。
	const token = `${process.pid}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
	const requestPath = path.join(WORK, `_bpy_${token}_request.json`);
	const resultPath = path.join(WORK, `_bpy_${token}_result.json`);
	const extra = { mode, blend, object, modifier, script: script || undefined, stage: scriptStage || undefined };
	const request: Record<string, unknown> = {
		op: mode === "export" ? "export_blend" : mode,
		blend,
		object,
		modifier,
		result_path: resultPath,
	};

	if (mode === "from_blend") {
		const node = str(params.node_name);
		if (!script) {
			if (!node) return errRes("ERROR: mode=from_blend 需要 node_name（从哪个节点取几何）");
		} else if (!node) {
			return errRes("ERROR: 这是对比验收模式：给了 script 就必须同时填 node_name（从哪个节点取几何对比）");
		}

		const kind = str(params.summary);
		if (!script) {
			if (!kind) {
				return errRes("ERROR: 填写你要的数据：summary（第一个空）填 mesh 或 pointcloud，不能空着");
			}
		} else if (!kind) {
			return errRes("ERROR: 这是对比验收模式：给了 script 就必须同时填 summary（mesh 或 pointcloud）");
		}
		if (kind !== "mesh" && kind !== "pointcloud") {
			return errRes(`ERROR: summary 只能是 mesh 或 pointcloud，收到 ${JSON.stringify(kind)}`);
		}

		request.node = node;
		request.kind = kind;

		if (script) {
			if (!scriptStage) {
				return errRes("ERROR: 这是对比验收模式：给了 script 就必须同时填 script_stage（脚本 STAGES 里的段名，如 seeds / cells / parts）");
			}
			request.op = "compare";
			request.script = script;
			request.stage = scriptStage;
			if (params.params !== undefined && params.params !== null) request.params = params.params;
		}

		const rawFrame = str(params.frame);
		if (rawFrame) {
			const frame = Number(rawFrame);
			if (!Number.isFinite(frame)) {
				return errRes(`ERROR: frame 必须是整数，收到 ${JSON.stringify(rawFrame)}`);
			}
			request.frame = Math.trunc(frame);
		}
	}

	if (mode === "export") {
		const node = str(params.node_name);
		if (!node) return errRes("ERROR: mode=export 需要 node_name（导出哪个节点的几何）");
		request.node = node;

		request.out_path = path.join(WORK, "bpy_exports", `${process.pid}_${Date.now().toString(36)}.ply`);

		const rawFrame = str(params.frame);
		if (rawFrame) {
			const frame = Number(rawFrame);
			if (!Number.isFinite(frame)) {
				return errRes(`ERROR: frame 必须是整数，收到 ${JSON.stringify(rawFrame)}`);
			}
			request.frame = Math.trunc(frame);
		}
	}

	try {
		try {
			fs.writeFileSync(requestPath, JSON.stringify(request, null, 2), "utf8");
		} catch (e) {
			return errRes(`写 request 失败：${String((e as Error).message)}`);
		}

		const res = spawnSync(PY, ["-u", "-m", SERVICE_MODULE, requestPath], {
			encoding: "utf8",
			cwd: HOME, // -m 需要从 shard/ 找 meshkit 包
			timeout: 330_000,
			env: pyEnv(env),
		});
		const stdout = (res.stdout ?? "").trim();
		const stderr = (res.stderr ?? "").trim();
		if (res.error) {
			return errRes(
				`python 启动失败：${String(res.error)}\n（用的 python：${PY || "(空)"}，来自 py_environment.json）`,
				extra,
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
				`meshkit 没有产出结果(exit=${res.status ?? "?"})：\n${(stderr || stdout || "(无输出)").slice(0, 1600)}`,
				extra,
			);
		}
		if (result.ok === false) {
			const detail = str(result.error) || stderr || stdout || "(无输出)";
			return errRes(`meshkit 失败：${detail.slice(0, 1600)}`, { ...extra, result });
		}
		if (res.status !== 0) {
			return errRes(
				`meshkit 退出码 ${res.status ?? "?"}：\n${(stderr || stdout || "(无输出)").slice(0, 1600)}`,
				{ ...extra, result },
			);
		}

		if (mode === "export") {
			const files = (result.files ?? {}) as Record<string, string | null>;
			return okRes(JSON.stringify({
				components: result.components ?? [],
				files,
				skipped: result.skipped ?? [],
				hint: "files.mesh 可直接作为 blender_fit 的 target",
			}, null, 2), { ...extra, files });
		}

		if (request.op === "compare") {
			return okRes(JSON.stringify(result, null, 2), {
				...extra,
				n_diff: result.diff?.n_diff,
			});
		}

		const data = {
			status: result.status,
			requested: result.requested,
			available: result.available,
			summary: result.summary,
		};
		return okRes(JSON.stringify(data, null, 2), { ...extra, status: result.status });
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
const bpyTool = defineTool({
	name: "bpy",
	label: "Bpy",
	description:
		"Blender 几何探针：按「物体 + 几何节点修改器 + 节点」取网格/点云摘要或导出网格。\n" +
		"from_blend：导出指定节点的几何并算 meshkit 全部字段；export：导出成 PLY（可直接喂给 blender_fit 的 target）。\n" +
		"from_blend 时 summary 必填：填 mesh 或 pointcloud。\n" +
		"对比验收：额外给 script 时自动对比 blend 节点输出与程序化脚本的指定段，逐字段给差异；此时 script_stage、node_name 和 summary 也必须填。",
	parameters: Type.Object({
		// ── 模式 ──
		mode: Type.Union([Type.Literal("from_blend"), Type.Literal("export")], {
			description: "from_blend=导出并取摘要；export=导出 PLY",
		}),

		// ── 定位：.blend → 物体 → 修改器 → 节点 ──
		blend_path: Type.String({ description: ".blend 文件路径" }),
		object_name: Type.String({ description: "物体名" }),
		modifier_name: Type.String({ description: "物体上的几何节点修改器名" }),
		node_name: Type.Optional(Type.String({
			description: "mode=from_blend / export：从哪个节点的输出取几何",
		})),

		// ── 取数参数 ──
		summary: Type.Optional(Type.Union([Type.Literal("mesh"), Type.Literal("pointcloud")], {
			description: "mode=from_blend 必填：要 mesh 或 pointcloud",
		})),
		frame: Type.Optional(Type.Integer({ description: "取第几帧（可选）" })),

		// ── 对比验收（可选）：给了 script 就是对比模式 ──
		script: Type.Optional(Type.String({
			description: "对比验收：程序化网格脚本 .py（SCHEMA + STAGES + build）；给了它就必须同时填 script_stage、node_name 和 summary",
		})),
		script_stage: Type.Optional(Type.String({
			description: "对比验收必填：脚本 STAGES 里的段名，如 seeds / cells / parts",
		})),
		params: Type.Optional(Type.Any({
			description: '脚本参数覆盖（可选），如 {"n": 24, "t": 1.0}',
		})),
	}),
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		return handleProbe(params, envFor(ctx.cwd), ctx.cwd);
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(bpyTool);
}
