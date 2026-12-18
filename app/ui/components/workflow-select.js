/* ===== 组件：Workflow 选择器 =====
 * 侧栏标题行右侧的工程下拉，只在工作区显示。
 * 列表与当前值由组装根注入；选中通过 onSelect 回给组装根，写盘不在这里做。
 */

import { createDom } from './dom.js';

/**
 * @param {{
 *   document: Document,
 *   translate?: (text: string) => string,
 *   items?: Array<{ value: string, text: string }>,
 *   placeholder?: string,
 *   onSelect?: ((item: { value: string, text: string }) => void) | null,
 *   onOpen?: (() => void) | null,
 * }} options
 */
export function createWorkflowSelect({
  document,
  translate = (text) => text,
  items = [],
  placeholder = '',
  onSelect = null,
  onOpen = null,
}) {
  const { el } = createDom(document);
  const label = placeholder ? translate(placeholder) : '';

  const wrap = el('div', { className: 'ti-dd workflow-dd' });
  const btn = el('button', {
    className: 'ti-dd-btn',
    attrs: {
      type: 'button',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      'aria-label': label,
    },
  });
  const text = el('span', { className: 'ti-dd-text', text: label });
  const caret = el('span', { className: 'ti-dd-caret' });
  btn.appendChild(text);
  btn.appendChild(caret);

  const panel = el('div', { className: 'ti-dd-panel', attrs: { role: 'listbox' } });
  wrap.appendChild(btn);
  wrap.appendChild(panel);

  let value = '';
  let optionItems = Array.isArray(items) ? items : [];
  let optionEls = [];

  function labelOf(item) {
    return String(item?.text ?? item?.value ?? '');
  }

  function renderOptions() {
    optionEls = optionItems.map((item) => {
      const active = String(item.value) === String(value);
      const option = el('button', {
        className: active ? 'ti-dd-option active' : 'ti-dd-option',
        text: labelOf(item),
        attrs: { type: 'button', role: 'option', 'aria-selected': String(active) },
      });
      option.addEventListener('click', () => {
        value = String(item.value);
        text.textContent = labelOf(item);
        renderOptions();
        close();
        btn.focus?.();
        if (typeof onSelect === 'function') onSelect({ value, text: labelOf(item) });
      });
      return option;
    });
    panel.replaceChildren(...optionEls);
  }

  function setItems(next) {
    optionItems = Array.isArray(next) ? next : [];
    renderOptions();
  }

  /** 设置当前值；传空串回到占位文案（初始未选择的状态）。 */
  function setValue(next) {
    value = String(next ?? '').trim();
    const hit = optionItems.find((item) => String(item.value) === value);
    text.textContent = hit ? labelOf(hit) : (value || label);
    renderOptions();
  }

  function open() {
    wrap.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    if (typeof onOpen === 'function') onOpen();
  }

  function close() {
    wrap.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
  }

  function toggle() {
    if (btn.disabled) return;
    if (wrap.classList.contains('open')) close();
    else open();
  }

  function onDocPointer(event) {
    if (!wrap.contains(event.target)) close();
  }

  function onKeydown(event) {
    if (event.key === 'Escape') {
      close();
      btn.focus?.();
    }
  }

  function setDisabled(disabled) {
    const next = Boolean(disabled);
    wrap.classList.toggle('is-disabled', next);
    btn.disabled = next;
    btn.setAttribute('aria-disabled', String(next));
    if (next) close();
  }

  btn.addEventListener('click', toggle);
  wrap.addEventListener('keydown', onKeydown);
  document.addEventListener?.('mousedown', onDocPointer);
  renderOptions();

  return {
    el: wrap,
    setDisabled,
    getValue: () => value,
    setItems,
    setValue,
    destroy() {
      document.removeEventListener?.('mousedown', onDocPointer);
      wrap.remove();
    },
  };
}
