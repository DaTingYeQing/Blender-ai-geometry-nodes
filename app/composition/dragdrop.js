/* ===== 组装根：拖拽层 =====
 * 4.4：拖拽区域只发 node.drop.submitted；删除 Agent 改由卡片上的垃圾桶
 * 按钮触发确认窗，不再走“拖进垃圾桶”。
 *
 * 这里回答一件拖拽层不该知道的事：能不能落在画布上（进没进工作区、
 * 在不在主区域、屏幕 → 世界坐标、这个 Agent 是否已经在流程里）。
 *
 * 拖拽跨越两个区域（侧栏起手、画布落点），但它本身注册为 dragLayer 区域：
 * 真拖起来时 requestFocus，松手事件带 regionId，守卫按正常 mutate 处理。
 */

import { createDragLayer } from '../ui/regions/drag-layer.js';
import { createRegionHost } from '../ui/regions/region-host.js';
import { t } from '../ui/platform/i18n.js';

const REGION_ID = 'dragLayer';

function pointInRect(rect, x, y) {
  return Boolean(rect)
    && x >= rect.left && x <= rect.right
    && y >= rect.top && y <= rect.bottom;
}

/**
 * @param {{
 *   kernel: ReturnType<typeof import('./ui-kernel.js').createUiKernel>,
 *   getTeams?: () => Array<Object>,
 *   screenToWorld: (clientX: number, clientY: number) => { x: number, y: number },
 *   mainArea: HTMLElement,
 *   animation: import('../ui/contracts/ports.js').AnimationPort,
 *   document?: Document,
 *   window?: any,
 *   onReject?: (message: string) => void,
 * }} options
 */
export function mountDragDropLayer({
  kernel,
  getTeams = () => [],
  screenToWorld,
  mainArea,
  animation,
  document: doc = globalThis.document,
  window: win = null,
  onReject = () => {},
}) {
  if (!doc) throw new Error('mountDragDropLayer: 需要 document');
  if (!kernel) throw new Error('mountDragDropLayer: 需要 kernel');
  if (!kernel.root || !kernel.focus) {
    throw new Error('mountDragDropLayer: 需要 kernel.root / kernel.focus（拖拽层是一个区域）');
  }
  if (typeof screenToWorld !== 'function') throw new Error('mountDragDropLayer: 需要 screenToWorld');

  const teamListEl = doc.getElementById?.('teamList') || doc.querySelector?.('#teamList');
  if (!teamListEl) throw new Error('mountDragDropLayer: 找不到 #teamList');

  /* “能不能放”由状态决定，返回 null 时拖拽层统一弹回：
   * 没进工作区 / 不在主区域 / 这个 Agent 已经在画布上。 */
  function getDropTarget(clientX, clientY, teamId) {
    if (!kernel.store.getState().workspace?.entered) return null;
    const rect = mainArea?.getBoundingClientRect?.();
    if (!rect || !pointInRect(rect, clientX, clientY)) return null;

    if (teamId) {
      const nodes = kernel.store.getState().canvas?.nodes;
      const placed = Array.isArray(nodes)
        && nodes.some((node) => node.agentId === teamId);
      if (placed) {
        onReject(t('这个 Agent 已经在流程里了'));
        return null;
      }
    }

    return screenToWorld(clientX, clientY);
  }

  /* 帧调度是动画细节：组装根注入，区域里不出现浏览器全局。 */
  const frameWindow = win || doc.defaultView || globalThis;
  const requestFrame = (fn) => frameWindow.requestAnimationFrame(fn);
  const cancelFrame = (id) => frameWindow.cancelAnimationFrame(id);

  /* 拖拽层是一个真实区域：起手在侧栏、落点在画布，但事件身份统一记在
   * dragLayer 上，松手前先 requestFocus，守卫不用再猜“没有 regionId 是谁”。 */
  const host = createRegionHost({
    id: REGION_ID,
    parent: kernel.root,
    focus: kernel.focus,
    dispatch: kernel.dispatch,
  });

  const region = createDragLayer({
    document: doc,
    window: frameWindow,
    teamListEl,
    animation,
    getTeams,
    getDropTarget,
    emit: host.emit,
    requestFocus: () => host.requestFocus(),
    requestFrame,
    cancelFrame,
  });

  let destroyed = false;
  return {
    host,
    region,
    getDropTarget,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      region.destroy();
      host.destroy();
    },
  };
}
