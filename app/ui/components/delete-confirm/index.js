/* ===== 删除确认组件注册 ===== */

import { DELETE_CONFIRM_COMPONENT } from '../../contracts/component-types.js';
import { createDeleteConfirmDialog } from './dialog.js';

/**
 * @param {{ registry: import('../../contracts/components.js').ComponentRegistry, document: Document }} deps
 */
export function registerDeleteConfirmComponents({ registry, document }) {
  registry.register(DELETE_CONFIRM_COMPONENT.DIALOG, createDeleteConfirmDialog({ document }));
}
