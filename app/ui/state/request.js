/* ===== 请求状态与 reducer 公共小工具 =====
 * 带在飞请求的切片（Agent 面板 / 会话 / 团队 / 工作区）共用的纯函数；
 * noChange / optionalId 也放在这里，各切片不再各抄一份。
 */

export function noChange(state) {
  return { state, commands: [] };
}

/** 可选字符串：空串与非法值都当作“没有”。 */
export function optionalId(value) {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** 只有“正在等这个 requestId”的结果才算数，其余一律过期。 */
export function isCurrent(request, requestId) {
  return requestId != null
    && request.status === 'loading'
    && request.requestId === requestId;
}

/** 读 requests 表里某一项；缺省视为 idle。 */
export function requestOf(requests, key) {
  return requests?.[key] || { status: 'idle' };
}

/** 更新 state[slice].requests[key]；slice 为 null 时写顶层 state.requests。 */
export function withRequest(state, slice, key, value) {
  if (slice == null) {
    return { ...state, requests: { ...state.requests, [key]: value } };
  }
  const target = state[slice] || {};
  return {
    ...state,
    [slice]: {
      ...target,
      requests: { ...(target.requests || {}), [key]: value },
    },
  };
}
