/* ===== 组件：删除 Agent 确认窗 =====
 * 只画标题 / 文案 / 取消 / 删除；是否打开由 panels 状态决定。
 * 删除按钮只发“已确认”的意图，真正落盘由团队切片与控制器负责。
 */

import { EVENTS } from '../../contracts/events.js';
import { createDom } from '../dom.js';

export function createDeleteConfirmDialog({ document }) {
  const { el } = createDom(document);

  return function deleteConfirmDialog(initialProps, ctx) {
    let props = initialProps;

    function t(text, vars) {
      return typeof props.translate === 'function' ? props.translate(text, vars) : text;
    }

    function panelId() {
      return props.panelId || 'deleteConfirm';
    }

    function close() {
      ctx?.requestFocus?.();
      ctx?.emit({ type: EVENTS.PANEL_CLOSE_CLICKED, payload: { id: panelId() } });
    }

    function submit() {
      if (!props.teamId) return;
      ctx?.requestFocus?.();
      ctx?.emit({
        type: EVENTS.TEAM_DELETE_SUBMITTED,
        payload: { teamId: props.teamId },
      });
      ctx?.emit({ type: EVENTS.PANEL_CLOSE_CLICKED, payload: { id: panelId() } });
    }

    const title = el('div', { className: 'dlg-title' });
    const text = el('p', { className: 'confirm-text' });
    const hint = el('p', { className: 'confirm-hint' });
    const cancel = el('button', {
      className: 'dlg-btn',
      attrs: { type: 'button' },
      on: { click: close },
    });
    const remove = el('button', {
      className: 'dlg-btn primary',
      attrs: { type: 'button' },
      on: { click: submit },
    });

    const root = el('div', { className: 'confirm-dialog' }, [
      title,
      text,
      hint,
      el('div', { className: 'confirm-actions' }, [cancel, remove]),
    ]);

    function render() {
      title.textContent = t('删除 Agent');

      const name = String(props.teamName || '').trim();
      text.textContent = name
        ? t('确定要删除「{name}」吗？', { name })
        : t('确定要删除这个 Agent 吗？');

      hint.textContent = t('删除后不可恢复。');
      cancel.textContent = t('取消');
      remove.textContent = t('删除');
      remove.disabled = !props.teamId;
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
