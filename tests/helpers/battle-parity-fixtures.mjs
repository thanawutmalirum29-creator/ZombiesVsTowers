import {waveRoster} from '../../scr/systems/waveGenerator.js';
import {TOWER_TYPES,MAX_TOWER_LEVEL} from '../../scr/data/towerTypes.js';
import {getChallengeDefinition} from '../../scr/data/challenges.js';
const upper=['diamond_cannon_evo1','pomegranate_storm','sentinel','pomegranate_storm','pomegranate_storm',
 'pomegranate_storm','executioner','healer','pomegranate_storm','sharpshooter2_evo1'];
function spec(wave,types,options={}){
 const challengeSession=options.challenge?getChallengeDefinition(options.challenge,wave):null;
 return {wave,enemies:waveRoster(wave,challengeSession),team:types.map((type,slotIndex)=>({id:'parity-'+slotIndex,type,slotIndex,
  level:options.max?TOWER_TYPES[type].maxLevel||MAX_TOWER_LEVEL:1,modules:{},research:0})),challengeSession,
  prestigeLevel:1,skins:options.skin?Object.fromEntries(types.map(t=>[t,options.skin])):{},
  zombieSkins:options.skin==='Songkran'?Object.fromEntries(waveRoster(wave,challengeSession).map(e=>[e.key,'Songkran'])):{}};
}
export function fixtures(extended=false){
 const list=[
 {name:'starter-210',seed:104729,spec:spec(1,['normal','normal','normal']),chunks:[30,60,120]},
 {name:'starter-terminal',seed:104729,spec:spec(1,['normal','normal','normal']),chunks:Array(12).fill(120)},
 {name:'mixed-50',seed:130363,spec:spec(50,upper,{max:true}),chunks:Array(16).fill(120),resumeAt:[2,7]},
 {name:'mixed-140',seed:155921,spec:spec(140,upper,{max:true}),chunks:Array(16).fill(120),resumeAt:[2,7]},
 {name:'mixed-1010',seed:196613,spec:spec(1010,upper,{max:true}),chunks:Array(11).fill(120),resumeAt:[2,7]},
 {name:'elemental-140',seed:216091,spec:spec(140,['glacial_core','chrono_rift','inferno_wall','barrier_relay','pulse_relay','healer','diamond_cannon_evo1','pomegranate_storm','pomegranate_storm','sharpshooter2_evo1'],{max:true}),chunks:Array(16).fill(120),resumeAt:[2,7]},
 {name:'songkran-off-axis',seed:271828,spec:spec(140,['normal','rapid','lightning','healer','diamond_cannon_evo1'],{max:true,skin:'Songkran'}),chunks:Array(20).fill(120),resumeAt:[2,7]},
 {name:'obsidian-off-axis',seed:314159,spec:spec(50,['normal','rapid','lightning'],{skin:'obsidian'}),chunks:Array(20).fill(120),resumeAt:[2,7]},
 {name:'speedrun-commands',seed:262147,spec:spec(20,upper,{max:true,challenge:'speedrun'}),chunks:Array(16).fill(120),resumeAt:[2,7],commands:[
  {tick:1,kind:'speed',speed:2},{tick:5,kind:'target',slot:0,mode:'bossFirst',priority:'ground'},
  {tick:40,kind:'focus',group:0,ordinal:0},{tick:70,kind:'clear_focus'},{tick:1550,kind:'retreat'}]},
 ];
 for (const [offerId, remainingUnits] of [['speed_x3_5m', 721], ['attack_10_1wave', 0], ['shield_10_1wave', 0]]) {
  const setup = spec(50, upper, { max: true }); setup.mode = 'practice';
  setup.rewardBoost = { schemaVersion: 1, grantId: 'reward-parity-' + offerId, grantRevision: 0, offerId,
   remainingUnits, remainingWaves: offerId === 'speed_x3_5m' ? 0 : 1 };
  setup.team[0].condition = { health: .4, respawnProgress: 1, cooldown: 0 };
  list.push({ name: 'reward-' + offerId, seed: 168347, spec: setup, chunks: Array(16).fill(120), resumeAt: [0, 2, 3, 7],
   commands: offerId === 'speed_x3_5m' ? [{ tick: 1, kind: 'speed', speed: 3 }] : [] });
 }
 if(extended)for(const type of Object.keys(TOWER_TYPES))list.push({name:'tower-'+type,seed:8147,spec:spec(30,[type,'healer','barrier_relay','rapid']),chunks:Array(8).fill(120),resumeAt:[2,5]});
 if(extended){
  const enemies=new Map([...waveRoster(1000),...waveRoster(1010)].map(e=>[e.key,e]));
  for(const [key,enemy]of enemies)for(const skin of ['default','Songkran']){
   const setup=spec(30,['normal','lightning','healer','barrier_relay'],{skin});
   setup.enemies=[{...enemy,count:2,hp:100000,damage:20,regenPercent:0}];
   setup.team.forEach((tower,index)=>{tower.slotIndex=[0,3,7,9][index];tower.level=3;});
   setup.zombieSkins={[key]:skin};
   list.push({name:'enemy-'+key+'-'+skin,seed:1234567,spec:setup,chunks:Array(16).fill(120),resumeAt:[2,7]});
  }
  const deadline=spec(1,['normal'],{challenge:'speedrun'});
  deadline.enemies=deadline.enemies.map(e=>({...e,count:1,hp:1e12,damage:0,speed:0}));
  list.push({name:'speedrun-deadline',seed:1,spec:deadline,chunks:[...Array(45).fill(120),1],resumeAt:[2,7,30],commands:[{tick:1,kind:'speed',speed:2}]});
  list.push({name:'explicit-retreat',seed:1,spec:deadline,chunks:[120,1],commands:[{tick:121,kind:'retreat'}]});
  const axis=structuredClone(list.find(row=>row.name==='enemy-ground_ranged-default'));
  list.push({...axis,name:'exact-axis-projectile-wire',chunks:[1,1,30,120],resumeAt:[],exactAxisProjectile:true});
 }
 return list;
}
