/* ===== 组件：模式滑块（团队 / 单人）=====
 * 只改本地选择；单人模式的终端在“进入工作区”时才启动。
 */

import { EVENTS } from '../../contracts/events.js';
import { createDom } from '../dom.js';

export function createModeToggle({ document }) {
  const { el, clear } = createDom(document);

  return function modeToggle(initialProps, ctx) {
    let props = initialProps;
    const root = el('div', { className: 'lang-toggle mode-toggle' });
    let structureKey = null;
    /** @type {Array<{ value: string, node: any }>} */
    let options = [];

    function choose(value) {
      if (props.disabled) return;
      if (value === props.mode) return;
      ctx.emit({ type: EVENTS.SETTINGS_MODE_CHANGED, payload: { mode: value } });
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
            'data-mode': option.value,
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
      const key = list.map((option) => `${option.value}:${option.label}`).join('|');
      if (key !== structureKey) {
        structureKey = key;
        build(list);
      }
      root.className = `lang-toggle mode-toggle${props.mode === 'solo' ? ' en' : ''}`;
      for (const item of options) {
        const active = item.value === props.mode;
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
