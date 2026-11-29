/* 安装执行器：只负责调 PowerShell setup、解析步骤协议、备份 / 还原 runtime。
 * 不认识 Electron；窗口和进度条由调用方通过 onStep 消费。 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

let child = null;

const STEP_PLAN_RE = /^PIFLOW_STEPS=(.+)$/;
const STEP_STATE_RE = /^PIFLOW_STEP=(\d+)\/(\d+)\|(running|done|failed)\|(.*)$/;
const STEP_ERROR_RE = /^PIFLOW_ERROR=(.*)$/;
const ERROR_LINE_RE = /^ERROR:\s*(.*)$/;
const ANSI_RE = /\x1b\[[0-9;]*m/g;

async function exists(file) {
  if (!file) return false;
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

export function isRunning() {
  return Boolean(child);
}

export function stop() {
  if (!child) return;
  try {
    child.kill();
  } catch {
    // 已退出
  }
  child = null;
}

/** 布局变化：先把旧 runtime 挪开，setup 失败时还能还原。 */
export async function moveAsideRuntime(root) {
  const runtime = path.join(root, "runtime");
  if (!(await exists(runtime))) return "";
  const backup = `${runtime}.old-${Date.now()}`;
  await fsp.rename(runtime, backup);
  return backup;
}

export async function restoreRuntime(root, backup) {
  if (!backup) return;
  try {
    await fsp.rm(path.join(root, "runtime"), { recursive: true, force: true });
    await fsp.rename(backup, path.join(root, "runtime"));
  } catch {
    // 还原失败时保留备份目录，路径在错误日志里
  }
}

/**
 * @param {object} options
 * @param {string} options.setupScript setup-runtime.ps1 路径
 * @param {string} options.installRoot 安装根目录
 * @param {string} options.envTemplate shard/py_environment.json
 * @param {string} options.bundleDir 离线小工具目录
 * @param {string} options.blenderArchive Blender 压缩包
 * @param {string} options.covtraceArchive CovTrace 压缩包（独立参数）
 * @param {string} [options.blenderId] 目标 Blender 内容 ID
 * @param {string} [options.covtraceId] 目标 CovTrace 内容 ID
 * @param {string} options.resultPath setup-result 路径
 * @param {string} options.appVersion 程序版本
 * @param {string} options.logPath setup.log 路径
 * @param {boolean} [options.forceBlender]
 * @param {(event: object) => void} [options.onStep]
 */
export async function runSetup({
  setupScript,
  installRoot,
  envTemplate,
  bundleDir,
  blenderArchive,
  covtraceArchive,
  blenderId,
  covtraceId,
  resultPath,
  appVersion,
  logPath,
  forceBlender = false,
  onStep,
} = {}) {
  await fsp.mkdir(installRoot, { recursive: true });
  if (!(await exists(setupScript))) {
    throw new Error(`找不到安装脚本：${setupScript}`);
  }
  if (!(await exists(envTemplate))) {
    throw new Error(`找不到地址簿模板：${envTemplate}`);
  }

  const appendLog = (line) => {
    try {
      fs.appendFileSync(logPath, line + "\n", "utf8");
    } catch {
      // 日志写不进去不影响安装
    }
  };
  try {
    fs.writeFileSync(logPath, `[${new Date().toISOString()}] setup start\n`, "utf8");
  } catch {
    // 同上
  }

  let failure = "";

  await new Promise((resolve, reject) => {
    const args = [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      setupScript,
      "-InstallRoot",
      installRoot,
      "-EnvTemplate",
      envTemplate,
      "-BundleDir",
      bundleDir,
      "-BlenderArchive",
      blenderArchive,
      "-CovtraceArchive",
      covtraceArchive,
      "-ResultPath",
      resultPath,
      "-AppVersion",
      appVersion,
      ...(blenderId ? ["-BlenderId", blenderId] : []),
      ...(covtraceId ? ["-CovtraceId", covtraceId] : []),
      ...(forceBlender ? ["-ForceBlender"] : []),
      "-AutoUpgradeNode",
    ];
    const proc = spawn("powershell.exe", args, { windowsHide: true, env: { ...process.env } });
    child = proc;
    const handleLine = (line) => {
      const plan = line.match(STEP_PLAN_RE);
      if (plan) {
        onStep?.({ type: "plan", titles: plan[1].split("|").filter(Boolean) });
        return;
      }
      const state = line.match(STEP_STATE_RE);
      if (state) {
        onStep?.({
          type: "state",
          index: Number(state[1]),
          total: Number(state[2]),
          status: state[3],
          title: state[4].trim(),
        });
        return;
      }
      const marked = line.match(STEP_ERROR_RE);
      if (marked) {
        failure = marked[1].trim();
        appendLog(`ERROR: ${failure}`);
        return;
      }
      const plainError = line.replace(ANSI_RE, "").match(ERROR_LINE_RE);
      if (plainError && !failure) failure = plainError[1].trim();
      appendLog(line);
    };
    // stdout/stderr 分开缓冲，避免标记行被 chunk 边界切断。
    const createForwarder = () => {
      let buffer = "";
      const run = (chunk) => {
        buffer += String(chunk);
        const parts = buffer.split(/\r?\n/);
        buffer = parts.pop();
        for (const line of parts) {
          if (line.trim()) handleLine(line);
        }
      };
      run.flush = () => {
        if (buffer.trim()) handleLine(buffer);
        buffer = "";
      };
      return run;
    };
    const stdoutForward = createForwarder();
    const stderrForward = createForwarder();
    proc.stdout?.on("data", stdoutForward);
    proc.stderr?.on("data", stderrForward);
    proc.on("error", (error) => {
      child = null;
      reject(error);
    });
    proc.on("exit", (code) => {
      stdoutForward.flush();
      stderrForward.flush();
      child = null;
      if (code === 0) resolve();
      else {
        appendLog(`[exit ${code}]`);
        reject(new Error(failure || `安装脚本异常退出（代码 ${code}）`));
      }
    });
  });
}
