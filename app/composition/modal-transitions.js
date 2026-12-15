/* ===== 组装根：模态面板过渡 =====
 * 三个模态面板（设置 / Agent / 删除确认）的显隐动画规则同构：
 * 状态 transitions[panelId] 进入 opening / closing → 等 CSS 动画播完 → Animator 发 anim.done。
 * 这里只注册规则并投影显隐类名，不改面板内容，也不锁整页输入。
 */

import { ANIMATION_NAMES } from '../ui/animator/animation-names.js';
import { applyOverlayPresence } from '../ui/animator/presence.js';

/**
 * @param {{
 *   transitions: { register: (rule: any) => void },
 *   animation: { waitUntilDone: (el: any, options: any) => Promise<any> },
 *   overlay: any,
 *   panelId: string,
 *   store: { getState: () => any, subscribe: (fn: () => void) => () => void },
 *   openTimeoutMs?: number,
 *   closeTimeoutMs?: number,
 * }} options
 * @returns {() => void} 取消显隐订阅
 */
export function registerModalTransitions({
  transitions,
  animation,
  overlay,
  panelId,
  store,
  openTimeoutMs = 400,
  closeTimeoutMs = 400,
}) {
  function register(suffix, phase, animationName, timeoutMs) {
    transitions.register({
      name: `${panelId}.${suffix}`,
      target: panelId,
      phase,
      lock: false,
      when: (prev, next) => prev.transitions?.[panelId] !== phase
        && next.transitions?.[panelId] === phase,
      play: () => animation.waitUntilDone(overlay, { animationName, timeoutMs }),
    });
  }

  register('open', 'opening', ANIMATION_NAMES.modalIn, openTimeoutMs);
  register('close', 'closing', ANIMATION_NAMES.modalOut, closeTimeoutMs);

  /* 显隐投影只依赖状态；过渡的启动/收尾由全局协调者统一驱动。 */
  const stop = store.subscribe((state) => applyOverlayPresence(overlay, state, panelId));
  applyOverlayPresence(overlay, store.getState(), panelId);
  return stop;
}
