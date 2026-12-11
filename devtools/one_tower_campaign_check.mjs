// An affordable first One Tower level, not a max-level arena showcase.
import fs from "node:fs";
import "./headless_env.js";
import { api } from "../scr/systems/api.js";
import { ACHIEVEMENTS } from "../scr/data/achievements.js";
import { upgradePrice } from "../scr/data/towerUpgrades.js";
import { setVFXEnabled } from "../scr/systems/vfxSystem.js";

const storage=new Map();
globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v))};
storage.set("tvz_ach_notified",JSON.stringify(ACHIEVEMENTS.map(a=>a.id)));
const {resetState,simulateField}=await import("./balance_sim.js");
const {applyFullGameData}=await import("../scr/systems/saveSystem.js");
const {resetWave}=await import("../scr/systems/waveController.js");
setVFXEnabled(false);
const out={kind:"affordable_one_tower_first_level",seeds:16,
  notes:"Fresh campaign starter3Normal+100gold. Normal path uses an owned starter; Soldier path plays the seven opening campaign waves with the three starters until the armor supply arrives. Each arena starts with its actual100gold, used only for affordable upgrades. Actual API challenge enemy groups, canonical strict all-down combat, 180s censoring horizon; no equipment or gifts.",rows:[]};
const random=Math.random;
try{
  for(const type of ["normal","soldier"])for(let seed=1;seed<=16;seed++){
    let rng=seed;Math.random=()=>((rng=(Math.imul(rng,1664525)+1013904223)>>>0)/2**32);
    storage.clear();storage.set("tvz_ach_notified",JSON.stringify(ACHIEVEMENTS.map(a=>a.id)));
    resetState();let campaign=await api.getState({restartWave:true});
    if(type==="soldier"){
      for (const slot of [1,2,3]) campaign = (await api.placeTower("normal",slot)).state;
      while (!campaign.towerInventory.soldier && campaign.wave < 8) {
        applyFullGameData(campaign);
        resetWave();
        const issued = await api.startWave();
        const battle = simulateField(issued.wave,{enemies:issued.enemies,maxTime:180});
        if (!battle.cleared) { await api.failWave(); break; }
        campaign = (await api.completeWave()).state;
      }
      if(!campaign.towerInventory.soldier){
        out.rows.push({type,seed,campaignGold:campaign.money,status:"unavailable"});
        continue;
      }
    }
    const campaignGoldBefore=campaign.money;
    let row=(await api.startChallenge("one_tower")).state;
    row=(await api.placeTower(type,2)).state;
    while(row.money>=upgradePrice(type,row.placedTowers[0].level)&&row.placedTowers[0].level<15){
      row=(await api.upgradeTower(2)).state;
    }
    const planned={campaignGold:campaignGoldBefore,arenaGold:row.money,tower:{...row.placedTowers[0]}};
    applyFullGameData(row);resetWave();
    const wave=await api.startWave();
    const result=simulateField(1,{enemies:wave.enemies,maxTime:180});
    out.rows.push({type,seed,...planned,status:result.status,seconds:result.elapsed,deaths:result.towerDeaths});
    if(result.cleared)await api.completeWave();
    else if(result.status!=="censored")await api.failWave();
    await api.exitChallenge();
  }
}finally{Math.random=random;}
fs.writeFileSync(new URL("./blueprint_one_tower_results.json",import.meta.url),JSON.stringify(out,null,2));
for(const type of ["normal","soldier"]){
  const all=out.rows.filter(r=>r.type===type);
  const rows=all.filter(r=>r.status!=="unavailable");
  console.log(JSON.stringify({type,unavailable:all.length-rows.length,level:rows[0]?.tower.level,campaignGold:rows[0]?.campaignGold,arenaGold:rows[0]?.arenaGold,clear:rows.filter(r=>r.status==="clear").length,all_down:rows.filter(r=>r.status==="all_down").length,censored:rows.filter(r=>r.status==="censored").length,meanSeconds:rows.reduce((s,r)=>s+r.seconds,0)/Math.max(1,rows.length)}));
}
