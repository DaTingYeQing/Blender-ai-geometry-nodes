/**
 * 扩展统一的返回结果形状。
 *
 * okRes  —— 正常返回：details.ok = true
 * errRes —— 错误返回：details.ok = false，并带 isError
 *
 * 所有扩展共用这一份，避免每个文件各写一遍。
 */

export function okRes(text: string, extra?: Record<string, unknown>) {
	return { content: [{ type: "text", text }], details: { ok: true, ...extra } };
}

export function errRes(text: string, extra?: Record<string, unknown>) {
	return { content: [{ type: "text", text }], details: { ok: false, ...extra }, isError: true };
}
