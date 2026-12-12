/* ===== 组件：语言滑块 =====
 * 两个选项原地切换；翻译与擦除动画不在这里（区域只发 settings.lang.submitted，
 * 落盘与写回由 settings 特效 / 控制器负责）。
 */

import { EVENTS } from '../../contracts/events.js';
import { createDom } from '../dom.js';

export function createLangToggle({ document }) {
  const { el, clear } = createDom(document);

  return function langToggle(initialProps, ctx) {
    let props = initialProps;
    const root = el('div', { className: 'lang-toggle' });
    let structureKey = null;
    /** @type {Array<{ value: string, node: any }>} */
    let options = [];

    function choose(value) {
      if (props.disabled) return;
      if (value === props.lang) return;
      ctx.emit({ type: EVENTS.SETTINGS_LANG_SUBMITTED, payload: { lang: value } });
    }

    function build(list) {
      clear(root);
      root.appendChild(el('div', { className: 'lang-knob' }));
      options = list.map((option) => {
        const node = el('span', {
          className: 'lang-opt',
          text: option.label,
          attrs: {
            role: 'radio',
            tabindex: '0',
            'aria-checked': 'false',
            'data-lang': option.value,
          },
          on: {
            click: () => choose(option.value),
            keydown: (event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              choose(option.value);
            },
          },
        });
        root.appendChild(node);
        return { value: option.value, node };
      });
    }

    function render() {
      const list = Array.isArray(props.options) ? props.options : [];
      /* 只在选项本身变化时重建；换选中项只改类名，滑块才有动画可放。 */
      const key = list.map((option) => `${option.value}:${option.label}`).join('|');
      if (key !== structureKey) {
        structureKey = key;
        build(list);
      }
      root.className = `lang-toggle${props.lang === 'en' ? ' en' : ''}`;
      for (const item of options) {
        const active = item.value === props.lang;
        item.node.classList.toggle('active', active);
        item.node.setAttribute('aria-checked', active ? 'true' : 'false');
      }
    }

    render();

    return {
      el: root,
      update(next) {
        props = next;
        render();
      },
      destroy() {
        root.remove?.();
      },
    };
  };
}
