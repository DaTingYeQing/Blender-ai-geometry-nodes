/**
 * 工作区 / 工程根的唯一解析处（Node 侧）。
 *
 * 规则：
 *   - 共享地址簿 py_environment.json：PI_ENV_JSON > PI_FLOW_HOME > <仓库>/shard，
 *     配置里的相对路径按该文件所在目录解析；
 *   - 工作区根下的每个 Agent 子目录名 = Agent 项目目录名；
 *   - TS 扩展与 Python 侧不重复解析：启动时通过 PI_WORKSPACE_ROOT 接收这里的绝对路径。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV_FILE = "py_environment.json";

function readJson(file) {
  if (!file) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

/** 共享地址簿路径：显式传入 > PI_ENV_JSON > PI_FLOW_HOME > 仓库 shard；优先存在的文件。 */
export function envConfigPath({ configPath } = {}) {
  const explicit = String(configPath || "").trim();
  if (explicit) return path.resolve(explicit);

  const candidates = [];
  const override = String(process.env.PI_ENV_JSON || "").trim();
  if (override) candidates.push(path.resolve(override));
  const home = String(process.env.PI_FLOW_HOME || "").trim();
  if (home) candidates.push(path.join(path.resolve(home), ENV_FILE));
  candidates.push(path.join(ROOT_DIR, "shard", ENV_FILE));

  return candidates.find((file) => fs.existsSync(file)) || candidates[0];
}

function readRoot(file, section) {
  const raw = String(readJson(file)?.[section]?.root || "").trim();
  if (!raw) return "";
  return path.isAbsolute(raw) ? raw : path.resolve(path.dirname(file), raw);
}

/** 工作区根；未配置返回空串。 */
export function sharedWorkspaceRoot({ configPath } = {}) {
  return readRoot(envConfigPath({ configPath }), "workspace");
}

/** 工程根；单项目的 .pi/py_environment.json 可覆盖全局配置。 */
export function workflowRoot({ configPath, localConfigPath } = {}) {
  const localFile = String(localConfigPath || "").trim();
  if (localFile) {
    const local = readRoot(localFile, "workflow");
    if (local) return local;
  }
  return readRoot(envConfigPath({ configPath }), "workflow");
}

/** Agent 目录名就是它在工作区下的子目录名；非法名字返回空串，避免拼出工作区外。 */
export function agentFolderName(agentPath) {
  const base = path.basename(path.resolve(String(agentPath || "")));
  if (!base || base === "." || base === "..") return "";
  return /[\\/:*?"<>|]/.test(base) ? "" : base;
}

/** Agent 工作区：<工作区根>/<Agent 目录名>；地址簿没配工作区时退回 Agent 自己的目录。 */
export function agentWorkspace(agentPath, options = {}) {
  const resolved = path.resolve(String(agentPath || ""));
  const root = sharedWorkspaceRoot(options);
  const name = agentFolderName(resolved);
  if (!root || !name) return resolved;
  return path.join(root, name);
}

/** Agent 存放根目录：PI_FLOW_AGENTS_ROOT 优先，否则 <数据目录>/agents。 */
export function agentRoot({ dataDir } = {}) {
  const override = String(process.env.PI_FLOW_AGENTS_ROOT || "").trim();
  if (override) return path.resolve(override);
  if (!dataDir) throw new Error("agentRoot 需要 dataDir");
  return path.join(path.resolve(String(dataDir)), "agents");
}

/** 把用户输入的名字清成可用的目录名（新建 Agent 用；结果就是工作区子目录名）。 */
export function folderName(name) {
  const base = String(name || "")
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "");
  const fallback = base || "agent";
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(fallback) ? `agent-${fallback}` : fallback;
}
