import { createRegistryApi } from "./index.mjs";

export default {
  id: "registry",

  provides: [
    "loadManifest",
    "loadTemplates",
    "loadDevTemplates",
    "readPreset",
    "singleProject",
    "seed",
    "seedDev",
  ],

  requires: {
    store: ["db", "saveState"],
  },

  create({ api }) {
    return { api: createRegistryApi({ store: api.store }) };
  },
};
