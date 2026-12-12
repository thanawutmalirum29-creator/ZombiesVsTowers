import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOnlineEnv } from './helpers/online-env.mjs';
import { createApp } from '../server/index.js';
import { readCommercePrices, commerceReadiness } from '../server/commerceCatalog.js';
import { getConfig } from '../server/config.js';
import { safeCheckoutUrl, createCheckout, priceLabel } from '../scr/services/commerce.js';

const secret = 'whsec_' + 'a'.repeat(40);
const prices = { supporter_badge: { priceId: 'price_supporter', currency: 'thb', amountMinor: 9900 },
  profile_frame_neon: { priceId: 'price_neon', currency: 'thb', amountMinor: 4900 } };

async function fixture() {
  const env = await createOnlineEnv({ env: { COMMERCE_MODE: 'TEST', COMMERCE_APPROVED: 'true', COMMERCE_LEGAL_READY: 'true',
    STRIPE_SECRET_KEY: 'sk_test_' + 'b'.repeat(40), STRIPE_WEBHOOK_SECRET: secret, STRIPE_PRICES_JSON: JSON.stringify(prices) } });
  const sessions = new Map(), requests = [], charges = new Map(), payments = new Map();
  let count = 0, mutate = value => value;
  env.app = createApp({ now: () => env.now, fetcher: async (url, options = {}) => {
    assert.equal(new URL(url).origin, 'https://api.stripe.com'); assert.equal(options.redirect, 'error'); requests.push({ url, options });
    const path = new URL(url).pathname;
    if (path === '/v1/checkout/sessions' && options.method === 'POST') {
      const form = new URLSearchParams(options.body), key = options.headers['Idempotency-Key'];
      if (!sessions.has(key)) {
        count++;
        const price = Object.values(prices).find(p => p.priceId === form.get('line_items[0][price]'));
        const intent = form.get('metadata[intent_id]'), id = 'cs_test_checkout' + count;
        const session = { id, object: 'checkout.session', mode: 'payment', livemode: false, client_reference_id: intent,
          metadata: { intent_id: intent, application: 'zvt-cosmetics', environment: 'staging' }, currency: price.currency,
          amount_total: price.amountMinor, status: 'complete', payment_status: 'paid', payment_intent: 'pi_payment' + count,
          url: 'https://checkout.stripe.com/c/pay/' + id, line_items: { has_more: false, data: [{ quantity: 1, amount_total: price.amountMinor,
            price: { id: price.priceId, currency: price.currency, unit_amount: price.amountMinor } }] } };
        sessions.set(key, session); sessions.set(id, session);
        payments.set(session.payment_intent, { id: session.payment_intent, livemode: false, metadata: session.metadata });
        charges.set('ch_charge' + count, { id: 'ch_charge' + count, payment_intent: session.payment_intent, livemode: false, amount: price.amountMinor,
          amount_refunded: price.amountMinor, currency: price.currency });
      }
      return Response.json(mutate(structuredClone(sessions.get(key))));
    }
    const id = path.split('/').at(-1), source = path.includes('/charges/') ? charges : path.includes('/payment_intents/') ? payments : sessions;
    assert.ok(source.has(id), 'unknown provider fixture');
    return Response.json(mutate(structuredClone(source.get(id))));
  } });
  await env.settings({ purchasesEnabled: true });
  const seeded = await env.seedAccount();
  return { ...env, env, ...seeded, sessions, requests, charges, payments, get providerCount() { return count; },
    mutation(fn) { mutate = fn; },
    async intent(productId = 'supporter_badge', key = crypto.randomUUID()) { return seeded.client.post('/api/purchases/intents', { productId, idempotencyKey: key }); },
    async webhook(event, options = {}) {
      const raw = JSON.stringify({ id: 'evt_' + crypto.randomUUID().replaceAll('-', ''), livemode: false, ...event });
      const timestamp = options.timestamp ?? Math.floor(env.now / 1000);
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(options.secret || secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const signature = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(timestamp + '.' + raw)))].map(n => n.toString(16).padStart(2, '0')).join('');
      const response = await env.app.fetch(new Request(env.env.APP_ORIGIN + '/api/payments/stripe/webhook', { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=' + timestamp + ',v1=' + signature }, body: options.tamper ? raw + ' ' : raw }), env.env);
      return { status: response.status, json: await response.json() };
    },
  };
}

test('catalog is cosmetic only, incomplete setup fails closed, and prices never include provider secrets', async () => {
  const f = await fixture();
  try {
    const result = await f.client.request('/api/config');
    assert.equal(result.json.features.purchases, true);
    assert.equal(result.json.commerce.products.length, 3);
    assert.ok(result.json.commerce.products.every(p => p.competitiveAdvantage === false));
    assert.equal(result.text.includes('sk_test_'), false); assert.equal(result.text.includes('price_supporter'), false);
    const production = getConfig({ ...f.env.env, ENVIRONMENT: 'production' });
    assert.equal(commerceReadiness(production, { purchasesEnabled: true }).reason, 'test_forbidden');
    for (const field of ['COMMERCE_APPROVED', 'COMMERCE_LEGAL_READY', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRICES_JSON']) {
      assert.equal(commerceReadiness(getConfig({ ...f.env.env, [field]: '' }), { purchasesEnabled: true }).checkoutReady, false, field);
    }
    await f.env.settings({ purchasesEnabled: false });
    assert.equal((await f.intent()).json.error.code, 'PURCHASES_DISABLED');
    assert.equal(f.providerCount, 0);
    const status = await f.client.request('/api/status');
    assert.equal(status.json.monetization.purchases.configurationReady, true);
    assert.equal(status.json.monetization.purchases.checkoutReady, false);
    assert.deepEqual(readCommercePrices('{"supporter_badge":{"priceId":"price_okay","currency":"thb","amountMinor":999,"extra":"bad"}}'), {});
  } finally { await f.close(); }
});

test('checkout only uses persisted server prices, fixed URLs and durable idempotency; browser fields rejected', async () => {
  const f = await fixture();
  try {
    const key = crypto.randomUUID(), first = await f.intent('supporter_badge', key);
    assert.equal(first.status, 200, JSON.stringify(first.json));
    const second = await f.intent('supporter_badge', key);
    assert.equal(second.json.intentId, first.json.intentId); assert.equal(f.providerCount, 1);
    const form = new URLSearchParams(f.requests[0].options.body);
    assert.equal(form.get('line_items[0][price]'), prices.supporter_badge.priceId);
    assert.equal(form.get('line_items[0][quantity]'), '1');
    assert.equal(new URL(form.get('success_url')).origin, f.env.env.APP_ORIGIN);
    assert.equal((await f.intent('profile_frame_neon', key)).json.error.code, 'IDEMPOTENCY_CONFLICT');
    assert.equal((await f.client.post('/api/purchases/intents', { productId: 'supporter_badge', idempotencyKey: crypto.randomUUID(), amountMinor: 1 })).status, 400);
    assert.equal((await f.intent()).json.error.code, 'PURCHASE_PENDING');
    const other = await f.env.seedAccount();
    assert.equal((await other.client.request('/api/purchases/status?intentId=' + first.json.intentId)).status, 404);
  } finally { await f.close(); }
});

test('concurrent retries create one provider session and duplicate signed callbacks grant exactly once without economy writes', async () => {
  const f = await fixture();
  try {
    const stateBefore = await f.db.prepare('SELECT state_json,revision FROM player_state WHERE player_id=?').bind(f.id).first();
    const key = crypto.randomUUID();
    const attempts = await Promise.all([f.intent('supporter_badge', key), f.intent('supporter_badge', key)]);
    assert.ok(attempts.every(item => item.status === 200), JSON.stringify(attempts)); assert.equal(f.providerCount, 1);
    const event = { id: 'evt_duplicate_callback', type: 'checkout.session.completed', data: { object: { id: 'cs_test_checkout1' } } };
    const callbacks = await Promise.all([f.webhook(event), f.webhook(event)]);
    assert.ok(callbacks.every(item => item.status === 200), JSON.stringify(callbacks));
    assert.equal((await f.webhook(event)).json.replayed, true);
    assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM purchase_entitlements').first()).n, 1);
    assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM payment_transactions').first()).n, 1);
    const stateAfter = await f.db.prepare('SELECT state_json,revision FROM player_state WHERE player_id=?').bind(f.id).first();
    assert.deepEqual(stateAfter, stateBefore);
    assert.equal((await f.client.post('/api/commerce/equip', { slot: 'badge', productId: 'supporter_badge' })).status, 200);
    assert.equal((await f.client.request('/api/commerce/account')).json.selected.badge, 'supporter_badge');
    const other = await f.env.seedAccount();
    assert.equal((await other.client.post('/api/commerce/equip', { slot: 'badge', productId: 'supporter_badge' })).status, 403);
  } finally { await f.close(); }
});

test('webhook rejects bad signature, altered raw body, stale/future timestamp and wrong environment', async () => {
  const f = await fixture();
  try {
    await f.intent();
    const event = { type: 'checkout.session.completed', data: { object: { id: 'cs_test_checkout1' } } };
    assert.equal((await f.webhook(event, { secret: 'whsec_' + 'z'.repeat(40) })).status, 400);
    assert.equal((await f.webhook(event, { tamper: true })).status, 400);
    assert.equal((await f.webhook(event, { timestamp: Math.floor(f.env.now / 1000) - 301 })).status, 400);
    assert.equal((await f.webhook(event, { timestamp: Math.floor(f.env.now / 1000) + 301 })).status, 400);
    assert.equal((await f.webhook({ ...event, livemode: true })).status, 400);
    assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM purchase_entitlements').first()).n, 0);
  } finally { await f.close(); }
});

test('verified signature alone cannot grant a mismatched amount, currency, SKU, account intent or unpaid checkout', async () => {
  const f = await fixture();
  try {
    await f.intent();
    const event = { type: 'checkout.session.completed', data: { object: { id: 'cs_test_checkout1' } } };
    for (const change of [s => { s.amount_total = 1; }, s => { s.currency = 'usd'; }, s => { s.line_items.data[0].price.id = 'price_other'; },
      s => { s.client_reference_id = crypto.randomUUID(); }, s => { s.payment_status = 'unpaid'; }, s => { s.line_items.data.push(s.line_items.data[0]); }]) {
      f.mutation(value => { change(value); return value; });
      assert.equal((await f.webhook(event)).status, 409);
    }
    assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM purchase_entitlements').first()).n, 0);
    f.mutation(value => value);
    await f.env.settings({ purchasesEnabled: false });
    assert.equal((await f.webhook(event)).status, 200, 'pausing new sales must not strand paid receipts');
  } finally { await f.close(); }
});

test('refund and dispute revoke cosmetics; delayed paid callbacks cannot restore revoked rights', async () => {
  for (const early of [false, true]) {
    const f = await fixture();
    try {
      await f.intent();
      const paid = { type: 'checkout.session.completed', data: { object: { id: 'cs_test_checkout1' } } };
      if (!early) { assert.equal((await f.webhook(paid)).status, 200); await f.client.post('/api/commerce/equip', { slot: 'badge', productId: 'supporter_badge' }); }
      const refunded = await f.webhook({ type: early ? 'charge.dispute.created' : 'charge.refunded', data: { object: early ? { charge: 'ch_charge1' } : { id: 'ch_charge1' } } });
      assert.equal(refunded.status, 200, JSON.stringify(refunded.json));
      assert.equal((await f.webhook(paid)).status, 200);
      const account = await f.client.request('/api/commerce/account');
      assert.equal(account.json.entitlements.length, 0); assert.equal(account.json.selected.badge, null);
      assert.equal((await f.db.prepare('SELECT status FROM purchase_intents').first()).status, 'revoked');
    } finally { await f.close(); }
  }
});

test('deleted account is never resurrected by a late paid webhook', async () => {
  const f = await fixture();
  try {
    await f.intent();
    assert.equal((await f.client.post('/api/account/delete', { confirmPlayerId: f.id })).status, 200);
    const paid = await f.webhook({ type: 'checkout.session.completed', data: { object: { id: 'cs_test_checkout1' } } });
    assert.equal(paid.status, 200);
    assert.equal((await f.db.prepare('SELECT status,player_id FROM purchase_intents').first()).status, 'review');
    assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM purchase_entitlements').first()).n, 0);
    assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM players').first()).n, 0);
  } finally { await f.close(); }
});

test('browser checkout journal retries one intent and rejects arbitrary redirect destinations', async () => {
  const data = new Map(); let calls = [], failure = true;
  const online = { serial: operation => operation(), session: { player: { id: 'player-one' } }, journal: { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) },
    async request(path, { body }) { calls.push(body); if (failure) { failure = false; throw Error('lost response'); }
      return { intentId: 'test-intent', productId: body.productId, status: 'ready', checkoutUrl: 'https://attacker.invalid/pay' }; } };
  await assert.rejects(createCheckout(online, 'supporter_badge'));
  const result = await createCheckout(online, 'supporter_badge');
  assert.equal(calls[0].idempotencyKey, calls[1].idempotencyKey); assert.equal(result.checkoutUrl, null);
  for (const value of ['javascript:alert(1)', 'https://checkout.stripe.com.attacker.invalid/c/pay/a', 'https://user@checkout.stripe.com/c/pay/a', 'http://checkout.stripe.com/c/pay/a']) assert.equal(safeCheckoutUrl(value), null);
  assert.equal(safeCheckoutUrl('https://checkout.stripe.com/c/pay/cs_example'), 'https://checkout.stripe.com/c/pay/cs_example');
  assert.equal(priceLabel(null), 'ยังไม่กำหนดราคา');
});


test('late paid sessions for the same cosmetic record a review instead of falsely claiming second delivery', async () => {
  const f = await fixture();
  try {
    const first = await f.intent();
    f.env.now += 2100001;
    const second = await f.intent();
    assert.equal(second.status, 200);
    assert.notEqual(second.json.intentId, first.json.intentId);
    assert.equal((await f.webhook({ type: 'checkout.session.completed', data: { object: { id: 'cs_test_checkout1' } } })).status, 200);
    assert.equal((await f.webhook({ type: 'checkout.session.completed', data: { object: { id: 'cs_test_checkout2' } } })).status, 200);
    const a = await f.client.request('/api/purchases/status?intentId=' + first.json.intentId);
    const b = await f.client.request('/api/purchases/status?intentId=' + second.json.intentId);
    assert.equal(a.json.status, 'fulfilled'); assert.equal(b.json.status, 'review');
    assert.equal((await f.db.prepare('SELECT COUNT(*) n FROM payment_transactions').first()).n, 2);
    assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM purchase_entitlements WHERE status='active'").first()).n, 1);
  } finally { await f.close(); }
});

test('checkout stops on account switches during journal reads and after a provider response', async () => {
  for (const switchAt of ['read', 'response']) {
    const data = new Map(); let requests = 0;
    const online = { serial: operation => operation(), session: { player: { id: 'player-A' } },
      journal: { async getItem(key) { if (switchAt === 'read') online.session.player.id = 'player-B'; return data.get(key); },
        async setItem(key, value) { data.set(key, value); }, async removeItem(key) { data.delete(key); } },
      async request(path, { body }) { requests++; online.session.player.id = 'player-B';
        return { intentId: 'test-intent', productId: body.productId, status: 'ready', checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_example' }; } };
    await assert.rejects(createCheckout(online, 'supporter_badge'), error => error.code === 'ACCOUNT_CHANGED');
    assert.equal(requests, switchAt === 'read' ? 0 : 1);
    assert.ok([...data.keys()].every(key => key.includes('player-A')));
    if (switchAt === 'response') assert.equal(JSON.parse([...data.values()][0]).intentId, undefined, 'uncertain original intent remains retryable');
  }
});

test('two tabs share the account lock and recover the same purchase intent journal', async () => {
  const data = new Map(), requests = []; let tail = Promise.resolve();
  const serial = operation => { const next = tail.then(operation, operation); tail = next.catch(() => {}); return next; };
  const makeTab = () => ({ serial, session: { player: { id: 'same-player' } },
    journal: { async getItem(key) { await Promise.resolve(); return data.get(key); }, async setItem(key, value) { data.set(key, value); }, async removeItem(key) { data.delete(key); } },
    async request(path, { body }) { requests.push(body); return { intentId: 'test-intent', productId: body.productId, status: 'ready', checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_example' }; } });
  const responses = await Promise.all([createCheckout(makeTab(), 'supporter_badge'), createCheckout(makeTab(), 'supporter_badge')]);
  assert.equal(requests.length, 2); assert.equal(requests[0].idempotencyKey, requests[1].idempotencyKey);
  assert.equal(responses[0].intentId, responses[1].intentId);
  assert.equal(data.size, 1);
});
