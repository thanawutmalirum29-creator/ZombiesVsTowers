import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium, webkit } from '@playwright/test';

async function fixture(t) {
  const paths = new Set(['/scr/services/onlineTransport.js', '/assets/content-loader/store.js',
    '/assets/content-loader/core.js', '/assets/content-loader/trust.js']);
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<!doctype html><title>IndexedDB recovery</title>'); }
    if (!paths.has(path)) { res.writeHead(404); return res.end(); }
    try {
      const source = await readFile(new URL('..' + path, import.meta.url));
      res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(source);
    }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  t.after(async () => { await browser?.close(); await new Promise(resolve => server.close(resolve)); });
  const name = process.env.CONTENT_BROWSER || 'chromium';
  assert.ok(['chromium', 'webkit'].includes(name));
  browser = name === 'webkit'
    ? await webkit.launch({ executablePath: process.env.WEBKIT_PATH || undefined, headless: true })
    : await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate(() => {
    window.opened = new Map(); window.openings = new Map();
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => {
      window.openings.set(name, (window.openings.get(name) || 0) + 1);
      const request = open(name, version);
      request.addEventListener('success', () => window.opened.set(name, request.result));
      return request;
    };
  });
  return page;
}

test('actual closed databases reopen once for concurrent callers without losing pending commands or signed state', { timeout: 30000 }, async t => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const { OnlineTransport } = await import('/scr/services/onlineTransport.js');
    const { ContentStore } = await import('/assets/content-loader/store.js');
    const journal = new OnlineTransport().journal, content = new ContentStore();
    const pending = JSON.stringify({ body: { idempotencyKey: 'original-command-identity', actions: [{ tick: 120, type: 'checkpoint' }] } });
    const state = { active: 'signed-existing-content', highestSequence: 7, highestDigest: 'original-digest' };
    await journal.setItem('pending', pending); await content.put('meta', 'state', state);
    // IDBDatabase.close() leaves a cached handle that throws exactly the live
    // "database connection is closing" error when transaction() is next called.
    window.opened.get('tvz-online-journal').close(); window.opened.get('zvt-content-v1').close();
    const commands = await Promise.all(Array.from({ length: 6 }, () => journal.getItem('pending')));
    const states = await Promise.all(Array.from({ length: 6 }, () => content.state()));
    return { pending, state, commands, states, openings: Object.fromEntries(window.openings) };
  });
  assert.deepEqual(result.commands, Array(6).fill(result.pending));
  assert.deepEqual(result.states, Array(6).fill(result.state));
  assert.deepEqual(result.openings, { 'tvz-online-journal': 2, 'zvt-content-v1': 2 });
});

test('explicit recovery after a lost response and closed IDB reuses the exact original command identity', { timeout: 30000 }, async t => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const { OnlineTransport } = await import('/scr/services/onlineTransport.js');
    const bodies = [], receipts = new Map(); let keys = 0, executions = 0;
    const transport = new OnlineTransport({ makeId: () => `original-command-${++keys}`, fetcher: async (path, options) => {
      if (path !== '/api/commands') throw Error('Unexpected network request');
      const body = JSON.parse(options.body); bodies.push(body);
      if (!receipts.has(body.idempotencyKey)) {
        executions++;
        receipts.set(body.idempotencyKey, { revision: 1, state: { money: 150, playerData: { name: 'Fixture player' } }, result: { rewardMoney: 50 } });
        throw Error('Synthetic response lost after server commit');
      }
      return new Response(JSON.stringify(receipts.get(body.idempotencyKey)), { headers: { 'Content-Type': 'application/json' } });
    } });
    transport.mode = 'online'; transport.session = { player: { id: 'fixture-player' }, csrfToken: 'fixture-csrf' }; transport.revision = 0;
    let failure;
    try { await transport.invoke('claimDailyLogin'); } catch (error) { failure = error.code; }
    const original = await transport.readPending(), requestsBeforeRecovery = bodies.length;
    window.opened.get('tvz-online-journal').close();
    await transport.recoverPending();
    return { failure, original, bodies, keys, executions, requestsBeforeRecovery,
      money: transport.state.money, remaining: await transport.readPending(), openings: window.openings.get('tvz-online-journal') };
  });
  assert.equal(result.failure, 'NETWORK_ERROR'); assert.equal(result.requestsBeforeRecovery, 1);
  assert.equal(result.keys, 1); assert.equal(result.executions, 1); assert.equal(result.money, 150);
  assert.deepEqual(result.bodies, [result.original.body, result.original.body]);
  assert.equal(result.remaining, null); assert.equal(result.openings, 2);
});

test('actual request aborts preserve original values and are never retried as fresh writes', { timeout: 30000 }, async t => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const { OnlineTransport } = await import('/scr/services/onlineTransport.js');
    const { ContentStore } = await import('/assets/content-loader/store.js');
    const journal = new OnlineTransport().journal, content = new ContentStore();
    await journal.setItem('pending', 'original-command'); await content.put('meta', 'state', { active: 'original-signed-release' });
    const originalPut = IDBObjectStore.prototype.put;
    let attempts = 0, aborted = 0;
    IDBObjectStore.prototype.put = function (value, key) {
      attempts++;
      const tx = this.transaction, reportAbort = tx.onabort;
      tx.onabort = event => { aborted++; reportAbort.call(tx, event); };
      // Both keys exist: add() creates a genuine ConstraintError request and
      // rolls back the real write transaction, after the operation was issued.
      return this.add(value, key);
    };
    const errors = [];
    for (const write of [() => journal.setItem('pending', 'replacement-command'), () => content.put('meta', 'state', { active: 'incomplete-release' })]) {
      try { await write(); errors.push(null); } catch (error) { errors.push(error.name); }
    }
    IDBObjectStore.prototype.put = originalPut;
    return { errors, attempts, aborted, command: await journal.getItem('pending'), state: await content.state(),
      openings: Object.fromEntries(window.openings) };
  });
  assert.deepEqual(result.errors, ['ConstraintError', 'ConstraintError']);
  assert.equal(result.attempts, 2); assert.equal(result.aborted, 2);
  assert.equal(result.command, 'original-command'); assert.deepEqual(result.state, { active: 'original-signed-release' });
  assert.deepEqual(result.openings, { 'tvz-online-journal': 1, 'zvt-content-v1': 1 });
});
