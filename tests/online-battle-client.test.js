import test from 'node:test';
import assert from 'node:assert/strict';
import { OnlineTransport } from '../scr/services/onlineTransport.js';
import { OnlineBattleClient } from '../scr/services/onlineBattleClient.js';
import { Repository } from '../server/repository.js';
import { BattleRepository } from '../server/battleRepository.js';
import { executeBattleAction } from '../server/battleRoutes.js';
import { createGameService } from '../scr/systems/gameService.js';
import { createOnlineEnv } from './helpers/online-env.mjs';
import { errorResponse } from '../server/errors.js';
import { prepareVerifiedBattle, verifiedBattleView, BATTLE_VERIFICATION } from '../server/battle.js';

const storage = () => {
  const data = new Map([['tvz_local_player', '{"legacy":"must remain untouched"}'], ['tvz_fullsave', 'original-local-save']]);
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
};
for (const batchTicks of [120, 600]) test(`client predicts ${batchTicks}-tick batches, survives a committed lost response, and never touches Legacy saves`, { timeout: 90000 }, async t => {
  const env = await createOnlineEnv(); t.after(() => env.close());
  const account = await env.seedAccount(), rows = [], repository = new Repository(env.db, row => rows.push(row));
  const service = createGameService({ initialState: account.state, playerId: account.id, authoritative: true });
  for (let i = 0; i < 3; i++) await service.api.placeTower('normal', i);
  await env.db.prepare('UPDATE player_state SET state_json=? WHERE player_id=?').bind(JSON.stringify(service.exportState()), account.id).run();
  const auth = { player_id: account.id, tokenHash: account.tokenHash }, calls = [], costs = [], saved = storage();
  let now = env.now, dropNext = false;
  const fetcher = async (path, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null; calls.push({ path, body });
    try {
      if (path === '/api/state') {
        const record = await repository.state(account.id);
        const projection = createGameService({ initialState: record.state, playerId: account.id, authoritative: true });
        return Response.json({ state: projection.clientState(), revision: record.revision, playerId: account.id });
      }
      if (path === '/api/battles/active') return Response.json({ battle: await new BattleRepository(repository).active(account.id) });
      if (!path.startsWith('/api/battles/')) throw Error('Unexpected route');
      const first = rows.length;
      const payload = await executeBattleAction(path.slice('/api/battles/'.length), body, { repository, auth, now });
      const observed = rows.slice(first);
      costs.push({ action: path.split('/').at(-1), replayed: payload.replayed,
        read: observed.reduce((n, r) => n + (r.rows_read || 0), 0), written: observed.reduce((n, r) => n + (r.rows_written || 0), 0) });
      if (dropNext) { dropNext = false; throw new TypeError('Synthetic response loss after atomic D1 commit'); }
      return Response.json(payload);
    } catch (error) { if (error instanceof TypeError) throw error; return errorResponse(error); }
  };
  const transport = new OnlineTransport({ fetcher, storage: saved });
  transport.mode = 'online'; transport.config = { features: { battles: true },
    battleVerification: { maxTicksPerCheckpoint: batchTicks, checkpointTicks: batchTicks } };
  transport.session = { player: { id: account.id }, csrfToken: 'test-csrf-only' };
  const client = new OnlineBattleClient(transport);
  await client.start({});
  now += batchTicks / 60 * 1000; dropNext = true;
  for (let i = 0; i < batchTicks; i++) client.step();
  await assert.rejects(client.inFlight, error => error.code === 'NETWORK_ERROR');
  assert.equal(client.blocked, true);
  const firstRequest = calls.find(call => call.path === '/api/battles/checkpoint');
  assert.ok(await client.readPending());
  const engineBefore = client.kernel.summary();
  await client.retry();
  const checkpoints = calls.filter(call => call.path === '/api/battles/checkpoint');
  assert.equal(checkpoints.length, 2); assert.deepEqual(checkpoints[1].body, firstRequest.body, 'retry preserves exact key, revision and commands');
  assert.deepEqual(client.kernel.summary(), engineBefore); assert.equal(client.blocked, false);
  assert.equal(await client.readPending(), null);
  for (let i = 0; client.active && i < 60; i++) {
    now += batchTicks / 60 * 1000;
    for (let tick = 0; tick < batchTicks && !client.inFlight && client.active; tick++) client.step();
    if (client.inFlight) await client.inFlight;
  }
  const result = await client.settle();
  assert.equal(result.completedWave, 1); assert.equal(transport.state.wave, 2);
  assert.equal(saved.data.get('tvz_local_player'), '{"legacy":"must remain untouched"}');
  assert.equal(saved.data.get('tvz_fullsave'), 'original-local-save');
  assert.equal([...saved.data.keys()].some(key => key.startsWith('tvz_online_battle_pending:')), false);
  assert.equal(calls.some(call => /kill|heartbeat/.test(call.path)), false, 'zero per-kill or heartbeat requests');
  t.diagnostic(JSON.stringify({ scope: 'local real D1 full reward transaction path, including test recovery reads',
    observations: rows.length, rowsRead: rows.reduce((n, r) => n + (r.rows_read || 0), 0), rowsWritten: rows.reduce((n, r) => n + (r.rows_written || 0), 0),
    costs, checkpointRequests: calls.filter(call => call.path === '/api/battles/checkpoint').length }));
});

test('retreat between checkpoints includes its unadvanced input tick and settles the real D1 round', async t => {
  const env = await createOnlineEnv(); t.after(() => env.close());
  const account = await env.seedAccount(), repository = new Repository(env.db), calls = [];
  const game = createGameService({ initialState: account.state, playerId: account.id, authoritative: true });
  await game.api.placeTower('normal', 0);
  await repository.run('UPDATE player_state SET state_json=? WHERE player_id=?', JSON.stringify(game.exportState()), account.id);
  const auth = { player_id: account.id, tokenHash: account.tokenHash };
  const transport = new OnlineTransport({ storage: storage(), fetcher: async (path, options = {}) => {
    try {
      if (path === '/api/state') {
        const record = await repository.state(account.id);
        return Response.json({ state: createGameService({ initialState: record.state, playerId: account.id, authoritative: true }).clientState(),
          revision: record.revision, playerId: account.id });
      }
      if (path === '/api/battles/active') return Response.json({ battle: await new BattleRepository(repository).active(account.id) });
      const body = JSON.parse(options.body); calls.push({ path, body });
      return Response.json(await executeBattleAction(path.slice('/api/battles/'.length), body, { repository, auth, now: env.now }));
    } catch (error) { return errorResponse(error); }
  } });
  transport.mode = 'online'; transport.session = { player: { id: account.id }, csrfToken: 'test-csrf-only' };
  transport.config = { features: { battles: true }, battleVerification: { maxTicksPerCheckpoint: 600, checkpointTicks: 600 } };
  const client = new OnlineBattleClient(transport);
  await client.start({});
  for (let tick = 0; tick < 13; tick++) client.step();
  await client.settle({ retreat: true });
  const checkpoints = calls.filter(call => call.path.endsWith('/checkpoint'));
  assert.equal(checkpoints.length, 1);
  assert.equal(checkpoints[0].body.checkpoint.toTick, 14);
  assert.deepEqual(checkpoints[0].body.checkpoint.commands, [{ tick: 14, kind: 'retreat' }]);
  assert.equal(client.battle.summary.tick, 13);
  assert.equal(client.battle.summary.outcome, 'retreated');
  assert.equal(client.blocked, false);
  assert.equal((await repository.state(account.id)).state.campaign.active_wave, null);
  assert.equal(await client.readPending(), null);
});

test('queued and in-flight battle commands cannot cross accounts or erase another account journal', async () => {
  const saved = storage(); let requests = 0, release;
  const transport = new OnlineTransport({ storage: saved, fetcher: async () => {
    requests++; return new Promise(resolve => { release = resolve; });
  } });
  const session = id => ({ player: { id }, csrfToken: 'test-token' });
  transport.mode = 'online'; transport.session = session('player-original');
  const client = new OnlineBattleClient(transport);
  const queued = client.mutation('start', { options: {} });
  transport.session = session('player-other');
  await assert.rejects(queued, error => error.code === 'ACCOUNT_CHANGED'); assert.equal(requests, 0);
  const pending = { playerId: 'player-original', action: 'start', body: { idempotencyKey: 'original-command-00001', expectedRevision: 0, options: {} } };
  saved.setItem('tvz_online_battle_pending:player-original', JSON.stringify(pending));
  saved.setItem('tvz_online_battle_pending:player-other', 'other-journal');
  transport.session = session('player-original'); const inFlight = client.send(pending);
  transport.session = session('player-other');
  release(Response.json({ state: { money: 100 }, revision: 1, playerId: 'player-original' }));
  await assert.rejects(inFlight, error => error.code === 'ACCOUNT_CHANGED');
  assert.equal(saved.getItem('tvz_online_battle_pending:player-original'), JSON.stringify(pending));
  assert.equal(saved.getItem('tvz_online_battle_pending:player-other'), 'other-journal');
  assert.equal(transport.state, null);
});

test('client refuses mixed rules, math and snapshot versions without replacing its running prediction', async () => {
  const playerId='version-client-player',service=createGameService({playerId,authoritative:true});
  await service.api.getState();await service.api.placeTower('normal',0);
  const prepared=await prepareVerifiedBattle({playerId,ownerSessionId:'version-client-session',playerRevision:0,
    account:service.exportState(),randomWords:[104729],now:1800000000000});
  const transport=new OnlineTransport({storage:storage(),fetcher:()=>{throw Error('No HTTP needed for version rejection');}});
  transport.mode='online';transport.session={player:{id:playerId},csrfToken:'local-test-csrf'};
  const client=new OnlineBattleClient(transport),data={playerId,battle:verifiedBattleView(prepared.session,{includeKernel:true})};
  await client.hydrate(data);const originalKernel=client.kernel,before=client.kernel.snapshot();
  const mutations=[battle=>{battle.rulesetVersion='survival-s2-online-alpha-1';},battle=>{delete battle.mathVersion;},
    battle=>{battle.kernelHash='0'.repeat(64);},battle=>{battle.kernel={randomState:battle.kernel.randomState,graph:battle.kernel.graph};},
    battle=>{battle.kernel.mathVersion='native';},battle=>{battle.kernel.kernelHash='0'.repeat(64);}];
  for(const mutate of mutations){
    const changed=structuredClone(data);mutate(changed.battle);
    await assert.rejects(client.hydrate(changed),error=>error.code==='BATTLE_VERSION_MISMATCH'&&/ถอนกำลัง/.test(error.message));
    assert.equal(client.kernel,originalKernel);assert.deepEqual(client.kernel.snapshot(),before);
  }
  const fresh=new OnlineBattleClient(transport),stale=structuredClone(data);delete stale.battle.mathVersion;
  await assert.rejects(fresh.hydrate(stale),error=>error.code==='BATTLE_VERSION_MISMATCH');
  assert.equal(fresh.battle.battleId,data.battle.battleId);assert.equal(fresh.kernel,null);
  const other=new OnlineBattleClient(transport);
  await assert.rejects(other.hydrate({...stale,playerId:'another-player'}),error=>error.code==='ACCOUNT_CHANGED');
  assert.equal(other.battle,null);
});

test('fresh client retains an acknowledged old checkpoint receipt so definite version rejection remains abandonable', async () => {
  const saved=storage(),playerId='old-receipt-player',paths=[];
  const battle={battleId:'old-receipt-battle',status:'active',rulesetVersion:'survival-s2-online-alpha-1',kernelHash:'0'.repeat(64),checkpoint:{sequence:1,tick:120}};
  const pending={playerId,action:'checkpoint',body:{expectedRevision:1,idempotencyKey:'old-committed-receipt-key',checkpoint:{battleId:battle.battleId}}};
  saved.setItem('tvz_online_battle_pending:'+playerId,JSON.stringify(pending));
  const transport=new OnlineTransport({storage:saved,fetcher:async(path,options={})=>{
    paths.push(path);
    if(path==='/api/battles/checkpoint')return Response.json({playerId,state:{money:77},revision:2,replayed:true,battle});
    if(path==='/api/state')return Response.json({playerId,state:{money:77},revision:2});
    if(path==='/api/battles/abandon'){
      assert.equal(JSON.parse(options.body).battleId,battle.battleId);
      return Response.json({playerId,state:{money:77},revision:3,battle:{...battle,status:'completed',summary:{outcome:'retreated'}},result:{waveLoot:{money:0,diamonds:0}}});
    }
    throw Error('Unexpected synthetic HTTP path: '+path);
  }});
  transport.mode='online';transport.session={player:{id:playerId},csrfToken:'local-test-csrf'};
  const client=new OnlineBattleClient(transport);
  await assert.rejects(client.start({}),error=>error.code==='BATTLE_VERSION_MISMATCH');
  assert.equal(client.battle.battleId,battle.battleId);assert.equal(client.kernel,null);assert.equal(client.blocked,true);
  assert.deepEqual(paths,['/api/battles/checkpoint'],'version rejection happens before issuing a new resume');
  assert.equal(await client.readPending(),null,'a confirmed receipt clears only its journal entry');
  await client.abandon();assert.equal(client.battle.status,'completed');assert.equal(client.blocked,false);
  assert.equal(transport.state.money,77);assert.equal(transport.mode,'online');
  assert.deepEqual(paths,['/api/battles/checkpoint','/api/state','/api/battles/abandon']);
  assert.equal(saved.getItem('tvz_fullsave'),'original-local-save');
});

test('old-version HTTP recovery rejects replay while closed, then abandons without changing confirmed earnings or Legacy bytes', {timeout:60000}, async t => {
  const env=await createOnlineEnv();t.after(()=>env.close());const account=await env.seedAccount();
  const repository=new Repository(env.db),battles=new BattleRepository(repository);
  const service=createGameService({initialState:account.state,playerId:account.id,authoritative:true});
  for(let i=0;i<3;i++)await service.api.placeTower('normal',i);
  await env.db.prepare('UPDATE player_state SET state_json=? WHERE player_id=?').bind(JSON.stringify(service.exportState()),account.id).run();
  const auth={player_id:account.id,tokenHash:account.tokenHash};
  await executeBattleAction('start',{options:{},expectedRevision:0,idempotencyKey:crypto.randomUUID()},
    {repository,auth,now:env.now});
  const old=await battles.active(account.id);old.rulesetVersion='survival-s2-online-alpha-1';delete old.mathVersion;
  old.kernelHash='56704945dd2ea5cd21b10f968528a63fe0cc02d3a96faeb85642dcba38054ae1';
  old.kernel={randomState:old.kernel.randomState,graph:old.kernel.graph};
  await env.db.prepare('UPDATE battle_sessions SET ruleset_version=?,snapshot_json=? WHERE id=?')
    .bind(old.rulesetVersion,JSON.stringify(old),old.battleId).run();
  const before=await repository.state(account.id),saved=storage(),paths=[];
  const checkpoint={battleId:old.battleId,rulesetVersion:old.rulesetVersion,ownershipEpoch:old.ownershipEpoch,
    sequence:1,fromTick:0,toTick:120,commands:[]};
  assert.equal(BATTLE_VERIFICATION.available,false);
  const resume=await account.client.post('/api/battles/resume',{battleId:old.battleId,expectedRevision:before.revision,idempotencyKey:crypto.randomUUID()});
  assert.equal(resume.status,409);assert.equal(resume.json.error.code,'BATTLE_RULESET_CHANGED');
  const stale=await account.client.post('/api/battles/checkpoint',{checkpoint,expectedRevision:before.revision,idempotencyKey:crypto.randomUUID()});
  assert.equal(stale.status,409);assert.equal(stale.json.error.code,'BATTLE_RULESET_CHANGED');
  assert.deepEqual(await repository.state(account.id),before);assert.deepEqual(await battles.active(account.id),old);
  const transport=new OnlineTransport({storage:saved,fetcher:async(path,options={})=>{
    paths.push(path);const body=options.body?JSON.parse(options.body):undefined;
    const response=await account.client.request(path,{method:options.method||'GET',body,
      headers:{'X-Player-ID':new Headers(options.headers).get('X-Player-ID')||account.id,
        'X-CSRF-Token':new Headers(options.headers).get('X-CSRF-Token')||account.client.csrfToken}});
    return new Response(response.text,{status:response.status,headers:{'Content-Type':'application/json'}});
  }});
  transport.mode='online';transport.session={player:{id:account.id},csrfToken:account.client.csrfToken};
  const client=new OnlineBattleClient(transport);
  await assert.rejects(client.start({}),error=>error.code==='BATTLE_VERSION_MISMATCH');
  assert.equal(client.kernel,null);assert.equal(client.battle.battleId,old.battleId);
  const pending={playerId:account.id,action:'checkpoint',body:{checkpoint,expectedRevision:before.revision,idempotencyKey:crypto.randomUUID()}};
  saved.setItem('tvz_online_battle_pending:'+account.id,JSON.stringify(pending));
  const result=await client.abandon();assert.equal(result.battle.status,'completed');
  assert.equal(result.battle.summary.outcome,'retreated');assert.equal(client.kernel,null);
  assert.equal(await client.readPending(),null);assert.equal(transport.mode,'online');
  const after=await repository.state(account.id);
  for(const field of ['money','diamonds','total_money_earned','total_zombies_killed','wave','best_wave'])
    assert.equal(after.state.campaign[field],before.state.campaign[field],field+' must preserve confirmed values');
  assert.equal((await env.db.prepare('SELECT COUNT(*) AS n FROM leaderboard WHERE player_id=?').bind(account.id).first()).n,0);
  assert.equal(saved.getItem('tvz_local_player'),'{"legacy":"must remain untouched"}');
  assert.equal(saved.getItem('tvz_fullsave'),'original-local-save');
  assert.deepEqual(paths.filter(path=>/checkpoint|abandon/.test(path)),['/api/battles/checkpoint','/api/battles/abandon']);
  const gate=await account.client.post('/api/battles/start',{options:{},expectedRevision:after.revision,idempotencyKey:crypto.randomUUID()});
  assert.equal(gate.status,503);assert.equal(gate.json.error.code,'BATTLE_VERIFICATION_UNAVAILABLE');
});

test('abandon never skips an uncertain pending response or substitutes Legacy economics', async () => {
  const saved=storage(),paths=[],playerId='pending-version-player';
  const pending={playerId,action:'checkpoint',body:{expectedRevision:1,idempotencyKey:'uncertain-version-request',checkpoint:{battleId:'old-version-battle'}}};
  const key='tvz_online_battle_pending:'+playerId;saved.setItem(key,JSON.stringify(pending));
  const transport=new OnlineTransport({storage:saved,fetcher:async path=>{paths.push(path);throw new TypeError('Local synthetic connection failure');}});
  transport.mode='online';transport.session={player:{id:playerId},csrfToken:'test-csrf'};
  const client=new OnlineBattleClient(transport);client.battle={battleId:'old-version-battle'};
  await assert.rejects(client.abandon(),error=>error.code==='NETWORK_ERROR');
  assert.equal(saved.getItem(key),JSON.stringify(pending));assert.equal(transport.mode,'online');
  assert.deepEqual(paths,['/api/battles/checkpoint']);assert.equal(saved.getItem('tvz_fullsave'),'original-local-save');
});
