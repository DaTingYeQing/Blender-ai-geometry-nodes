/* ===== 组装根：侧栏（pilot）=====
 * 把侧栏区域的三件事接起来：
 *   1. 区域 + 组件注册表：View 只认 props，不读任何状态实现；
 *   2. 快照：画布切片 + 会话视图 + 两个读模型按 sidebar.focus 投影；
 *   3. 重画：新状态任何变化都让区域重画（任务、运行态、语言、聚焦都在切片里）；
 *      读模型单独更新（改名 / 删除 / 运行收尾）时由控制器回调 refresh。
 *
 * 聚焦方向：新状态 `sidebar.focus` 是唯一写入方；点击（侧栏 / 画布）都发
 * TEAM_FOCUS_CHANGED。会话动作由 session-control 直接走 Ports。
 *
 * 只做接线，不画界面、不解释业务。侧栏接管 #teamList 后，旧 teams.js
 * 不再挂载（它的事件委托与渲染会和新组件重复）。
 */

import { EVENTS } from '../ui/contracts/events.js';
import { createSidebarRegion } from '../ui/regions/sidebar.js';
import { createFlowStatusRegion } from '../ui/regions/flow-status.js';
import { createWorkflowSelect } from '../ui/components/workflow-select.js';
import { createSidebarSnapshot } from './sidebar-snapshot.js';
import { setWorkflow } from './workflow-state.js';
import { t } from '../ui/platform/i18n.js';

/**
 * @param {{
 *   kernel: ReturnType<typeof import('./ui-kernel.js').createUiKernel>,
 *   readModel: { peekTeams: () => Array<Object>, sessionsOf: (teamId: string) => Array<Object> },
 *   sessionReadModel: { peekSession: (agentId: string, sessionId: string) => any },
 *   animation?: import('../ui/contracts/ports.js').AnimationPort,
 *   document?: Document,
 *   container?: HTMLElement,
 *   translate?: (text: string) => string,
 *   openAgentFolder?: (teamId: string) => void,
 *   getStatuses?: () => Array<Object>,
 * }} options
 */
export function mountSidebarPilot({
  kernel,
  readModel,
  sessionReadModel,
  animation = null,
  document: doc = globalThis.document,
  container = null,
  translate = t,
  openAgentFolder,
  getStatuses = () => [],
}) {
  if (!doc) throw new Error('mountSidebarPilot: 需要 document');
  if (!kernel) throw new Error('mountSidebarPilot: 需要 kernel（由组装根创建）');
  if (typeof sessionReadModel?.peekSession !== 'function') {
    throw new Error('mountSidebarPilot: 需要 SessionReadModel.peekSession()');
  }

  const { store, focus, root, dispatch } = kernel;

  const listEl = container || doc.getElementById?.('teamList') || doc.querySelector?.('#teamList');
  if (!listEl) throw new Error('mountSidebarPilot: 找不到 #teamList');

  const snapshot = createSidebarSnapshot({
    kernel,
    sessionReadModel,
    teamReadModel: readModel,
  });
  /* 区域只认快照；TeamReadModel / SessionReadModel 只在本组装根里出现。 */

  const region = createSidebarRegion({
    parent: root,
    focus,
    dispatch,
    store,
    container: listEl,
    document: doc,
    translate,
    getSnapshot: snapshot,
    openAgentFolder,
    animation,
  });

  /* 左下角状态器是独立区域：数据源是运行快照，和团队列表互不影响。
   * 状态条目先由宿主注入（当前为空），接入运行快照后改 getStatuses 即可。 */
  const statusEl = doc.getElementById?.('flowStatus') || doc.querySelector?.('#flowStatus');
  const statusRegion = statusEl
    ? createFlowStatusRegion({
        parent: root,
        focus,
        dispatch,
        container: statusEl,
        document: doc,
        store: kernel.store,
        translate,
        getSnapshot: () => ({ items: getStatuses() }),
      })
    : null;

  /* 新状态任何变化都重画；读模型单独更新时由控制器调 refresh()。
   * 聚焦以新状态为唯一写入方，没有反向回灌。 */
  region.refresh();

  /* 侧栏标题行的加号不在 #teamList 里，旧 mountSidebar 挂过它；
   * 停掉旧渲染后由这里接管，直接开新面板（不再绕旧 ui.panel.open）。 */
  const addBtn = doc.querySelector?.('.add-btn');
  let addRequestId = 1;
  function onAdd() {
    focus.activate ? focus.activate('agentPanel') : focus.push('agentPanel');
    void dispatch({
      type: EVENTS.PANEL_OPEN_CLICKED,
      kind: 'mutate',
      payload: { id: 'agentPanel' },
      requestId: addRequestId,
    });
    addRequestId += 1;
    void dispatch({
      type: EVENTS.PANEL_TAB_CLICKED,
      kind: 'mutate',
      payload: { id: 'agentPanel', tab: 'new' },
    });
  }
  addBtn?.addEventListener('click', onAdd);

  /* 加号只在非工作区出现：进入工作区后淡出，避免它和工作区里的操作抢焦点。 */
  const sidebarEl = typeof listEl.closest === 'function' ? listEl.closest('.sidebar') : null;
  function syncAddVisibility() {
    const entered = Boolean(kernel.store.getState()?.workspace?.entered);
    sidebarEl?.classList?.toggle?.('in-workspace', entered);
  }
  const offWorkspace = kernel.store.subscribe?.(syncAddVisibility) || (() => {});
  syncAddVisibility();

  /* 标题行右侧的工程下拉：只在工作区显示（CSS 控制），有 Agent 运行时禁用。 */
  const headerRow = typeof addBtn?.closest === 'function' ? addBtn.closest('.item.row') : null;
  function raiseNotice(message) {
    void dispatch({
      type: EVENTS.NOTICE_RAISED,
      kind: 'mutate',
      payload: { tone: 'error', message: String(message) },
    });
  }
  const workflowSelect = headerRow
    ? createWorkflowSelect({
        document: doc,
        translate,
        items: [],
        placeholder: '选择工程',
        onSelect: (item) => {
          setWorkflow(item.value);
          void window.piFlow?.selectWorkflow?.(item.value).then((res) => {
            if (res && res.ok === false) raiseNotice(res.error || '切换工程失败');
          });
        },
        /* 打开下拉时重拉列表：AI 新建工程后无需刷新界面即可选到，但不自动切换。 */
        onOpen: () => refreshWorkflows(),
      })
    : null;
  if (workflowSelect) headerRow.appendChild(workflowSelect.el);

  /* 列表 + current 都从主进程读；没有选择时保持占位文案。 */
  let workflowAlive = true;
  function refreshWorkflows() {
    if (!workflowSelect || typeof window.piFlow?.listWorkflows !== 'function') return;
    void Promise.all([
      window.piFlow.listWorkflows(),
      window.piFlow.getWorkflow?.(),
    ]).then(([list, cur]) => {
      if (!workflowAlive) return;
      const names = Array.isArray(list?.items) ? list.items : [];
      workflowSelect.setItems(names.map((name) => ({ value: name, text: name })));
      const current = typeof cur?.current === 'string' ? cur.current.trim() : '';
      workflowSelect.setValue(current);
      setWorkflow(current);
    }).catch(() => {});
  }
  refreshWorkflows();

  function syncWorkflowDisabled() {
    const state = kernel.store.getState();
    const nodes = state?.canvas?.nodes;
    const running = Array.isArray(nodes)
      && nodes.some((node) => node?.runState === 'running');
    workflowSelect?.setDisabled(running);

    /* 刚进入工作区：把面板里填的工程名同步过来（下拉框继承 current）。 */
    const entered = Boolean(state?.workspace?.entered);
    if (entered && lastEntered !== true) refreshWorkflows();
    lastEntered = entered;
  }
  let lastEntered = null;
  const offRunning = kernel.store.subscribe?.(syncWorkflowDisabled) || (() => {});
  syncWorkflowDisabled();

  let destroyed = false;
  return {
    region,
    statusRegion,
    refresh: () => {
      region.refresh();
      statusRegion?.refresh();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      workflowAlive = false;
      offWorkspace();
      offRunning();
      workflowSelect?.destroy();
      addBtn?.removeEventListener?.('click', onAdd);
      statusRegion?.destroy();
      region.destroy();
    },
  };
}
