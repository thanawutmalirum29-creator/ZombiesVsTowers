// Browser state is a display and retry journal, never a purchase proof.
export const cosmeticClasses = Object.freeze({ profile_frame_neon: 'commerce-frame-neon', profile_frame_ember: 'commerce-frame-ember' });
export function applyAccountCosmetics(card, data, document = globalThis.document) {
  if (!card) return;
  for (const value of Object.values(cosmeticClasses)) card.classList.remove(value);
  card.querySelector('[data-supporter-badge]')?.remove();
  const owned = new Set((data?.entitlements || []).filter(item => item.status === 'active').map(item => item.product_id));
  if (owned.has(data?.selected?.frame) && cosmeticClasses[data.selected.frame]) card.classList.add(cosmeticClasses[data.selected.frame]);
  if (data?.selected?.badge === 'supporter_badge' && owned.has('supporter_badge')) {
    const badge = document.createElement('span'); badge.dataset.supporterBadge = ''; badge.className = 'commerce-supporter-badge';
    badge.textContent = '★ ผู้สนับสนุน'; card.querySelector('.account-portrait')?.append(badge);
  }
}
export function safeCheckoutUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === 'checkout.stripe.com' && !url.port && !url.username && !url.password && url.pathname.startsWith('/c/pay/') ? url.href : null; }
  catch { return null; }
}
export function priceLabel(price) {
  if (!price || !Number.isSafeInteger(price.amountMinor) || !['thb', 'usd'].includes(price.currency)) return 'ยังไม่กำหนดราคา';
  return new Intl.NumberFormat('th-TH', { style: 'currency', currency: price.currency.toUpperCase() }).format(price.amountMinor / 100);
}
export async function createCheckout(online, productId) {
  const playerId = online.session?.player?.id;
  if (!playerId) throw Error('กรุณาเข้าสู่ระบบก่อนเปิดร้านค้า');
  const owner = () => { if (online.session?.player?.id !== playerId) throw Object.assign(Error('บัญชีเปลี่ยนแล้ว กรุณาเปิดร้านใหม่'), { code: 'ACCOUNT_CHANGED' }); };
  return online.serial(async () => {
    owner();
    const journalKey = 'zvt_purchase:' + playerId + ':' + productId;
    let pending;
    const raw = await online.journal.getItem(journalKey); owner();
    try { pending = JSON.parse(raw || 'null'); } catch { /* Invalid local data never authorizes a purchase. */ }
    if (!/^[A-Za-z0-9_-]{16,96}$/.test(pending?.idempotencyKey || '')) {
      pending = { idempotencyKey: crypto.randomUUID() }; owner();
      await online.journal.setItem(journalKey, JSON.stringify(pending)); owner();
    }
    const intent = await online.request('/api/purchases/intents', { body: { productId, idempotencyKey: pending.idempotencyKey } }); owner();
    if (intent.productId !== productId || typeof intent.intentId !== 'string') throw Error('ข้อมูลรายการไม่ตรงสินค้า');
    const current = await online.journal.getItem(journalKey); owner();
    let currentKey; try { currentKey = JSON.parse(current)?.idempotencyKey; } catch { /* Never erase an unknown replacement. */ }
    if (currentKey !== pending.idempotencyKey) throw Error('รายการซื้อเปลี่ยนจากอุปกรณ์อื่น กรุณาเปิดร้านใหม่');
    if (['fulfilled', 'revoked', 'expired', 'review'].includes(intent.status)) await online.journal.removeItem(journalKey);
    else await online.journal.setItem(journalKey, JSON.stringify({ ...pending, intentId: intent.intentId }));
    owner();
    return { ...intent, playerId, checkoutUrl: safeCheckoutUrl(intent.checkoutUrl) };
  });
}
