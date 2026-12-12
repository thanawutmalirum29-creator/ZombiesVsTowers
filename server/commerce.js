import { ApiError, requireValue } from './errors.js';
import { onlyKeys, encoder } from './security.js';
import { activeSessionSql, activeSessionArgs } from './repository.js';
import { commerceProduct, commerceReadiness, publicCommerceCatalog } from './commerceCatalog.js';

const idKey = value => typeof value === 'string' && /^[A-Za-z0-9_-]{16,96}$/.test(value);
const stripeId = (value, prefix) => typeof value === 'string' && new RegExp('^' + prefix + '_[A-Za-z0-9_]{4,160}$').test(value);
const checkoutUrl = value => {
  try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === 'checkout.stripe.com' && !url.port && !url.username && !url.password && url.pathname.startsWith('/c/pay/'); }
  catch { return false; }
};
const failProvider = () => new ApiError('PAYMENT_PROVIDER_UNAVAILABLE', 'ผู้ให้บริการชำระเงินยังไม่พร้อม กรุณาลองรายการเดิมอีกครั้ง', 503);

async function boundedText(response, maxBytes) {
  if (Number(response.headers.get('Content-Length')) > maxBytes) throw failProvider();
  const reader = response.body?.getReader();
  requireValue(reader, 'INVALID_PROVIDER_BODY', 'ข้อมูลผู้ให้บริการไม่ถูกต้อง', 502);
  const decoder = new TextDecoder('utf-8', { fatal: true }); let text = '', bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) { await reader.cancel(); throw failProvider(); }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally { reader.releaseLock(); }
}

async function stripeRequest(path, { config, fetcher = fetch, form, idempotencyKey }) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetcher('https://api.stripe.com/v1/' + path, { method: form ? 'POST' : 'GET', redirect: 'error',
      signal: controller.signal, headers: { Authorization: 'Bearer ' + config.commerce.secretKey,
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': idempotencyKey } : {}) },
      ...(form ? { body: form.toString() } : {}) });
    if (!response.ok || !(response.headers.get('Content-Type') || '').includes('application/json')) throw failProvider();
    const text = await boundedText(response, 65536);
    try { return JSON.parse(text); } catch { throw failProvider(); }
  } catch (error) { if (error instanceof ApiError) throw error; throw failProvider(); }
  finally { clearTimeout(timer); }
}

function publicIntent(row, replayed = false) {
  return { intentId: row.id, productId: row.product_id, status: row.status, expiresAt: row.expires_at,
    checkoutUrl: row.status === 'ready' && checkoutUrl(row.checkout_url) ? row.checkout_url : null,
    price: { currency: row.currency, amountMinor: row.amount_minor }, replayed };
}

export async function commerceAccount({ repository, auth, config, settings }) {
  const [entitlements, selected] = await Promise.all([
    repository.all("SELECT product_id,status,granted_at FROM purchase_entitlements WHERE player_id=? AND status='active' ORDER BY granted_at", auth.player_id),
    repository.first('SELECT frame_product_id,badge_product_id FROM commerce_personalization WHERE player_id=?', auth.player_id),
  ]);
  const owned = new Set(entitlements.map(item => item.product_id));
  return { ...publicCommerceCatalog(config, settings), entitlements,
    selected: { frame: owned.has(selected?.frame_product_id) ? selected.frame_product_id : null,
      badge: owned.has(selected?.badge_product_id) ? selected.badge_product_id : null } };
}

export async function equipCosmetic(body, { repository, auth, now }) {
  onlyKeys(body, ['slot', 'productId']);
  requireValue(['frame', 'badge'].includes(body.slot) && (body.productId === null || commerceProduct(body.productId)?.kind === body.slot),
    'INVALID_COSMETIC', 'ของตกแต่งไม่ตรงช่องที่เลือก');
  const column = body.slot === 'frame' ? 'frame_product_id' : 'badge_product_id';
  const result = await repository.run(`INSERT INTO commerce_personalization(player_id,${column},updated_at)
    SELECT ?,?,? WHERE ${activeSessionSql} AND (? IS NULL OR EXISTS(SELECT 1 FROM purchase_entitlements WHERE player_id=? AND product_id=? AND status='active'))
    ON CONFLICT(player_id) DO UPDATE SET ${column}=excluded.${column},updated_at=excluded.updated_at`,
  auth.player_id, body.productId, now, ...activeSessionArgs(auth, now), body.productId, auth.player_id, body.productId);
  requireValue(result.meta.changes === 1, 'COSMETIC_NOT_OWNED', 'บัญชีนี้ยังไม่มีสิทธิ์ใช้ของตกแต่งนี้', 403);
  return { equipped: true, slot: body.slot, productId: body.productId };
}

export async function purchaseIntent(body, { repository, auth, config, settings, now, fetcher = fetch }) {
  onlyKeys(body, ['productId', 'idempotencyKey']);
  const product = commerceProduct(body.productId);
  requireValue(product, 'UNKNOWN_PRODUCT', 'ไม่พบสินค้านี้');
  requireValue(idKey(body.idempotencyKey), 'IDEMPOTENCY_REQUIRED', 'รหัสรายการไม่ถูกต้อง');
  requireValue(commerceReadiness(config, settings).checkoutReady, 'PURCHASES_DISABLED', 'ร้านค้ายังไม่เปิดรับชำระเงิน', 503);
  const price = config.commerce.prices[product.id];
  requireValue(price, 'PRODUCT_UNAVAILABLE', 'สินค้านี้ยังไม่เปิดจำหน่าย', 409);
  let intent = await repository.first('SELECT * FROM purchase_intents WHERE player_id=? AND idempotency_key=?', auth.player_id, body.idempotencyKey);
  const replayed = Boolean(intent);
  if (intent) requireValue(intent.product_id === product.id, 'IDEMPOTENCY_CONFLICT', 'รหัสรายการนี้ใช้กับสินค้าอื่นแล้ว', 409);
  if (intent && ['pending', 'ready'].includes(intent.status) && intent.expires_at <= now) {
    await repository.run("UPDATE purchase_intents SET status='expired',checkout_url=NULL,updated_at=? WHERE id=? AND status IN ('pending','ready') AND expires_at<=?", now, intent.id, now);
    return publicIntent(await repository.first('SELECT * FROM purchase_intents WHERE id=?', intent.id), true);
  }
  if (!intent) {
    await repository.run("UPDATE purchase_intents SET status='expired',checkout_url=NULL,updated_at=? WHERE player_id=? AND status IN ('pending','ready') AND expires_at<=?", now, auth.player_id, now);
    requireValue(!await repository.first("SELECT id FROM purchase_entitlements WHERE player_id=? AND product_id=? AND status='active'", auth.player_id, product.id),
      'PRODUCT_ALREADY_OWNED', 'คุณมีสินค้านี้แล้ว', 409);
    const id = crypto.randomUUID();
    try {
      const result = await repository.run(`INSERT INTO purchase_intents(id,player_id,product_id,idempotency_key,provider,mode,price_id,currency,amount_minor,status,created_at,expires_at,updated_at)
        SELECT ?,?,?,?,'stripe',?,?,?,?,'pending',?,?,? WHERE ${activeSessionSql}
        AND NOT EXISTS(SELECT 1 FROM purchase_entitlements WHERE player_id=? AND product_id=? AND status='active')
        AND (SELECT COUNT(*) FROM purchase_intents WHERE player_id=? AND created_at>?)<5`,
      id, auth.player_id, product.id, body.idempotencyKey, config.commerce.mode, price.priceId, price.currency, price.amountMinor,
      now, now + 2100000, now, ...activeSessionArgs(auth, now), auth.player_id, product.id, auth.player_id, now - 86400000);
      requireValue(result.meta.changes === 1, 'PURCHASE_LIMIT', 'ยังสร้างรายการใหม่ไม่ได้ กรุณาตรวจรายการเดิมหรือกลับมาใหม่', 429);
    } catch (error) {
      const same = await repository.first('SELECT * FROM purchase_intents WHERE player_id=? AND idempotency_key=?', auth.player_id, body.idempotencyKey);
      if (!same) {
        if (error instanceof ApiError) throw error;
        throw new ApiError('PURCHASE_PENDING', 'มีรายการสินค้านี้รอชำระอยู่ กรุณาใช้รายการเดิม', 409);
      }
      requireValue(same.product_id === product.id, 'IDEMPOTENCY_CONFLICT', 'รหัสรายการนี้ใช้กับสินค้าอื่นแล้ว', 409);
    }
    intent = await repository.first('SELECT * FROM purchase_intents WHERE player_id=? AND idempotency_key=?', auth.player_id, body.idempotencyKey);
  }
  if (intent.status !== 'pending') return publicIntent(intent, replayed);
  requireValue(intent.expires_at > now && intent.mode === config.commerce.mode, 'PURCHASE_EXPIRED', 'รายการชำระเงินหมดอายุ กรุณาสร้างรายการใหม่', 409);
  // Every retry uses the persisted server intent, including its original price
  // and expiry. A lost provider response cannot create another Checkout session.
  const form = new URLSearchParams({ mode: 'payment', 'line_items[0][price]': intent.price_id, 'line_items[0][quantity]': '1',
    success_url: config.origin + '/?purchase=return', cancel_url: config.origin + '/?purchase=cancel',
    client_reference_id: intent.id, expires_at: String(Math.floor(intent.expires_at / 1000)),
    'metadata[intent_id]': intent.id, 'metadata[application]': 'zvt-cosmetics', 'metadata[environment]': config.environment,
    'payment_intent_data[metadata][intent_id]': intent.id, 'payment_intent_data[metadata][application]': 'zvt-cosmetics',
    'payment_intent_data[metadata][environment]': config.environment });
  const session = await stripeRequest('checkout/sessions', { config, fetcher, form, idempotencyKey: 'zvt:' + intent.id });
  requireValue(stripeId(session.id, 'cs') && checkoutUrl(session.url) && session.mode === 'payment'
    && session.livemode === (intent.mode === 'LIVE') && session.client_reference_id === intent.id
    && session.metadata?.intent_id === intent.id && session.metadata?.application === 'zvt-cosmetics'
    && session.metadata?.environment === config.environment && session.currency === intent.currency
    && session.amount_total === intent.amount_minor, 'PAYMENT_PROVIDER_MISMATCH', 'ข้อมูลชำระเงินไม่ตรงสินค้า กรุณาติดต่อผู้ดูแล', 502);
  await repository.run("UPDATE purchase_intents SET provider_session_id=?,checkout_url=?,status='ready',updated_at=? WHERE id=? AND status='pending' AND (provider_session_id IS NULL OR provider_session_id=?)",
    session.id, session.url, now, intent.id, session.id);
  return publicIntent(await repository.first('SELECT * FROM purchase_intents WHERE id=?', intent.id), replayed);
}

export async function purchaseStatus(intentId, { repository, auth }) {
  requireValue(idKey(intentId), 'INVALID_PURCHASE', 'รหัสรายการไม่ถูกต้อง');
  const intent = await repository.first('SELECT * FROM purchase_intents WHERE id=? AND player_id=?', intentId, auth.player_id);
  requireValue(intent, 'PURCHASE_NOT_FOUND', 'ไม่พบรายการนี้', 404);
  return publicIntent(intent, true);
}

export async function verifyStripeEvent(request, { secret, now }) {
  requireValue(typeof secret === 'string' && /^whsec_[A-Za-z0-9]{16,}$/.test(secret), 'PAYMENTS_NOT_CONFIGURED', 'ยังไม่ได้ตั้งค่าผู้ให้บริการ', 503);
  requireValue(request.method === 'POST' && (request.headers.get('Content-Type') || '').split(';')[0] === 'application/json', 'INVALID_WEBHOOK', 'ข้อมูลการแจ้งชำระเงินไม่ถูกต้อง', 400);
  const header = request.headers.get('Stripe-Signature') || '';
  requireValue(header.length <= 2048, 'INVALID_SIGNATURE', 'ลายเซ็นไม่ถูกต้อง', 400);
  const parts = header.split(',').map(part => part.trim().split('='));
  const stamps = parts.filter(([key]) => key === 't'), signatures = parts.filter(([key, value]) => key === 'v1' && /^[a-f0-9]{64}$/.test(value));
  requireValue(stamps.length === 1 && /^\d{10,12}$/.test(stamps[0][1]) && signatures.length > 0 && signatures.length <= 8,
    'INVALID_SIGNATURE', 'ลายเซ็นไม่ถูกต้อง', 400);
  const timestamp = Number(stamps[0][1]);
  requireValue(Math.abs(Math.floor(now / 1000) - timestamp) <= 300, 'WEBHOOK_EXPIRED', 'การแจ้งชำระเงินหมดอายุ', 400);
  const raw = await boundedText(request, 65536);
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  let valid = false;
  for (const [, signature] of signatures) valid = await crypto.subtle.verify('HMAC', key,
    Uint8Array.from(signature.match(/../g).map(hex => Number.parseInt(hex, 16))), encoder.encode(timestamp + '.' + raw)) || valid;
  requireValue(valid, 'INVALID_SIGNATURE', 'ลายเซ็นไม่ถูกต้อง', 400);
  let event; try { event = JSON.parse(raw); } catch { throw new ApiError('INVALID_WEBHOOK', 'ข้อมูลการแจ้งชำระเงินไม่ถูกต้อง', 400); }
  requireValue(event && stripeId(event.id, 'evt') && typeof event.type === 'string' && event.type.length < 100 && event.data?.object,
    'INVALID_WEBHOOK', 'ข้อมูลการแจ้งชำระเงินไม่ถูกต้อง', 400);
  return event;
}

function matchIntent(intent, session, config) {
  const line = session.line_items?.data;
  requireValue(session.mode === 'payment' && session.status === 'complete' && session.payment_status === 'paid'
    && session.livemode === (intent.mode === 'LIVE') && session.livemode === (config.commerce.mode === 'LIVE')
    && session.client_reference_id === intent.id && session.metadata?.intent_id === intent.id
    && session.metadata?.application === 'zvt-cosmetics' && session.metadata?.environment === config.environment
    && session.currency === intent.currency && session.amount_total === intent.amount_minor
    && (!intent.provider_session_id || intent.provider_session_id === session.id)
    && stripeId(session.payment_intent, 'pi') && Array.isArray(line) && line.length === 1 && session.line_items.has_more === false
    && line[0].quantity === 1 && line[0].price?.id === intent.price_id && line[0].price?.currency === intent.currency
    && line[0].price?.unit_amount === intent.amount_minor && line[0].amount_total === intent.amount_minor,
  'PAYMENT_VERIFICATION_FAILED', 'ข้อมูลชำระเงินไม่ตรงรายการ', 409);
}

async function fulfill(event, context) {
  const { repository, config, now, fetcher } = context;
  const sessionId = event.data.object.id;
  requireValue(stripeId(sessionId, 'cs'), 'INVALID_WEBHOOK', 'รหัสชำระเงินไม่ถูกต้อง', 400);
  const session = await stripeRequest('checkout/sessions/' + encodeURIComponent(sessionId) + '?expand%5B%5D=line_items', { config, fetcher });
  requireValue(session.id === sessionId && idKey(session.metadata?.intent_id), 'PAYMENT_VERIFICATION_FAILED', 'ข้อมูลรายการไม่ถูกต้อง', 409);
  const intent = await repository.first('SELECT * FROM purchase_intents WHERE id=?', session.metadata.intent_id);
  requireValue(intent, 'PURCHASE_NOT_FOUND', 'ไม่พบรายการชำระเงิน', 409);
  matchIntent(intent, session, config);
  // A refund or dispute is sticky even when callbacks arrive out of order.
  const grant = "EXISTS(SELECT 1 FROM purchase_intents i JOIN players p ON p.id=i.player_id WHERE i.id=? AND i.status!='revoked' AND p.status='active')";
  const receipt = 'stripe:' + session.id;
  await repository.batch([
    repository.statement(`INSERT INTO payment_transactions(id,player_id,provider,provider_transaction_id,product_id,status,currency,amount_minor,created_at)
      SELECT ?,?,'stripe',?,?,CASE WHEN status='revoked' THEN 'revoked' ELSE 'paid' END,?,?,? FROM purchase_intents WHERE id=?
      ON CONFLICT(provider,provider_transaction_id) DO NOTHING`,
    receipt, intent.player_id, session.id, intent.product_id, intent.currency, intent.amount_minor, now, intent.id),
    repository.statement(`INSERT INTO purchase_entitlements(id,player_id,product_id,provider,provider_transaction_id,status,granted_at)
      SELECT ?,?,?,'stripe',?,'active',? WHERE ${grant}
      AND EXISTS(SELECT 1 FROM payment_transactions WHERE id=? AND player_id=? AND status='paid')
      AND NOT EXISTS(SELECT 1 FROM purchase_entitlements WHERE player_id=? AND product_id=? AND status='active')
      ON CONFLICT(provider,provider_transaction_id) DO NOTHING`,
    receipt, intent.player_id, intent.product_id, session.id, now, intent.id, receipt, intent.player_id, intent.player_id, intent.product_id),
    repository.statement(`UPDATE purchase_intents SET provider_session_id=?,provider_payment_intent_id=?,checkout_url=NULL,
      status=CASE WHEN status='revoked' THEN 'revoked' WHEN EXISTS(SELECT 1 FROM purchase_entitlements e JOIN players p ON p.id=e.player_id
        WHERE e.provider='stripe' AND e.provider_transaction_id=? AND e.player_id=purchase_intents.player_id AND e.product_id=purchase_intents.product_id AND e.status='active' AND p.status='active')
        THEN 'fulfilled' ELSE 'review' END,updated_at=? WHERE id=?`,
    session.id, session.payment_intent, session.id, now, intent.id),
    repository.statement("INSERT INTO commerce_events(id,provider,intent_id,event_type,outcome,processed_at) VALUES (?,'stripe',?,?,'verified',?) ON CONFLICT(id) DO NOTHING", event.id, intent.id, event.type, now),
  ]);
  return { received: true, intentId: intent.id };
}

async function revoke(event, context) {
  const { repository, config, now, fetcher } = context;
  const object = event.data.object, chargeId = event.type === 'charge.refunded' ? object.id : object.charge;
  requireValue(stripeId(chargeId, 'ch'), 'INVALID_WEBHOOK', 'ข้อมูลคืนเงินไม่ถูกต้อง', 400);
  const charge = await stripeRequest('charges/' + encodeURIComponent(chargeId), { config, fetcher });
  requireValue(charge.id === chargeId && stripeId(charge.payment_intent, 'pi') && charge.livemode === (config.commerce.mode === 'LIVE')
    && (event.type !== 'charge.refunded' || Number.isSafeInteger(charge.amount_refunded) && charge.amount_refunded > 0), 'PAYMENT_VERIFICATION_FAILED', 'ข้อมูลคืนเงินไม่ตรงรายการ', 409);
  const payment = await stripeRequest('payment_intents/' + encodeURIComponent(charge.payment_intent), { config, fetcher });
  requireValue(payment.id === charge.payment_intent && idKey(payment.metadata?.intent_id) && payment.metadata?.application === 'zvt-cosmetics'
    && payment.metadata?.environment === config.environment && payment.livemode === (config.commerce.mode === 'LIVE'),
  'PAYMENT_VERIFICATION_FAILED', 'ข้อมูลคืนเงินไม่ตรงรายการ', 409);
  const intent = await repository.first('SELECT * FROM purchase_intents WHERE id=?', payment.metadata.intent_id);
  requireValue(intent && intent.mode === config.commerce.mode && charge.currency === intent.currency && charge.amount === intent.amount_minor
    && (!intent.provider_payment_intent_id || intent.provider_payment_intent_id === payment.id), 'PAYMENT_VERIFICATION_FAILED', 'ข้อมูลคืนเงินไม่ตรงสินค้า', 409);
  await repository.batch([
    repository.statement("UPDATE purchase_intents SET status='revoked',provider_payment_intent_id=?,checkout_url=NULL,updated_at=? WHERE id=?", payment.id, now, intent.id),
    repository.statement("UPDATE payment_transactions SET status='revoked' WHERE provider='stripe' AND provider_transaction_id=(SELECT provider_session_id FROM purchase_intents WHERE id=?)", intent.id),
    repository.statement("UPDATE purchase_entitlements SET status='revoked' WHERE provider='stripe' AND provider_transaction_id=(SELECT provider_session_id FROM purchase_intents WHERE id=?)", intent.id),
    repository.statement("INSERT INTO commerce_events(id,provider,intent_id,event_type,outcome,processed_at) VALUES (?,'stripe',?,?,'revoked',?) ON CONFLICT(id) DO NOTHING", event.id, intent.id, event.type, now),
  ]);
  return { received: true, revoked: true };
}

export async function stripeWebhook(request, context) {
  const { config, repository, now } = context;
  // Incoming receipts keep working when the owner pauses NEW sales. Removing
  // provider credentials is an explicit maintenance action, never a shop toggle.
  requireValue(config.commerce?.credentialsReady && config.commerce.mode !== 'OFF'
    && !(config.environment === 'production' && config.commerce.mode !== 'LIVE'), 'PAYMENTS_NOT_CONFIGURED', 'ยังไม่ได้ตั้งค่าผู้ให้บริการ', 503);
  const event = await verifyStripeEvent(request, { secret: config.commerce.webhookSecret, now });
  requireValue(event.livemode === (config.commerce.mode === 'LIVE'), 'PAYMENT_MODE_MISMATCH', 'สภาพแวดล้อมชำระเงินไม่ตรงกัน', 400);
  if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'charge.refunded', 'charge.dispute.created'].includes(event.type)) return { received: true, ignored: true };
  if (await repository.first('SELECT id FROM commerce_events WHERE id=?', event.id)) return { received: true, replayed: true };
  return event.type.startsWith('checkout.') ? fulfill(event, context) : revoke(event, context);
}
