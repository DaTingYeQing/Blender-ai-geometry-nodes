/* ===== 画布组件入口 =====
 * 组件属于画布页面：区域直接从这里取工厂，不再登记到全局注册表。
 */

export { createCanvasScene } from './scene.js';
export { createCanvasEdgeLayer } from './edge-layer.js';
export { createCanvasNode } from './node.js';
