/* ===== 组装根共享：当前选中的工程名 =====
 * 只做进程内缓存，持久化在 <workflow.root>/current，由主进程读写。
 * 左侧下拉框是唯一写入方；运行入口只读，不替用户切换。
 */

let current = '';

export function getWorkflow() {
  return current;
}

export function setWorkflow(name) {
  current = String(name ?? '').trim();
}
