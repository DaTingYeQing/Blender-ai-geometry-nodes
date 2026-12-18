/* ===== 快照投影：Flow 里各 Agent 的运行状态 =====
 * 一个 Agent 在流程里只有一个节点（拖入时已拦），所以一张卡片就对应一个
 * Agent、一个节点、一段会话。旧流程若仍留有重复，只认第一个；载入时已提示。
 *
 * 数据来自画布节点的运行态字段（runState / runStartedAt / runFinishedAt /
 * runError），这些字段不进流程文件；换工作区或重进流程时自然清空。
 */

const ROW_STATES = new Set(['running', 'done', 'error']);
const PRIORITY = { running: 0, error: 1, done: 2 };

function timeOf(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function itemOf(node, teamById) {
  const startedAt = timeOf(node.runStartedAt);
  const finishedAt = timeOf(node.runFinishedAt);
  const team = teamById.get(node.agentId);
  const key = node.agentId || node.id;

  return {
    id: key,
    agentId: node.agentId || null,
    nodeId: node.id,
    name: team?.name || node.title || node.agentId || key,
    state: node.runState,
    startedAt,
    finishedAt,
    /* 这次运行对应的会话（piSessionId）：完成行的铅笔用它做 reuse。 */
    sessionId: node.lastRunSessionId || null,
    message: node.runState === 'error' ? String(node.runError || '') : '',
  };
}

/**
 * @param {any} state UiState（只读 canvas.nodes）
 * @param {Array<{ id: string, name: string }>} teams 团队读模型的快照
 * @param {{ now?: number }} [options]
 * @returns {Array<{
 *   id: string, agentId: string|null, nodeId: string, name: string,
 *   state: string, elapsedMs: number, message: string,
 * }>}
 */
export function buildFlowStatuses(state, teams = [], { now = Date.now() } = {}) {
  const nodes = Array.isArray(state?.canvas?.nodes) ? state.canvas.nodes : [];
  const teamById = new Map(
    (Array.isArray(teams) ? teams : []).map((team) => [team.id, team]),
  );

  /** @type {Map<string, ReturnType<typeof itemOf>>} */
  const byAgent = new Map();
  for (const node of nodes) {
    if (!node || !ROW_STATES.has(node.runState)) continue;
    const item = itemOf(node, teamById);
    /* 正常流程 Agent 唯一；旧流程出现重复时只认第一个，避免同名两行。 */
    if (byAgent.has(item.id)) continue;
    byAgent.set(item.id, item);
  }

  const items = [];
  for (const item of byAgent.values()) {
    const end = item.state === 'running' ? now : (item.finishedAt ?? item.startedAt);
    const elapsedMs = item.startedAt != null && end != null
      ? Math.max(0, end - item.startedAt)
      : 0;

    items.push({
      id: item.id,
      agentId: item.agentId,
      nodeId: item.nodeId,
      name: item.name,
      state: item.state,
      elapsedMs,
      sessionId: item.sessionId,
      message: item.message,
      startedAt: item.startedAt,
      finishedAt: item.state === 'running' ? null : item.finishedAt,
    });
  }

  items.sort((left, right) => {
    const byState = PRIORITY[left.state] - PRIORITY[right.state];
    if (byState) return byState;
    const leftAt = left.state === 'running' ? left.startedAt : left.finishedAt;
    const rightAt = right.state === 'running' ? right.startedAt : right.finishedAt;
    return (rightAt ?? 0) - (leftAt ?? 0);
  });

  return items;
}
