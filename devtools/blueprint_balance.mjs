// node devtools/blueprint_balance.mjs guided.json fixed.json > docs/BLUEPRINT_ECONOMY_TH.md
// Generate the input files with campaign_trials.js. They contain real combat times.
import { readFileSync } from "node:fs";
import { BLUEPRINTS, BLUEPRINT_TIERS, blueprintDrops, rollBlueprint, sourceSchedule } from "../scr/data/blueprints.js";
import { TOWER_TYPES, MAX_TOWER_LEVEL } from "../scr/data/towerTypes.js";
import { EVOLVE_TREE } from "../scr/data/evolveTree.js";
import { ENEMY_BASE } from "../scr/data/waveConfig.js";
import { investmentAtLevel, setTowerStats, upgradePrice } from "../scr/data/towerUpgrades.js";
import { ACHIEVEMENTS } from "../scr/data/achievements.js";
import { DAILY_LOGIN_REWARDS } from "../scr/data/dailyRewards.js";
import { CHALLENGES, getChallengeDefinition } from "../scr/data/challenges.js";
import { generateWave } from "../scr/systems/waveGenerator.js";
import { coinReward, killLoot, milestoneLoot } from "../scr/systems/lootEconomy.js";
import { towerName, targetLabel } from "../scr/ui/towerLabels.js";

const [guided, fixed] = process.argv.slice(2).map(path => JSON.parse(readFileSync(path, "utf8")));
if (!guided || !fixed || guided.lastWave < 1001) throw Error("Supply guided (1001+ waves) and fixed campaign reports");
const samples = 2400;
let seed = 42173;
function random() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }
const mean = xs => xs.reduce((a,b) => a+b,0) / xs.length;
const q = (sorted,p) => sorted[Math.min(sorted.length-1, Math.floor(sorted.length*p))];
const n = (v, digits=1) => Number(v.toFixed(digits)).toLocaleString("en-US");
const table = (headers, rows) => {
  console.log("| " + headers.join(" | ") + " |");
  console.log("| " + headers.map(()=>"---").join(" | ") + " |");
  for (const row of rows) console.log("| " + row.join(" | ") + " |");
  console.log();
};
const timings = new Map();
for (const row of guided.rows) if (row.status === "clear") {
  if (!timings.has(row.wave)) timings.set(row.wave,[]);
  timings.get(row.wave).push(row.duration);
}
const cache = new Map();
function farmStage(wave) {
  if (cache.has(wave)) return cache.get(wave);
  const groups = generateWave(wave).enemies.map(g=>({...g, drops:blueprintDrops(g.key,wave)}));
  const clocks = timings.get(wave);
  if (!clocks?.length) throw Error("Missing measured playtime for " + wave);
  const stage = { wave, groups, time:q(clocks.sort((a,b)=>a-b),.5) + 3,
    enemies:groups.reduce((sum,g)=>sum+g.count,0), gems:milestoneLoot(wave,false).repeatDiamonds };
  cache.set(wave,stage);
  return stage;
}
function expectedPrints(stage,type) {
  return stage.groups.reduce((sum,g)=>sum+g.count*(g.drops.find(d=>d.type===type)?.percent || 0)/100,0);
}
function measureFarm(type,recipe) {
  const candidates = Array.from({length:25},(_,i)=>farmStage(recipe.firstWave+i));
  const rate = s => expectedPrints(s,type)/s.time;
  const stage = candidates.reduce((best,s)=>rate(s)>rate(best)?s:best);
  const boss = farmStage(Math.max(10,Math.floor((recipe.firstWave+24)/10)*10));
  const times=[], kills=[], waves=[];
  for (let account=0;account<samples;account++) {
    let prints=0, gems=0, time=0, killed=0, runs=0;
    while (prints<recipe.sheets || gems<recipe.diamonds) {
      const current = gems<recipe.diamonds && !stage.gems ? boss : stage;
      gems += current.gems;
      for (const group of current.groups) {
        if (!group.drops.some(d=>d.type===type)) continue;
        for (let k=0;k<group.count;k++) prints += Number(rollBlueprint(group.drops,random)===type);
      }
      time+=current.time; killed+=current.enemies; runs++;
    }
    times.push(time/60); kills.push(killed); waves.push(runs);
  }
  times.sort((a,b)=>a-b);
  const bestSource = Math.max(...recipe.sources.map(s=>s.percent));
  return [towerName(type),stage.wave,boss.wave,n(recipe.sheets/(bestSource/100)),n(mean(kills)),n(mean(waves)),
    [q(times,.10),q(times,.50),q(times,.90)].map(v=>n(v)).join(" / ")];
}
function attack(type, level) {
  const cfg = TOWER_TYPES[type], t={type,hp:1,maxHp:1};
  setTowerStats(t,level);
  const dps=t.damage/t.cooldownMax*(1+(cfg.critChance||0)*((cfg.critDamage||1)-1));
  return { ...t,dps };
}
const recipes = Object.entries(BLUEPRINTS);
console.log(`# เศรษฐกิจพิมพ์เขียวและโรงสร้างป้อม

บัญชีใหม่เริ่มด้วยป้อมพื้นฐาน 3 ตัว เหรียญ 100 และเพชร 3 เม็ด พิมพ์เขียวแต่ละแผ่นใช้กับป้อมที่ระบุเท่านั้น การสร้างเพิ่มป้อมเลเวล 1 เข้าคลังทันที ค่าเพชรจ่ายครั้งเดียวตอนสร้าง การย้ายป้อมจากคลังลงสนามไม่มีค่าใช้จ่าย

## สูตรป้อมทั้ง 24 ชนิด

[เปิดสมุดภาพพิมพ์เขียวทั้ง 24 แบบ](BLUEPRINT_ATLAS_TH.md)

ชื่อป้อมเปิดภาพพิมพ์เขียวขนาด 512 × 512 ได้ ด่านในคอลัมน์แหล่งดรอปคือด่านที่พบแหล่งนั้นจริง โอกาสเป็นเปอร์เซ็นต์ต่อการกำจัดหนึ่งตัว ศัตรูหนึ่งตัวให้ได้สูงสุดหนึ่งแผ่น พื้นที่ที่เหลือของการสุ่มคือไม่ได้แผ่น แต่ละตัวสุ่มอิสระ
`);
table(["แบบป้อม","ความหายาก","ด่านแรกที่ดรอป","ศัตรู · โอกาส · ด่าน","แผ่น + เพชร","ต้นทุนอีโวจากศูนย์","เหตุผล"],recipes.map(([type,r])=>{
  const evo=EVOLVE_TREE[type];
  return [`[${towerName(type)}](../assets/art/blueprints/${type}.webp)`,BLUEPRINT_TIERS[r.tier],r.firstWave,
    r.sources.map(s=>`${ENEMY_BASE[s.enemy].name} ${s.percent}% (${sourceSchedule(s)})`).join("<br>"),
    `${r.sheets} + ${r.diamonds}`,evo?`${evo.need} ตัว · ${evo.need*r.sheets} แผ่น + ${evo.need*r.diamonds} เพชร`:"—",r.reason];
}));
console.log(`## ประสิทธิภาพของป้อมและค่าอัปเกรด

คำนวณจากค่าสถานะในเกมก่อนใส่โมดูลและวิจัย คอลัมน์ DPS วัดเป้าหมายเดียวก่อนหักเกราะ รวมค่าเฉลี่ยคริติคอล ความได้เปรียบจากการชิ่ง การปิดงาน การชะลอ และการป้องกันระบุในตารางสูตรป้อม การคืนป้อมคืนค่าอัปตามที่เกมบันทึกไว้ เวลาลงทุนประมาณจากเงินดรอปค่ากลางของด่านตัวอย่างแบบเล่นซ้ำและใช้งบทั้งหมดอัปป้อมเดียว เล่นที่ 1× หากแบ่งเงินให้สามป้อมชนิดเดียวกัน เวลารวมจะเพิ่มใกล้สามเท่า
`);
table(["ป้อม","เป้าหมาย","HP 1 → เต็ม","ดาเมจ/นัด Lv.1","คูลดาวน์ (วิ)","ระยะ Lv.1","DPS 1 → เต็ม","เลเวลเต็ม","เหรียญอัปเต็มจาก Lv.1","ด่านตัวอย่าง · นาทีอัปเต็ม"],Object.entries(TOWER_TYPES).map(([type,c])=>{
  const cap=c.maxLevel||MAX_TOWER_LEVEL, start=attack(type,1), end=attack(type,cap);
  const w=BLUEPRINTS[type.split("_evo")[0]].firstWave+10, stage=farmStage(w);
  const income=stage.groups.reduce((sum,g)=>sum+g.count*coinReward(g,w),0);
  const budget=investmentAtLevel(type,cap);
  return [towerName(type),targetLabel[c.target],`${n(start.maxHp,0)} → ${n(end.maxHp,0)}`,n(c.damage),n(c.cooldown,2),c.range,`${n(start.dps)} → ${n(end.dps)}`,cap,n(budget,0),`${w} · ${n(Math.ceil(budget/income)*stage.time/60)}`];
}));
console.log(`## ระยะเวลาฟาร์มจากคลังว่าง

จำลอง ${n(samples,0)} บัญชีต่อป้อม รวม ${n(samples*recipes.length,0)} ครั้ง เริ่มนับหลังปลดล็อกช่วงฟาร์มแล้ว เลือกด่านที่ให้แผ่นเป้าหมายต่อนาทีสูงที่สุดในช่วงด่านแรกถึง 24 ด่านถัดไป รายได้รวมทุกกลุ่มศัตรูในเวฟ หากด่านนั้นไม่มีบอส ให้เล่นบอสล่าสุดในช่วงนี้ก่อนจนได้ค่าเพชรครบ นับแผ่นที่ดรอประหว่างหาเพชรด้วย

คอลัมน์ “ฆ่าแหล่งเดี่ยว” คือจำนวนแผ่นหารด้วยอัตราของแหล่งดรอปเดี่ยวที่ดีที่สุดตลอดเกม ส่วน “ฆ่าจริงรวม” นับศัตรูทุกชนิดในเวฟที่ฟาร์มจนจบ ใช้เวลามัธยฐานของการรบที่ชนะจริงในบัญชีจำลอง บวกช่วงเตรียม 3 วินาที เล่นที่ 1× ตัวเลข P10 / P50 / P90 เป็นเวลาของผู้เล่นที่ฟาร์มเร็ว ค่ากลาง และช้า ตามลำดับ เพชรหรือแผ่นที่มีอยู่เดิมจะลดเวลาลง
`);
table(["ป้อม","ด่านฟาร์ม","บอสสำรอง","ฆ่าแหล่งเดี่ยวเฉลี่ย","ฆ่าจริงรวมเฉลี่ย","เวฟเฉลี่ย","นาที P10 / P50 / P90"],recipes.map(([t,r])=>measureFarm(t,r)));

const reasons = {
  ground_melee:"ตัวอ้างอิง",swarm_fast:"เร็วแต่ HP และดาเมจต่ำ",air_melee:"ต้องครอบคลุมอากาศ",armored_ground:"HP สูงและเกราะต้านการยิงถี่",
  brute_ground:"HP สูงและฟื้นต่อเนื่อง",ground_ranged:"หยุดยิงนอกระยะป้อมสั้น",air_ranged:"บินและโจมตีระยะไกล",
  air_swarm:"บินเร็วแต่บอบบาง",siege_ground:"HP เกราะและระยะยิงสูง",ground_lightning:"สายฟ้าทำร้ายหลายป้อม",
  air_lightning:"โจมตีหลายป้อมจากอากาศ",air_gunship:"บิน มีเกราะและโจมตีไกล",boss_ground:"HP สูง เปลี่ยนพฤติกรรมสามเฟส",boss_air:"มีสามเฟสและจำกัดชนิดป้อมที่ยิงถึง",
};
console.log(`## เงินและพิมพ์เขียวของซอมบี้ทั้ง 14 ชนิด

เงินฐานแคมเปญ = 30 − 23.5 × exp(−0.013 × ด่าน) คูณคะแนนความยาก คูณความแปรปรวนสม่ำเสมอ 0.88–1.12 ปัดเป็นจำนวนเต็ม แล้วคูณโบนัสรีเบิร์ทและปัดลง ขั้นต่ำ 1 เหรียญ คะแนนใช้ HP, DPS และความเร็วเทียบกับซอมบี้เดินเท้าด่านเดียวกันในสเกล log₂ บวกเกราะ ระยะยิง การบิน การฟื้นเลือด และการโจมตีสายฟ้า คะแนนทั่วไปอยู่ระหว่าง 0.55–4.3 ส่วนบอสมีตัวคูณเฟส 2.65 และเพดาน 12 สูตรเดียวกันใช้ในหน้าพรีวิว การจ่ายจริง และการจำลอง [สูตรที่เกมใช้](../scr/systems/lootEconomy.js)

ตารางแสดงค่าจริงที่ด่าน 100 ยกเว้นบอสเวหาที่ใช้ด่าน 110 เงินรวมโบนัสรีเบิร์ทระดับศูนย์ แหล่งดรอปที่ปลดภายหลังระบุด่านเริ่มไว้ในวงเล็บ
`);
table(["ศัตรู","เวฟตัวอย่าง","เหรียญ/ตัว","พิมพ์เขียว · อัตราต่อตัว · เริ่มด่าน","เหตุผล"],Object.entries(ENEMY_BASE).map(([key,c])=>{
  const w=key==="boss_air"?110:100,g=generateWave(w).enemies.find(e=>e.key===key);
  return [c.name,w,[0,1].map(v=>coinReward(g,w,1,v)).join("–"),blueprintDrops(key,1e5).map(d=>`${towerName(d.type)} ${d.percent}% (${d.from})`).join("<br>"),reasons[key]];
}));
console.log(`## รายได้และกำลังซื้อ

สุ่มเวฟแบบกระจายสม่ำเสมอภายในแต่ละช่วง ${n(samples,0)} ครั้ง ใช้จำนวนและค่าสถานะที่ออกสนามจริง คอลัมน์เงินและแผ่นนับเฉพาะที่ได้จากการฆ่าครบทั้งเวฟ รายได้รีเบิร์ทคำนวณต่อศัตรูด้วยการสุ่มชุดเดียวกัน งบอัปคือเหรียญสุทธิที่นโยบายจัดทีมแบบปรับตำแหน่งใช้ตอนเตรียมเวฟ รวมวิจัยและหักเหรียญที่ได้คืนจากการถอดป้อม คอลัมน์ป้อมที่อัปพร้อมกันได้ใช้ยอดเหรียญหลังรบ จัดให้ป้อมในสนามแต่ละตัวเพิ่มได้หนึ่งเลเวล โดยจ่ายค่าขั้นถัดไปที่ถูกที่สุดก่อน ป้อมที่เต็มเลเวลแล้วไม่นับในคอลัมน์นี้
`);
// The next preparation budget may buy one more level for several separate
// deployed towers. Exclude max-level towers and buy the cheapest next levels first.
function simultaneousUpgrades(row) {
  let gold = row.afterFight.gold, count = 0;
  const prices = row.roster.map(tower => upgradePrice(tower.type, tower.level))
    .filter(price => price > 0).sort((a,b) => a-b);
  for (const price of prices) {
    if (gold < price) break;
    gold -= price;
    count++;
  }
  return count;
}
const bands=[[1,10],[11,30],[31,60],[61,100],[101,200],[201,500],[501,1000],[1001,1010]];
table(["ช่วงด่าน","เหรียญเฉลี่ย R0","R1","R5","แผ่นเฉลี่ย","ป้อมในสนามเฉลี่ย","ป้อมที่อัปพร้อมกันได้เฉลี่ย","งบอัปเฉลี่ย/เวฟ"],bands.map(([lo,hi])=>{
  const gold=[0,0,0];let sheets=0;
  const rosters=Array.from({length:hi-lo+1},(_,i)=>generateWave(lo+i).enemies);
  for(let i=0;i<samples;i++){
    const wave=lo+Math.floor(random()*(hi-lo+1));
    for(const g of rosters[wave-lo]) for(let j=0;j<g.count;j++){
      const cash=random(), print=random();let step=0;
      const loot=killLoot(g,wave,{},()=>step++===0?cash:print);
      gold[0]+=loot.money;gold[1]+=coinReward(g,wave,1.05,cash);gold[2]+=coinReward(g,wave,1.25,cash);
      sheets+=Number(Boolean(loot.blueprint));
    }
  }
  const history=guided.rows.filter(row=>row.wave>=lo&&row.wave<=hi);
  return [`${lo}–${hi}`,...gold.map(v=>n(v/samples)),n(sheets/samples,2),n(mean(history.map(r=>r.roster.length))),n(mean(history.map(simultaneousUpgrades))),n(mean(history.map(r=>r.netPrepGoldSpent)))];
}));
console.log(`เหรียญจากโบนัสครั้งแรกที่ด่าน 10 / 20 / 30 เท่ากับ 300 / 600 / 900 ด่านที่ลงท้ายด้วย 5 ให้ 4 เพชรครั้งแรก ด่านบอสทุกสิบด่านให้ 20 เพชรครั้งแรก เมื่อผ่านบอสซ้ำได้ 2 เพชร รายวันให้ ${n(DAILY_LOGIN_REWARDS.reduce((s,r)=>s+r.money,0),0)} เหรียญต่อรอบ 7 วัน เควสรายวันเลือก 3 เป้าหมายตามวันที่ รางวัลเหรียญขึ้นกับเป้าหมาย และมีเพชรหนึ่งเม็ดจากเควสที่กำหนด ความสำเร็จทั้งชุดรวม ${n(ACHIEVEMENTS.reduce((s,r)=>s+r.reward.money,0),0)} เหรียญและ ${ACHIEVEMENTS.reduce((s,r)=>s+r.reward.diamonds,0)} เพชร

สนามท้าทายยืมป้อมและเริ่มด้วยเหรียญสนามของตัวเอง การฆ่าเพิ่มเฉพาะเหรียญสนาม จะโอนกลับฐานเฉพาะรางวัลด่านท้าทายที่ผ่านใหม่ ยกตัวอย่างเลเวล 1 ของแต่ละสนามให้ ${Object.keys(CHALLENGES).map(k=>getChallengeDefinition(k,1).rewardMoney).join(" / ")} เหรียญ บอสสนามทุกสิบเลเวลให้เพิ่ม 2 เพชร

หลังผ่านด่าน 100 วิจัยได้หนึ่งขั้นต่อชนิดป้อม ทุก 25 ด่านเปิดเพิ่มหนึ่งขั้น ค่าเหรียญของขั้นถัดไป = 12,000 + 1,800 × ขั้นปัจจุบัน โบนัส HP และดาเมจ = 50% × ขั้น / (ขั้น + 18) ใช้กับทุกตัวรวมร่างอีโวในแคมเปญ ระดับวิจัยคงอยู่หลังรีเบิร์ท เงินเริ่มรอบใหม่ 100 พร้อมโบนัสเงิน 5% ต่อระดับรีเบิร์ท อัตราพิมพ์เขียวเท่ากันทุกระดับ

## ทดสอบการเดินแคมเปญ

ทุกบัญชีเริ่มจากเซฟใหม่ จ่ายค่าเพชร ค่าอัปและค่าโมดูลตามจริง วัดผลด้วยการจำลองการต่อสู้ที่ 60 ขั้นต่อวินาที ใช้รางวัลแคมเปญอย่างเดียว ทั้งสองกลุ่มใช้เกณฑ์สร้างป้อมเหมือนกัน กลุ่มจัดตำแหน่งย้ายแนวยิงและผู้เยียวยาตามศัตรู กลุ่มตำแหน่งคงที่ใช้ช่องเดิม รายงานเวฟสุดท้ายที่ผ่านของทุก seed ตามลำดับ เมื่อการรบเกิน 300 วินาทีจะบันทึกว่าหยุดสังเกต เวลานี้เป็นของเครื่องมือจำลอง
`);
table(["รูปแบบ","seed","เป้าหมาย","ผ่านถึงด่านตามลำดับ seed","ถึงเป้าหมาย","หยุดสังเกต / แพ้เกินจำนวนครั้ง"],[guided,fixed].map((d,i)=>[
  i?"ตำแหน่งคงที่":"จัดตำแหน่ง",`${d.firstSeed}–${d.firstSeed+d.seedCount-1}`,d.lastWave,d.accounts.map(a=>a.clearedThrough).join(" / "),`${d.accounts.filter(a=>a.endStatus==="target_cleared").length}/${d.accounts.length}`,
  `${d.accounts.filter(a=>a.endStatus==="censored").length} / ${d.accounts.filter(a=>a.endStatus==="attempt_budget_exhausted").length}`
]));
console.log("ตัวอย่างทีมที่ผ่านด่านจริงและจำนวนชุดที่ชนะจากกลุ่มบัญชีที่ปรับตำแหน่งป้อม นับชุดตามชนิดและจำนวนป้อม โดยไม่นับลำดับช่องหรือเลเวลเป็นชุดใหม่\n");
function composition(roster) {
  const counts = new Map();
  for (const tower of roster) counts.set(tower.type, (counts.get(tower.type) || 0) + 1);
  return [...counts.keys()].sort().map(type => `${towerName(type)} ×${counts.get(type)}`).join(" · ");
}
table(["ด่าน","ชุดที่ชนะทั้งหมด","ตัวอย่างทีมของ seed แรกที่ชนะ"],[20,45,100,300,1010].map(wave => {
  const winners = guided.rows.filter(row => row.wave === wave && row.status === "clear");
  const teams = new Set(winners.map(row => composition(row.roster)));
  return [wave, teams.size, composition(winners[0].roster)];
}));
console.log(`ด่าน 5 ให้ Coil สำหรับรับฝูง ด่าน 8 และ 12 มีการตรวจป้อมก่อนจัดศัตรูเกราะและบิน ด่าน 15 และ 35 ให้ผู้เยียวยา ด่าน 40 เติมมือซุ่มยิงหากคลังและสนามยังขาดป้อมยิงอากาศระยะไกล การให้ป้อมเหล่านี้เปิดทางให้จัดทีมได้แม้ดรอปช้า ด่านหลัง 120 ใช้ด่านเทียบค่าสถานะ 120 + 22 × (ด่าน − 120) / (ด่าน − 120 + 22) ขณะที่จำนวนเกิด รอบบอส แหล่งดรอป และการปลดวิจัยใช้เลขด่านจริง

รันซ้ำด้วย Node.js 24 จากรากโปรเจกต์

\`\`\`sh
node devtools/campaign_trials.js ${guided.firstSeed} ${guided.seedCount} ${guided.lastWave} ${guided.maxAttempts} --output=guided.json
node devtools/campaign_trials.js ${fixed.firstSeed} ${fixed.seedCount} ${fixed.lastWave} ${fixed.maxAttempts} --formation=fixed --output=fixed.json
node devtools/blueprint_balance.mjs guided.json fixed.json
npm test
\`\`\``);
