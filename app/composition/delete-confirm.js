/* ===== 组装根：删除 Agent 确认窗 =====
 * 拖进垃圾桶 → team.delete.requested → 打开 panels.deleteConfirm；
 * 确认窗只负责“确定 / 取消”，真正删除仍走 team.delete.submitted。
 *
 * 遮罩显隐、开合动画与聚焦沿用面板外壳那一套：
 *   - panels / transitions 是唯一事实；
 *   - 这里把状态投影成遮罩类名，并向全局过渡协调者登记 modalIn / modalOut。
 */

import { createDeleteConfirmRegion } from '../ui/regions/delete-confirm.js';
import { registerModalTransitions } from './modal-transitions.js';
import { t } from '../ui/platform/i18n.js';

const PANEL_ID = 'deleteConfirm';

/**
 * @param {{
 *   kernel: ReturnType<typeof import('./ui-kernel.js').createUiKernel>,
 *   readModel: { peekTeams?: () => Array<Object> },
 *   animation: import('../ui/contracts/ports.js').AnimationPort,
 *   transitions: { register: (rule: Object) => void },
 *   document?: Document,
 *   translate?: (text: string, vars?: Object) => string,
 * }} options
 */
export function mountDeleteConfirmPilot({
  kernel,
  readModel,
  animation,
  transitions,
  document: doc = globalThis.document,
  translate = t,
}) {
  if (!doc) throw new Error('mountDeleteConfirmPilot: 需要 document');
  if (!kernel?.store || !kernel?.focus || !kernel?.root) {
    throw new Error('mountDeleteConfirmPilot: 需要 kernel.store/focus/root');
  }
  if (typeof transitions?.register !== 'function') {
    throw new Error('mountDeleteConfirmPilot: 需要 transitions.register()');
  }
  if (typeof animation?.waitUntilDone !== 'function') {
    throw new Error('mountDeleteConfirmPilot: 需要 AnimationPort.waitUntilDone()');
  }

  const { store, focus, root, dispatch } = kernel;

  const overlay = doc.querySelector?.('#deleteConfirm');
  const container = overlay?.querySelector?.('.modal-confirm');
  if (!overlay || !container) {
    throw new Error('mountDeleteConfirmPilot: 找不到 #deleteConfirm .modal-confirm');
  }

  const region = createDeleteConfirmRegion({
    parent: root,
    focus,
    dispatch,
    store,
    container,
    document: doc,
    translate,
    getSnapshot: () => {
      const pending = store.getState().team?.pendingDelete || null;
      if (!pending?.teamId) return { teamId: null, teamName: '' };
      const team = (readModel?.peekTeams?.() || []).find((item) => item.id === pending.teamId);
      return {
        teamId: pending.teamId,
        teamName: pending.name || team?.name || '',
      };
    },
  });

  const stopPresence = registerModalTransitions({
    transitions,
    animation,
    overlay,
    panelId: PANEL_ID,
    store,
  });

  let destroyed = false;
  return {
    region,
    refresh: () => region.refresh(),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopPresence();
      region.destroy();
    },
  };
}
