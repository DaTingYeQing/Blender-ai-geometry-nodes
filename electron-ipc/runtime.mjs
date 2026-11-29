/* ===== Electron 运行时适配器 =====
 * 生命周期判断（期望 / 实际 / 差异 / 动作）全部交给 lifecycle；
 * 这里只保留 Electron 宿主相关的事：定位资源、注入环境变量、播种 agents。 */
import { app } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { t } from "../shared/messages.mjs";
import { mergeSeedTree } from "./seed.mjs";
import { createLifecycle, runtimePaths as rootPaths } from "../lifecycle/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IS_PACKAGED = __dirname.includes("app.asar");

export const RESOURCES_DIR = IS_PACKAGED ? process.resourcesPath : path.resolve(__dirname, "..");
export const SHARD_DIR = path.join(RESOURCES_DIR, "shard");
export const AGENTS_TEMPLATE_DIR = path.join(RESOURCES_DIR, "agents");
const AGENTS_JSON = path.join(SHARD_DIR, "agents.json");
const BUNDLED_BLENDER_ZIP = path.join(
  IS_PACKAGED ? path.join(process.resourcesPath, "blender") : path.join(RESOURCES_DIR, "resources", "blender"),
  "blender-4.5.0-trace-win64.zip",
);
const BUNDLE_DIR = IS_PACKAGED
  ? path.join(process.resourcesPath, "bundles")
  : path.join(RESOURCES_DIR, "resources", "bundles");

let lifeInstance = null;

export function installRoot() {
  const override = String(process.env.PI_FLOW_RUNTIME_ROOT || "").trim();
  if (override) return path.resolve(override);
  return IS_PACKAGED ? app.getPath("userData") : path.join(RESOURCES_DIR, "data");
}

export function agentsDir() {
  return path.join(installRoot(), "agents");
}

export function runtimePaths() {
  return rootPaths(installRoot());
}

function lifecycle() {
  if (!lifeInstance) {
    const root = installRoot();
    const paths = rootPaths(root);
    lifeInstance = createLifecycle({
      installRoot: root,
      appVersion: app.getVersion(),
      resourcesDir: RESOURCES_DIR,
      bundledDir: path.dirname(BUNDLED_BLENDER_ZIP),
      bundleDir: BUNDLE_DIR,
      setupResultPath: paths.result,
      configPath: paths.config,
      logPath: paths.log,
    });
  }
  return lifeInstance;
}

async function exists(file) {
  if (!file) return false;
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

export async function inspectRuntime() {
  const info = await lifecycle().inspect();
  // 兼容旧调用方：config / result 是路径，不是内容。
  return { ...info, config: info.configPath, result: info.resultPath };
}

/** 启动时判断运行时差什么；返回动作类型列表，空数组表示可以直接复用。 */
export async function runtimeVersionMismatches() {
  const { mismatches } = await lifecycle().plan();
  return mismatches;
}

export async function applyRuntimeEnv(info) {
  process.env.PI_ENV_JSON = info.configPath;
  process.env.PI_FLOW_HOME = SHARD_DIR;
  // 新建 Agent 的默认落点；开发模式同样指向数据目录，避免写进仓库模板。
  process.env.PI_FLOW_AGENTS_ROOT = agentsDir();
  if (info.piCli) process.env.PI_BIN = info.piCli;
  if (info.nodeExe) process.env.PI_NODE = info.nodeExe;
  // pi 的 bash 工具按 PATH 找 bash；内置 Git 解压在 runtime 下时需要显式加入。
  const gitBash = String(info.resultData?.gitBash || "").trim();
  if (gitBash) {
    const gitBin = path.dirname(gitBash);
    const currentPath = String(process.env.PATH || "");
    const alreadyIncluded = currentPath
      .split(path.delimiter)
      .some((item) => item.toLowerCase() === gitBin.toLowerCase());
    if (!alreadyIncluded) {
      process.env.PATH = currentPath ? `${gitBin}${path.delimiter}${currentPath}` : gitBin;
    }
  }
  if (info.workspace) {
    process.env.PI_FLOW_WORKSPACE = info.workspace;
    await fsp.mkdir(info.workspace, { recursive: true });
  }
}

/** 哪些相对路径由播种层管理；生成的配置和运行时产物不碰。 */
function shouldCopyRel(rel, targetRoot) {
  if (!rel) return true;
  if (rel.includes("/.pi/flow")) return false;
  if (
    rel.endsWith("/.pi/settings.json") ||
    rel.endsWith("/.pi/pi-flow.json") ||
    rel.endsWith("/.pi/py_environment.json")
  ) {
    return false;
  }
  // agent.json 只有在该项目还没有 settings 时才播种：
  // 新装用户拿到包里的默认配置；老用户交给 sync 从现有 settings 反推，避免覆盖手工调整。
  if (rel.endsWith("/.pi/agent.json")) {
    const project = rel.slice(0, -"/.pi/agent.json".length);
    return !fs.existsSync(path.join(targetRoot, project, ".pi", "settings.json"));
  }
  const parts = rel.split("/");
  if (parts.includes("extensions.legacy") || parts.includes("__pycache__")) return false;
  if (rel.endsWith(".pyc")) return false;
  return true;
}

async function runAgentSync(dir) {
  const script = path.join(SHARD_DIR, "sync.mjs");
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, "sync"], {
      cwd: SHARD_DIR,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", PI_FLOW_AGENTS_DIR: dir },
      windowsHide: true,
    });
    let stderr = "";
    child.stdout?.resume();
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else {
        const tail = stderr.trim().split(/\r?\n/).slice(-3).join(" ");
        reject(
          new Error(
            t("同步 agent 配置失败（退出码 {code}）{tail}", {
              code,
              tail: tail ? `: ${tail}` : "",
            }),
          ),
        );
      }
    });
  });
}

/** 把播种结果写回 agents/.pi-flow-seed.json；先写临时文件再改名，避免半份清单。 */
async function writeSeedMarker(dir, marker) {
  const target = path.join(dir, ".pi-flow-seed.json");
  const tmp = `${target}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(marker, null, 2) + "\n", "utf8");
  await fsp.rename(tmp, target);
}

export async function ensureAgents() {
  // 开发模式直接用仓库里的 agents/，不复制、不同步
  if (!IS_PACKAGED) {
    return { dir: AGENTS_TEMPLATE_DIR, manifestPath: AGENTS_JSON, packaged: false };
  }
  const dir = agentsDir();
  if (!(await exists(AGENTS_TEMPLATE_DIR))) {
    throw new Error(t("找不到 agent 模板：{path}", { path: AGENTS_TEMPLATE_DIR }));
  }
  const previous = (await readJson(path.join(dir, ".pi-flow-seed.json"))) || {};
  const { marker, stats } = await mergeSeedTree({
    templateRoot: AGENTS_TEMPLATE_DIR,
    targetRoot: dir,
    previous,
    filter: (rel) => shouldCopyRel(rel, dir),
  });
  await runAgentSync(dir);
  await writeSeedMarker(dir, marker);
  return { dir, manifestPath: AGENTS_JSON, packaged: true, seedStats: stats };
}

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, "utf8"));
  } catch {
    return null;
  }
}

export async function ensureRuntime({ onStep, force = false } = {}) {
  const allowSetup = IS_PACKAGED || process.env.PI_FLOW_SETUP === "1" || force;
  const info = await lifecycle().ensure({ onStep, force, allowSetup });
  if (info.skipped && !info.ready) {
    process.env.PI_FLOW_HOME = SHARD_DIR;
    return info;
  }
  await applyRuntimeEnv(info);
  return info;
}

export function stopSetup() {
  lifeInstance?.stop();
}

export function isSetupRunning() {
  return lifeInstance?.isRunning() ?? false;
}
