import { test, expect } from '@playwright/test';
import { localPlayerCanary, CANARY_TIME } from './helpers/player-canary-env.mjs';
import { createBattleKernel } from '../scr/shared/battleKernel.generated.js';

test('authenticated Staging scope explains persistent rewards, cancels safely, and exposes abandon after reconnect closure', async ({ page }) => {
  test.setTimeout(90000);
  const env = await localPlayerCanary(), owner = await env.seed(), errors = [], calls = [];
  let onlineFixture = false; const startedAt = Date.now();
  page.on('pageerror', error => errors.push(error.message));
  try {
    // Source/UI integration fixture only. The new UI must receive a new
    // owner-signed content release before deployment; no signing gate is
    // changed in the website. All battle API calls use the real public app.
    await page.route('**/assets/content-loader/bootstrap.js', route => route.fulfill({ contentType: 'application/javascript', body: `
      const styles=[];for(const link of document.querySelectorAll('link[data-content-href]')){
        if(link.rel==='stylesheet')styles.push(new Promise((resolve,reject)=>{link.onload=resolve;link.onerror=reject}));
        link.href=link.dataset.contentHref;link.removeAttribute('data-content-href');}
      await Promise.all(styles);document.getElementById('contentGate').hidden=true;
      document.getElementById('appShell').removeAttribute('data-content-await');
      const synchronizers=new Set();
      globalThis.zvtContent={development:true,ensureOnlineReady:async()=>{},reportNetworkFailure:()=>{},registerSynchronizer:callback=>{
        synchronizers.add(callback);return()=>synchronizers.delete(callback)}};
      globalThis.runCanaryReconnect=async()=>{document.getElementById('contentGate').hidden=false;
        for(const synchronize of synchronizers)await synchronize();document.getElementById('contentGate').hidden=true;};
      await import('/scr/boot.js');
    ` }));
    await page.route('**/api/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname; calls.push(path);
      if (path === '/api/config' && !onlineFixture)
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ environment: 'development', onlineEnabled: false,
          configured: false, features: { battles: false, leaderboard: false }, ads: { mode: 'OFF' } }) });
      await env.control({ now: CANARY_TIME + Date.now() - startedAt });
      const headers = request.headers(), response = await owner.request(path, { method: request.method(),
        ...(request.method() === 'POST' ? { body: request.postDataJSON() } : {}),
        headers: { 'X-Player-ID': headers['x-player-id'] || owner.id, 'X-CSRF-Token': headers['x-csrf-token'] || owner.csrf } });
      await route.fulfill({ status: response.status, contentType: 'application/json', body: response.text });
    });
    await page.goto('/'); await expect(page.locator('#deployBtn')).toBeEnabled();
    const legacy = await page.evaluate(() => Object.fromEntries(['tvz_local_player', 'tvz_fullsave', 'tvz_player'].map(key => [key, localStorage.getItem(key)])));
    onlineFixture = true;
    await page.evaluate(async () => {
      const { online } = await import('/scr/services/onlineTransport.js');
      await online.loadConfig(); await online.enterOnline();
      const { installOnlineBattleRuntime } = await import('/scr/services/onlineBattleRuntime.js'); installOnlineBattleRuntime();
      const { applyFullGameData } = await import('/scr/systems/saveSystem.js'); applyFullGameData(await online.fetchState());
      (await import('/scr/ui/hud.js')).updateUI();
    });
    await page.getByRole('button', { name: 'โปรไฟล์ผู้เล่น', exact: true }).click();
    await page.locator('#openAccountBtn').click();
    await expect(page.locator('#accountBattleAccess')).toContainText('รางวัลบันทึกจริงเฉพาะบัญชี Staging');
    await expect(page.locator('#accountBattleAccess')).toContainText('ผู้เล่นทั่วไปยังปิด');
    await expect(page.locator('#accountPage')).toBeVisible();
    expect(await page.locator('#accountPage').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.locator('#accountPage').getByRole('button', { name: 'ปิด', exact: true }).click();
    await page.locator('#closeProfileBtn').click();
    await page.locator('#deployBtn').click(); await expect(page.locator('#startWaveBtn')).toBeVisible();
    await expect.poll(() => page.evaluate(async () => { const { state } = await import('/scr/core/state.js'); return state.inBattle && !state.battleLoading; })).toBe(true);
    await page.locator('#startWaveBtn').click();
    await expect(page.locator('#gameActionConfirm')).toContainText('เริ่มทดสอบการต่อสู้ Staging');
    await expect(page.locator('#gameActionConfirm')).toContainText('ไม่มีอันดับ');
    await page.locator('#gameActionCancel').click();
    await expect.poll(() => page.evaluate(async () => (await import('/scr/core/state.js')).state.planning)).toBe(true);
    expect(calls.filter(path => path === '/api/battles/start')).toHaveLength(0);
    expect((await owner.record()).revision).toBe(0);
    await page.locator('#startWaveBtn').click(); await page.locator('#gameActionAccept').click();
    await expect.poll(() => page.evaluate(async () => (await import('/scr/core/state.js')).state.waveOutcome)).toBe('active');
    await page.evaluate(async () => {
      (await import('/scr/systems/waveController.js')).cancelAutoPlay();
      dispatchEvent(new Event('zvt:content-network-blocked'));
    });
    await env.control({ env: { PLAYER_BATTLE_CANARY_ENABLED: 'false', PLAYER_BATTLE_CANARY_IDENTITIES: '' } });
    await page.evaluate(() => runCanaryReconnect());
    await expect(page.locator('#contentGate')).toBeHidden();
    const recovery = page.locator('#onlineBattleRecovery'); await expect(recovery).toBeVisible();
    await expect(recovery.getByRole('button', { name: 'กู้คืนรอบล่าสุด', exact: true })).toBeHidden();
    expect(await page.evaluate(async () => (await import('/scr/services/battleBridge.js')).advanceOnlineBattle(1))).toBe(0);
    const pending = await page.evaluate(async playerId => (await import('/scr/services/onlineTransport.js')).online.journal.getItem('tvz_online_battle_pending:' + playerId), owner.id);
    expect(JSON.parse(pending).action).toBe('resume');
    await recovery.getByRole('button', { name: 'ถอนกำลังจากรอบนี้', exact: true }).click();
    await page.locator('#gameActionAccept').click();
    await expect(recovery).toHaveCount(0);
    await expect.poll(async () => (await owner.battle()).status).toBe('completed');
    await expect.poll(() => page.evaluate(async () => (await import('/scr/core/state.js')).state.planning)).toBe(true);
    expect(await page.evaluate(async playerId => (await import('/scr/services/onlineTransport.js')).online.journal.getItem('tvz_online_battle_pending:' + playerId), owner.id)).toBeNull();
    expect((await env.db.prepare('SELECT COUNT(*) AS n FROM leaderboard WHERE player_id=?').bind(owner.id).first()).n).toBe(0);
    expect(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(legacy))).toEqual(legacy);
    expect(await page.evaluate(async () => (await import('/scr/services/onlineTransport.js')).online.config.features.battles)).toBe(false);
    expect(errors).toEqual([]);
  } finally { await page.unrouteAll({ behavior: 'wait' }); await env.close(); }
});

for (const neutralClosure of [false, true]) test(neutralClosure
  ? 'reload of an ongoing receipt closed elsewhere shows current account without a fabricated reward or defeat'
  : 'reload recovers a late winning checkpoint from the durable abandon pair while launch is closed and active is empty', async ({ page }) => {
  test.setTimeout(90000);
  const env = await localPlayerCanary(), owner = await env.seed(), errors = [], calls = [];
  let onlineFixture = false, now = CANARY_TIME;
  page.on('pageerror', error => errors.push(error.message));
  try {
    // Prepare a real local HTTP/DO/D1 terminal receipt. Its browser journal
    // represents an unknown abandon response; the separate held-helper tests
    // prove both competing commit orders. This is not a live-service claim.
    const started = await owner.action('start', { options: {}, expectedRevision: 0, idempotencyKey: crypto.randomUUID() });
    expect(started.status).toBe(200);
    let battle = started.value.battle, revision = started.value.revision, original;
    const kernel = await createBattleKernel(battle.seed); kernel.start(battle.setup); kernel.restore(battle.kernel);
    for (let slice = 0; slice < 40; slice++) {
      const summary = kernel.step(120); now += 2000; await env.control({ now });
      const body = { expectedRevision: revision, idempotencyKey: crypto.randomUUID(), checkpoint: {
        battleId: battle.battleId, rulesetVersion: battle.rulesetVersion, ownershipEpoch: battle.ownershipEpoch,
        sequence: battle.checkpoint.sequence + 1, fromTick: battle.checkpoint.tick, toTick: summary.tick, commands: [],
      } };
      const response = await owner.action('checkpoint', body); expect(response.status).toBe(200);
      battle = response.value.battle; revision = response.value.revision;
      if (neutralClosure && !original) original = { playerId: owner.id, action: 'checkpoint', body };
      if (summary.outcome !== 'ongoing') {
        expect(summary.outcome).toBe('clear');
        if (!neutralClosure) original = { playerId: owner.id, action: 'checkpoint', body };
        break;
      }
    }
    expect(original).toBeTruthy();
    const pair = { playerId: owner.id, action: 'abandon', body: { battleId: battle.battleId,
      expectedRevision: original.body.expectedRevision, idempotencyKey: crypto.randomUUID() }, recoveryOf: original };
    await env.control({ env: { PLAYER_BATTLE_CANARY_ENABLED: 'false' } });
    expect((await owner.request('/api/battles/active')).value.battle).toBeNull();
    const committed = await owner.record();
    await page.route('**/assets/content-loader/bootstrap.js', route => route.fulfill({ contentType: 'application/javascript', body: `
      const styles=[];for(const link of document.querySelectorAll('link[data-content-href]')){
        if(link.rel==='stylesheet')styles.push(new Promise((resolve,reject)=>{link.onload=resolve;link.onerror=reject}));
        link.href=link.dataset.contentHref;link.removeAttribute('data-content-href');}
      await Promise.all(styles);document.getElementById('contentGate').hidden=true;
      document.getElementById('appShell').removeAttribute('data-content-await');
      globalThis.zvtContent={development:true,ensureOnlineReady:async()=>{},reportNetworkFailure:()=>{},registerSynchronizer:()=>()=>{}};
      await import('/scr/boot.js');
    ` }));
    await page.route('**/api/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname; calls.push(path);
      if (path === '/api/config' && !onlineFixture)
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ environment: 'development', onlineEnabled: false,
          configured: false, features: { battles: false, leaderboard: false }, ads: { mode: 'OFF' } }) });
      const headers = request.headers(), response = await owner.request(path, { method: request.method(),
        ...(request.method() === 'POST' ? { body: request.postDataJSON() } : {}),
        headers: { 'X-Player-ID': headers['x-player-id'] || owner.id, 'X-CSRF-Token': headers['x-csrf-token'] || owner.csrf } });
      await route.fulfill({ status: response.status, contentType: 'application/json', body: response.text });
    });
    await page.goto('/'); await expect(page.locator('#deployBtn')).toBeEnabled(); onlineFixture = true;
    const legacy = await page.evaluate(() => Object.fromEntries(['tvz_local_player', 'tvz_fullsave', 'tvz_player'].map(key => [key, localStorage.getItem(key)])));
    await page.evaluate(async pair => {
      const { online } = await import('/scr/services/onlineTransport.js');
      await online.loadConfig(); await online.enterOnline();
      await online.journal.setItem('tvz_online_battle_pending:' + pair.playerId, JSON.stringify(pair));
    }, pair);
    await page.reload(); await expect(page.locator('#deployBtn')).toBeEnabled();
    await expect.poll(() => page.evaluate(async () => (await import('/scr/services/onlineTransport.js')).online.mode)).toBe('online');
    await page.locator('#deployBtn').click(); await expect(page.locator('#startWaveBtn')).toBeVisible();
    await expect.poll(() => page.evaluate(async () => { const { state } = await import('/scr/core/state.js'); return state.inBattle && !state.battleLoading; })).toBe(true);
    await page.locator('#startWaveBtn').click();
    const recovery = page.locator('#onlineBattleRecovery'); await expect(recovery).toBeVisible();
    await expect(recovery.getByRole('button', { name: 'กู้คืนรอบล่าสุด', exact: true })).toBeHidden();
    expect(calls.filter(path => path === '/api/battles/start')).toHaveLength(0);
    await recovery.getByRole('button', { name: 'ถอนกำลังจากรอบนี้', exact: true }).click(); await page.locator('#gameActionAccept').click();
    await expect(recovery).toHaveCount(0);
    if (neutralClosure) {
      await expect(page.locator('#waveRewards')).toBeHidden();
      await expect.poll(() => page.evaluate(async () => {
        const { state } = await import('/scr/core/state.js');
        return { planning: state.planning, wave: state.wave, reward: state.lastWaveRewards, defeat: state.lastWaveDefeat };
      })).toEqual({ planning: true, wave: 2, reward: null, defeat: null });
    } else {
      await expect(page.locator('#waveRewards')).toHaveAttribute('data-reward-wave', '1');
      await expect(page.locator('#waveRewards')).toHaveClass(/wave-reward-gains/);
      await expect(page.locator('#waveRewards')).not.toContainText('ถอนกำลังจากเวฟ');
    }
    expect(await page.evaluate(async playerId => (await import('/scr/services/onlineTransport.js')).online.journal.getItem('tvz_online_battle_pending:' + playerId), owner.id)).toBeNull();
    expect(await owner.record()).toEqual(committed);
    expect(calls.filter(path => path === '/api/battles/abandon')).toHaveLength(1);
    expect(calls.filter(path => path === '/api/battles/checkpoint')).toHaveLength(1);
    expect(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(legacy))).toEqual(legacy);
    expect(errors).toEqual([]);
  } finally { await page.unrouteAll({ behavior: 'wait' }); await env.close(); }
});
