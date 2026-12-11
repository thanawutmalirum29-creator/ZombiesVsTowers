import {createBattleKernel} from '../../scr/shared/battleKernel.generated.js';
import {createBattleMath,BATTLE_MATH_LIMITS} from '../../scripts/battle-math.mjs';
const utf8=new TextEncoder();
function bits(value){const b=new ArrayBuffer(8),v=new DataView(b);v.setFloat64(0,value,false);return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');}
function exact(value){
 if(typeof value==='number')return 'n'+bits(value);
 if(Array.isArray(value))return '['+value.map(exact).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+exact(value[k])).join(',')+'}';
 return JSON.stringify(value);
}
async function hash(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(exact(value))))].map(x=>x.toString(16).padStart(2,'0')).join('');}
export async function runFixture({fixture,includeSnapshot=false,wireEveryCheckpoint=false}){
 const factory=createBattleKernel;
 const unchanged=['atan2','sin','cos','asin','hypot','sqrt','pow'].map(k=>globalThis.Math[k]);
 let kernel=await factory(fixture.seed);kernel.start(fixture.spec);
 let axisProjectileBits=null;
 if(fixture.exactAxisProjectile){
  // Test-only exact-axis placement through the real private projectile class.
  // No graph upload or fixture hook exists in any production API.
  let ranged;
  for(let tick=0;tick<1800&&!ranged&&kernel.summary().outcome==='ongoing';tick++){
   kernel.step(1);ranged=kernel.view().zombieProjectiles.find(shot=>shot.constructor.name==='ZombieBullet');
  }
  if(!ranged)throw Error('Exact-axis fixture did not reach a real ranged projectile');
  const tower=kernel.view().towers.find(tower=>!tower.dead&&tower.hp>0);
  const axis=new ranged.constructor(tower.x,tower.y-100,tower,1,Math.PI/2,'default');
  if(!Object.is(axis.vx,-0))throw Error('Exact-axis fixture did not exercise signed zero');
  axisProjectileBits=bits(axis.vx);kernel.view().zombieProjectiles.push(axis);
 }
 const results=[];let computeMs=0;const seenEnemies=new Set(),seenProjectiles=new Set();
 for(let i=0;i<fixture.chunks.length;i++){
  const before=kernel.summary().tick, commands=(fixture.commands||[]).filter(c=>c.tick>before&&c.tick<=before+fixture.chunks[i]);
  const started=performance.now();kernel.step(fixture.chunks[i],commands);computeMs+=performance.now()-started;
  const snapshot=kernel.snapshot(),summary=kernel.summary(),ledger=kernel.killLedger();
  for(const node of snapshot.graph.nodes){if(node.type==='Zombie')seenEnemies.add(node.values.subtype);if(['Bullet','LightningBullet','ZombieBullet','ZombieLightning'].includes(node.type))seenProjectiles.add(node.type);}
  for(const [group]of ledger)if(fixture.spec.enemies[group]?.key)seenEnemies.add(fixture.spec.enemies[group].key);
  results.push({chunk:i,tick:summary.tick,hash:await hash({snapshot,summary,ledger}),summary,
   angles:kernel.view().zombies.slice(0,3).map((z,index)=>({index,aimAngle:z.aimAngle,bits:bits(z.aimAngle)})),
   projectileVelocityBits:kernel.view().zombieProjectiles.filter(shot=>shot.constructor.name==='ZombieBullet').map(shot=>bits(shot.vx)),
   ...(includeSnapshot?{snapshot,ledger}:{})});
  if(wireEveryCheckpoint||fixture.resumeAt?.includes(i)){
   const wire=JSON.parse(JSON.stringify(snapshot));
   // Rebuild the deterministic spawn queue with the original battle seed, as
   // both replayKernel.reset(seed, setup) and OnlineBattleClient.hydrate do.
   const restored=await factory(fixture.seed);restored.start(fixture.spec);restored.restore(wire);
   const roundTripHash=await hash({snapshot:restored.snapshot(),summary:restored.summary(),ledger:restored.killLedger()});
   if(roundTripHash!==results.at(-1).hash)throw Error('JSON checkpoint changed exact state before the next tick');
   results.at(-1).roundTripHash=roundTripHash;kernel=restored;
  }
  if(summary.outcome!=='ongoing')break;
 }
 if(['atan2','sin','cos','asin','hypot','sqrt','pow'].some((k,i)=>globalThis.Math[k]!==unchanged[i]))throw Error('Global Math changed');
 return {name:fixture.name,checkpoints:results,computeMs,globalMathUntouched:true,wireEveryCheckpoint,axisProjectileBits,seenEnemies:[...seenEnemies].sort(),seenProjectiles:[...seenProjectiles].sort()};
}
export async function mathCorpus({count=2000}={}){
 const m=createBattleMath();
 let state=0x9e3779b9;const random=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
 const result=[];
 for(const x of [0,-0,1,-1,Math.PI,-Math.PI,Math.PI/2,-Math.PI/2,1048576,-1048576])result.push([bits(m.sin(x)),bits(m.cos(x))]);
 for(const x of [0,-0,Number.MIN_VALUE,1e-300,1e-150,1e-15,0.5,1,2,10,1e150,Number.MAX_VALUE])result.push([bits(m.sqrt(x))]);
 for(let i=0;i<count;i++){
  const x=(random()-.5)*20000,y=(random()-.5)*20000,a=(random()-.5)*20000,u=random()*2-1;
  result.push([bits(m.atan2(y,x)),bits(m.sin(a)),bits(m.cos(a)),bits(m.asin(u)),bits(m.hypot(x,y)),bits(m.sqrt(Math.abs(x))),bits(m.pow(1+random(),Math.floor(random()*(BATTLE_MATH_LIMITS.maxIntegerExponent+1))))]);
 }
 return {count,hash:await hash(result)};
}
