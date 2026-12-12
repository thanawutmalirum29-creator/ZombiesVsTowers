import { test, expect } from '@playwright/test';
import { createOnlineEnv } from './helpers/online-env.mjs';
import { createGameService } from '../scr/systems/gameService.js';
import { Repository } from '../server/repository.js';
import { BattleRepository } from '../server/battleRepository.js';
import { executeBattleAction } from '../server/battleRoutes.js';
import { createIsolatedRewardAuthority, createRewardIntent, recordVerifiedReward } from '../server/rewardedBoosts.js';
import { errorResponse } from '../server/errors.js';

for (const prestige of [0, 1]) test(`rewarded frame expiry returns to earned ${prestige ? 2 : 1}x and settles the same ticks in D1`, async ({ page }) => {
  const env = await createOnlineEnv();
  const account = await env.seedAccount(), repository = new Repository(env.db);
  const service = createGameService({ initialState: account.state, playerId: account.id, authoritative: true });
  await service.api.placeTower('normal', 0);
  const original = service.exportState();
  original.campaign.best_wave = original.campaign.wave = original.campaign.run_best_wave = 2;
  original.campaign.prestige_level = prestige;
  await repository.run('UPDATE player_state SET state_json=? WHERE player_id=?', JSON.stringify(original), account.id);
  const auth = { player_id: account.id, tokenHash: account.tokenHash }, now = env.now;
  const authority = createIsolatedRewardAuthority({ environment: 'staging', verify: async input => input });
  const context = { repository, auth, now, authority, config: { environment: 'staging', adsMode: 'TEST' } };
  const intent = await createRewardIntent({ placementId: 'wave_reward_bonus', offerId: 'speed_x3_5m', idempotencyKey: crypto.randomUUID() }, context);
  const proof = await authority.verifyEvent({ verified: true, environment: 'staging', claimId: intent.claimId,
    playerId: account.id, providerEventId: crypto.randomUUID(), offerId: 'speed_x3_5m', issuedAt: now }, now);
  const { grant } = await recordVerifiedReward(proof, context);
  // An isolated D1 fixture representing a previously used grant. There is no
  // browser endpoint for creating this state or changing a production clock.
  await repository.run('UPDATE rewarded_boosts SET remaining_units=10 WHERE id=?', grant.grantId);
  const errors = []; let latest;
  page.on('pageerror', error => errors.push(error.message));
  try {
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
      let result;
      try {
        if (path === '/api/config') result = { environment: 'development', onlineEnabled: false, configured: false, features: { battles: false }, ads: { mode: 'OFF' } };
        else if (path === '/api/state') {
          const record = await repository.state(account.id);
          result = { state: createGameService({ initialState: record.state, playerId: account.id, authoritative: true }).clientState(),
            revision: record.revision, playerId: account.id, serverTime: now };
        } else if (path === '/api/battles/active') result = { battle: await new BattleRepository(repository).active(account.id) };
        else if (path.startsWith('/api/battles/')) {
          result = await executeBattleAction(path.slice('/api/battles/'.length), route.request().postDataJSON(), context);
          latest = result;
        } else result = {};
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) });
      } catch (error) {
        const response = errorResponse(error);
        await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
      }
    });
    await page.goto('/'); await expect(page.locator('#deployBtn')).toBeEnabled();
    const observed = await page.evaluate(async ({ playerId }) => {
      const { online } = await import('/scr/services/onlineTransport.js');
      online.mode = 'online'; online.session = { player: { id: playerId, name: 'Reward frame fixture' }, csrfToken: 'test-only-csrf' };
      online.config = { onlineEnabled: true, configured: true, features: { battles: true, leaderboard: false }, ads: { mode: 'OFF' } };
      const { installOnlineBattleRuntime } = await import('/scr/services/onlineBattleRuntime.js'); installOnlineBattleRuntime();
      const { applyFullGameData } = await import('/scr/systems/saveSystem.js'); applyFullGameData(await online.fetchState());
      const { api } = await import('/scr/systems/api.js');
      const { state } = await import('/scr/core/state.js');
      const { getBattleSpeed, setBattleSpeed, availableBattleSpeeds } = await import('/scr/systems/playerData.js');
      const { advanceOnlineBattle } = await import('/scr/services/battleBridge.js');
      await api.startWave({ practice: true, practiceStage: 1 });
      const allowed = availableBattleSpeeds(), selected = setBattleSpeed(3);
      const unchanged = [NaN, Infinity, -1, 0].map(advanceOnlineBattle);
      // The normal visual loop remains on the base view. This is one actual
      // online driver frame, with five 3x ticks then the earned ordinary rate.
      const advanced = advanceOnlineBattle(.1);
      const result = { allowed, selected, unchanged, advanced, waveElapsed: state.waveElapsed,
        remaining: state.rewardBoostRemainingSeconds, speed: getBattleSpeed(), expiredSelection: setBattleSpeed(3) };
      await api.failWave();
      return result;
    }, { playerId: account.id });
    const expectedTicks = prestige ? 13 : 9;
    expect(observed.allowed).toEqual(prestige ? [1, 2, 3] : [1, 3]);
    expect(observed.selected).toBe(true); expect(observed.unchanged).toEqual([0, 0, 0, 0]);
    expect(observed.advanced).toBe(expectedTicks / 60); expect(observed.waveElapsed).toBe(expectedTicks / 60);
    expect(observed.remaining).toBe(0); expect(observed.speed).toBe(prestige ? 2 : 1); expect(observed.expiredSelection).toBe(false);
    expect(latest.battle.summary.tick).toBe(expectedTicks);
    expect(latest.battle.summary.elapsedUnits).toBe(10 + (expectedTicks - 5) * (prestige ? 3 : 6));
    expect(latest.battle.summary.outcome).toBe('retreated');
    expect((await repository.first('SELECT status, remaining_units FROM rewarded_boosts WHERE id=?', grant.grantId))).toEqual({ status: 'consumed', remaining_units: 0 });
    expect((await repository.state(account.id)).state.campaign.best_wave).toBe(2);
    expect(errors).toEqual([]);
  } finally { await page.unrouteAll({ behavior: 'wait' }); await env.close(); }
});
