import test from 'node:test';
import assert from 'node:assert/strict';
import { resourcePolicy, publicResourcePolicy, RESOURCE_POLICY_DEFAULTS } from '../server/resourcePolicy.js';
import { negotiatedCheckpointTicks, OnlineBattleClient } from '../scr/services/onlineBattleClient.js';
import { createGameService } from '../scr/systems/gameService.js';
import { prepareVerifiedBattle, advanceVerifiedBattle } from '../server/battle.js';

test('application budgets stay bounded independently of claimed paid plans', () => {
  assert.deepEqual(resourcePolicy(),RESOURCE_POLICY_DEFAULTS);
  assert.equal(publicResourcePolicy({ billingPlan:'paid' }).paidPlanRaisesBudgetsAutomatically,false);
  for (const resourcePolicyValue of [{schemaVersion:2},{checkpointTicks:601},{checkpointTicks:0},
    {globalAttemptsPerDay:3001},{playerAttemptsPerDay:1501},{playerAttemptsPerMinute:91},
    {leaderboardRefreshSeconds:301},{globalAttemptsPerDay:100,playerAttemptsPerDay:101},
    {playerAttemptsPerDay:20,playerAttemptsPerMinute:21},{globalAttemptsPerDay:'3000'},{plan:'paid'}])
    assert.throws(() => resourcePolicy({resourcePolicy:{...RESOURCE_POLICY_DEFAULTS,...resourcePolicyValue}}),error=>error.code==='RESOURCE_POLICY_INVALID');
  for (const partial of [null,[],{}, {checkpointTicks:600}, {schemaVersion:1}])
    assert.throws(() => resourcePolicy({resourcePolicy:partial}),error=>error.code==='RESOURCE_POLICY_INVALID');
  assert.equal(resourcePolicy({resourcePolicy:{...RESOURCE_POLICY_DEFAULTS,checkpointTicks:120}}).checkpointTicks,120);
});

test('checkpoint negotiation respects older servers and a fixed client hard limit', () => {
  assert.equal(negotiatedCheckpointTicks(),120);
  for (const [config, expected] of [
    [{maxTicksPerCheckpoint:120,checkpointTicks:600},120],
    [{maxTicksPerCheckpoint:600,checkpointTicks:600},600],
    [{maxTicksPerCheckpoint:600,checkpointTicks:300},300],
    [{maxTicksPerCheckpoint:999999,checkpointTicks:999999},600],
    [{maxTicksPerCheckpoint:'600',checkpointTicks:600},120],
    [{maxTicksPerCheckpoint:600,checkpointTicks:NaN},120]])
    assert.equal(negotiatedCheckpointTicks({battleVerification:config}),expected);
});

test('600-tick authoritative batches preserve exact rewards, account, outcome and signed kernel', async () => {
  const context={playerId:'resource-batch-player',ownerSessionId:'resource-owner-session',playerRevision:0,now:1800000000000};
  const service=createGameService({playerId:context.playerId,authoritative:true,now:()=>context.now});
  for(let slot=0;slot<3;slot++)await service.api.placeTower('normal',slot);
  const initial=await prepareVerifiedBattle({...context,account:service.exportState(),battleId:'resource-batch-round',randomWords:[104729],rewardRandom:()=>.5});
  const outcomes=[];
  for(const ticks of [120,600]){
    let prepared=structuredClone(initial), count=0;
    while(prepared.session.status==='active'){
      const old=prepared.session;
      const checkpoint={battleId:old.battleId,rulesetVersion:old.rulesetVersion,ownershipEpoch:old.ownershipEpoch,
        sequence:old.checkpoint.sequence+1,fromTick:old.checkpoint.tick,toTick:old.checkpoint.tick+ticks,commands:[]};
      prepared=await advanceVerifiedBattle(old,checkpoint,{...context,now:context.now+600000,account:prepared.nextState});
      assert.ok(++count<100);
    }
    outcomes.push({account:prepared.nextState,result:prepared.result,kernel:prepared.session.kernel,summary:prepared.session.summary,count});
  }
  assert.deepEqual(outcomes[0].account,outcomes[1].account);
  assert.deepEqual(outcomes[0].result,outcomes[1].result);
  assert.deepEqual(outcomes[0].kernel,outcomes[1].kernel);
  assert.deepEqual(outcomes[0].summary,outcomes[1].summary);
  assert.ok(outcomes[1].count<outcomes[0].count);
});

test('leaderboard coalescing is bounded, account-scoped, revision-aware and never caches errors', async () => {
  let calls=0, fail=false;
  const transport={session:{player:{id:'account-one'}},revision:1,config:{resourcePolicy:{leaderboardRefreshSeconds:60}},
    requireSession(){assert.ok(this.session);},async request(){calls++;if(fail)throw Error('unavailable');return {me:{playerId:this.session.player.id},leaderboard:[]};}};
  const client=new OnlineBattleClient(transport);
  const pair=await Promise.all([client.rankings('campaign'),client.rankings('campaign')]);
  assert.deepEqual(pair[0],pair[1]);assert.equal(calls,1);
  await client.rankings('campaign');assert.equal(calls,1);
  transport.revision++;await client.rankings('campaign');assert.equal(calls,2);
  transport.session.player.id='account-two';await client.rankings('campaign');assert.equal(calls,3);
  fail=true;await assert.rejects(client.rankings('challenge:speedrun:1'));fail=false;
  await client.rankings('challenge:speedrun:1');assert.equal(calls,5);
  for(let i=1;i<20;i++)await client.rankings('challenge:speedrun:'+i);
  assert.ok(client.rankingsCache.size<=8);
});

test('batched clients flush terminal progress and input headroom before the tick interval', async () => {
  const transport={session:{player:{id:'batch-player'}},config:{battleVerification:{maxTicksPerCheckpoint:600,checkpointTicks:600}}};
  const client=new OnlineBattleClient(transport);
  client.playerId='batch-player';client.battle={status:'active',checkpoint:{tick:0}};
  let summary={tick:0,outcome:'ongoing'},flushes=0;
  client.kernel={summary:()=>summary,step:()=>summary={...summary,tick:summary.tick+1}};
  client.flush=async()=>{flushes++;};
  for(let i=0;i<119;i++)client.step();assert.equal(flushes,0);
  client.commands=Array.from({length:28},()=>({tick:120,kind:'clear_focus'}));
  client.step();assert.equal(flushes,1);
  client.commands=[];summary.outcome='clear';client.step();assert.equal(flushes,2);
});
