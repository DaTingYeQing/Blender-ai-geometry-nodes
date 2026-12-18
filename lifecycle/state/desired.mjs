/* 期望状态：安装包自带的运行时路径 + versions.json 里的内容标记。
 * 只用来告诉 setup"这一版包里是什么"，不再做多版本对账。 */
import fsp from "node:fs/promises";
import path from "node:path";

const BLENDER_ARCHIVE = "blender-4.5.0-trace-win64.zip";
const COVTRACE_ARCHIVE = "covtrace-toolchain.zip";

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
 * @param {string} [options.bundledDir] Blender / CovTrace 压缩包所在目录
 */
export async function readDesired({ resourcesDir, bundledDir } = {}) {
  const shard = path.join(resourcesDir, "shard");
  const versions = (await readJson(path.join(shard, "versions.json"))) || {};
  const archiveDir = bundledDir || path.join(resourcesDir, "resources", "blender");

  return {
    envTemplate: path.join(shard, "py_environment.json"),
    blenderArchive: path.join(archiveDir, BLENDER_ARCHIVE),
    covtraceArchive: path.join(archiveDir, COVTRACE_ARCHIVE),
    blenderBuild: String(versions.blenderBuild || "").trim(),
    covtraceVersion: String(versions.covtraceVersion || "").trim(),
  };
}
