// Static files never enter this Function. The reviewed _routes.json restricts
// it to /api/* and every accepted request uses the original game Worker/D1.
// Keep URL, Origin, cookies and CSRF headers intact: rewriting Origin would
// bypass the server's existing cross-site protections.
const allowedOrigin = value => typeof value === 'string'
  && /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.pages\.dev$/.test(value);
function failure(code, message, status) {
  return Response.json({ error: { code, message } }, { status, headers: {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
    ...(status === 503 ? { 'Retry-After': '60' } : {}),
  } });
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  if (!allowedOrigin(env.PAGES_ORIGIN) || url.origin !== env.PAGES_ORIGIN)
    return failure('INVALID_ORIGIN', 'คำขอนี้ไม่ได้มาจากเว็บไซต์เกม', 403);
  if (!url.pathname.startsWith('/api/')) return failure('NOT_FOUND', 'ไม่พบคำสั่งนี้', 404);
  if (!['GET', 'POST'].includes(request.method)) return failure('METHOD_NOT_ALLOWED', 'ไม่รองรับวิธีเรียกนี้', 405);
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin)
      return failure('INVALID_ORIGIN', 'คำขอนี้ไม่ได้มาจากเว็บไซต์เกม', 403);
    if (['cross-site', 'none'].includes(request.headers.get('Sec-Fetch-Site')))
      return failure('CSRF_REJECTED', 'คำขอไม่ผ่านการตรวจสอบเว็บไซต์', 403);
    if (Number(request.headers.get('Content-Length')) > 16384)
      return failure('BODY_TOO_LARGE', 'ข้อมูลคำขอใหญ่เกินกำหนด', 413);
  }
  if (!env.GAME_SERVICE || typeof env.GAME_SERVICE.fetch !== 'function')
    return failure('GAME_SERVICE_UNAVAILABLE', 'ระบบบันทึกข้อมูลไม่พร้อม กรุณาลองรายการเดิมอีกครั้ง', 503);
  try {
    // No public-network fallback, retries, token copying, CORS relaxation or
    // alternate database. Manual redirects preserve the real OAuth callback.
    const response = await env.GAME_SERVICE.fetch(new Request(request, { redirect: 'manual' }));
    const outgoing = new Response(response.body, response);
    outgoing.headers.set('Cache-Control', 'no-store');
    return outgoing;
  } catch {
    return failure('GAME_SERVICE_UNAVAILABLE', 'ระบบบันทึกข้อมูลไม่พร้อม กรุณาลองรายการเดิมอีกครั้ง', 503);
  }
}
