/* ===== 组件契约 =====
 * component.md：组件只根据 props 渲染 DOM，通过 ctx.emit 发事件。
 * 组件属于页面：页面直接调用自己组件目录里的工厂，不再经过类型名注册表。
 * 只有类型，运行时不产生代码；新 UI 层不出现 innerHTML / eval / document.write。
 */

/**
 * @typedef {Object} ComponentContext
 * @property {(event: import('./events.js').UiEvent) => void} emit
 * @property {() => void} requestFocus
 */

/**
 * @typedef {Object} ComponentHandle
 * @property {(props: object) => void} update
 * @property {() => void} destroy
 */

/**
 * 工厂返回 { el } 加上 update / destroy；组件可以额外暴露方法（如 focus）。
 * @typedef {(props: object, ctx: ComponentContext) => ({ el: HTMLElement } & ComponentHandle)} ComponentFactory
 */

export {};
