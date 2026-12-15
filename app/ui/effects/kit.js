/* ===== Effects 公共套件 =====
 * 命令 → 结果事件的样板收在一处：结果事件形状、失败负载（error + code/status）、
 * 未登记命令返回 false。各用例域只写 handlers。
 */

import { EVENT_KINDS } from '../contracts/events.js';

export function messageOf(error) {
  return String(error?.message || error || '');
}

/** 失败负载：错误文案 + TransportError 的 code / status（普通 Error 不带）。 */
export function failurePayload(error, extra = {}) {
  const payload = { ...extra, error: messageOf(error) };
  if (error?.code) payload.code = error.code;
  if (error?.status) payload.status = error.status;
  return payload;
}

/**
 * @param {{
 *   handlers: Record<string, (payload: any, command: any) => Promise<void> | void>,
 *   emit: (event: import('../contracts/events.js').UiEvent) => void,
 * }} deps
 */
export function createEffects({ handlers, emit }) {
  if (typeof emit !== 'function') throw new Error('createEffects: 需要注入 emit(event)');

  function emitResult(type, requestId, payload) {
    const event = { type, kind: EVENT_KINDS[type] || 'mutate', payload };
    if (requestId != null) event.requestId = requestId;
    emit(event);
  }

  function succeed(type, requestId, payload = {}) {
    emitResult(type, requestId, payload);
  }

  function fail(type, requestId, error, extra = {}) {
    emitResult(type, requestId, failurePayload(error, extra));
  }

  /** 未登记的命令返回 false，方便发现漏接。 */
  async function execute(command) {
    const handler = handlers[command?.type];
    if (!handler) return false;
    await handler(command.payload || {}, command);
    return true;
  }

  return { succeed, fail, execute };
}
