/* ===== 组装根：Agent 配置面板（pilot）=====
 * 把 Ports、Effects、State、Region、Components 接成整条链路：
 *   View(组件) → RegionHost → store.dispatch → reduce → commands → Effects → Ports
 *                                                     ↑ 结果事件回到 dispatch
 *
 * Store / FocusManager / 根区域由 createUiKernel 全局创建一次（见 ./ui-kernel.js），
 * 本文件只把面板作为子树挂到 kernel.root 上，不再自己造内核。
 *
 * 语言切换由 ui/platform/i18n.js 负责，refresh() 让组件用新文案重画。
 * 面板显隐、Esc / 遮罩 / ✕ 与聚焦都由 UiState 和 composition/panel-chrome.js 负责。
 */

import { createAgentPanelRegion } from '../ui/regions/agent-panel.js';
import { registerModalTransitions } from './modal-transitions.js';

import { t } from '../ui/platform/i18n.js';
import { paint, pickHue } from '../ui/platform/theme.js';

const PANEL_ID = 'agentPanel';

/**
 * @param {{
 *   kernel: ReturnType<typeof import('./ui-kernel.js').createUiKernel>,
 *   readModel: ReturnType<typeof import('../ui/effects/read-model.js').createAgentReadModel>,
 *   transitions: ReturnType<typeof import('../ui/animator/manager.js').createTransitionManager>,
 *   animation?: import('../ui/contracts/ports.js').AnimationPort,
 *   document?: Document,
 * }} options
 */
export function mountAgentPanelPilot({
  kernel,
  readModel,
  transitions,
  document: doc = globalThis.document,
  animation = null,
}) {
  if (!doc) throw new Error('mountAgentPanelPilot: 需要 document');
  if (!kernel) throw new Error('mountAgentPanelPilot: 需要 kernel（由组装根创建）');
  if (typeof transitions?.register !== 'function') {
    throw new Error('mountAgentPanelPilot: transitions 需要 register()（全局协调者）');
  }
  if (typeof animation?.waitUntilDone !== 'function') {
    throw new Error('mountAgentPanelPilot: animation 需要 waitUntilDone()');
  }

  /* ---------- 内核：全局唯一的聚焦、状态、根区域 ---------- */

  const { store, focus, root, dispatch } = kernel;

  /* ---------- 组件与区域 ---------- */

  const container = doc.querySelector('#agentPanel .modal-agent');
  if (!container) throw new Error('mountAgentPanelPilot: 找不到 #agentPanel .modal-agent');

  const region = createAgentPanelRegion({
    parent: root,
    focus,
    dispatch,
    store,
    readModel,
    container,
    document: doc,
    translate: t,
    colorFor: (_agent, index) => paint(pickHue(index)),
  });

  /* ---------- 过渡：遮罩的显隐来自状态，Animator 只负责“等动画播完” ---------- */

  const overlay = doc.querySelector('#agentPanel');
  const stopPresence = registerModalTransitions({
    transitions,
    animation,
    overlay,
    panelId: PANEL_ID,
    store,
  });

  /* ---------- 初始数据 ---------- */

  void readModel
    .getAgents()
    .then(() => region.refresh())
    .catch(() => {
      /* 读失败由面板空态体现；不在这里弹提示，避免抢全局提示。 */
    });

  return {
    refresh: () => region.refresh(),
    getState: () => store.getState(),
    destroy: () => {
      /* 只摘自己的区域；store / focus / 根区域归组装根所有。 */
      stopPresence();
      region.destroy();
    },
  };
}
