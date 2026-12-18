/**
 * 读后端的工作档状态（workflow_state.json）—— 前端唯一入口。
 *
 * 查找规则只在后端一份（blender_channel.find_state_file），这里不复制，
 * 而是调 state_cli.py 拿结果。谁要用当前组 / 工作档，调 readState / currentGroup 即可。
 */

import * as path from "node:path";
import { pythonOf, workspaceOf, SKILLS } from "./env.ts";
import { runPython } from "./run.ts";

const STATE_CLI = path.join(SKILLS, "execution", "state_cli.py");

export type WorkState = {
	state_path: string;
	project?: string;
	blend?: string;
	flowId?: string | null;
	group?: string;
	object?: string;
	[key: string]: unknown;
};

export type StateResult = { state?: WorkState; err?: string };

/** 读 workflow_state.json；没有建档或读不了时返回 err（不抛异常）。 */
export function readState(env: any, cwd?: string): StateResult {
	const args = [STATE_CLI];
	if (cwd) args.push(`--cwd=${cwd}`);
	const res = runPython(env, args, { cwd: workspaceOf(env), timeout: 30_000 });
	const stdout = (res.stdout ?? "").trim();
	const stderr = (res.stderr ?? "").trim();
	if (res.error) {
		return { err: `python 启动失败：${String(res.error)}\n（用的 python：${pythonOf(env)}）` };
	}
	if (res.status !== 0) {
		return { err: stderr || "读取 workflow_state.json 失败" };
	}
	try {
		return { state: JSON.parse(stdout) as WorkState };
	} catch {
		return { err: `state_cli.py 输出不是 JSON：${stdout || "(空)"}` };
	}
}

/** 取当前组；没有建档或没记 group 时返回 err。 */
export function currentGroup(env: any, cwd?: string): { group?: string; err?: string } {
	const r = readState(env, cwd);
	if (r.err) return { err: r.err };
	const group = String(r.state?.group ?? "").trim();
	if (!group) {
		return { err: "workflow_state.json 里没有 group。先 wf_plan project=<名> group=<组名> 建档，或直接传 group。" };
	}
	return { group };
}

/** 取当前工作档路径；没有建档或没记 blend 时返回 err。 */
export function currentBlend(env: any, cwd?: string): { blend?: string; err?: string } {
	const r = readState(env, cwd);
	if (r.err) return { err: r.err };
	const blend = String(r.state?.blend ?? "").trim();
	if (!blend) {
		return { err: "workflow_state.json 里没有 blend。先 wf_plan 建档，或直接传 blend_path。" };
	}
	return { blend };
}

/** 取当前物体名；没有建档或没记 object 时返回 err。 */
export function currentObject(env: any, cwd?: string): { object?: string; err?: string } {
	const r = readState(env, cwd);
	if (r.err) return { err: r.err };
	const object = String(r.state?.object ?? "").trim();
	if (!object) {
		return { err: "workflow_state.json 里没有 object。先 wf_plan project=<名> object_name=<物体名> code=<创建代码>，或直接传 object_name。" };
	}
	return { object };
}
