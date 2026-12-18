/* ===== 组件：工程下拉兼输入 =====
 * 单人模式用：可以直接输入新工程名，也可以从已有工程里选。
 * 只负责画和收集输入；落盘、建目录由组装根通过 props.onCommit 处理。
 */

import { createDom } from '../dom.js';

export function createProjectSelect({ document }) {
  const { el, clear } = createDom(document);

  return function projectSelect(initialProps, _ctx) {
    let props = initialProps;
    let open = false;
    let composing = false;
    let items = Array.isArray(props.items) ? props.items : [];

    const root = el('div', { className: 'project-combo' });
    const input = el('input', {
      className: 'project-combo-input',
      attrs: {
        type: 'text',
        maxlength: '40',
        autocomplete: 'off',
        spellcheck: 'false',
        role: 'combobox',
        'aria-autocomplete': 'list',
      },
    });
    const caret = el('button', {
      className: 'project-combo-caret',
      attrs: { type: 'button', tabindex: '-1', 'aria-expanded': 'false' },
    });
    const panel = el('div', { className: 'project-combo-panel', attrs: { role: 'listbox' } });
    root.appendChild(input);
    root.appendChild(caret);
    root.appendChild(panel);

    const text = () => String(input.value ?? '').trim();

    function filtered() {
      const query = text().toLowerCase();
      const current = String(props.value ?? '').toLowerCase();
      /* 打开时输入框里是当前值：这时展示全部，只有真正输入了别的才过滤。 */
      if (!query || query === current) return items;
      return items.filter((name) => String(name).toLowerCase().includes(query));
    }

    function renderPanel() {
      const current = String(props.value ?? '');
      const options = filtered().map((name) => el('button', {
        className: name === current ? 'project-combo-option active' : 'project-combo-option',
        text: String(name),
        attrs: { type: 'button', role: 'option', 'aria-selected': name === current ? 'true' : 'false' },
        on: {
          /* 保焦点：mousedown 阻止默认，避免 input 先 blur 提交一次。 */
          mousedown: (event) => event.preventDefault?.(),
          click: () => commit(String(name)),
        },
      }));
      if (!options.length) {
        options.push(el('div', { className: 'project-combo-empty', text: props.emptyText || '' }));
      }
      panel.replaceChildren(...options);
    }

    function setOpen(next) {
      open = Boolean(next);
      root.classList.toggle('open', open);
      caret.setAttribute('aria-expanded', String(open));
      if (open) {
        renderPanel();
        props.onOpen?.();
      }
    }

    function commit(name) {
      const value = String(name ?? '').trim();
      setOpen(false);
      if (!value || value === String(props.value ?? '')) {
        input.value = String(props.value ?? '');
        return;
      }
      input.value = value;
      props.onCommit?.(value);
    }

    input.addEventListener('focus', () => {
      if (!props.disabled) setOpen(true);
    });
    input.addEventListener('click', () => {
      if (!props.disabled && !open) setOpen(true);
    });
    input.addEventListener('input', () => {
      if (!open) setOpen(true);
      else renderPanel();
    });
    input.addEventListener('keydown', (event) => {
      if (event.isComposing || composing) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        commit(text());
      } else if (event.key === 'Escape') {
        input.value = String(props.value ?? '');
        setOpen(false);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (!open) setOpen(true);
      }
    });
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => { composing = false; });
    input.addEventListener('blur', () => {
      const value = text();
      if (value && value !== String(props.value ?? '')) props.onCommit?.(value);
      else input.value = String(props.value ?? '');
      setOpen(false);
    });
    caret.addEventListener('click', (event) => {
      event.preventDefault?.();
      if (props.disabled) return;
      if (open) {
        setOpen(false);
      } else {
        input.focus?.();
        setOpen(true);
      }
    });

    function render() {
      root.classList.toggle('is-disabled', Boolean(props.disabled));
      input.disabled = Boolean(props.disabled);
      input.placeholder = props.placeholder || '';
      items = Array.isArray(props.items) ? props.items : [];
      if (document.activeElement !== input) input.value = String(props.value ?? '');
      if (open) renderPanel();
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
