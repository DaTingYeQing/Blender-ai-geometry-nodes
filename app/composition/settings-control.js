/* ===== 组装根：设置控制器 =====
 * 语言滑块只发 `settings.lang.submitted`；落盘由 `ui/effects/settings.js` 走
 * SettingsApi，成功后 `settings.lang.changed` 回到新状态（并进持久化白名单）。
 *
 * 这里补两件状态层不做的事：
 *   1. 换词：在 SETTINGS_LANG_CHANGED 进状态**之前**先 applyLocale。
 *      各区域是按 store 订阅重画的，词表晚一步换，它们就会用上一次的语言，
 *      表现成“切中文还是英文、再切英文变中文”的一拍延迟；
 *   2. 失败提示：落盘失败进全局提示，不让滑块看起来“换了但没换成”。
 *
 * 语言事实只有 UiState.settings.lang 一处；这一层不再写任何旧状态。
 */

import { EVENTS } from '../ui/contracts/events.js';
import { createSettingsEffects } from '../ui/effects/settings.js';
import { getLocale } from '../ui/platform/i18n.js';

function normalizeLang(value) {
  return value === 'en' ? 'en' : value === 'zh' ? 'zh' : null;
}

/**
 * @param {{
 *   kernel: ReturnType<typeof import('./ui-kernel.js').createUiKernel>,
 *   settingsApi: import('../ui/contracts/ports.js').SettingsApi,
 *   applyLocale?: (lang: 'zh' | 'en') => void,
 *   translate?: (text: string) => string,
 * }} options
 */
export function mountSettingsControl({
  kernel,
  settingsApi,
  applyLocale = () => {},
  translate = (text) => text,
}) {
  if (!kernel || typeof kernel.dispatch !== 'function' || !kernel.store) {
    throw new Error('mountSettingsControl: 需要 kernel');
  }
  if (typeof applyLocale !== 'function') throw new Error('mountSettingsControl: 需要 applyLocale()');

  const { store, dispatch } = kernel;

  let destroyed = false;

  const effects = createSettingsEffects({
    settingsApi,
    emit: (event) => {
      /* 词表必须先换：区域收到 store 通知时会立刻重画，
       * 等镜像回调再换就晚了一拍（上一次语言）。 */
      if (!destroyed && event?.type === EVENTS.SETTINGS_LANG_CHANGED) {
        const lang = normalizeLang(event.payload?.lang);
        if (lang) applyLocale(lang);
      }
      void dispatch(event);
    },
  });

  const mirrors = {
    [EVENTS.SETTINGS_LANG_CHANGED](payload) {
      const lang = normalizeLang(payload.lang);
      if (!lang || getLocale() === lang) return;
      /* 正常路径已在 emit 里提前换过；这里兜住绕过包装直接派发的结果事件。 */
      applyLocale(lang);
    },

    [EVENTS.SETTINGS_LANG_FAILED](payload) {
      const message = String(payload.error || translate('语言切换失败'));
      void dispatch({
        type: EVENTS.NOTICE_RAISED,
        kind: 'mutate',
        payload: { tone: 'error', message },
      });
    },
  };

  const offResults = store.subscribeEvent(({ event, accepted }) => {
    if (!accepted) return;
    const mirror = mirrors[event?.type];
    if (!mirror) return;
    mirror(event.payload || {});
  });

  return {
    effects,
    execute: effects.execute,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      offResults();
    },
  };
}
