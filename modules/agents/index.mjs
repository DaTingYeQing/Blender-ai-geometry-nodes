import fsp from "node:fs/promises";
import path from "node:path";
import { t } from "../../shared/messages.mjs";
import { agentWorkspace } from "../../shared/workspace.mjs";
import { migrateSessionFile, readSessionTranscript } from "./session.mjs";

export function createAgents({ store, agents }) {
  const { ApiError, now, rid, saveState } = store;

  function list() {
    return agents;
  }

  function get(id) {
    return agents.find((agent) => agent.id === id) || null;
  }

  function requireAgent(id) {
    const agent = get(id);
    if (!agent) throw new ApiError(404, t("Agent 不存在"));
    return agent;
  }

  function makeAgent({ name, projectPath, templateKey, templateName }) {
    const agent = {
      id: rid("agent"),
      name,
      projectPath,
      createdAt: now(),
      sessions: [],
    };
    if (templateKey !== undefined) agent.templateKey = templateKey;
    if (templateName !== undefined) agent.templateName = templateName;
    return agent;
  }

  async function rename(id, name) {
    const agent = requireAgent(id);
    const next = String(name ?? "").trim();
    if (!next) throw new ApiError(400, t("Agent 名称不能为空"));
    agent.name = next;
    await saveState();
    return agent;
  }

  function normalizePath(input) {
    const raw = String(input || "").trim();
    if (!raw) throw new ApiError(400, t("项目路径不能为空"));
    if (!path.isAbsolute(raw)) {
      throw new ApiError(400, t("项目路径必须是绝对路径，例如 C:\\Users\\你\\Desktop\\项目"));
    }
    return path.resolve(raw);
  }

  async function assertDirectory(target) {
    let stat;
    try {
      stat = await fsp.stat(target);
    } catch {
      throw new ApiError(400, t("项目路径不存在：{path}", { path: target }));
    }
    if (!stat.isDirectory()) throw new ApiError(400, t("项目路径不是目录：{path}", { path: target }));
  }

  async function create(body) {
    const name = String(body.name || "").trim();
    if (!name) throw new ApiError(400, t("Agent 名称不能为空"));

    const projectPath = normalizePath(body.projectPath);
    await assertDirectory(projectPath);

    const agent = makeAgent({ name, projectPath });
    agents.push(agent);
    await saveState();
    return agent;
  }

  async function addFromTemplate({ templateKey, templateName, name, projectPath }) {
    const agent = makeAgent({ name, projectPath, templateKey, templateName });
    agents.push(agent);
    await saveState();
    return agent;
  }

  async function updateFromTemplate(id, patch = {}) {
    const agent = requireAgent(id);
    let changed = false;
    for (const key of ["projectPath", "name", "templateKey", "templateName"]) {
      if (patch[key] !== undefined && patch[key] !== agent[key]) {
        agent[key] = patch[key];
        changed = true;
      }
    }
    if (changed) await saveState();
    return agent;
  }

  async function beginSession(agentId, node) {
    const agent = requireAgent(agentId);
    agent.sessions ||= [];

    /* 线程 id（呼叫链共用）：同一线程在这个 Agent 这边固定一段会话。
     * 旧会话没有 threadId 字段：把会话 id 当线程 id 兼容匹配。 */
    const threadId = typeof node?.threadId === "string" ? node.threadId.trim() : "";
    let session = null;
    if (threadId) {
      session = agent.sessions.find((item) => item.threadId === threadId)
        || agent.sessions.find((item) => item.id === threadId)
        || null;
    } else if (node.sessionMode === "reuse" && node.sessionId) {
      session = agent.sessions.find((item) => item.id === node.sessionId) || null;
    }

    let reused = false;
    if (session) {
      if (threadId && !session.threadId) session.threadId = threadId;
      session.lastUsedAt = now();
      reused = Boolean(session.piSessionId);
      /* pi 用会话文件里记录的 cwd 当运行目录：旧会话要挪到 workspace/<Agent> 下再复用。 */
      if (reused && session.piSessionFile) {
        const moved = await migrateSessionFile(session.piSessionFile, agentWorkspace(agent.projectPath));
        if (moved && moved !== session.piSessionFile) session.piSessionFile = moved;
      }
    } else {
      const id = rid("sess");
      session = {
        id,
        threadId: threadId || id,
        piSessionId: null,
        piSessionFile: null,
        title: `${node.title || agent.name} · ${new Date().toLocaleString("zh-CN")}`,
        messageCount: 0,
        artifactCount: 0,
        createdAt: now(),
        lastUsedAt: now(),
      };
      agent.sessions.unshift(session);
    }
    await saveState();

    return {
      agent: { id: agent.id, name: agent.name, projectPath: agent.projectPath },
      internalId: session.id,
      piSessionId: session.piSessionId,
      piSessionFile: session.piSessionFile || null,
      threadId: session.threadId || session.id,
      reused,
    };
  }

  async function bindSession(agentId, internalId, piSessionId, piSessionFile) {
    const session = get(agentId)?.sessions?.find((item) => item.id === internalId);
    if (!session) return;
    if (piSessionId) session.piSessionId = piSessionId;
    if (piSessionFile) session.piSessionFile = piSessionFile;
    await saveState();
  }

  async function finishSession(agentId, internalId, artifactCount) {
    const session = get(agentId)?.sessions?.find((item) => item.id === internalId);
    if (!session) return;
    session.messageCount += 1;
    session.artifactCount += artifactCount;
    session.lastUsedAt = now();
    await saveState();
  }

  async function remove(id) {
    const agent = requireAgent(id);
    const index = agents.findIndex((item) => item.id === id);
    if (index !== -1) agents.splice(index, 1);
    await saveState();
    return agent;
  }

  /* 会话只是 Agent 名下的一条记录，改名 / 删除都只动这条记录，
   * 不碰 pi 自己写的会话文件。
   * 路径里的会话 id 同时认内部 id 和 pi 的会话 id，三个入口共用这套解析。 */
  function matchSession(item, sessionId) {
    return item.id === sessionId || (item.piSessionId && item.piSessionId === sessionId);
  }

  function findSession(agentId, sessionId) {
    const agent = requireAgent(agentId);
    const session = (agent.sessions || []).find((item) => matchSession(item, sessionId));
    if (!session) throw new ApiError(404, t("会话不存在"));
    return session;
  }

  async function renameSession(agentId, sessionId, title) {
    const session = findSession(agentId, sessionId);
    const next = String(title ?? "").trim();
    if (!next) throw new ApiError(400, t("会话名称不能为空"));
    session.title = next;
    await saveState();
    return session;
  }

  async function removeSession(agentId, sessionId) {
    const agent = requireAgent(agentId);
    const before = (agent.sessions || []).length;
    agent.sessions = (agent.sessions || []).filter((item) => !matchSession(item, sessionId));
    if (agent.sessions.length === before) throw new ApiError(404, t("会话不存在"));
    await saveState();
    return { ok: true };
  }

  const api = {
    list,
    get,
    require: requireAgent,
    rename,
    create,
    addFromTemplate,
    updateFromTemplate,
    remove,
    beginSession,
    bindSession,
    finishSession,
    renameSession,
    removeSession,
  };

  return {
    api,
    routes: [
      {
        id: "agents",
        handler: () => ({ agents: list() }),
      },
      {
        id: "agent-session",
        handler: async ({ params }) => {
          const agent = requireAgent(params[1]);
          const id = params[2];
          const session = (agent.sessions || []).find((item) => matchSession(item, id));
          // 没有登记记录时仍按传入的 id 尝试读盘（pi 的会话文件可能还在）。
          const piSessionId = session?.piSessionId || id;
          return readSessionTranscript(
            agentWorkspace(agent.projectPath),
            piSessionId,
            session?.piSessionFile,
          );
        },
      },
      {
        id: "session-rename",
        handler: async ({ params, body }) => {
          const session = await renameSession(params[1], params[2], body?.title);
          return { session };
        },
      },
      {
        id: "session-delete",
        handler: ({ params }) => removeSession(params[1], params[2]),
      },
      {
        id: "agent-delete",
        handler: async ({ params }) => {
          await remove(params[1]);
          return { ok: true };
        },
      },
    ],
  };
}
