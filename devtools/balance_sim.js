// devtools/balance_sim.js
// เครื่องมือทดสอบบาลานซ์แบบ headless (ไม่ shipped กับตัวเกม/ไม่ import โดยโค้ดเกมจริงที่ไหนเลย)
// ใช้วิธีเดียวกับที่ v2/v3 ใช้ตอนแก้บาลานซ์ (ดู GAME_DESIGN.md): import class จริงของเกม (Tower/Zombie/
// Bullet/ZombieProjectiles) มา "เล่นจริง" ในลูป headless แทนการคำนวณ HP/DPS รวมเฉยๆ ซึ่งพลาดปัจจัยสำคัญ
// อย่าง targeting/armor/chain-decay/ระยะยิง/เวลาเดินทางของศัตรู/จังหวะ spawn
//
// รัน: node devtools/balance_sim.js
//
import "./headless_env.js";
import { readFile } from "node:fs/promises";
import { loadZombieAttackManifest } from "../scr/render/zombieAttacks.js";
import { advanceCombatStep } from "../scr/systems/combatStep.js";
import { clearHealerPulses } from "../scr/systems/survival.js";
import { api } from "../scr/systems/api.js";
import { state, buildSlotLayout } from "../scr/core/state.js";
import { Tower } from "../scr/entities/Tower.js";
import { Zombie, setZombieMapConfig } from "../scr/entities/Zombie.js";
import { applyTowerUpgrade } from "../scr/data/towerUpgrades.js";
import { ENEMY_BASE } from "../scr/data/waveConfig.js";
import { generateWave, buildSpawnSchedule } from "../scr/systems/waveGenerator.js";
import { getEnemyStats } from "../scr/systems/waveScaling.js";

const DT = 1 / 60;
export const DEFAULT_SIMULATION_HORIZON = 600;

// Enemy hits are timed by the same animation manifest used by the browser.
const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = async url => new Response(await readFile(url));
  await loadZombieAttackManifest();
} finally {
  globalThis.fetch = originalFetch;
}

function maxOutTower(tower) {
  const maxLevel = tower.getMaxLevel();
  let guard = 0;
  while (tower.level < maxLevel && guard++ < 200) applyTowerUpgrade(tower);
}

// canvas ปลอมสำหรับ setZombieMapConfig (แค่ใช้ .width/.height เท่านั้น ดู Zombie.js)
setZombieMapConfig({ width: 400, height: 775 });

function resetState() {
  state.zombies.length = 0;
  state.towers.length = 0;
  state.bullets.length = 0;
  state.zombieProjectiles.length = 0;
  state.poisonPools.length = 0;
  state.focusedZombie = null;
  state.effects.damage.length = 0;
  state.waveOutcome = null;
  clearHealerPulses();
}

function placeTowers(typesList, { maxLevel = true } = {}) {
  const slots = buildSlotLayout();
  const towers = [];
  typesList.forEach((type, i) => {
    const slot = slots[i % slots.length];
    const t = new Tower(slot.x, slot.y, type);
    if (maxLevel) maxOutTower(t);
    // slot ปลอม (ของจริง Tower.js เช็คแค่ slot && !slot.respawning) — ไม่ต้องมี x/y/occupied ครบตาม
    // buildSlotLayout() จริงเพราะ sim นี้ไม่ได้ render/วางป้อมใหม่ทับ slot เดิม
    t.slot = { index: slot.index, respawning: false };
    towers.push(t);
    state.towers.push(t);
  });
  return towers;
}

function enemySchedule(wave, only) {
  let groups;
  if (only) {
    // only: [{key, count}] — บังคับใช้ศัตรูกลุ่มที่กำหนดเองสำหรับเทสจับคู่เฉพาะทาง (ข้าม generateWave()
    // เต็มรูปแบบ) ใช้ ENEMY_BASE + getEnemyStats() ตัวจริงเพื่อความถูกต้องของตัวเลข
    groups = only.map(o => {
      const stats = getEnemyStats(o.key, wave);
      const moveType = ENEMY_BASE[o.key].type;
      return {
        key: o.key, type: moveType,
        attackMode: o.attackMode || ENEMY_BASE[o.key].attackMode,
        count: o.count,
        hp: stats.hp, speed: stats.speed, damage: stats.damage, armor: stats.armor,
        regenPercent: stats.regenPercent,
        isBoss: o.key.startsWith("boss_"),
      };
    });
  } else {
    groups = generateWave(wave).enemies;
  }

  return buildSpawnSchedule(wave, groups);
}

function buildEnemyQueue(wave, only) {
  return enemySchedule(wave, only).map(entry => entry.enemy);
}

// Campaign defeat is all towers down. The tool horizon only censors an
// unresolved fight; it must never silently restore the removed battle timer.
function runSimulation(towerTypesList, wave, options = {}) {
  resetState();
  placeTowers(towerTypesList, options);
  return simulateField(wave, options);
}

// Keep existing towers, health, rebuilds and cooldowns for continuous campaign runs.
export function simulateField(wave, { only = null, enemies = null, maxTime = DEFAULT_SIMULATION_HORIZON, spawnInterval = null } = {}) {
  const horizon = maxTime ?? DEFAULT_SIMULATION_HORIZON;
  const queue = enemies ? buildSpawnSchedule(wave, enemies) : enemySchedule(wave, only);
  if (spawnInterval != null) queue.forEach((entry, index) => { entry.at = index * spawnInterval; });
  const total = queue.length;
  let spawned = 0;
  let atDeadline = null;
  state.waveTowerDeaths = 0;
  state.wave = wave;
  state.waveOutcome = "active";
  state.zombiesTotalThisWave = total;
  state.zombiesPendingSpawn = total;
  clearHealerPulses();
  const kills = new Map();
  // Canonical kill cleanup still runs, but a synchronous research trial must
  // leave crediting to its campaign caller rather than race async save writes.
  const creditKill = api.killZombie;
  api.killZombie = groupIndex => {
    kills.set(groupIndex, (kills.get(groupIndex) || 0) + 1);
    return new Promise(() => {});
  };
  try {
  for (let frame = 1; frame <= Math.round(horizon / DT); frame++) {
    const time = frame * DT;
    while (spawned < total && queue[spawned].at <= time + 1e-9) {
      const { enemy: g, groupIndex } = queue[spawned++];
      state.zombies.push(new Zombie(g.type, g.hp, g.speed, g.damage, 0, Boolean(g.isBoss),
        g.attackMode, g.armor, groupIndex, g.regenPercent || 0, g.key));
      state.zombiesPendingSpawn--;
    }
    const { status } = advanceCombatStep(DT);
    state.effects.damage.length = 0;
    state.effects.blood.length = 0;
    state.effects.stains.length = 0;
    if (status !== "ongoing") {
      return { status, cleared: status === "clear", clearTime: status === "clear" ? time : null,
        elapsed: time, towerDeaths: state.waveTowerDeaths, timedOut: false, censored: false,
        remaining: state.zombies.length, spawned, total, atDeadline, kills };
    }
    if (frame === Math.round(60 / DT)) {
      // Kept for old CSV readers: this is a diagnostic snapshot, not a deadline.
      const boss = state.zombies.find(z => z.isBoss);
      atDeadline = { enemies: state.zombies.length, bossFraction: boss ? boss.hp / boss.maxHp : null, towerDeaths: state.waveTowerDeaths };
    }
  }
  return { status: "censored", cleared: false, clearTime: null, elapsed: horizon,
    towerDeaths: state.waveTowerDeaths, timedOut: false, censored: true,
    remaining: state.zombies.length, spawned, total, atDeadline, kills };
  } finally { api.killZombie = creditKill; clearHealerPulses(); }
}

export { applyTowerUpgrade, maxOutTower, placeTowers, resetState, runSimulation, buildEnemyQueue };
