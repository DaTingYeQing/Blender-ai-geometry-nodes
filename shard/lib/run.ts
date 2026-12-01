/**
 * 统一的 Python 子进程启动器。
 *
 * 所有扩展都通过它起 python，配置（编码 / 地址簿 env / 超时）只在这里写一次。
 * 返回值和 spawnSync 一致，stdout / stderr 未 trim，交给调用方按需处理。
 */

import { spawnSync } from "node:child_process";
import { pyEnv, pythonOf } from "./env.ts";

export function runPython(
	env: any,
	args: string[],
	opts: { cwd?: string; timeout?: number } = {},
) {
	return spawnSync(pythonOf(env), args, {
		encoding: "utf8",
		cwd: opts.cwd,
		timeout: opts.timeout ?? 150_000,
		env: pyEnv(env),
	});
}
