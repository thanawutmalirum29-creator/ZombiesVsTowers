// Server-owned cosmetic catalog. No product modifies a combat stat or wallet.
export const COMMERCE_CATALOG_VERSION = 'cosmetics-1';
export const COMMERCE_PRODUCTS = Object.freeze([
  Object.freeze({ id: 'supporter_badge', name: 'ตราผู้สนับสนุน', description: 'ตราผู้สนับสนุนบนการ์ดบัญชี ไม่มีผลต่อการต่อสู้หรืออันดับ', kind: 'badge', preview: 'supporter' }),
  Object.freeze({ id: 'profile_frame_neon', name: 'กรอบบัญชีนีออน', description: 'กรอบบัญชีสีเขียวนีออน ใช้ได้ถาวร ไม่มีค่าสถานะเพิ่มเติม', kind: 'frame', preview: 'neon' }),
  Object.freeze({ id: 'profile_frame_ember', name: 'กรอบบัญชีเปลวไฟ', description: 'กรอบบัญชีสีอำพัน ใช้ได้ถาวร ไม่มีค่าสถานะเพิ่มเติม', kind: 'frame', preview: 'ember' }),
]);
export const commerceProduct = id => COMMERCE_PRODUCTS.find(product => product.id === id) || null;
export function readCommercePrices(raw) {
  let source;
  try { source = typeof raw === 'string' ? JSON.parse(raw) : {}; } catch { return {}; }
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  const prices = {};
  for (const product of COMMERCE_PRODUCTS) {
    const value = source[product.id];
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['priceId', 'currency', 'amountMinor'].includes(key))) continue;
    if (!/^price_[A-Za-z0-9]{4,96}$/.test(value.priceId || '') || !['thb', 'usd'].includes(value.currency)
      || !Number.isSafeInteger(value.amountMinor) || value.amountMinor < 100 || value.amountMinor > 1000000) continue;
    prices[product.id] = { priceId: value.priceId, currency: value.currency, amountMinor: value.amountMinor };
  }
  return prices;
}
export function commerceReadiness(config, settings = {}) {
  const commerce = config.commerce || {}, mode = commerce.mode || 'OFF';
  const configuredProducts = Object.keys(commerce.prices || {}).length;
  const configurationReason = mode === 'OFF' ? 'provider_not_configured'
    : config.environment === 'production' && mode !== 'LIVE' ? 'test_forbidden'
      : !commerce.approved ? 'provider_approval_required'
        : !commerce.legalReady ? 'store_policies_required'
          : !commerce.credentialsReady ? 'provider_credentials_required'
            : !configuredProducts ? 'prices_required' : null;
  const configurationReady = configurationReason === null;
  const settingsEnabled = settings.purchasesEnabled === true;
  return { provider: 'stripe', mode, catalogVersion: COMMERCE_CATALOG_VERSION, configuredProducts,
    configurationReady, settingsEnabled, checkoutReady: configurationReady && settingsEnabled,
    reason: configurationReason || (settingsEnabled ? null : 'owner_switch_off') };
}
export function publicCommerceCatalog(config, settings = {}) {
  const readiness = commerceReadiness(config, settings);
  return { ...readiness, products: COMMERCE_PRODUCTS.map(product => {
    const price = config.commerce?.prices?.[product.id];
    return { ...product, price: price ? { currency: price.currency, amountMinor: price.amountMinor } : null,
      available: readiness.checkoutReady && Boolean(price), competitiveAdvantage: false };
  }) };
}
