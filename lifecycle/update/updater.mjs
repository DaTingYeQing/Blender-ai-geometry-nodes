/* ===== 更新检查 =====
 * 清单里只有程序版本一个字段：远端比本地新 → 提示去下载完整安装包；
 * 相同或更旧 → 什么都不做。应用内不下载、不安装、不做组件级对账。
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

export function createUpdater({ appVersion } = {}) {
  async function check() {
    const data = await fetchManifest();
    const latest = String(data?.version || "").trim();
    if (!latest) throw new Error("更新清单缺失 version");

    const changed = appOutdated(appVersion, latest);
    return {
      status: changed ? "available" : "none",
      current: String(appVersion || ""),
      latest,
      // 前端拿到后直接打开这个页面，由用户自己下载完整安装包。
      downloadUrl: releasePageUrl(),
      manual: true,
    };
  }

  return { check };
}
