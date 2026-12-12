import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createOnlineHttpFixture } from './helpers/online-http-fixture.mjs';
import { localPlayerCanary, CANARY_TIME } from './helpers/player-canary-env.mjs';

test('signed canary startup advances natural RAF, resumes on a foreground notification, and clears one campaign wave', async ({ page, baseURL }, testInfo) => {
  test.setTimeout(120000);
  // Controlled local HTTP/auth fixture only. Every battle request still goes
  // through the real createApp, private workerd DO and D1. Published HTML,
  // bootstrap, service worker, manifest/signature and runtime bytes are served
  // unchanged. No kernel.step, RAF override, hidden override or runtime state write.
  const env = await localPlayerCanary(), owner = await env.seed();
  const startedAt = Date.now(), errors = [], externalProviders = [], replies = [];
  let backend, startPending = false, releaseStartResponse, acceptedAt, cancelledWhilePending;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (/accounts\.google|challenges\.cloudflare|github\.com\/login/.test(request.url())) externalProviders.push(request.url());
  });
  const envelope = await readFile(new URL('../content/manifest.json', import.meta.url));
  const { manifest } = JSON.parse(envelope);
  const report = { fixture: 'local signed content + seeded existing player session + real public HTTP/DO/D1',
    contentVersion: manifest.version, manifestEnvelopeSha256: createHash('sha256').update(envelope).digest('hex'),
    runtimeEdits: false, manualKernelSteps: false, clockOverrides: false, preexistingLegacyStorageFixture: true,
    startResponseGate: 'released by autoplay-OFF click, bounded to 6000ms' };
  try {
    backend = await createOnlineHttpFixture(baseURL, async route => {
      const request = route.request(), path = new URL(request.url()).pathname;
      const method = request.method(), headers = request.headers();
      if (method === 'POST') {
        expect(headers['x-player-id']).toBe(owner.id);
        expect(headers['x-csrf-token']).toBe(owner.csrf);
      }
      await env.control({ now: CANARY_TIME + Date.now() - startedAt });
      const response = await owner.request(path, { method,
        ...(method === 'POST' ? { body: request.postDataJSON() } : {}),
        headers: { ...(headers['x-player-id'] ? { 'X-Player-ID': headers['x-player-id'] } : {}),
          ...(headers['x-csrf-token'] ? { 'X-CSRF-Token': headers['x-csrf-token'] } : {}) } });
      // Exercise the real user ordering: autoplay is cancelled while the
      // committed start response is still arriving. This is network latency,
      // not simulated combat time or a fabricated state/result response.
      if (path === '/api/battles/start' && response.status === 200) {
        startPending = true;
        await new Promise(resolve => {
          const timer = setTimeout(resolve, 6000);
          releaseStartResponse = () => { clearTimeout(timer); resolve(); };
        });
        startPending = false;
        releaseStartResponse = null;
      }
      replies.push({ path, status: response.status, value: response.value });
      await route.fulfill({ status: response.status, contentType: 'application/json', body: response.text });
    });

    // Represent a returning browser's saved campaign before first boot. The
    // published shell must ignore this preference and preserve all save bytes.
    const legacyBefore = { tvz_local_player: '{"name":"Prior local campaign","money":999999}',
      tvz_fullsave: 'prior local mirror bytes', tvz_player: '{"name":"Prior local profile"}' };
    const legacyKeys = Object.keys(legacyBefore);
    await page.addInitScript(values => {
      if (!localStorage.getItem('tvz_play_mode')) localStorage.setItem('tvz_play_mode', 'legacy');
      for (const [key, value] of Object.entries(values)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    }, legacyBefore);
    await page.goto(backend.origin + '/#legacy');
    await expect(page.getByRole('button', { name: 'เล่นเซฟในเครื่อง', exact: true })).toHaveCount(0);
    await expect(page.locator('#contentAlphaEntry')).toHaveCount(0);
    await expect(page.locator('#contentDownload')).toBeVisible({ timeout: 20000 });
    await page.locator('#contentDownload').click();
    await expect(page.locator('#deployBtn')).toBeEnabled({ timeout: 40000 });
    expect(await page.evaluate(() => ({ controlled: Boolean(navigator.serviceWorker.controller),
      managed: window.zvtContent.managed, version: window.zvtContent.version }))).toEqual({
      controlled: true, managed: true, version: manifest.version,
    });
    expect(replies.filter(reply => reply.path === '/api/config').at(-1).value.features.battles).toBe(false);
    expect(replies.filter(reply => reply.path === '/api/config').at(-1).value.features.leaderboard).toBe(false);

    await page.getByRole('button', { name: 'โปรไฟล์ผู้เล่น', exact: true }).click();
    await page.locator('#openAccountBtn').click();
    await expect(page.locator('#accountBattleAccess')).toContainText('รางวัลบันทึกจริงเฉพาะบัญชี Staging');
    await page.locator('#accountPage').getByRole('button', { name: 'ปิด', exact: true }).click();
    await page.locator('#closeProfileBtn').click();
    await page.locator('#deployBtn').click();
    await expect(page.locator('#startWaveBtn')).toBeEnabled();
    await page.locator('#startWaveBtn').click();
    await expect(page.locator('#gameActionConfirm')).toContainText('เริ่มทดสอบการต่อสู้ Staging');
    acceptedAt = Date.now();
    await page.locator('#gameActionAccept').click();
    await expect.poll(() => startPending).toBe(true);
    await page.getByRole('button', { name: 'ยกเลิกอัตโนมัติ', exact: true }).click();
    cancelledWhilePending = startPending;
    expect(cancelledWhilePending).toBe(true);
    releaseStartResponse();
    await expect(page.locator('#autoPlayBtn')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#gameActionConfirm')).toHaveCount(0);

    await expect.poll(async () => (await owner.battle())?.checkpoint.tick || 0, { timeout: 20000 }).toBeGreaterThan(0);
    const first = await owner.battle();
    report.firstCheckpoint = { tick: first.checkpoint.tick, sequence: first.checkpoint.sequence,
      elapsedSinceConfirmationMs: Date.now() - acceptedAt, cancelledAutoplayBeforeStartResponse: cancelledWhilePending };
    // Observe scheduling without replacing clocks, RAF, or simulation state.
    report.raf = await page.evaluate(async () => {
      const stamps = [];
      for (let count = 0; count < 20; count++) await new Promise(resolve => requestAnimationFrame(() => {
        stamps.push(performance.now()); resolve();
      }));
      const gaps = stamps.slice(1).map((time, index) => time - stamps[index]);
      return { samples: stamps.length, visibility: document.visibilityState,
        minGapMs: Math.min(...gaps), maxGapMs: Math.max(...gaps), meanGapMs: gaps.reduce((a, b) => a + b, 0) / gaps.length };
    });

    // The installed headless browsers report all tabs visible, including after
    // bringToFront. Exercise the real foreground handler with an explicitly
    // synthetic DOM notification; do not claim a native hidden-tab test.
    expect(await page.evaluate(() => document.visibilityState)).toBe('visible');
    const statusReadsBefore = backend.requests.filter(request => request.path === '/api/status').length;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(() => backend.requests.filter(request => request.path === '/api/battles/resume').length,
      { timeout: 15000 }).toBeGreaterThan(0);
    await expect(page.locator('#contentGate')).toBeHidden({ timeout: 15000 });
    expect(backend.requests.filter(request => request.path === '/api/status').length).toBeGreaterThan(statusReadsBefore);
    expect((await owner.battle()).battleId).toBe(first.battleId);
    await expect.poll(async () => (await owner.battle()).checkpoint.tick, { timeout: 15000 }).toBeGreaterThan(first.checkpoint.tick);
    report.foregroundNotification = { syntheticDomEvent: true, documentHiddenOverridden: false,
      nativeHiddenReturnProven: false, freshStatusRead: true, sameBattleResumed: true };

    await expect.poll(async () => (await owner.battle()).status, { timeout: 50000 }).toBe('completed');
    const battle = await owner.battle(), record = await owner.record();
    expect(battle.summary.outcome).toBe('clear');
    expect(battle.releaseScope).toBe('staging-canary-v1');
    expect(record.state.campaign.wave).toBe(owner.state.campaign.wave + 1);
    expect(record.state.campaign.total_zombies_killed - owner.state.campaign.total_zombies_killed).toBe(battle.summary.kills);
    await expect(page.locator('#waveRewards')).toBeVisible();
    await expect(page.locator('#startWaveBtn')).toBeVisible();
    const finalReply = replies.filter(reply => reply.path === '/api/battles/checkpoint' && reply.value?.result).at(-1);
    expect(finalReply.status).toBe(200);
    expect(record.state.campaign.money).toBe(owner.state.campaign.money + finalReply.value.result.waveLoot.money);
    expect(record.state.campaign.diamonds).toBe(owner.state.campaign.diamonds + finalReply.value.result.waveLoot.diamonds);
    const receipt = await env.db.prepare(`SELECT COUNT(*) AS n,COUNT(DISTINCT idempotency_key) AS keys,
      COUNT(DISTINCT result_revision) AS revisions FROM transactions WHERE player_id=?`).bind(owner.id).first();
    expect(receipt.keys).toBe(receipt.n); expect(receipt.revisions).toBe(receipt.n);
    expect((await env.db.prepare('SELECT COUNT(*) AS n FROM leaderboard WHERE player_id=?').bind(owner.id).first()).n).toBe(0);
    expect(backend.requests.filter(request => request.path === '/api/battles/start')).toHaveLength(1);
    expect(backend.requests.filter(request => request.path === '/api/battles/abandon')).toHaveLength(0);
    expect(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), legacyKeys)).toEqual(legacyBefore);
    expect(errors).toEqual([]); expect(externalProviders).toEqual([]);
    report.result = { outcome: battle.summary.outcome, tick: battle.summary.tick,
      checkpointSequence: battle.checkpoint.sequence, kills: battle.summary.kills, revision: record.revision,
      receipts: receipt.n, duplicateKeys: receipt.n - receipt.keys, duplicateRevisions: receipt.n - receipt.revisions,
      starts: 1, resumes: backend.requests.filter(request => request.path === '/api/battles/resume').length,
      abandons: 0, leaderboardRows: 0, moneyBefore: owner.state.campaign.money, moneyAfter: record.state.campaign.money,
      diamondsBefore: owner.state.campaign.diamonds, diamondsAfter: record.state.campaign.diamonds,
      elapsedSinceConfirmationMs: Date.now() - acceptedAt, legacyBytesUnchanged: true };
    console.log('SIGNED_CANARY_NATURAL_RAF', JSON.stringify(report));
  } finally {
    releaseStartResponse?.();
    await testInfo.attach('natural-raf-evidence', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
    await backend?.close(); await env.close();
  }
});
