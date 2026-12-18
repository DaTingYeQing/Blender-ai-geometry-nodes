import { assertToolGateway } from "./contract.mjs";
import { createToolGateway } from "./index.mjs";

export default {
  id: "tools",

  provides: ["resolve", "catalog", "readAgentConfig", "writeAgentConfig"],

  requires: {},

  create({ context }) {
    const gateway = context.tools || createToolGateway();
    return { api: assertToolGateway(gateway) };
  },
};
