// Local actual HTTP -> private production DO -> D1 benchmark. No credentials
// or external services are used. Optional argv[3] points to a baseline checkout.
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { localPlayerCanary, CANARY_TIME } from '../tests/helpers/player-canary-env.mjs';
import { BATTLE_VERIFICATION } from '../server/battleMetadata.js';
import { publicBattleReleaseId } from '../server/battleReleasePolicy.js';

const envConfig={ENVIRONMENT:'production',BETA_ONLY:'false',REGISTRATION_OPEN:'true',
  PLAYER_BATTLE_EXECUTION_MODE:'durable-object',PLAYER_REPLAY_MODE:'direct',PUBLIC_BATTLE_RELEASE:publicBattleReleaseId(BATTLE_VERIFICATION),
  BATTLES_ENABLED:'true',LEADERBOARD_ENABLED:'true',PLAYER_BATTLE_CANARY_ENABLED:'false'};
const baselineFactory=process.argv[3]?(await import(pathToFileURL(resolve(process.argv[3],'tests/helpers/player-canary-env.mjs')).href)).localPlayerCanary:localPlayerCanary;
const rows=[];
for(const [name,factory,batchTicks] of [['baseline-120',baselineFactory,120],['candidate-600',localPlayerCanary,600]]){
  const env=await factory({env:envConfig});
  try{
    await env.db.prepare("UPDATE game_configuration SET value_json=json_set(value_json,'$.battlesEnabled',json('true'),'$.leaderboardEnabled',json('true'),'$.maintenance',json('false'),'$.budgetLevel','normal') WHERE id=1").run();
    const player=await env.seed(),before=await player.record();
    const body=(revision,extra)=>({expectedRevision:revision,idempotencyKey:crypto.randomUUID(),...extra});
    const success=response=>{assert.equal(response.status,200,response.text);return response.value;};
    success(await player.action('start',body(before.revision,{options:{}})));
    let now=CANARY_TIME,checkpoints=0,last;
    while((await player.battle()).status==='active'){
      const battle=await player.battle(),record=await player.record();
      await env.control({now:now+=batchTicks/60*1000});
      const checkpoint={battleId:battle.battleId,rulesetVersion:battle.rulesetVersion,ownershipEpoch:battle.ownershipEpoch,
        sequence:battle.checkpoint.sequence+1,fromTick:battle.checkpoint.tick,toTick:battle.checkpoint.tick+batchTicks,commands:[]};
      last=success(await player.action('checkpoint',body(record.revision,{checkpoint})));assert.ok(++checkpoints<100);
    }
    const after=await player.record();assert.equal(after.state.campaign.wave,2);assert.equal(after.state.campaign.total_zombies_killed,3);
    assert.equal(after.state.campaign.money-before.state.campaign.money,last.result.waveLoot.money);
    const stats=await env.stats(),mutations=stats.serviceRows.filter(row=>row.route.startsWith('/api/battles/')&&row.rowsWritten>0);
    const front=stats.frontMetrics.filter(row=>row.route.startsWith('/api/battles/'));
    rows.push({name,batchTicks,checkpointRequests:checkpoints,mutationRequests:mutations.length,
      rowsRead:mutations.reduce((n,row)=>n+row.rowsRead,0),rowsWritten:mutations.reduce((n,row)=>n+row.rowsWritten,0),
      maxReads:Math.max(...mutations.map(row=>row.rowsRead)),maxWrites:Math.max(...mutations.map(row=>row.rowsWritten)),
      frontRowsRead:front.reduce((n,row)=>n+row.rowsRead,0),frontRowsWritten:front.reduce((n,row)=>n+row.rowsWritten,0),
      finalWave:after.state.campaign.wave,verifiedKills:after.state.campaign.total_zombies_killed});
  }finally{await env.close();}
}
const report={measuredAt:new Date().toISOString(),scope:'Local actual authenticated public HTTP + production-mode private DO + D1; starter wave; not Cloudflare latency/CPU or capacity proof',rows};
if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
