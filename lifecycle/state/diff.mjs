/* 唯一的差异计算。安装、修复、启动检查都走这里。
 * 更新不再由应用内下载完成：用户下载完整安装包覆盖安装，安装时同样走这套 diff。
 */

/** 新版工具标记是内容哈希（b-xxxxxxxxxxxx / c-xxxxxxxxxxxx），旧安装记录的是日期或版本号。 */
export const TOOL_ID_RE = /^[bc]-[0-9a-f]{12}$/i;

export function isToolId(value) {
  return TOOL_ID_RE.test(String(value || ""));
}

/**
 * 期望是内容哈希、已装不是哈希时：
 *   - 安装包里带着压缩包（完整离线版）→ 强制替换；
 *   - 包里没有压缩包 → 不强行替换，交给完整安装包覆盖。
 */
export function shouldReplaceTool({ expectedId, installedLabel, bundledAvailable }) {
  const expected = String(expectedId || "");
  const installed = String(installedLabel || "");
  if (!expected) return false;
  if (installed === expected) return false;
  if (isToolId(expected) && !isToolId(installed)) return Boolean(bundledAvailable);
  return true;
}

/**
 * @param {object} options
 * @param {object} options.desired readDesired 的结果
 * @param {object} options.actual readActual 的结果
 * @returns {{actions: Array<{type:string, reason:string}>, mismatches: string[]}}
 */
export function diffState({ desired, actual }) {
  const result = actual?.resultData || {};
  const markers = actual?.markers || {};
  const actions = [];
  const push = (type, reason) => actions.push({ type, reason });

  // 已装标记优先：标记文件才是真正铺进 runtime 的内容。
  const blenderLabel = markers.blenderBuild || result.blenderBuild || "";
  const covtraceLabel = markers.covtraceVersion || result.covtraceVersion || "";

  // 老清单没有分层版本字段：先跑一次幂等 setup 补齐，不重建 Blender。
  const legacy = !result.runtimeLayout && !result.blenderVersion;
  if (legacy) {
    push("legacy-repair", "setup-result 缺少分层版本");
  } else if (desired.runtimeLayout && String(result.runtimeLayout || "") !== desired.runtimeLayout) {
    push("layout-rebuild", `runtimeLayout ${result.runtimeLayout || "空"} -> ${desired.runtimeLayout}`);
  }

  if (desired.blenderVersion && String(result.blenderVersion || "") !== desired.blenderVersion) {
    push("blender-replace", `Blender 版本 ${result.blenderVersion || "空"} -> ${desired.blenderVersion}`);
  }
  if (
    shouldReplaceTool({
      expectedId: desired.blenderBuild,
      installedLabel: blenderLabel,
      bundledAvailable: desired.bundledBlender,
    })
  ) {
    push("blender-replace", `Blender 内容 ID ${blenderLabel || "空"} -> ${desired.blenderBuild}`);
  }

  if (
    shouldReplaceTool({
      expectedId: desired.covtraceVersion,
      installedLabel: covtraceLabel,
      bundledAvailable: desired.bundledCovtrace,
    })
  ) {
    push("covtrace-replace", `CovTrace 内容 ID ${covtraceLabel || "空"} -> ${desired.covtraceVersion}`);
  }

  if (desired.configVersion && String(actual?.configData?.configVersion || "") !== desired.configVersion) {
    push("config-rewrite", `configVersion ${actual?.configData?.configVersion || "空"} -> ${desired.configVersion}`);
  }

  const mismatches = [...new Set(actions.map((item) => item.type))];
  return { actions, mismatches, legacy };
}

export function needsRebuild(actions) {
  return actions.some((item) => item.type === "layout-rebuild");
}

export function needsRuntimeSetup(actions) {
  return actions.some((item) =>
    ["legacy-repair", "layout-rebuild", "blender-replace", "covtrace-replace", "config-rewrite"].includes(item.type),
  );
}

export function needsBlender(actions) {
  return actions.some((item) => item.type === "blender-replace");
}

export function needsCovtrace(actions) {
  return actions.some((item) => item.type === "covtrace-replace");
}
