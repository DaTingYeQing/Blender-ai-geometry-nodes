/* 生命周期门面：对外只暴露 createLifecycle，内部再拆 state / update / install。
 * 更新是全量覆盖安装：应用只负责"检查到新版本 → 告诉界面去下载"，不下载、不写 pending。 */
import fsp from "node:fs/promises";
import path from "node:path";
import { runtimePaths } from "./shared/paths.mjs";
import { readActual } from "./state/actual.mjs";
import { readDesired } from "./state/desired.mjs";
import {
  diffState,
  needsBlender as diffNeedsBlender,
  needsCovtrace as diffNeedsCovtrace,
  needsRebuild,
} from "./state/diff.mjs";
import { createUpdater } from "./update/updater.mjs";
import {
  isRunning as setupRunning,
  moveAsideRuntime,
  restoreRuntime,
  runSetup,
  stop as stopSetup,
} from "./install/runner.mjs";

async function exists(file) {
  if (!file) return false;
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {object} options
 * @param {string} options.installRoot 安装根目录（%APPDATA%/Pi Flow 或 data/）
 * @param {string} options.appVersion 当前程序版本
 * @param {string} options.resourcesDir 资源根（打包时 resourcesPath，开发时仓库根）
 * @param {string} [options.bundledDir] Blender / CovTrace 压缩包目录
 * @param {string} [options.bundleDir] 离线小工具目录
 * @param {string} [options.setupScript] setup-runtime.ps1 路径
 * @param {string} [options.uninstallScript] uninstall-runtime.ps1 路径
 * @param {string} [options.setupResultPath] setup-result.json 路径
 * @param {string} [options.configPath] 地址簿路径
 * @param {string} [options.logPath] setup.log 路径
 */
export function createLifecycle({
  installRoot,
  appVersion,
  resourcesDir,
  bundledDir,
  bundleDir,
  setupScript,
  uninstallScript,
  setupResultPath,
  configPath,
  logPath,
} = {}) {
  if (!installRoot) throw new Error("createLifecycle: 需要 installRoot");
  if (!resourcesDir) throw new Error("createLifecycle: 需要 resourcesDir");

  const paths = runtimePaths(installRoot);
  const installDir = path.join(resourcesDir, "lifecycle", "install");
  const uninstallDir = path.join(resourcesDir, "lifecycle", "uninstall");
  const resolved = {
    setupScript: setupScript || path.join(installDir, "setup-runtime.ps1"),
    uninstallScript: uninstallScript || path.join(uninstallDir, "uninstall-runtime.ps1"),
    setupResultPath: setupResultPath || paths.result,
    configPath: configPath || paths.config,
    logPath: logPath || paths.log,
    bundledDir: bundledDir || path.join(resourcesDir, "resources", "blender"),
    bundleDir: bundleDir || path.join(resourcesDir, "resources", "bundles"),
  };

  const updater = createUpdater({
    appVersion,
    setupResultPath: resolved.setupResultPath,
  });

  async function inspect() {
    return readActual({
      root: installRoot,
      configPath: resolved.configPath,
      resultPath: resolved.setupResultPath,
    });
  }

  /** 把当前版本携带的卸载脚本覆盖到数据目录；失败不影响启动，下次再试。 */
  async function refreshCleanupScript() {
    try {
      await fsp.mkdir(installRoot, { recursive: true });
      await fsp.copyFile(resolved.uninstallScript, path.join(installRoot, "uninstall-runtime.ps1"));
    } catch {
      // 数据目录不可写或脚本缺失时保持旧副本。
    }
  }

  /**
   * 启动时用：检查实际状态 → 需要时调 setup。
   * allowSetup=false 时只返回状态，不执行安装（开发模式未开 PI_FLOW_SETUP）。
   */
  async function ensure({ onStep, force = false, allowSetup = true } = {}) {
    await refreshCleanupScript();

    let actual = await inspect();
    const desired = await readDesired({
      resourcesDir,
      appVersion,
      bundledDir: resolved.bundledDir,
    });

    let { actions } = diffState({ desired, actual });

    if (actual.ready && !force && actions.length === 0) {
      return { ...actual, actions, ranSetup: false, skipped: false };
    }

    if (!allowSetup) {
      return { ...actual, actions, ranSetup: false, skipped: true };
    }

    // 只有布局变化才重建整个 runtime；换包、补配置都跑幂等 setup。
    const rebuild = needsRebuild(actions);
    const blenderExe = path.join(paths.blenderSrc, "blender", "blender.exe");
    const covtraceCov = path.join(paths.blenderSrc, "llvm-mini", "bin", "llvm-cov.exe");
    const needBlender = !(await exists(blenderExe)) || diffNeedsBlender(actions);
    const needCovtrace = !(await exists(covtraceCov)) || diffNeedsCovtrace(actions);

    // 不再应用内下载：缺压缩包时直接报错，提示用户换完整安装包。
    if (needBlender && !(await exists(desired.blenderArchive))) {
      throw new Error(`缺少 Blender 运行时包：${desired.blenderArchive}\n请下载完整安装包覆盖安装。`);
    }
    if (needCovtrace && !(await exists(desired.covtraceArchive))) {
      throw new Error(`缺少 CovTrace 运行时包：${desired.covtraceArchive}\n请下载完整安装包覆盖安装。`);
    }

    const forceBlender = !rebuild && diffNeedsBlender(actions);

    const backup = rebuild ? await moveAsideRuntime(installRoot) : "";
    try {
      await runSetup({
        setupScript: resolved.setupScript,
        installRoot,
        envTemplate: desired.envTemplate,
        bundleDir: resolved.bundleDir,
        blenderArchive: desired.blenderArchive,
        covtraceArchive: desired.covtraceArchive,
        blenderId: desired.blenderBuild,
        covtraceId: desired.covtraceVersion,
        resultPath: resolved.setupResultPath,
        appVersion,
        logPath: resolved.logPath,
        forceBlender,
        onStep,
      });
    } catch (error) {
      await restoreRuntime(installRoot, backup);
      throw error;
    }
    if (backup) {
      void fsp.rm(backup, { recursive: true, force: true }).catch(() => {});
    }

    actual = await inspect();
    if (!actual.ready) {
      throw new Error("安装完成，但运行时文件仍不完整");
    }
    return { ...actual, actions, ranSetup: true, skipped: false };
  }

  return {
    /** 只比版本，不下载；结果里带下载页地址，界面提示用户自行下载。 */
    check: () => updater.check(),
    releaseUrl: () => updater.releaseUrl(),
    ensure,
    inspect,
    /** 只算差异，不动文件；启动检查与手动检查共用。 */
    async plan() {
      const actual = await inspect();
      const desired = await readDesired({
        resourcesDir,
        appVersion,
        bundledDir: resolved.bundledDir,
      });
      const { actions, mismatches } = diffState({ desired, actual });
      return { actual, desired, actions, mismatches };
    },
    stop: stopSetup,
    isRunning: setupRunning,
  };
}
