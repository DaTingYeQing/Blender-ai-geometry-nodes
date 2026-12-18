import { createArtifactsServer } from "./server/index.mjs";

export default {
  id: "artifacts",

  provides: ["listFiles", "moveInputs", "read"],

  requires: {
    store: ["ApiError", "ensureDir", "isInside"],
    agents: ["list"],
  },

  async create({ api }) {
    const module = await createArtifactsServer({ store: api.store, agents: api.agents });
    return { api: module.api, routes: module.routes };
  },
};
