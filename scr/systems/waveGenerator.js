// src/systems/waveGenerator.js
import { ENEMY_BASE, SCOUT_WAVES, TUTORIAL_BOSSES, CAMPAIGN_BOSS, SURVIVAL_WAVE_CURVE } from "../data/waveConfig.js";
import { countByWave, getEnemyStats } from "./waveScaling.js";
import { SIMULATION_STEP } from "../core/state.js";
import { generateChallengeWave } from "../data/challenges.js";

export function generateWave(wave) {
  const enemies = [];
  const lateBoss = wave >= CAMPAIGN_BOSS.formationFromWave && wave % 10 === 0;
  const { countStart, countEnd, ordinaryCount, bossEscortCount } = SURVIVAL_WAVE_CURVE;
  const countBlend = Math.max(0, Math.min(1, (wave - countStart) / (countEnd - countStart)));
  const baseDelay = Math.max(0.75, 1.5 - Math.sqrt(wave) * 0.07);

  const scout = SCOUT_WAVES[wave];
  for (const key in ENEMY_BASE) {
    if (key === "boss_ground" || key === "boss_air") continue; // บอสจัดการแยกด้านล่าง (มาทุก 10 เวฟเท่านั้น)

    const cfg = ENEMY_BASE[key];
    let count = countByWave(wave, cfg);
    if (scout && key === "ground_melee") count--;
    if (key === scout?.key) count = 1;
    if (count <= 0) continue;
    if (lateBoss || countBlend > 0) {
      const factor = lateBoss
        ? CAMPAIGN_BOSS.minionCount + (bossEscortCount - CAMPAIGN_BOSS.minionCount) * countBlend
        : 1 + (ordinaryCount - 1) * countBlend;
      count = Math.max(1, Math.floor(count * factor));
    }

    const stats = getEnemyStats(key, wave);
    if (key === scout?.key) Object.assign(stats, scout.stats);
    enemies.push({
      key, // ART_PLAN.md ข้อ 3 — ส่ง "ชนิดย่อย" จริงติดไปด้วย ให้ฝั่งวาดแยกภาพ variant ได้ (เดิมมีแค่ type/attackMode
           // ซึ่งซอมบี้กลุ่มเดียวกันหลายชนิดใช้ค่าเดียวกันหมด แยกไม่ออกว่าเป็นตัวไหน)
      type: cfg.type,
      attackMode: cfg.attackMode,
      count,
      hp: stats.hp,
      speed: stats.speed,
      damage: stats.damage,
      armor: stats.armor,
      regenPercent: stats.regenPercent,
      rewardWave: wave,
      rewardIsBoss: false,
    });
  }

  if (wave % 10 === 0) {
    let bossKey = "boss_ground";
    if (wave >= ENEMY_BASE.boss_air.unlockWave) {
      const cycle = Math.floor((wave - ENEMY_BASE.boss_air.unlockWave) / 10);
      bossKey = cycle % 2 === 0 ? "boss_air" : "boss_ground";
    }
    const stats = { ...getEnemyStats(bossKey, wave), ...TUTORIAL_BOSSES[wave] };
    enemies.push({
      key: bossKey,
      type: ENEMY_BASE[bossKey].type,
      attackMode: ENEMY_BASE[bossKey].attackMode,
      isBoss: true,
      count: 1,
      ...(lateBoss ? { spawnAt: CAMPAIGN_BOSS.spawnAt } : {}),
      hp: stats.hp * (wave >= CAMPAIGN_BOSS.statsFromWave ? CAMPAIGN_BOSS.hp : 1),
      speed: stats.speed,
      damage: stats.damage * (wave >= CAMPAIGN_BOSS.statsFromWave ? CAMPAIGN_BOSS.damage : 1),
      armor: stats.armor,
      rewardWave: wave,
      rewardIsBoss: true,
    });
  }

  return {
    enemies,
    getSpawnDelay() {
      return baseDelay * (0.4 + Math.random() * 0.8);
    },
  };
}

// A single deterministic roster source for both preparation intel and actual
// wave issuance. Random release slots are assigned only when combat starts.
export function waveRoster(wave, session = null) {
  return session ? generateChallengeWave(session, wave) : generateWave(wave).enemies;
}

export function previewRoster(enemies) {
  return enemies.map(e => ({
    key: e.key, type: e.type, attackMode: e.attackMode, count: e.count,
    isBoss: Boolean(e.isBoss), armored: e.armor > 0,
    // These are the issued per-enemy combat stats, including scout, boss,
    // challenge and late-wave overrides. Never rescale ENEMY_BASE in the UI.
    hp: e.hp, damage: e.damage, speed: e.speed,
    armor: e.armor || 0, regenPercent: e.regenPercent || 0,
  }));
}

export function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

export const LAST_SPAWN_TIME = 48;
export const MAX_SPAWN_BATCH = 5;
export const isSwarmEnemy = enemy => !enemy.isBoss && (enemy.key === "swarm_fast" || enemy.key === "air_swarm");

export function buildSpawnSchedule(wave, enemies, lastSpawnTime = LAST_SPAWN_TIME) {
  // Expand the issued roster exactly once. Batches only assign timestamps
  // to these entries; they never create, multiply or replace enemies.
  const ordinary = [], timed = new Map(), swarms = new Map();
  if (!Number.isFinite(lastSpawnTime) || lastSpawnTime < 0) throw new RangeError("Invalid spawn window");
  const maxTick = Math.floor(lastSpawnTime / SIMULATION_STEP + 1e-9);
  for (const [groupIndex, enemy] of enemies.entries()) {
    if (!Number.isSafeInteger(enemy.count) || enemy.count < 0) throw new RangeError("Invalid enemy count");
    if (!enemy.count) continue;
    if (enemy.spawnAt != null) {
      const tick = Math.round(enemy.spawnAt / SIMULATION_STEP);
      if (!Number.isFinite(enemy.spawnAt) || enemy.spawnAt < 0 || tick > maxTick ||
          Math.abs(tick * SIMULATION_STEP - enemy.spawnAt) > 1e-9) {
        throw new RangeError("Invalid fixed spawn time");
      }
      const batch = timed.get(tick) || [];
      if (batch.length + enemy.count > MAX_SPAWN_BATCH) throw new RangeError("Fixed spawn batch exceeds cap");
      for (let i = 0; i < enemy.count; i++) batch.push({ enemy, groupIndex, at: enemy.spawnAt });
      timed.set(tick, batch);
    } else if (isSwarmEnemy(enemy)) {
      // Each fragile fast-moving type gets one indivisible release, including
      // entries from separate reward groups of the same type.
      const pack = swarms.get(enemy.key) || [];
      for (let i = 0; i < enemy.count; i++) pack.push({ enemy, groupIndex, at: 0 });
      swarms.set(enemy.key, pack);
    } else {
      for (let i = 0; i < enemy.count; i++) ordinary.push({ enemy, groupIndex, at: 0 });
    }
  }
  shuffleArray(ordinary);
  // Preserve the middle-third placement of bosses without an explicit time.
  if (wave >= 30 && wave % 10 === 0) {
    const boss = ordinary.findIndex(entry => entry.enemy.isBoss);
    if (boss >= 0) {
      const middle = Math.floor(ordinary.length * (1 + Math.random()) / 3);
      [ordinary[boss], ordinary[middle]] = [ordinary[middle], ordinary[boss]];
    }
  }

  const batches = [];
  for (let cursor = 0; cursor < ordinary.length;) {
    const size = Math.min(ordinary.length - cursor, 1 + Math.floor(Math.random() * MAX_SPAWN_BATCH));
    batches.push(ordinary.slice(cursor, cursor + size));
    cursor += size;
  }

  // Insert each whole swarm into a random interior slot of the ordinary
  // release sequence. Reserve the opening for normal enemies when present;
  // if there are only swarms, release the first immediately. The two kinds
  // occupy separate slots and never merge with other enemies or fixed bosses.
  const packs = [...swarms.values()];
  shuffleArray(packs);
  for (const pack of packs) {
    const lo = batches.length ? Math.max(1, Math.floor(batches.length * .2)) : 0;
    const hi = batches.length ? Math.max(lo, Math.ceil(batches.length * .8)) : 0;
    const slot = lo + Math.floor(Math.random() * (hi - lo + 1));
    batches.splice(slot, 0, pack);
  }

  // Keep every release on a separate fixed simulation tick. In particular
  // a regular group or swarm must never collide with a scheduled boss's release.
  // Use the old jitter cadence, with a modest floor for dense late waves
  // so batching speeds the wave up without unloading the whole army at once.
  const spacing = Math.max(0.9, 1.6 - Math.sqrt(wave) * 0.08) * 0.9;
  const nominalTimes = [0];
  for (let i = 1; i < batches.length; i++) {
    nominalTimes.push(nominalTimes[i - 1] + spacing * (0.4 + Math.random() * 0.8));
  }
  const nominalEnd = nominalTimes[batches.length - 1] || 0;
  const untimedCount = ordinary.length + packs.reduce((sum, pack) => sum + pack.length, 0);
  const oldWindow = Math.min(lastSpawnTime, Math.max(0, untimedCount - 1) * spacing * 0.8);
  const targetEnd = batches.length > 1 ? Math.min(lastSpawnTime, Math.max(nominalEnd, oldWindow * 0.70)) : 0;
  const lastTick = Math.min(maxTick, Math.round(targetEnd / SIMULATION_STEP));
  const available = [];
  // Ensure enough distinct ticks even when the supplied spawn window is short.
  for (let tick = 0; tick <= maxTick; tick++) if (!timed.has(tick)) available.push(tick);
  if (batches.length > available.length) throw new RangeError("Spawn window cannot fit batches");
  let nextSlot = 0;
  const releases = new Map(timed);
  for (const [i, batch] of batches.entries()) {
    const desired = nominalEnd > 0 ? Math.round(nominalTimes[i] / nominalEnd * lastTick) : 0;
    const lastSlot = available.length - (batches.length - i);
    while (nextSlot < lastSlot && available[nextSlot] < desired) nextSlot++;
    const tick = available[nextSlot++];
    for (const entry of batch) entry.at = tick * SIMULATION_STEP;
    releases.set(tick, batch);
  }
  const ordered = [...releases.entries()].sort(([a], [b]) => a - b).flatMap(([, batch]) => batch);
  const ordinals = enemies.map(() => 0);
  for (const entry of ordered) entry.ordinal = ordinals[entry.groupIndex]++;
  return ordered;
}
