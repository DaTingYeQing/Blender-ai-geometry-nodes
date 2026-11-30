import { launchSingle, singleAgentPath } from "./index.mjs";

export default {
  id: "single",

  provides: ["launch", "path"],

  requires: {
    tools: ["resolve"],
    store: ["ApiError"],
  },

  create({ api }) {
    const launch = (options = {}) =>
      launchSingle({
        ...options,
        ApiError: api.store.ApiError,
        resolveExtensions:
          options.resolveExtensions || ((projectPath) => api.tools.resolve(projectPath)),
      });
    return {
      api: {
        launch,
        path: singleAgentPath,
      },
      routes: [
        {
          id: "single-launch",
          handler: () => launch(),
        },
      ],
    };
  },
};
