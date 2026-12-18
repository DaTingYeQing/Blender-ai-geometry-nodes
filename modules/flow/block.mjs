import { createFlowServer } from "./server/index.mjs";

export default {
  id: "flow",

  provides: ["list", "get", "create", "save", "remove", "prune"],

  requires: {
    store: ["ApiError", "db", "now", "rid", "saveState"],
  },

  create({ api }) {
    const module = createFlowServer({ store: api.store });
    return { api: module.api, routes: module.routes, meta: { recovered: module.recovered } };
  },
};
