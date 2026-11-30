import * as store from "./index.mjs";

export default {
  id: "store",

  provides: [
    "ApiError",
    "APP_DIR",
    "SHARED_DIR",
    "ROOT_DIR",
    "db",
    "now",
    "rid",
    "ensureDir",
    "isInside",
    "dataDir",
    "statePath",
    "loadState",
    "saveState",
  ],

  requires: {},

  async create() {
    await store.loadState();
    return { api: { ...store } };
  },
};
