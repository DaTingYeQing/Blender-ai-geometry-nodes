import { loadManifest, validateManifest } from "./manifest.mjs";
import { loadTemplates, loadDevTemplates, singleProject } from "./templates.mjs";
import { reconcileAgents, seedAgents } from "./agents.mjs";
import { seedPresetFlow } from "./preset.mjs";
import { readPreset, seedFromTemplates } from "./seed.mjs";

export {
  loadManifest,
  validateManifest,
  loadTemplates,
  loadDevTemplates,
  singleProject,
  reconcileAgents,
  seedAgents,
  seedPresetFlow,
  readPreset,
  seedFromTemplates,
};

function assertReady({ agents, flows, meta } = {}) {
  if (!agents || typeof agents.list !== "function" || !flows || typeof flows.create !== "function" || !meta) {
    throw new Error("registry 需要 agents / flows api 与 meta 切片");
  }
}

export function createRegistry({ store, agents, flows, meta } = {}) {
  async function seed({ templates = [], preset = null, diagnostics = null } = {}) {
    assertReady({ agents, flows, meta });
    const result = await seedFromTemplates({ templates, preset, agents, flows, meta, store });
    if (result.changed) await store.saveState();
    return { ...result, diagnostics };
  }

  async function seedDev({ presetPath } = {}) {
    const loaded = await loadDevTemplates();
    const preset = presetPath ? await readPreset(presetPath) : null;
    const result = await seed({ templates: loaded.agents, preset, diagnostics: loaded.diagnostics });
    return {
      ...result,
      diagnostics: loaded.diagnostics,
      agents: loaded.agents,
      single: singleProject(loaded.agents),
    };
  }

  return {
    loadManifest,
    loadTemplates,
    loadDevTemplates,
    readPreset,
    singleProject,
    seed,
    seedDev,
  };
}
