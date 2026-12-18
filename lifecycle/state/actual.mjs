/* 实际状态：setup-result、两个运行时标记、地址簿。
 * 这里只读不写；写回由 setup 自己完成。 */
import fsp from "node:fs/promises";
import path from "node:path";
import { runtimePaths } from "../shared/paths.mjs";
import { sharedWorkspaceRoot } from "../../shared/workspace.mjs";

async function exists(file) {
  if (!file) return false;
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

async function readJson(file) {
  try {
    return JSON.parse((await fsp.readFile(file, "utf8")).replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

async function readText(file) {
  try {
    return (await fsp.readFile(file, "utf8")).trim();
  } catch {
    return "";
  }
}

function resolveFromConfig(configPath, value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  return path.isAbsolute(text) ? text : path.resolve(path.dirname(configPath), text);
}

/**
 * @param {object} options
 * @param {string} options.root 安装根目录
 * @param {string} [options.configPath] 地址簿路径，默认 runtimePaths(root).config
 * @param {string} [options.resultPath] setup-result 路径
 */
export async function readActual({ root, configPath, resultPath } = {}) {
  const paths = runtimePaths(root);
  const configFile = configPath || paths.config;
  const resultFile = resultPath || paths.result;

  const configData = await readJson(configFile);
  const resultData = (await readJson(resultFile)) || {};

  const markers = {
    blenderBuild: await readText(paths.blenderBuildMarker),
    covtraceVersion: await readText(paths.covtraceVersionMarker),
  };

  const python = resolveFromConfig(configFile, configData?.python?.exe);
  const blender = resolveFromConfig(configFile, configData?.blender?.exe);
  const workspace = sharedWorkspaceRoot({ configPath: configFile }) || paths.workspace;
  const piCli = String(resultData?.piCli || "").trim();
  const nodeExe = String(resultData?.nodeExe || "").trim();

  const ready =
    Boolean(python && blender && piCli) &&
    (await exists(python)) &&
    (await exists(blender)) &&
    (await exists(piCli));

  return {
    paths,
    configPath: configFile,
    resultPath: resultFile,
    configData,
    resultData,
    markers,
    python,
    blender,
    workspace,
    piCli,
    nodeExe,
    ready,
  };
}
