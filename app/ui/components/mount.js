/* ===== 挂载组件 =====
 * 组件属于页面：页面直接调用自己组件目录里的工厂，不再有全局注册表与类型名。
 * 这里只保留一层故障隔离：单个组件抛错只降级它自己，不带走整个页面。
 */

/**
 * @param {import('../contracts/components.js').ComponentFactory} factory
 * @param {object} props
 * @param {import('../contracts/components.js').ComponentContext} ctx
 * @param {{ document: Document, name?: string, onError?: (name: string, error: unknown) => void }} options
 */
export function mountComponent(factory, props, ctx, { document: doc, name = 'component', onError } = {}) {
  if (!doc) throw new Error('mountComponent: 需要 document');

  function report(error) {
    try {
      onError?.(name, error);
    } catch {
      /* 记录员自己坏了，不影响降级。 */
    }
  }

  function errorPlaceholder(error) {
    report(error);
    const el = doc.createElement('div');
    el.className = 'component-error';
    el.setAttribute('role', 'alert');
    el.setAttribute('data-component', name);
    el.textContent = `组件渲染失败：${name}`;
    return {
      el,
      update() {},
      destroy() {
        el.remove?.();
      },
    };
  }

  function showInside(el) {
    el.className = 'component-error';
    el.setAttribute('role', 'alert');
    el.setAttribute('data-component', name);
    el.replaceChildren(doc.createTextNode(`组件渲染失败：${name}`));
  }

  let handle;
  try {
    handle = factory(props, ctx);
    if (!handle || !handle.el) throw new Error('工厂没有返回 { el }');
  } catch (error) {
    return errorPlaceholder(error);
  }

  let broken = false;
  return {
    /* 组件自己的额外能力（如 focus）原样转发，只替换 update / destroy。 */
    ...handle,
    el: handle.el,
    update(nextProps) {
      if (broken || typeof handle.update !== 'function') return;
      try {
        handle.update(nextProps);
      } catch (error) {
        broken = true;
        report(error);
        showInside(handle.el);
      }
    },
    destroy() {
      try {
        handle.destroy?.();
      } catch (error) {
        report(error);
      }
    },
  };
}
