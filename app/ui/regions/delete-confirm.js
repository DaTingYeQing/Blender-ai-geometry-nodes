/* ===== 区域：删除 Agent 确认窗 =====
 * 显隐由 panels.deleteConfirm 决定（遮罩与聚焦在 panel-chrome 里）。
 * 这里只把待删团队（team.pendingDelete）投影成组件 props。
 */

import { createRegionHost } from './region-host.js';
import { createErrorBoundary } from './error-boundary.js';
import { EVENTS } from '../contracts/events.js';
import { createDeleteConfirmDialog } from '../components/delete-confirm/index.js';
import { mountComponent } from '../components/mount.js';

const REGION_ID = 'deleteConfirm';

/**
 * @param {{
 *   parent: any,
 *   focus: any,
 *   dispatch: (event: any) => void,
 *   store: { subscribe: (fn: () => void) => () => void },
 *   container: HTMLElement,
 *   document: Document,
 *   translate?: (text: string, vars?: Object) => string,
 *   getSnapshot?: () => { teamId?: string | null, teamName?: string },
 * }} options
 */
export function createDeleteConfirmRegion({
  parent,
  focus,
  dispatch,
  store,
  container,
  document,
  translate = (text) => text,
  getSnapshot = () => ({}),
}) {
  if (!container) throw new Error('createDeleteConfirmRegion: 需要容器元素');
  if (!document) throw new Error('createDeleteConfirmRegion: 需要 document');

  const host = createRegionHost({ id: REGION_ID, parent, focus, dispatch });
  const ctx = {
    emit: host.emit,
    requestFocus: () => host.requestFocus(),
  };

  const boundary = createErrorBoundary({
    container,
    document,
    regionId: REGION_ID,
    title: translate('删除确认'),
    onError: (error) => {
      console.error(`[区域] ${REGION_ID} 渲染失败`, error);
      void dispatch({
        type: EVENTS.REGION_RENDER_FAILED,
        kind: 'observe',
        payload: { regionId: REGION_ID, message: String(error?.message || error) },
      });
    },
  });

  const view = mountComponent(
    createDeleteConfirmDialog({ document }),
    { teamId: null, teamName: '', translate, panelId: REGION_ID },
    ctx,
    { document, name: 'delete-confirm-dialog' },
  );
  container.replaceChildren(view.el);
  host.registerChild(view);

  if (typeof store?.subscribe === 'function') {
    host.scope.add(store.subscribe(render));
  }

  function render() {
    boundary.run(() => {
      const snapshot = getSnapshot() || {};
      view.update({
        teamId: snapshot.teamId || null,
        teamName: snapshot.teamName || '',
        translate,
        panelId: REGION_ID,
      });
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
