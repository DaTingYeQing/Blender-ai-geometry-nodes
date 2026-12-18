/* ===== 区域：更新窗口 =====
 * 纯视图：状态由 composition/update.js 投影进来，这里只负责顶栏按钮和弹窗的
 * 渲染、显隐、焦点与点击回传。不拉取、不下载、不读宿主。
 *
 * view 形状：
 *   { phase, version, current, latest }
 * phase: idle / checking / available
 */

/**
 * @param {{
 *   document: Document,
 *   container: HTMLElement,
 *   overlay: HTMLElement,
 *   chip: HTMLElement,
 *   translate?: (text: string, vars?: Record<string, unknown>) => string,
 *   handlers?: {
 *     onCheck?: () => void,
 *     onStart?: () => void,
 *     onClose?: () => void,
 *   },
 * }} options
 */
export function createUpdatePanelRegion({
  document: doc,
  container,
  overlay,
  chip,
  translate = (text) => text,
  handlers = {},
}) {
  if (!doc) throw new Error('createUpdatePanelRegion: 需要 document');
  if (!container) throw new Error('createUpdatePanelRegion: 需要容器');
  if (!overlay) throw new Error('createUpdatePanelRegion: 需要遮罩');
  if (!chip) throw new Error('createUpdatePanelRegion: 需要顶栏按钮');

  const t = translate;
  const { onCheck, onStart, onClose } = handlers;

  const chipVersion = doc.getElementById('updateChipVersion');
  const chipDot = doc.getElementById('updateChipDot');

  let view = { phase: 'idle', version: '' };
  let opened = false;
  let primaryButton = null;

  /* ---------- DOM ---------- */

  function el(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function button(label, className, handler) {
    const node = el('button', `dlg-btn${className ? ` ${className}` : ''}`, label);
    node.setAttribute('type', 'button');
    node.addEventListener('click', handler);
    return node;
  }

  const closeButton = el('button', 'm-close', '✕');
  closeButton.setAttribute('type', 'button');
  closeButton.setAttribute('aria-label', t('关闭'));
  closeButton.addEventListener('click', () => close());

  const body = el('div', 'update-body');
  const actions = el('div', 'update-actions');
  container.replaceChildren(closeButton, body, actions);
  container.setAttribute('role', 'dialog');
  container.setAttribute('aria-modal', 'true');
  container.setAttribute('aria-labelledby', 'updateTitle');

  /* ---------- 显隐 ---------- */

  function focusPrimary() {
    primaryButton?.focus?.();
  }

  function open() {
    if (opened) return;
    opened = true;
    overlay.classList.add('open');
    chip.setAttribute('aria-expanded', 'true');
    renderBody();
    focusPrimary();
  }

  function close() {
    if (!opened) return;
    opened = false;
    overlay.classList.remove('open');
    chip.setAttribute('aria-expanded', 'false');
    onClose?.();
    chip.focus?.();
  }

  function isOpen() {
    return opened;
  }

  /* ---------- 顶栏按钮 ---------- */

  function renderChip() {
    const phase = view.phase;
    const label = view.version ? `v${view.version}` : t('开发版');
    if (chipVersion) chipVersion.textContent = label;

    chip.classList.toggle('is-checking', phase === 'checking');
    chip.classList.toggle('has-update', phase === 'available');
    if (chipDot) chipDot.hidden = phase !== 'available';

    chip.disabled = phase === 'checking';
    const title = phase === 'checking'
      ? t('正在检查更新…')
      : phase === 'available'
        ? t('有新版本可用')
        : t('检查更新');
    chip.setAttribute('title', title);
    chip.setAttribute('aria-label', title);
  }

  /* ---------- 弹窗内容 ---------- */

  function title(text) {
    const node = el('h2', 'update-title', text);
    node.id = 'updateTitle';
    return node;
  }

  function renderAvailable() {
    body.replaceChildren(title(t('发现新版本')));

    if (view.current || view.latest) {
      body.appendChild(el(
        'p',
        'update-sub',
        `${view.current ? `v${view.current}` : '?'} → ${view.latest ? `v${view.latest}` : '?'}`,
      ));
    }

    body.appendChild(el('p', 'update-note', t('用户数据、工作区和已有配置不会被删除。')));

    const start = button(t('去下载'), 'primary', () => onStart?.());
    primaryButton = start;
    actions.replaceChildren(start, button(t('稍后'), '', () => close()));
  }

  function renderBody() {
    primaryButton = null;
    switch (view.phase) {
      case 'available':
        renderAvailable();
        break;
      default:
        body.replaceChildren();
        actions.replaceChildren();
        break;
    }
  }

  /* ---------- 事件 ---------- */

  chip.addEventListener('click', () => {
    const phase = view.phase;
    if (phase === 'idle') {
      onCheck?.();
      return;
    }
    if (phase === 'checking') return;
    open();
  });

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });

  function onKeydown(event) {
    if (event.key !== 'Escape' || !opened) return;
    event.preventDefault?.();
    close();
  }
  doc.addEventListener('keydown', onKeydown);

  /* ---------- 对外 ---------- */

  function update(next) {
    view = next || { phase: 'idle', version: '' };
    closeButton.setAttribute('aria-label', t('关闭'));
    renderChip();
    if (opened) renderBody();
  }

  chip.setAttribute('aria-expanded', 'false');
  update(view);

  return {
    el: container,
    update,
    open,
    close,
    isOpen,
    destroy() {
      doc.removeEventListener('keydown', onKeydown);
      overlay.classList.remove('open');
      container.replaceChildren();
    },
  };
}
