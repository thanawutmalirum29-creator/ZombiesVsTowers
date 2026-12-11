export class ApiError extends Error {
  constructor(code, message, status = 400, details = undefined) {
    super(message);
    this.name = 'ApiError';
    Object.assign(this, { code, status, details });
  }
}
export function requireValue(condition, code, message, status = 400) {
  if (!condition) throw new ApiError(code, message, status);
}
export function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), { status, headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin', ...headers,
  } });
}
export function errorResponse(error) {
  if (error instanceof ApiError || (error?.code && Number.isInteger(error?.status))) {
    return json({ error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } }, error.status,
      error.status === 429 || error.status === 503 ? { 'Retry-After': '60' } : {});
  }
  // Never return SQL, credentials, tokens or provider responses to a browser.
  return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'ระบบบันทึกข้อมูลไม่พร้อม กรุณาลองอีกครั้งด้วยรายการเดิม' } }, 503, { 'Retry-After': '60' });
}
