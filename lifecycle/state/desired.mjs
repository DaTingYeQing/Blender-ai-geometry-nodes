/* 期望状态：本版携带的 shard/versions.json + 安装包里的运行时压缩包。
 * 程序版本由调用方传入（Electron 的 app.getVersion()），这里不读 Electron。 */
import fsp from "node:fs/promises";
import path from "node:path";
import { normalizeVersion } from "../shared/versions.mjs";

const BLENDER_ARCHIVE = "blender-4.5.0-trace-win64.zip";
const COVTRACE_ARCHIVE = "covtrace-toolchain.zip";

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

/**
 * @param {object} options
 * @param {string} options.resourcesDir 资源根（打包时是 resourcesPath，开发时是仓库根）
 * @param {string} options.appVersion 当前程序版本
 * @param {string} [options.bundledDir] Blender / CovTrace 压缩包所在目录
 * @param {string} [options.blenderArchive] 指定 Blender 压缩包（通常用安装包自带的）
 */
export async function readDesired({
  resourcesDir,
  appVersion,
  bundledDir,
  blenderArchive,
} = {}) {
  const shard = path.join(resourcesDir, "shard");
  const versions = (await readJson(path.join(shard, "versions.json"))) || {};

  const archiveDir = bundledDir || path.join(resourcesDir, "resources", "blender");
  const blenderZip = blenderArchive || path.join(archiveDir, BLENDER_ARCHIVE);
  const covtraceZip = path.join(archiveDir, COVTRACE_ARCHIVE);
  const match = /blender-([\d.]+)/.exec(path.basename(blenderZip));

  return {
    appVersion: String(appVersion || ""),
    runtimeLayout: String(versions.runtimeLayout || ""),
    blenderBuild: String(versions.blenderBuild || ""),
    covtraceVersion: String(versions.covtraceVersion || ""),
    configVersion: String(versions.configVersion || ""),
    blenderVersion: match ? normalizeVersion(match[1]) : "",
    blenderArchive: blenderZip,
    covtraceArchive: covtraceZip,
    bundledBlender: await exists(blenderZip),
    bundledCovtrace: await exists(covtraceZip),
    envTemplate: path.join(shard, "py_environment.json"),
    versionsPath: path.join(shard, "versions.json"),
  };
}
