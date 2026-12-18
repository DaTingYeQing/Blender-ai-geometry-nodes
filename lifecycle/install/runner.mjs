/* 安装执行器：只负责调 PowerShell setup、解析步骤协议、备份 / 还原 runtime。
 * 不认识 Electron；窗口和进度条由调用方通过 onStep 消费。 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

let child = null;

/** 安装总时长上限：解压 2GB 运行时 + winget/npm 都在里面，留足余量。 */
const SETUP_TIMEOUT_MS = 60 * 60 * 1000;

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

/** Windows 下只 kill powershell 不会带走 winget / tar 等子进程，必须整棵树杀。 */
function killTree(pid) {
  if (!pid) return;
  try {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } catch {
    try {
      process.kill(pid);
    } catch {
      // 进程已经没了
    }
  }
}

export function stop() {
  if (!child) return;
  const pid = child.pid;
  child = null;
  killTree(pid);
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
  if (child) {
    throw new Error("安装已经在进行中，请等当前安装结束，或先停止它");
  }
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
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      failure = `安装超过 ${Math.round(SETUP_TIMEOUT_MS / 60000)} 分钟仍未结束，已终止`;
      appendLog(`ERROR: ${failure}`);
      killTree(proc.pid);
      // taskkill 后若进程仍赖着不走，兜底让调用方拿到失败，而不是无限等待。
      setTimeout(() => {
        if (child === proc) {
          child = null;
          reject(new Error(failure));
        }
      }, 15000).unref();
    }, SETUP_TIMEOUT_MS);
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
      clearTimeout(timer);
      child = null;
      reject(error);
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      stdoutForward.flush();
      stderrForward.flush();
      child = null;
      if (code === 0 && !timedOut) resolve();
      else {
        appendLog(`[exit ${code}]`);
        reject(new Error(failure || `安装脚本异常退出（代码 ${code}）`));
      }
    });
  });
}
