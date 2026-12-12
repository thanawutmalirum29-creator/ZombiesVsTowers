import { test, expect } from '@playwright/test';
import { createOnlineEnv } from './helpers/online-env.mjs';
import { createGameService } from '../scr/systems/gameService.js';
import { Repository } from '../server/repository.js';
import { BattleRepository } from '../server/battleRepository.js';
import { executeBattleAction } from '../server/battleRoutes.js';

test('an incompatible saved battle offers explicit abandon and preserves confirmed progress and Legacy bytes', async ({ page }) => {
  test.setTimeout(60000);
  const env=await createOnlineEnv(),account=await env.seedAccount(),repository=new Repository(env.db),battles=new BattleRepository(repository);
  const service=createGameService({initialState:account.state,playerId:account.id,authoritative:true});
  for(let i=0;i<3;i++)await service.api.placeTower('normal',i);
  await env.db.prepare('UPDATE player_state SET state_json=? WHERE player_id=?').bind(JSON.stringify(service.exportState()),account.id).run();
  await executeBattleAction('start',{expectedRevision:0,idempotencyKey:crypto.randomUUID(),options:{}},
    {repository,auth:{player_id:account.id,tokenHash:account.tokenHash},now:env.now});
  const old=await battles.active(account.id);old.rulesetVersion='survival-s2-online-alpha-1';delete old.mathVersion;
  old.kernelHash='56704945dd2ea5cd21b10f968528a63fe0cc02d3a96faeb85642dcba38054ae1';
  old.kernel={randomState:old.kernel.randomState,graph:old.kernel.graph};
  await env.db.prepare('UPDATE battle_sessions SET ruleset_version=?,snapshot_json=? WHERE id=?').bind(old.rulesetVersion,JSON.stringify(old),old.battleId).run();
  const before=await repository.state(account.id),calls=[],errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  try{
    // Intercept only the bootstrap for this source/UI integration fixture.
    // Production signing/gates remain unchanged; no such hook is shipped.
    await page.route('**/assets/content-loader/bootstrap.js',route=>route.fulfill({contentType:'application/javascript',body:`
      const styles=[];for(const link of document.querySelectorAll('link[data-content-href]')){
        if(link.rel==='stylesheet')styles.push(new Promise((resolve,reject)=>{link.onload=resolve;link.onerror=reject}));
        link.href=link.dataset.contentHref;link.removeAttribute('data-content-href');}
      await Promise.all(styles);document.getElementById('contentGate').hidden=true;
      document.getElementById('appShell').removeAttribute('data-content-await');
      globalThis.zvtContent={development:true,ensureOnlineReady:async()=>{}};await import('/scr/boot.js');
    `}));
    await page.route('**/api/**',async route=>{
      const request=route.request(),path=new URL(request.url()).pathname;calls.push(path);
      if(path==='/api/config')return route.fulfill({contentType:'application/json',body:JSON.stringify({environment:'development',onlineEnabled:false,configured:false,features:{battles:false},ads:{mode:'OFF'}})});
      const headers=request.headers();
      if(path.startsWith('/api/battles/'))expect(headers['x-player-id']).toBe(account.id);
      const response=await account.client.request(path,{method:request.method(),body:request.postDataJSON(),
        headers:{'X-Player-ID':headers['x-player-id']||account.id,'X-CSRF-Token':headers['x-csrf-token']||account.client.csrfToken}});
      await route.fulfill({status:response.status,contentType:'application/json',body:response.text});
    });
    await page.goto('/');await expect(page.locator('#deployBtn')).toBeEnabled();
    const localBefore=await page.evaluate(()=>Object.fromEntries(['tvz_local_player','tvz_fullsave','tvz_player'].map(key=>[key,localStorage.getItem(key)])));
    await page.evaluate(async({playerId,csrfToken})=>{
      const {online}=await import('/scr/services/onlineTransport.js');online.mode='online';online.session={player:{id:playerId},csrfToken};
      // The fresh client's feature flag and the real API both stay closed;
      // an existing old round must still expose server-owned abandon.
      online.config={onlineEnabled:true,configured:true,features:{battles:false,leaderboard:false},ads:{mode:'OFF'}};
      const {installOnlineBattleRuntime}=await import('/scr/services/onlineBattleRuntime.js');installOnlineBattleRuntime();
      const {applyFullGameData}=await import('/scr/systems/saveSystem.js');applyFullGameData(await online.fetchState());
    },{playerId:account.id,csrfToken:account.client.csrfToken});
    await page.locator('#deployBtn').click();await expect(page.locator('#startWaveBtn')).toBeVisible();
    await expect.poll(()=>page.evaluate(async()=>{const {state}=await import('/scr/core/state.js');return state.inBattle&&!state.battleLoading;})).toBe(true);
    await page.locator('#startWaveBtn').click();
    const recovery=page.locator('#onlineBattleRecovery');await expect(recovery).toBeVisible();
    await expect(recovery).toContainText('กติกาการต่อสู้เปลี่ยนแล้ว');
    await expect(recovery.getByRole('button',{name:'กู้คืนรอบล่าสุด',exact:true})).toBeHidden();
    const abandon=recovery.getByRole('button',{name:'ถอนกำลังจากรอบนี้',exact:true});await expect(abandon).toBeEnabled();
    await abandon.click();await page.locator('#gameActionCancel').click();await expect(abandon).toBeEnabled();
    await abandon.click();await page.locator('#gameActionAccept').click();await expect(recovery).toHaveCount(0);
    await expect.poll(async()=>await battles.active(account.id)).toBe(null);
    await expect.poll(()=>page.evaluate(async()=>(await import('/scr/core/state.js')).state.planning)).toBe(true);
    const after=await repository.state(account.id);
    for(const field of ['money','diamonds','total_money_earned','total_zombies_killed','wave','best_wave'])
      expect(after.state.campaign[field],field).toBe(before.state.campaign[field]);
    expect(calls.filter(path=>path==='/api/battles/abandon')).toHaveLength(1);
    expect(calls.some(path=>['/api/battles/start','/api/battles/resume','/api/battles/checkpoint'].includes(path))).toBe(false);
    expect(await page.evaluate(keys=>Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)])),Object.keys(localBefore))).toEqual(localBefore);
    expect(await page.evaluate(async()=>(await import('/scr/services/onlineTransport.js')).online.mode)).toBe('online');
    expect(errors).toEqual([]);
  }finally{await page.unrouteAll({behavior:'wait'});await env.close();}
});
