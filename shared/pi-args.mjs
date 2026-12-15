/**
 * pi 的启动参数只在这里拼一次。
 * RPC 模式（--mode rpc）和单人模式（无 --mode）共用，避免两套 flag 漂移。
 *
 * 团队/单人的 pi cwd 是 Agent 的产物工作区（workspace/<Agent>/），不在 Agent 目录，
 * 所以原本靠“cwd/.pi”自动发现的设置、SYSTEM.md、skills 要在这里显式传到命令行。
 */
import fs from "node:fs";
import path from "node:path";

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

/** 从 <agentDir>/.pi 读出 pi 需要的配置；文件不存在时对应项为空。 */
export function agentPiConfig(agentDir) {
  const piDir = path.join(path.resolve(String(agentDir || "")), ".pi");
  const settings = readJson(path.join(piDir, "settings.json")) || {};
  const existing = (name) => {
    const file = path.join(piDir, name);
    return fs.existsSync(file) ? file : "";
  };
  const tools = Array.isArray(settings.defaultTools)
    ? settings.defaultTools.map((item) => String(item ?? "").trim()).filter(Boolean)
    : null;
  return {
    provider: String(settings.defaultProvider || "").trim(),
    model: String(settings.defaultModel || "").trim(),
    defaultTools: tools,
    systemPrompt: existing("SYSTEM.md"),
    appendSystemPrompt: existing("APPEND_SYSTEM.md"),
    skills: existing("skills"),
  };
}

export function buildPiFlags({
  mode = "rpc",
  sessionId,
  sessionFile,
  noExtensions,
  extensions,
  agentDir,
} = {}) {
  const args = [];
  if (mode) args.push("--mode", mode);
  args.push("--approve");
  if (noExtensions) args.push("--no-extensions");
  for (const extension of extensions ?? []) args.push("--extension", String(extension));
  if (agentDir) {
    const config = agentPiConfig(agentDir);
    if (config.model) {
      if (config.provider) args.push("--provider", config.provider);
      args.push("--model", config.model);
    }
    /* 用 +name 形式：只决定内置工具，不会像纯名单那样把扩展工具过滤掉。 */
    if (config.defaultTools?.length) {
      const modifiers = config.defaultTools.map((name) =>
        name.startsWith("+") || name.startsWith("-") ? name : `+${name}`,
      );
      args.push("--tools", modifiers.join(","));
    }
    if (config.systemPrompt) args.push("--system-prompt", config.systemPrompt);
    if (config.appendSystemPrompt) args.push("--append-system-prompt", config.appendSystemPrompt);
    if (config.skills) args.push("--skill", config.skills);
  }
  if (sessionFile) args.push("--session", String(sessionFile));
  else if (sessionId) args.push("--session-id", String(sessionId));
  return args;
}
