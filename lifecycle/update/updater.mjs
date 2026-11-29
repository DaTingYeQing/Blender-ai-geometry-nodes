/* ===== 更新检查 =====
 * 只做一件事：拉远端清单、和本地版本比较，告诉界面"有没有新版本"。
 * 不做下载、不写 pending、不启动安装器：更新方式是全量下载安装包覆盖安装。
 */
import fsp from "node:fs/promises";
import path from "node:path";
import { compareVersions } from "../shared/versions.mjs";

const REPO = "DaTingYeQing/Blender-ai-geometry-nodes";
const GH_MIRRORS = ["https://ghfast.top/", "https://gh-proxy.com/", "https://ghproxy.net/"];
const MANIFEST_TIMEOUT_MS = 15000;

export function releasePageUrl() {
  return `https://github.com/${REPO}/releases/latest`;
}

export function manifestUrls() {
  const override = String(process.env.PI_FLOW_UPDATE_URL || "").trim();
  if (override) {
    return override.split(/[,\s]+/).map((item) => item.trim()).filter(Boolean);
  }
  const direct = `https://github.com/${REPO}/releases/latest/download/update.json`;
  return [...GH_MIRRORS.map((prefix) => `${prefix}${direct}`), direct];
}

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, "utf8"));
  } catch {
    return null;
  }
}

async function fetchManifest() {
  const errors = [];
  for (const url of manifestUrls()) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), MANIFEST_TIMEOUT_MS);
    try {
      if (url.startsWith("file://") || path.isAbsolute(url)) {
        const file = url.startsWith("file://") ? new URL(url) : url;
        const text = await fsp.readFile(file, "utf8");
        return JSON.parse(text.replace(/^\uFEFF/, ""));
      }
      const response = await fetch(url, {
        signal: controller.signal,
        redirect: "follow",
        headers: { "cache-control": "no-cache" },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!data || typeof data !== "object") throw new Error("清单不是 JSON 对象");
      return data;
    } catch (error) {
      errors.push(`${url} -> ${error.message}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`拉取更新清单失败：\n${errors.join("\n")}`);
}

/** 只有远端版本比本地新才算更新；旧清单不触发降级。 */
function appOutdated(current, latest) {
  const remote = String(latest || "");
  if (!remote) return false;
  return compareVersions(remote, current) > 0;
}

function runtimeEntry(key, manifest, result) {
  const item = manifest?.runtime?.[key];
  if (!item) return null;
  const labelKey = key === "blender" ? "blenderBuild" : "covtraceVersion";
  const installedLabel = String(result?.[labelKey] || "");
  const changed = !installedLabel || installedLabel !== String(item.version || "");
  return {
    id: key,
    changed,
    bytes: Number(item.size) || 0,
    current: installedLabel,
    latest: String(item.version || item.id || ""),
    item,
  };
}

function buildPlan(manifest, result) {
  const app = manifest?.app;
  const changedApp = Boolean(app && appOutdated(manifest.__appVersion, app.version));
  const runtime = ["blender", "covtrace"]
    .map((key) => runtimeEntry(key, manifest, result))
    .filter(Boolean);

  const components = [];
  if (app) {
    components.push({
      id: "app",
      changed: changedApp,
      bytes: Number(app.installer?.size) || 0,
      current: String(manifest.__appVersion || ""),
      latest: String(app.version || ""),
    });
  }
  for (const entry of runtime) {
    components.push({
      id: entry.id,
      changed: entry.changed,
      bytes: entry.bytes,
      current: entry.current,
      latest: entry.latest,
    });
  }
  const totalBytes = components
    .filter((item) => item.changed)
    .reduce((sum, item) => sum + item.bytes, 0);
  return { app, changedApp, runtime, components, totalBytes };
}

export function createUpdater({ appVersion, setupResultPath } = {}) {
  async function check() {
    const data = await fetchManifest();
    const result = (await readJson(setupResultPath)) || {};
    const plan = buildPlan({ ...data, __appVersion: appVersion }, result);
    const changed = plan.components.some((item) => item.changed);
    return {
      status: changed ? "available" : "none",
      current: String(appVersion || ""),
      latest: String(data.app?.version || ""),
      components: plan.components,
      totalBytes: plan.totalBytes,
      // 前端拿到后直接打开这个页面，由用户自己下载完整安装包。
      downloadUrl: releasePageUrl(),
      manual: true,
    };
  }

  return { check, releaseUrl: releasePageUrl() };
}
