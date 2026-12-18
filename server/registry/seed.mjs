import fsp from "node:fs/promises";
import { reconcileAgents } from "./agents.mjs";
import { seedPresetFlow } from "./preset.mjs";

/** 读默认预设；没有就返回 null，调用方只播种 Agent。 */
export async function readPreset(file) {
  try {
    return JSON.parse((await fsp.readFile(file, "utf8")).replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

/** 开发服务器和桌面端共用的一步：Agent 清单 + 默认流程。 */
export async function seedFromTemplates({ templates = [], preset = null, agents, flows, meta, store } = {}) {
  const reconciled = await reconcileAgents({ templates, agents, flows, meta });
  let changed = reconciled.changed;
  if (preset) {
    const seeded = await seedPresetFlow({ preset, templates, agents, flows, meta, store });
    changed = seeded || changed;
  }
  return { changed, report: reconciled.report };
}
