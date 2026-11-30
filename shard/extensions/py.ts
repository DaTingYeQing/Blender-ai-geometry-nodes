/**
 * py 扩展 —— Blender 内置 Python：跑任意代码 / 域测试
 *
 * run：只负责跑代码 → py_run.py → 目标解释器 → 原样返回 stdout/stderr。
 * domain：域测试 → 导出 blend 里的命名属性 → 跑 AI 的 compute() → 逐元素对账。
 * 探测 Blender 物体/节点用 bpy；交互预览网格脚本用 mesh_view。
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { Type } from "@earendil-works/pi-ai";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HOME, envFor, pyEnv, pythonOf, workspaceOf, SKILLS } from "../lib/env.ts";

const PY_RUN = path.join(SKILLS, "math", "py_run.py");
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

function handlePy(params: Record<string, unknown>, env: any) {
	const PY = pythonOf(env);
	const WORK = workspaceOf(env);
	const expr = str(params.expr);
	if (!expr) return errRes("ERROR: 需要 expr（Python 代码）");
	if (expr.length > 20000) {
		return errRes("ERROR: expr 太长（超过 20000 字符），请改用脚本文件走 blender_run");
	}

	const res = spawnSync(PY, ["-u", PY_RUN, "--timeout=320", "-e", expr], {
		encoding: "utf8",
		cwd: WORK,
		timeout: 330_000,
		env: pyEnv(env),
	});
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
	const modifier = str(params.modifier_name);
	const attribute = str(params.attribute_name);
	const code = str(params.expr);

	if (!blend) return errRes("ERROR: 域测试需要 blend_path（.blend 文件路径）");
	if (!object) return errRes("ERROR: 域测试需要 object_name（物体名）");
	if (!modifier) return errRes("ERROR: 域测试需要 modifier_name（物体上的几何节点修改器名）");
	if (!attribute) return errRes("ERROR: 域测试需要 attribute_name（存储属性节点 Name 里填的名字）");
	if (!code) return errRes("ERROR: 域测试需要 expr（定义 compute(attrs) 的 Python 代码）");

	const targetNode = str(params.target_node);
	const targetInput = str(params.target_input);
	if (Boolean(targetNode) !== Boolean(targetInput)) {
		return errRes("ERROR: 写回时 target_node 和 target_input 必须同时给；都不给就只对账");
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

		const res = spawnSync(PY, ["-u", "-m", SERVICE_MODULE, requestPath], {
			encoding: "utf8",
			cwd: HOME,
			timeout: 400_000,
			env: pyEnv(env),
		});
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
		"在 Blender 内置 Python 里跑代码（能 import meshkit / numpy / scipy / trimesh / pyvista；bpy 不可用，跑 Blender 内代码用 blender_run）。\n" +
		"mode=run（默认）：跑任意 Python。\n" +
		"mode=domain（域测试）：填 blend_path / object_name / modifier_name / attribute_name，在 expr 里写 compute(attrs)，" +
		"工具会导出 blend 里该命名属性的域数据，跑你的公式，再按 atol/rtol 逐元素对账（处理 float32 与 float64 的精度差）。" +
		"再给 target_node + target_input 时，把算好的结果接回该节点的输入口（载体 + 采样索引）并保存 .blend。\n" +
		"⚠ 写回的四个坑（不看会白跑）：\n" +
		"1) 写回是一次性快照：值进载体点云后就冻住了，之后改任何上游参数（Rings/Radius/NoiseScale 等）都不会更新，必须重跑。" +
		"判断是否过期：载体元素数 == 目标节点的域元素数。\n" +
		"2) 域必须对齐：导出的是「存储属性节点所在位置」的域；若中间有 删除/合并/实例化，目标节点的域元素数会变。" +
		"元素数不一致时写回会越界（采样索引 clamp=False → 返回 0），几何会错但报错不一定明显。" +
		"要在 compute 里先模拟 Blender 的属性裁剪，例如 uv[~sel]。\n" +
		"3) 对账只管同形状：compute 输出的不是原属性时（如 UV → selection），n_bad 必然非 0，这是预期，" +
		"此时改用「写回 + 导出几何逐点对比」判断，不要看 n_bad。\n" +
		"4) 公式里的参数取 modifier 上的实际值（obj.modifiers[名][\"Socket_i\"]），不是节点组 interface 的 default，两者经常不同。\n" +
		"另：写回沿用导出属性的 data_type，接 bool/int 口时靠 Blender 隐式转换（vector→bool 取 x 分量），目标值要放在 x 上。",
	parameters: Type.Object({
		mode: Type.Optional(Type.Union([Type.Literal("run"), Type.Literal("domain")], {
			description: "run=跑任意 Python（默认）；domain=域测试：导出属性并与 compute(attrs) 的结果逐元素对账",
		})),
		expr: Type.String({
			description:
				"run：要执行的 Python 代码；" +
				"domain：定义 compute(attrs)，attrs 是 {\"属性名\": 值数组}（标量 list 或 vec 的 list[list]），返回同形状数组或 {属性名: 数组}",
		}),

		// ── 域测试定位（mode=domain 必填） ──
		blend_path: Type.Optional(Type.String({ description: "domain 必填：.blend 文件路径" })),
		object_name: Type.Optional(Type.String({ description: "domain 必填：物体名" })),
		modifier_name: Type.Optional(Type.String({ description: "domain 必填：物体上的几何节点修改器名" })),
		attribute_name: Type.Optional(Type.String({
			description: "domain 必填：要测的属性名，即存储属性节点 Name 输入框里填的名字。" +
				"导出的是「该存储节点所在位置」的域元素；若下游有删除/合并/实例化，元素数可能和 target_node 的域不同",
		})),

		// ── 写回（可选）：把结果接回节点接口 ──
		target_node: Type.Optional(Type.String({
			description: "写回可选：接到哪个节点（节点名）；和 target_input 必须成对出现",
		})),
		target_input: Type.Optional(Type.String({
			description: "写回可选：该节点哪个输入口（identifier 或名字）；给了就写回并保存 .blend。" +
				"写回前先确认：载体元素数 == 该输入所在域的元件数，否则会越界取 0",
		})),

		// ── 域测试容差 ──
		atol: Type.Optional(Type.Number({ description: "domain 绝对容差（默认 1e-7）" })),
		rtol: Type.Optional(Type.Number({ description: "domain 相对容差（默认 1e-5）" })),
	}),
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
