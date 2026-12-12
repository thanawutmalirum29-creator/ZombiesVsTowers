import test from 'node:test';
import assert from 'node:assert/strict';
import { browserFixture } from './helpers/content-browser-fixture.mjs';

test('real browser installs with canonical HTML redirects and never caches account/API responses', { timeout: 60000 }, async t => {
  const item = await browserFixture(t); await item.open();
  assert.equal(item.requests.some(row => row.rawPath === '/index.html'), false);
  assert.equal((await fetch(item.origin + '/index.html', { redirect: 'manual' })).status, 307);
  assert.equal(await item.page.locator('#deployBtn').isDisabled(), true);
  assert.match(await item.page.locator('#contentMessage').innerText(), /ดาวน์โหลดเพิ่ม/);
  await item.install(); assert.equal(await item.page.getAttribute('html', 'data-game-ready'), '1');
  assert.equal((await item.state()).active, item.release.id);
  await item.page.evaluate(async () => { await fetch('/api/auth/session'); await fetch('/api/admin/players'); await fetch('/auth/callback?code=synthetic-unit'); });
  const cached = await item.page.evaluate(async () => {
    const result = []; for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) result.push(new URL(request.url).pathname + new URL(request.url).search);
    return result;
  });
  assert.equal(cached.some(path => /api|auth|session|admin|\?/.test(path)), false);
  assert.equal(cached.filter(path => path.startsWith('/__zvt_content__/sha256/')).length, 3);
  const priorDownloads = item.requests.filter(row => row.query.startsWith('?__zvt_content=')).length;
  await item.page.reload(); await item.page.waitForFunction(() => document.documentElement.dataset.gameReady === '1');
  assert.equal(item.requests.filter(row => row.query.startsWith('?__zvt_content=')).length, priorDownloads);
});

test('fresh public startup ignores a saved local preference and a legacy bookmark', { timeout: 60000 }, async t => {
  const item = await browserFixture(t);
  await item.page.addInitScript(() => {
    localStorage.setItem('tvz_play_mode', 'legacy');
    localStorage.setItem('tvz_local_player', 'original local campaign bytes');
  });
  await item.page.goto(item.origin + '/#legacy');
  await item.page.waitForFunction(() => !document.getElementById('contentDownload').hidden);
  assert.equal(await item.page.locator('#deployBtn').isDisabled(), true);
  assert.equal(await item.page.getAttribute('html', 'data-game-ready'), null);
  assert.equal(await item.page.evaluate(() => typeof window.zvtContent.chooseLegacy), 'undefined');
  await item.install();
  assert.equal(await item.page.evaluate(() => window.zvtContent.managed), true);
  assert.equal(await item.page.evaluate(() => localStorage.getItem('tvz_local_player')), 'original local campaign bytes');
  await item.context.setOffline(true);
  await item.page.reload();
  await item.page.waitForFunction(() => !document.getElementById('contentRetry').hidden);
  assert.equal(await item.page.locator('#deployBtn').isDisabled(), true);
  assert.equal(await item.page.getAttribute('html', 'data-game-ready'), null);
  assert.equal(await item.page.evaluate(() => localStorage.getItem('tvz_local_player')), 'original local campaign bytes');
});

test('offline Online startup stays blocked until an online retry, even with complete cached files', { timeout: 60000 }, async t => {
  const item = await browserFixture(t); await item.open(); await item.install();
  await item.page.evaluate(() => localStorage.setItem('tvz_play_mode', 'online'));
  await item.context.setOffline(true); await item.page.reload();
  await item.page.waitForFunction(() => !document.getElementById('contentRetry').hidden);
  assert.equal(await item.page.locator('#deployBtn').isDisabled(), true);
  assert.equal(await item.page.getAttribute('html', 'data-game-ready'), null);
  assert.match(await item.page.locator('#contentMessage').innerText(), /เชื่อมต่อเซิร์ฟเวอร์จริง/);
  assert.equal(await item.page.locator('#contentLegacy').count(), 0);
  await item.context.setOffline(false);
  await item.page.locator('#contentRetry').click();
  await item.page.waitForFunction(() => document.documentElement.dataset.gameReady === '1');
  assert.equal(await item.page.evaluate(() => localStorage.getItem('tvz_play_mode')), 'online');
  assert.equal(await item.page.evaluate(() => window.zvtContent.managed), true);
});

test('reconnect stays paused until both account and battle synchronizers complete', { timeout: 60000 }, async t => {
  const item = await browserFixture(t); await item.open(); await item.install();
  await item.page.evaluate(() => {
    window.recoveryOrder = []; window.readyCount = 0;
    window.addEventListener('zvt:content-network-ready', () => window.readyCount++);
    window.zvtContent.registerSynchronizer(() => new Promise(resolve => { window.recoveryOrder.push('account'); window.finishAccount = resolve; }));
    window.zvtContent.registerSynchronizer(() => new Promise(resolve => { window.recoveryOrder.push('battle'); window.finishBattle = resolve; }));
  });
  await item.context.setOffline(true); await item.page.waitForFunction(() => !document.getElementById('contentGate').hidden);
  await item.context.setOffline(false);
  // Network emulation can emit the page's online event before the SW's network
  // is restored. A failed real health check must remain blocked; follow its
  // explicit Retry UI instead of assuming navigator.onLine proves connectivity.
  await item.page.waitForFunction(() => Boolean(window.finishAccount) || (
    !document.getElementById('contentRetry').hidden && !document.getElementById('contentRetry').disabled
    && document.getElementById('contentMessage').textContent.includes('ต้องเชื่อมต่อเซิร์ฟเวอร์จริง')));
  if (!await item.page.evaluate(() => Boolean(window.finishAccount))) {
    assert.equal(await item.page.locator('#contentGate').isVisible(), true);
    assert.equal(await item.page.evaluate(() => window.readyCount), 0);
    await item.page.locator('#contentRetry').click();
  }
  await item.page.waitForFunction(() => Boolean(window.finishAccount));
  assert.equal(await item.page.getAttribute('#contentGate', 'data-phase'), 'reconnect');
  assert.equal(await item.page.locator('#contentGate button:visible').count(), 0);
  assert.equal(await item.page.locator('#contentProgress:indeterminate').isVisible(), true);
  assert.equal(await item.page.locator('#appShell').evaluate(el => el.inert), true);
  assert.equal(await item.page.locator('#contentGate').isVisible(), true);
  assert.equal(await item.page.evaluate(() => window.readyCount), 0);
  await item.page.evaluate(() => window.finishAccount()); await item.page.waitForFunction(() => Boolean(window.finishBattle));
  assert.equal(await item.page.locator('#contentGate').isVisible(), true);
  await item.page.evaluate(() => window.finishBattle()); await item.page.waitForFunction(() => document.getElementById('contentGate').hidden);
  assert.deepEqual(await item.page.evaluate(() => window.recoveryOrder), ['account', 'battle']);
  assert.equal(await item.page.evaluate(() => window.readyCount), 1);
});

test('a completed reconnect cannot uncover a game still initializing', { timeout: 60000 }, async t => {
  const item = await browserFixture(t);
  await item.setContent(1, { waitForInit: true });
  await item.open();
  await item.page.evaluate(() => {
    window.fixtureInit = new Promise(resolve => { window.finishFixtureInit = resolve; });
    window.addEventListener('zvt:content-network-ready', () => { window.reconnectedDuringInit = true; });
  });
  await item.page.locator('#contentDownload').click();
  await item.page.waitForFunction(() => document.getElementById('contentGate').dataset.phase === 'account');
  await item.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await item.page.waitForFunction(() => window.reconnectedDuringInit);
  assert.equal(await item.page.locator('#contentGate').isVisible(), true);
  assert.equal(await item.page.locator('#appShell').isVisible(), false);
  await item.page.evaluate(() => window.finishFixtureInit());
  await item.page.waitForFunction(() => document.getElementById('contentGate').hidden);
  assert.equal(await item.page.locator('#appShell').isVisible(), true);
});

test('a restored Online document reloads and rechecks live health before allowing play', { timeout: 60000 }, async t => {
  const item = await browserFixture(t); await item.open(); await item.install();
  item.setOnline(false);
  const navigated = item.page.waitForEvent('framenavigated', { predicate: frame => frame === item.page.mainFrame() });
  await item.page.evaluate(() => {
    window.cachedDocumentMarker = 'old-online-document';
    setTimeout(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    }, 0);
  });
  await navigated;
  await item.page.waitForFunction(() => !document.getElementById('contentRetry').hidden);
  assert.equal(await item.page.evaluate(() => window.cachedDocumentMarker), undefined);
  assert.equal(await item.page.locator('#contentGate').isVisible(), true);
  assert.equal(await item.page.locator('#deployBtn').isDisabled(), true);
  assert.equal(await item.page.getAttribute('html', 'data-game-ready'), null);
  assert.match(await item.page.locator('#contentMessage').innerText(), /Online Alpha ยังไม่พร้อม/);
});

test('a corrupt cached game file fails closed and cannot fall back to unsigned network bytes', { timeout: 60000 }, async t => {
  const item = await browserFixture(t); await item.open(); await item.install();
  const result = await item.page.evaluate(async hash => {
    const { BLOB_CACHE_NAME } = await import('/assets/content-loader/store.js');
    const cache = await caches.open(BLOB_CACHE_NAME);
    await cache.put(location.origin + '/__zvt_content__/sha256/' + hash, new Response('corrupted cached bytes'));
    return (await fetch('/scr/main.js')).status;
  }, item.release.files.find(file => file.url === '/scr/main.js').sha256);
  assert.equal(result, 503);
  await item.page.waitForFunction(() => !document.getElementById('contentGate').hidden);
  assert.match(await item.page.locator('#contentRetry').innerText(), /โหลดใหม่/);
  assert.equal(item.requests.filter(row => row.path === '/scr/main.js' && !row.query).length, 0);
});

test('failed updates preserve the old active version and failed signed startup rolls back atomically', { timeout: 60000 }, async t => {
  const item = await browserFixture(t); await item.open(); await item.install(); const original = item.release.id;
  await item.setContent(2, { failBoot: true }); item.setBadPath('/scr/main.js');
  await item.page.reload(); await item.page.waitForFunction(() => !document.getElementById('contentDownload').hidden); await item.install();
  assert.equal((await item.state()).active, original);
  assert.equal((await item.state()).highestSequence, 1);
  item.setBadPath(null); await item.page.locator('#contentRetry').click();
  await item.page.waitForFunction(() => !document.getElementById('contentDownload').hidden); await item.install();
  await item.page.waitForFunction(() => document.getElementById('contentMessage').textContent.includes('คืนชุด'));
  const state = await item.state(); assert.equal(state.active, original); assert.equal(state.highestSequence, 2);
  assert.equal(state.previous, item.release.id);
  assert.equal(await item.page.locator('#contentLegacy').count(), 0);
  assert.equal(await item.page.locator('#contentGate').isVisible(), true);
  await item.setContent(3);
  await item.page.locator('#contentRetry').click();
  await item.page.waitForFunction(() => !document.getElementById('contentDownload').hidden);
  await item.install();
  assert.equal(await item.page.getAttribute('html', 'data-game-ready'), '3');
});

test('an interrupted large download persists in actual IDB and resumes with an HTTP Range request', { timeout: 60000 }, async t => {
  const item = await browserFixture(t); await item.setContent(1, { large: true }); item.interruptOnce('/scr/main.js');
  await item.open(); await item.install();
  const partial = await item.page.evaluate(async () => {
    const { ContentStore } = await import('/assets/content-loader/store.js');
    const saved = (await new ContentStore().all('partials'))[0];
    return { received: saved?.received || 0, arrayBuffer: saved?.bytes instanceof ArrayBuffer, hasBlob: Boolean(saved?.blob) };
  });
  const { received } = partial;
  assert.ok(received >= 524288); assert.equal((await item.state()).active, null);
  assert.equal(partial.arrayBuffer, true); assert.equal(partial.hasBlob, false);
  await item.page.locator('#contentRetry').click(); await item.page.waitForFunction(() => !document.getElementById('contentDownload').hidden);
  assert.match(await item.page.locator('#contentMessage').innerText(), /ดาวน์โหลดต่อ/);
  await item.install(); assert.equal(await item.page.getAttribute('html', 'data-game-ready'), '1');
  assert.ok(item.requests.some(row => row.path === '/scr/main.js' && row.range === `bytes=${received}-`));
  assert.equal((await item.state()).active, item.release.id);
  assert.equal(await item.page.evaluate(async () => {
    const { ContentStore } = await import('/assets/content-loader/store.js'); return (await new ContentStore().all('partials')).length;
  }), 0);
});

test('a real IDB request failure rolls back the active pointer before its original error is reported', { timeout: 60000 }, async t => {
  const item = await browserFixture(t); await item.open(); await item.install();
  const outcome = await item.page.evaluate(async () => {
    const { ContentStore } = await import('/assets/content-loader/store.js'); const store = new ContentStore();
    let aborted = false, requestError, transactionError;
    try {
      await store.transaction(['meta'], 'readwrite', tx => {
        tx.addEventListener('error', event => { requestError = event.target.error?.name; transactionError = tx.error?.name ?? null; });
        // Record entry to the actual abort handler before it rejects. Browsers
        // differ in whether promise continuations run before later listeners.
        const reportAbort = tx.onabort;
        tx.onabort = event => { aborted = true; reportAbort.call(tx, event); };
        const meta = tx.objectStore('meta');
        meta.put({ active: 'incomplete-version', highestSequence: 999 }, 'state');
        meta.add('duplicate key deliberately aborts the transaction', 'state');
      });
      return { unexpectedlyCommitted: true };
    } catch (error) {
      return { name: error?.name ?? null, message: error?.message ?? null, aborted, requestError, transactionError, state: await store.state() };
    }
  });
  assert.equal(outcome.name, 'ConstraintError'); assert.equal(outcome.requestError, 'ConstraintError');
  assert.equal(outcome.transactionError, null); assert.equal(outcome.aborted, true);
  assert.equal(outcome.state.active, item.release.id); assert.equal(outcome.state.highestSequence, 1);
});


test('native-required gate precedes pack downloads and ordinary browser content remains compatible', { timeout: 60000 }, async t => {
  const item = await browserFixture(t);
  await item.setContent(2, { nativePolicy: { schema: 1, applicationId: 'com.zombiesvstowers.game',
    nativeMinVersionCode: 2, nativeMinProtocolVersion: 1, latestVersionCode: 2, downloads: { direct: null, play: null } } });
  await item.page.goto(item.origin + '/?zvt_native=android&zvt_native_build=1&zvt_native_protocol=0&zvt_native_channel=direct#alpha');
  await item.page.waitForFunction(() => document.getElementById('contentTitle').textContent.includes('ตัวแอป Android'));
  assert.equal(await item.page.locator('#contentDownload').isVisible(), false);
  assert.equal(await item.page.locator('#contentNativeUpdate').isVisible(), false, 'no invented APK URL');
  assert.match(await item.page.locator('#contentMessage').innerText(), /ยังไม่มีลิงก์อัปเดตที่ยืนยัน/);
  assert.equal(item.requests.some(row => row.path === '/scr/main.js'), false);
  assert.equal(new URL(item.page.url()).searchParams.has('zvt_native_build'), false);
  assert.equal((await item.state()).active, null);
  // A real reload exercises the WebKit CacheStorage lifetime before the
  // native hint is cleared. The same old app must still be gated, and no
  // failed cache read may masquerade as a malformed signed policy.
  await item.page.reload();
  await item.page.waitForFunction(() => document.getElementById('contentTitle').textContent.includes('ตัวแอป Android'));
  assert.equal(await item.page.locator('#contentDownload').isVisible(), false);
  assert.equal(item.requests.some(row => row.path === '/scr/main.js' || row.path === '/assets/game.css'), false);
  assert.equal((await item.state()).active, null);
  await item.page.evaluate(() => sessionStorage.removeItem('zvt-native-context-v1'));
  await item.page.reload();
  await item.page.waitForFunction(() => !document.getElementById('contentDownload').hidden);
  await item.install(); assert.equal(await item.page.getAttribute('html', 'data-game-ready'), '2');
});

test('player can pause a large update and resume verified partial bytes without replacing the old active version', { timeout: 60000 }, async t => {
  const item = await browserFixture(t); await item.open(); await item.install(); const original = (await item.state()).active;
  await item.setContent(2, { large: true }); item.holdDownload('/scr/main.js');
  await item.page.reload(); await item.page.waitForFunction(() => !document.getElementById('contentDownload').hidden);
  await item.page.locator('#contentDownload').click();
  await item.page.waitForFunction(() => document.getElementById('contentProgress').value >= 512 * 1024);
  await item.page.waitForFunction(async () => {
    const { ContentStore } = await import('/assets/content-loader/store.js');
    return (await new ContentStore().all('partials')).some(row => row.received >= 512 * 1024);
  });
  assert.match(await item.page.locator('#contentTransfer').innerText(), /^[\d.]+ KB \/ [\d.]+ KB$/);
  assert.match(await item.page.locator('#contentPercent').innerText(), /^\d+%$/);
  await item.page.locator('#contentPause').click();
  await item.page.waitForFunction(() => document.getElementById('contentTitle').textContent.includes('พักดาวน์โหลดแล้ว'));
  assert.equal((await item.state()).active, original);
  item.releaseDownloads(); await item.page.locator('#contentRetry').click();
  await item.page.waitForFunction(() => !document.getElementById('contentDownload').hidden);
  await item.install(); assert.equal(await item.page.getAttribute('html', 'data-game-ready'), '2');
  assert.ok(item.requests.some(row => row.path === '/scr/main.js' && row.range));
  assert.equal((await item.state()).previous, original);
});
