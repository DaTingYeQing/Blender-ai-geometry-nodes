import { createPiServer } from "./server/index.mjs";

export default {
  id: "pi",

  provides: ["start", "health"],

  requires: {
    tools: ["catalog"],
  },

  create({ api }) {
    const module = createPiServer({ tools: api.tools });
    return { api: module.api, routes: module.routes };
  },
};
