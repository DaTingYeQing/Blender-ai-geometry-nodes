/* ===== 组件：侧栏左下角 Flow 状态器 =====
 * 只按 props.items 画：running / done / error。
 * 哪些 Agent 在列表里、状态从哪来，由区域和快照决定；组件不读运行状态。
 * 点击跳转等动作等接入运行快照时再加，现在只提供视觉。
 */

import { EVENTS } from '../../contracts/events.js';
import { createDom } from '../dom.js';
import { createIcon } from '../icons.js';

const ROW_STATES = new Set(['running', 'done', 'error']);

export function createFlowStatus({ document }) {
  const { el, clear } = createDom(document);

  return function flowStatus(initialProps, ctx) {
    let props = initialProps;
    const root = el('div', {
      className: 'flow-status-list',
      attrs: { 'aria-live': 'polite' },
    });

    let mode = '';
    let structureKey = '';
    let emptyText = '';
    /** @type {Array<{ el: any, state: any, label: any, time: any }>} */
    let rows = [];

    function t(text) {
      return typeof props.translate === 'function' ? props.translate(text) : text;
    }

    function labelOf(state) {
      if (state === 'running') return t('工作中');
      if (state === 'done') return t('已完成');
      return t('失败');
    }

    function timeOf(item) {
      const ms = Number(item?.elapsedMs);
      if (!Number.isFinite(ms) || ms <= 0) return '';
      const total = Math.floor(ms / 1000);
      const mm = String(Math.floor(total / 60)).padStart(2, '0');
      const ss = String(total % 60).padStart(2, '0');
      return `${mm}:${ss}`;
    }

    function titleOf(item) {
      return item?.message ? String(item.message) : '';
    }

    /* 只有跑完、且拿得到这次会话的 piSessionId，才能一键设为复用。 */
    function canReuse(item) {
      return item?.state === 'done'
        && Boolean(item.sessionId)
        && Boolean(item.nodeId)
        && Boolean(item.agentId);
    }

    /* 铅笔：展开右侧卡片的默认屏（打字框），并把这次完成的会话设为下一次复用。 */
    function reuse(item) {
      if (!canReuse(item)) return;
      ctx?.requestFocus?.();
      ctx?.emit({
        type: EVENTS.TEAM_FOCUS_CHANGED,
        payload: {
          teamId: item.agentId,
          nodeId: item.nodeId,
          edgeId: null,
          pane: 'default',
        },
      });
      ctx?.emit({
        type: EVENTS.NODE_SESSION_CHANGED,
        payload: {
          nodeId: item.nodeId,
          sessionMode: 'reuse',
          sessionId: item.sessionId,
        },
      });
    }

    /* 点击复用侧栏的“查看对话”：只带节点身份，会话由结果屏自己定位。
     * mutate 需要区域是聚焦末端，先请求聚焦再发（和侧栏卡片同一套）。 */
    function open(item) {
      if (!item?.nodeId || !item?.agentId) return;
      ctx?.requestFocus?.();
      ctx?.emit({
        type: EVENTS.TEAM_FOCUS_CHANGED,
        payload: {
          teamId: item.agentId,
          nodeId: item.nodeId,
          edgeId: null,
          pane: 'result',
        },
      });
    }

    function buildRow(item) {
      const row = el('div', {
        className: `flow-row ${item.state}`,
        attrs: {
          'data-agent': item.id || '',
          'data-node': item.nodeId || '',
          role: 'button',
          tabindex: '0',
        },
        on: {
          click: () => open(item),
          keydown: (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            open(item);
          },
        },
      });

      if (item.state === 'running') {
        row.appendChild(el('span', { className: 'flow-dot' }));
      } else {
        row.appendChild(createIcon(document, item.state === 'done' ? 'check' : 'alert', {
          className: 'flow-ico',
        }));
      }

      row.appendChild(el('span', { className: 'flow-name', text: item.name || '' }));

      const enabled = canReuse(item);
      const pencil = el('button', {
        className: 'flow-edit',
        attrs: {
          type: 'button',
          'aria-label': t('复用这次对话'),
          title: t('复用这次对话'),
          'aria-disabled': String(!enabled),
        },
        on: {
          click: (event) => {
            event.stopPropagation?.();
            reuse(item);
          },
          keydown: (event) => event.stopPropagation?.(),
        },
      }, createIcon(document, 'pencil', { className: 'flow-edit-ico' }));
      pencil.disabled = !enabled;
      row.appendChild(pencil);

      const label = el('span', {
        className: `flow-state flow-state--${item.state}`,
        text: labelOf(item.state),
      });
      row.appendChild(label);

      const time = el('span', { className: 'flow-time', text: timeOf(item) });
      time.hidden = !time.textContent;
      row.appendChild(time);

      if (item.state === 'running') row.appendChild(el('span', { className: 'flow-bar' }));

      const title = titleOf(item);
      if (title) row.setAttribute('title', title);

      return { el: row, state: item.state, label, time };
    }

    function renderEmpty() {
      const text = t('暂无运行中的 Agent');
      if (mode === 'empty' && emptyText === text) return;
      mode = 'empty';
      emptyText = text;
      structureKey = '';
      rows = [];
      clear(root);
      root.appendChild(el('div', { className: 'flow-empty', text }));
    }

    function renderList(items) {
      const key = items
        .map((item) => `${item.id || ''}\u001f${item.state}\u001f${item.name || ''}\u001f${item.nodeId || ''}\u001f${item.sessionId || ''}\u001f${titleOf(item)}`)
        .join('\u001e');

      if (mode === 'list' && key === structureKey && rows.length === items.length) {
        /* 结构没变：只更新会变的文案，DOM 和动画都不重建。 */
        items.forEach((item, index) => {
          const row = rows[index];
          row.label.textContent = labelOf(item.state);
          const time = timeOf(item);
          row.time.textContent = time;
          row.time.hidden = !time;
        });
        return;
      }

      mode = 'list';
      structureKey = key;
      clear(root);
      rows = items.map((item) => {
        const built = buildRow(item);
        root.appendChild(built.el);
        return built;
      });
    }

    function render() {
      const items = Array.isArray(props.items)
        ? props.items.filter((item) => item && ROW_STATES.has(item.state))
        : [];

      if (!items.length) renderEmpty();
      else renderList(items);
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
