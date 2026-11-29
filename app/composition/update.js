/* ===== 组装根：更新入口 =====
 * 只做两件事：检查远端版本、在用户确认后打开 Release 页。
 * 应用内不下载、不写 pending、不启动安装器；更新方式是全量下载安装包覆盖安装。
 *
 * 宿主桥：桌面版走 window.piFlow；浏览器里没有宿主，自动退化为本地模拟，方便单独调 UI。
 */

import { createUpdatePanelRegion } from '../ui/regions/update-panel.js';

function createMockBridge() {
  const components = [
    { id: 'app', current: '2.1.0', latest: '2.1.1', bytes: 38_000_000, changed: true },
    { id: 'blender', current: '2026-11-22', latest: '2026-12-01', bytes: 720_000_000, changed: true },
    { id: 'covtrace', current: '1.0.0', latest: '1.0.0', bytes: 32_000_000, changed: false },
  ];
  const totalBytes = components
    .filter((item) => item.changed)
    .reduce((sum, item) => sum + item.bytes, 0);

  return {
    getVersion: async () => '2.1.0',
    checkUpdate: async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      return {
        status: 'available',
        current: '2.1.0',
        latest: '2.1.1',
        components,
        totalBytes,
        downloadUrl: 'https://github.com/DaTingYeQing/Blender-ai-geometry-nodes/releases/latest',
        manual: true,
      };
    },
    openDownload: async () => ({ ok: true, manual: true }),
  };
}

function normalizeResult(result) {
  const components = Array.isArray(result?.components) ? result.components : [];
  const total = Number(result?.totalBytes)
    || components
      .filter((item) => item?.changed)
      .reduce((sum, item) => sum + (Number(item?.bytes) || 0), 0);
  return {
    current: String(result?.current || ''),
    latest: String(result?.latest || ''),
    components,
    totalBytes: total,
    downloadUrl: String(result?.downloadUrl || ''),
  };
}

/**
 * @param {{
 *   document?: Document,
 *   translate?: (text: string, vars?: Record<string, unknown>) => string,
 *   notify?: (message: string, tone?: string) => void,
 * }} options
 */
export function mountUpdatePilot({
  document: doc = globalThis.document,
  translate = (text) => text,
  notify = () => {},
} = {}) {
  const overlay = doc?.getElementById?.('updatePanel');
  const container = overlay?.querySelector?.('.modal-update');
  const chip = doc?.getElementById?.('updateChip');
  if (!overlay || !container || !chip) {
    return { refresh() {}, destroy() {} };
  }

  const t = translate;
  const host = doc.defaultView?.piFlow;
  const bridge = host?.checkUpdate ? host : createMockBridge();

  /** @type {any} */
  let view = { phase: 'idle', version: '' };
  let data = null;

  const region = createUpdatePanelRegion({
    document: doc,
    container,
    overlay,
    chip,
    translate: t,
    handlers: {
      onCheck: () => void check(),
      onStart: () => void start(),
      onClose: () => {},
    },
  });

  async function init() {
    try {
      const version = await bridge.getVersion?.();
      if (version) view = { ...view, version: String(version) };
    } catch {
      // 拿不到版本就不显示版本号，不影响检查更新。
    }
    region.update(view);
  }

  async function check() {
    if (view.phase === 'checking') return;
    view = { ...view, phase: 'checking' };
    region.update(view);
    try {
      const result = await bridge.checkUpdate();
      if (result?.status === 'available') {
        data = normalizeResult(result);
        view = { ...view, ...data, phase: 'available' };
        region.update(view);
        region.open();
        return;
      }
      if (result?.status === 'none') {
        view = { ...view, phase: 'idle' };
        region.update(view);
        notify(t('已是最新版本'), 'info');
        return;
      }
      throw new Error(result?.message || t('检查更新失败'));
    } catch (error) {
      view = { ...view, phase: 'idle' };
      region.update(view);
      notify(t('检查更新失败：{message}', { message: String(error?.message || error) }), 'error');
    }
  }

  async function start() {
    try {
      const url = data?.downloadUrl || '';
      const result = await bridge.openDownload(url);
      if (result?.ok === false) {
        throw new Error(result.message || t('打开下载页失败'));
      }
      notify(t('已打开下载页，请下载完整安装包后覆盖安装'), 'info');
      view = { ...view, phase: 'available' };
      region.update(view);
      region.close();
    } catch (error) {
      notify(String(error?.message || error), 'error');
    }
  }

  void init();

  return {
    refresh() {
      region.update(view);
    },
    destroy() {
      region.destroy();
    },
  };
}
