import { t } from "../../shared/messages.mjs";

/** 流程节点上只清掉纯运行日志类字段；文件已经改为各自工作区，流程不再记运行索引。 */
const LEGACY_NODE_FIELDS = ["status", "logs", "artifacts", "lastSessionId", "lastRunId"];

function stripLegacyNodeFields(node) {
  if (!node || typeof node !== "object") return false;
  let changed = false;
  for (const key of LEGACY_NODE_FIELDS) {
    if (!Object.hasOwn(node, key)) continue;
    delete node[key];
    changed = true;
  }
  return changed;
}

function normalizeNodes(value) {
  return (Array.isArray(value) ? value : []).map((node) => {
    stripLegacyNodeFields(node);
    return node;
  });
}

/* 线只保留两端都还在的节点：节点没了，线不能连在一个不存在的地方。 */
function keepConnectedEdges(nodes, edges) {
  const nodeIds = new Set(nodes.map((node) => node.id));
  return (Array.isArray(edges) ? edges : [])
    .filter((edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to));
}

export function createFlow({ store, flows, onDelete }) {
  const { ApiError, now, rid, saveState } = store;
  let recovered = false;

  for (const flow of flows) {
    flow.nodes ||= [];
    flow.edges ||= [];
    for (const node of flow.nodes) {
      if (stripLegacyNodeFields(node)) recovered = true;
    }
  }

  function list() {
    return flows.map((flow) => ({
      id: flow.id,
      name: flow.name || t("未命名流程"),
      nodeCount: flow.nodes.length,
      edgeCount: flow.edges.length,
      updatedAt: flow.updatedAt || null,
    }));
  }

  function get(id) {
    return flows.find((flow) => flow.id === id) || null;
  }

  function requireFlow(id) {
    const flow = get(id);
    if (!flow) throw new ApiError(404, t("流程不存在"));
    return flow;
  }

  async function create(body = {}) {
    const name = String(body?.name || "").trim();
    const nodes = normalizeNodes(body?.nodes);
    const flow = {
      id: rid("flow"),
      name: name || t("流程 {n}", { n: flows.length + 1 }),
      nodes,
      edges: keepConnectedEdges(nodes, body?.edges),
      createdAt: now(),
      updatedAt: now(),
    };
    flows.push(flow);
    await saveState();
    return flow;
  }

  async function save(id, body = {}) {
    const flow = requireFlow(id);
    /* 整份保存：名字可以不传，传了就更新（重命名和画布保存共用一个端点）。 */
    const name = String(body?.name ?? "").trim();
    if (name) flow.name = name;
    flow.nodes = normalizeNodes(body.nodes);
    flow.edges = keepConnectedEdges(flow.nodes, body.edges);
    flow.updatedAt = now();
    await saveState();
    return flow;
  }

  /* 用户删掉某个 Agent 后，它在所有流程里的节点都该一起消失：
   * 先删该 Agent 名下的节点，再删两端不全的连线。只按传进来的 agentId 清，
   * 不按"当前 Agent 列表"反推 —— 项目目录临时不可用时 Agent 只是没注册，
   * 流程里的节点不能因此被永久删掉。 */
  async function prune(agentId) {
    const id = String(agentId || "").trim();
    if (!id) throw new ApiError(400, t("缺少 Agent"));
    let changed = false;
    for (const flow of flows) {
      let flowChanged = false;
      const nodes = flow.nodes.filter((node) => node.agentId !== id);
      if (nodes.length !== flow.nodes.length) {
        flow.nodes = nodes;
        flowChanged = true;
      }
      const nodeIds = new Set(nodes.map((node) => node.id));
      const edges = flow.edges.filter((edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to));
      if (edges.length !== flow.edges.length) {
        flow.edges = edges;
        flowChanged = true;
      }
      if (flowChanged) {
        flow.updatedAt = now();
        changed = true;
      }
    }
    if (changed) await saveState();
    return changed;
  }

  async function remove(id) {
    const flow = requireFlow(id);
    if (onDelete) await onDelete(flow.id);
    const index = flows.findIndex((item) => item.id === id);
    if (index !== -1) flows.splice(index, 1);
    await saveState();
    return flow;
  }

  function referencedAgentIds() {
    const ids = new Set();
    for (const flow of flows) {
      for (const node of flow.nodes || []) {
        if (node.agentId) ids.add(node.agentId);
      }
    }
    return ids;
  }

  return {
    recovered,
    api: { list, get, create, save, remove, prune, referencedAgentIds },
    routes: [
      {
        id: "flows",
        handler: () => ({ flows: list() }),
      },
      {
        id: "flow-create",
        handler: async ({ body }) => ({ flow: await create(body) }),
      },
      {
        id: "flow-prune",
        handler: async ({ body }) => {
          const changed = await prune(body?.agentId);
          return { ok: true, changed };
        },
      },
      {
        id: "flow-get",
        handler: ({ params }) => ({ flow: requireFlow(params[1]) }),
      },
      {
        id: "flow-save",
        handler: async ({ params, body }) => {
          await save(params[1], body);
          return { ok: true };
        },
      },
      {
        id: "flow-delete",
        handler: async ({ params }) => {
          await remove(params[1]);
          return { ok: true };
        },
      },
    ],
  };
}
