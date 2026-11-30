/**
 * wf_plan 扩展 —— 项目建档工具
 *
 * AI 只给项目名：创建空工作档 <项目名>.blend，并落盘 workflow_state.json。
 * workflow_state.json 只记 project / blend / flowId，后续工具凭它定位工作档。
 * Pi Flow 内落本次 run 的 output；终端模式落工作区。
 * 地址一律现读上一级的 py_environment.json；本文件不含任何绝对路径，可直接进 Git。
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { Type } from "@earendil-works/pi-ai";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { envFor, pyEnv, pythonOf, workspaceOf, SKILLS } from "../lib/env.ts";

const CHANNEL = path.join(SKILLS, "execution", "blender_channel.py");

/** 在本次 run 的 output 里创建空档 <项目名>.blend（经 blender_channel 开空场景并存盘），返回绝对路径 */
function createWorkBlend(project: string, env: any, outDir: string): { path: string; err?: string } {
	const PY = pythonOf(env);
	const blend = path.join(outDir, project + ".blend");
	const res = spawnSync(PY, [CHANNEL, "-e", "pass", "--read=new", `--save=${blend}`], {
		encoding: "utf8",
		cwd: outDir,
		timeout: 150_000, // 略高于 channel 内部默认 120s，让它的文案先说话
		env: pyEnv(env),
	});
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
	name: "wf_plan",
	label: "Workflow Plan",
	description:
		"项目建档：输入项目名，创建空工作档 <project>.blend 并落盘 workflow_state.json（记 project / blend / flowId）。\n" +
		"之后的构建与执行都固定读写这个工作档，不用再传路径。",
	parameters: Type.Object({
		project: Type.String({
			description: "项目名。会作为工作档文件名 <项目名>.blend，所以别带 \\ / : * ? \" < > | 这些 Windows 文件名非法字符，用短代号如 AI_Shard_Main",
		}),
	}),
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
		const env = envFor(ctx.cwd);
		const OUT = String(process.env.PI_FLOW_OUTPUT_DIR || "").trim() || workspaceOf(env);
		const project = (params.project ?? "").trim();

		if (!OUT) {
			return {
				content: [
					{
						type: "text",
						text: "ERROR: 找不到输出目录（Pi Flow 需要 PI_FLOW_OUTPUT_DIR，终端模式需要 workspace.root）",
					},
				],
				details: { ok: false },
				isError: true,
			};
		}
		if (!project) {
			return {
				content: [{ type: "text", text: "ERROR: 缺少 project(项目名)" }],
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
		fs.mkdirSync(OUT, { recursive: true });

		// 自动创建唯一工作档 <项目名>.blend（全程固定此档，AI 不再传 read/save）
		const { path: blendPath, err: blendErr } = createWorkBlend(project, env, OUT);
		if (blendErr) {
			return {
				content: [{ type: "text", text: `ERROR: ${blendErr}` }],
				details: { ok: false },
				isError: true,
			};
		}

		// 落盘 workflow_state.json（唯一工作档路径 + 项目名），后续工具靠它定位工作档
		const state = {
			project,
			blend: blendPath, // 唯一工作档：所有构建/执行都固定读写此档
			flowId: process.env.PI_FLOW_FLOW_ID ?? null,
		};
		const statePath = path.join(OUT, "workflow_state.json");
		fs.writeFileSync(statePath, JSON.stringify(state, null, 2), "utf8");

		return {
			content: [
				{
					type: "text",
					text:
						`== wf_plan ${project} ==\n` +
						`工作档已创建并锁定: ${blendPath}\n` +
						`输出目录: ${OUT}\n` +
						`workflow_state.json 落盘。`,
				},
			],
			details: { project, path: statePath, blend: blendPath },
		};
	},
});

export default function (pi: ExtensionAPI) {
	pi.registerTool(wfPlanTool);
}
