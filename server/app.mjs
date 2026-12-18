import { createAgents } from "../modules/agents/index.mjs";
import { createAgentConfig } from "../modules/agentconfig/index.mjs";
import { createArtifacts } from "../modules/artifacts/index.mjs";
import { createFlow } from "../modules/flow/index.mjs";
import { createPi } from "../modules/pi/index.mjs";
import { createRuntime } from "../modules/runtime/index.mjs";
import { createRegistry } from "./registry/index.mjs";
import { createSingle } from "./single/index.mjs";
import { createState } from "./state/index.mjs";
import * as storeModule from "./store/index.mjs";
import { assertToolGateway } from "./tools/contract.mjs";
import { createToolGateway } from "./tools/index.mjs";

/** 唯一组装点：模块之间显式传 api，状态按切片交给各自的归属模块。 */
export async function createApp({ tools: injectedTools } = {}) {
  await storeModule.loadState();

  const store = {
    ApiError: storeModule.ApiError,
    ROOT_DIR: storeModule.ROOT_DIR,
    APP_DIR: storeModule.APP_DIR,
    SHARED_DIR: storeModule.SHARED_DIR,
    isInside: storeModule.isInside,
    now: storeModule.now,
    rid: storeModule.rid,
    ensureDir: storeModule.ensureDir,
    dataDir: storeModule.dataDir,
    statePath: storeModule.statePath,
    loadState: storeModule.loadState,
    saveState: storeModule.saveState,
  };

  const tools = assertToolGateway(injectedTools || createToolGateway());

  const agents = createAgents({ store, agents: storeModule.slice("agents") });
  const flow = createFlow({ store, flows: storeModule.slice("flows") });
  const artifacts = await createArtifacts({ store, agents: agents.api });
  const agentconfig = createAgentConfig({ store, tools, agents: agents.api });
  const pi = createPi({ tools });
  const runtime = createRuntime({
    store,
    runs: storeModule.slice("runs"),
    agents: agents.api,
    artifacts: artifacts.api,
    pi: pi.api,
    tools,
  });
  const state = createState({ agents: agents.api, flow: flow.api });
  const single = createSingle({ store, tools });
  const registry = createRegistry({
    store,
    meta: storeModule.slice("meta"),
    agents: agents.api,
    flows: flow.api,
  });

  if (flow.recovered || runtime.recovered) await storeModule.saveState();

  return {
    apis: {
      agents: agents.api,
      agentconfig: agentconfig.api,
      flows: flow.api,
      artifacts: artifacts.api,
      pi: pi.api,
      runtime: runtime.api,
      registry,
      tools,
      store,
      single: single.api,
    },
    routes: [
      ...single.routes,
      ...agents.routes,
      ...agentconfig.routes,
      ...artifacts.routes,
      ...flow.routes,
      ...state.routes,
      ...pi.routes,
      ...runtime.routes,
    ],
  };
}
