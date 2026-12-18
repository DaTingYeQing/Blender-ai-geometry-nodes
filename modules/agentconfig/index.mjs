import fsp from "node:fs/promises";
import path from "node:path";
import { t } from "../../shared/messages.mjs";
import { agentRoot, folderName } from "../../shared/workspace.mjs";

function publicAgent(agent) {
  return { id: agent.id, name: agent.name, projectPath: agent.projectPath };
}

export function createAgentConfig({ store, tools, agents }) {
  const { ApiError, dataDir, ensureDir } = store;

  /** 新建目录并返回路径；重名时自动加 -2、-3。 */
  async function createUniqueDir(root, name) {
    await ensureDir(root);
    const base = folderName(name);
    for (let i = 0; i < 100; i += 1) {
      const dir = path.join(root, i === 0 ? base : `${base}-${i + 1}`);
      try {
        await fsp.mkdir(dir);
        return dir;
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
      }
    }
    throw new ApiError(400, t("无法为 Agent 分配目录：{path}", { path: root }));
  }

  function readToolsList(value) {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new ApiError(400, t("工具列表必须是数组"));
    return value;
  }

  function catalog() {
    const data = tools.catalog();
    return { tools: Object.keys(data.tools || {}), profiles: data.profiles || {} };
  }

  function get(id) {
    const agent = agents.require(id);
    try {
      const result = tools.readAgentConfig(agent.projectPath);
      return {
        agent: publicAgent(agent),
        config: { ...result.config, tools: result.selection.names },
        derived: result.derived,
      };
    } catch (error) {
      throw new ApiError(400, String(error?.message || error));
    }
  }

  async function save(id, body = {}) {
    const agent = agents.require(id);

    const name = String(body.name || "").trim();
    if (!name) throw new ApiError(400, t("Agent 名称不能为空"));
    const toolsList = readToolsList(body.tools);

    let result;
    try {
      result = await tools.writeAgentConfig(agent.projectPath, { tools: toolsList });
    } catch (error) {
      throw new ApiError(400, String(error?.message || error));
    }

    await agents.rename(id, name);
    return {
      agent: publicAgent(agent),
      config: { ...result.config, tools: result.selection.names },
    };
  }

  async function create(body = {}) {
    const name = String(body.name || "").trim();
    if (!name) throw new ApiError(400, t("Agent 名称不能为空"));
    const toolsList = readToolsList(body.tools);

    const projectPath = await createUniqueDir(agentRoot({ dataDir: dataDir() }), name);
    try {
      const result = await tools.writeAgentConfig(projectPath, { tools: toolsList });
      const agent = await agents.create({ name, projectPath });
      return {
        agent: publicAgent(agent),
        config: { ...result.config, tools: result.selection.names },
      };
    } catch (error) {
      await fsp.rm(projectPath, { recursive: true, force: true }).catch(() => {});
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, String(error?.message || error));
    }
  }

  return {
    api: { catalog, get, save, create },
    routes: [
      {
        id: "tools",
        handler: () => catalog(),
      },
      {
        id: "agent-config-create",
        handler: async ({ body }) => create(body),
      },
      {
        id: "agent-config-get",
        handler: ({ params }) => get(params[1]),
      },
      {
        id: "agent-config-save",
        handler: async ({ params, body }) => save(params[1], body),
      },
    ],
  };
}
