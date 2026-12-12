/* ===== 区域：侧栏左下角的 Flow 状态器 =====
 * 和团队列表分开：这里的数据源是运行快照，和画布聚焦无关。
 * 区域只把组装根给快照投影成 props；渲染失败只降级这一块。
 */

import { createRegionHost } from './region-host.js';
import { createErrorBoundary } from './error-boundary.js';
import { EVENTS } from '../contracts/events.js';
import { SIDEBAR_COMPONENT } from '../contracts/component-types.js';

const REGION_ID = 'flowStatus';

/**
 * @param {{
 *   parent: any,
 *   focus: any,
 *   dispatch: (event: any) => void,
 *   registry: any,
 *   container: HTMLElement,
 *   document: Document,
 *   store?: { subscribe: (fn: () => void) => () => void },
 *   translate?: (text: string) => string,
 *   getSnapshot?: () => { items?: Array<Object>, [key: string]: any },
 * }} options
 */
export function createFlowStatusRegion({
  parent,
  focus,
  dispatch,
  registry,
  container,
  document,
  store = null,
  translate = (text) => text,
  getSnapshot = () => ({}),
}) {
  if (!container) throw new Error('createFlowStatusRegion: 需要容器元素');
  if (!registry) throw new Error('createFlowStatusRegion: 需要 registry');
  if (!document) throw new Error('createFlowStatusRegion: 需要 document');

  const host = createRegionHost({ id: REGION_ID, parent, focus, dispatch });
  const ctx = {
    emit: host.emit,
    requestFocus: () => host.requestFocus(),
  };

  const boundary = createErrorBoundary({
    container,
    document,
    regionId: REGION_ID,
    title: translate('状态暂时不可用'),
    onError: (error) => {
      console.error(`[区域] ${REGION_ID} 渲染失败`, error);
      void dispatch({
        type: EVENTS.REGION_RENDER_FAILED,
        kind: 'observe',
        payload: { regionId: REGION_ID, message: String(error?.message || error) },
      });
    },
  });

  const view = registry.render({
    type: SIDEBAR_COMPONENT.FLOW_STATUS,
    props: { items: [], translate },
  }, ctx);
  container.replaceChildren(view.el);
  host.registerChild(view);

  /* 运行态变化走 store（画布节点被 patch 时触发）；组件内部按结构增量更新。 */
  if (typeof store?.subscribe === 'function') {
    host.scope.add(store.subscribe(render));
  }

  /* 有任务在跑时每秒重画一次，只为了让用时继续走；
   * 真假文档都能跑：没有 window 的环境（测试）不装计时器。 */
  const timers = document.defaultView;
  let ticker = null;
  if (typeof timers?.setInterval === 'function') {
    host.scope.add(() => {
      if (ticker != null) timers.clearInterval(ticker);
      ticker = null;
    });
  }

  function syncTicker(items) {
    if (typeof timers?.setInterval !== 'function') return;
    const running = items.some((item) => item.state === 'running');
    if (running && ticker == null) {
      ticker = timers.setInterval(() => render(), 1000);
    } else if (!running && ticker != null) {
      timers.clearInterval(ticker);
      ticker = null;
    }
  }

  function render() {
    boundary.run(() => {
      const snapshot = getSnapshot() || {};
      const items = Array.isArray(snapshot.items) ? snapshot.items : [];
      syncTicker(items);
      view.update({ items, translate });
    });
  }

  render();

  return {
    id: REGION_ID,
    host,
    path: host.path,
    refresh: render,
    destroy: host.destroy,
  };
}
