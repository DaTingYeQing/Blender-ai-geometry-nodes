import { createAgentsServer } from "./server/index.mjs";

export default {
  id: "agents",

  provides: [
    "list",
    "get",
    "rename",
    "create",
    "remove",
    "beginSession",
    "bindSession",
    "finishSession",
    "renameSession",
    "removeSession",
  ],

  requires: {
    store: ["ApiError", "db", "now", "rid", "saveState"],
  },

  create({ api }) {
    const module = createAgentsServer({ store: api.store });
    return { api: module.api, routes: module.routes };
  },
};
