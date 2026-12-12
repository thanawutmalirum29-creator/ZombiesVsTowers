import { test, expect } from '@playwright/test';
import { createOnlineEnv } from './helpers/online-env.mjs';
import { createGameService } from '../scr/systems/gameService.js';
import { Repository } from '../server/repository.js';
import { BattleRepository } from '../server/battleRepository.js';
import { executeBattleAction } from '../server/battleRoutes.js';
import { errorResponse } from '../server/errors.js';

test('rendered Online replay matches server D1, recovers one lost checkpoint and leaves Legacy bytes intact', async ({ page }) => {
  test.setTimeout(90000);
  const env = await createOnlineEnv();
  const account = await env.seedAccount(), repository = new Repository(env.db);
  const service = createGameService({ initialState: account.state, playerId: account.id, authoritative: true });
  for (let i = 0; i < 3; i++) await service.api.placeTower('normal', i);
  await env.db.prepare('UPDATE player_state SET state_json=? WHERE player_id=?').bind(JSON.stringify(service.exportState()), account.id).run();
  const auth = { player_id: account.id, tokenHash: account.tokenHash }, calls = [], errors = [];
  const startedAt = Date.now(); let drop = true;
  page.on('pageerror', error => errors.push(error.message));
  try {
    // Isolate the combat integration from the separately tested signed
    // bootstrap. This replacement exists only in Playwright's intercepted
    // response; no test hook is shipped with the website or Worker.
    await page.route('**/assets/content-loader/bootstrap.js', route => route.fulfill({ contentType: 'application/javascript', body: `
      const styles=[];
      for(const link of document.querySelectorAll('link[data-content-href]')){
        if(link.rel==='stylesheet')styles.push(new Promise((resolve,reject)=>{link.onload=resolve;link.onerror=reject}));
        link.href=link.dataset.contentHref;link.removeAttribute('data-content-href');
      }
      await Promise.all(styles);
      document.getElementById('contentGate').hidden=true;
      document.getElementById('appShell').removeAttribute('data-content-await');
      globalThis.zvtContent={development:true,ensureOnlineReady:async()=>{}};
      await import('/scr/boot.js');
    ` }));
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      const body = route.request().postDataJSON();
      const now = env.now + Date.now() - startedAt;
      calls.push({ path, body });
      let result;
      try {
        if (path === '/api/config') result = { environment: 'development', onlineEnabled: false, configured: false, features: { battles: false }, ads: { mode: 'OFF' } };
        else if (path === '/api/state') {
          const record = await repository.state(account.id);
          result = { state: createGameService({ initialState: record.state, playerId: account.id, authoritative: true }).clientState(),
            revision: record.revision, playerId: account.id, serverTime: now };
        } else if (path === '/api/battles/active') result = { battle: await new BattleRepository(repository).active(account.id) };
        else if (path.startsWith('/api/battles/')) {
          expect(route.request().headers()['x-player-id']).toBe(account.id);
          result = await executeBattleAction(path.slice('/api/battles/'.length), body, { repository, auth, now });
          if (drop && path.endsWith('/checkpoint')) { drop = false; await route.abort('failed'); return; }
        } else result = {};
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) });
      } catch (error) { console.error('Battle fixture route rejected:', path, error.code, error.message); const response = errorResponse(error); await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() }); }
    });
    await page.goto('/'); await expect(page.locator('#deployBtn')).toBeEnabled();
    const before = await page.evaluate(() => Object.fromEntries(['tvz_local_player', 'tvz_fullsave', 'tvz_player'].map(key => [key, localStorage.getItem(key)])));
    // Test-only authenticated fixture. Account/provider and signed content
    // gating have separate tests; production has no equivalent bypass route.
    await page.evaluate(async ({ playerId }) => {
      const { online } = await import('/scr/services/onlineTransport.js');
      online.mode = 'online'; online.session = { player: { id: playerId, name: 'Replay fixture' }, csrfToken: 'test-only-csrf' };
      online.config = { onlineEnabled: true, configured: true, features: { battles: true, leaderboard: false }, ads: { mode: 'OFF' } };
      globalThis.zvtContent = { ensureOnlineReady: async () => {} };
      const { installOnlineBattleRuntime } = await import('/scr/services/onlineBattleRuntime.js'); installOnlineBattleRuntime();
      const { applyFullGameData } = await import('/scr/systems/saveSystem.js'); applyFullGameData(await online.fetchState());
    }, { playerId: account.id });
    await page.locator('#deployBtn').click();
    await expect(page.locator('#startWaveBtn')).toBeVisible();
    await expect.poll(() => page.evaluate(async () => {
      const { state } = await import('/scr/core/state.js'); return state.inBattle && !state.battleLoading;
    })).toBe(true);
    await page.evaluate(() => {
      globalThis.battleTestToasts = [];
      new MutationObserver(() => { if (document.getElementById('uxToast').textContent) battleTestToasts.push(document.getElementById('uxToast').textContent); })
        .observe(document.getElementById('uxToast'), { childList: true, subtree: true, characterData: true });
    });
    await page.locator('#startWaveBtn').click();
    try {
      await expect.poll(() => page.evaluate(async () => (await import('/scr/core/state.js')).state.waveOutcome)).toBe('active');
    } catch (error) {
      console.error('Battle startup diagnostic', { calls, errors, state: await page.evaluate(async () => {
        const { state } = await import('/scr/core/state.js');
        return { inBattle: state.inBattle, planning: state.planning, starting: state.waveStarting, auto: state.autoPlay,
          modal: state.modalOpen, gameover: state.isGameOver, error: state.settlementError, towers: state.towers.length,
          toast: globalThis.battleTestToasts };
      }) }); throw error;
    }
    await page.evaluate(async () => (await import('/scr/systems/waveController.js')).cancelAutoPlay());
    await expect(page.locator('#onlineBattleRecovery')).toBeVisible({ timeout: 20000 });
    await page.locator('#onlineBattleRecovery').getByRole('button', { name: 'กู้คืนรอบล่าสุด', exact: true }).click();
    await expect(page.locator('#onlineBattleRecovery')).toHaveCount(0);
    const point = await page.evaluate(async () => {
      const { state } = await import('/scr/core/state.js'); const canvas = document.getElementById('game');
      const rect = canvas.getBoundingClientRect(), slot = state.buildSlots[0];
      return { x: rect.left + slot.x / canvas.width * rect.width, y: rect.top + slot.y / canvas.height * rect.height };
    });
    await page.mouse.click(point.x, point.y);
    await expect(page.locator('#towerInspectPopup')).toBeVisible();
    await page.locator('#inspectStats [data-mode="bossFirst"]').click();
    await page.locator('#popupCloseBtn').click();
    await expect.poll(async () => (await repository.state(account.id)).state.campaign.wave, { timeout: 45000 }).toBe(2);
    await expect.poll(() => page.evaluate(async () => (await import('/scr/core/state.js')).state.planning)).toBe(true);
    const checkpoints = calls.filter(call => call.path.endsWith('/checkpoint'));
    expect(checkpoints.length).toBeGreaterThan(2);
    expect(checkpoints[1].body).toEqual(checkpoints[0].body);
    expect(checkpoints.every(call => !('kills' in call.body.checkpoint) && !('outcome' in call.body.checkpoint))).toBe(true);
    expect((await repository.state(account.id)).state.campaign.placed_towers[0].targetMode).toBe('bossFirst');
    expect(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(before))).toEqual(before);
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await page.unrouteAll({ behavior: 'wait' }); await env.close(); }
});
