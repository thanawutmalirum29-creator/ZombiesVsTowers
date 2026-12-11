// RESEARCH ONLY: build-time isolated headless factory used by the online CPU
// probe. It is not imported by the browser or the Worker and is NOT a verifier.
// All combat classes and formulas come from current production source. Only
// presentation and local reward persistence are stubbed by the build adapter.
import { state, buildSlotLayout } from "../scr/core/state.js";
import { canvasRef } from "../scr/core/canvasRef.js";
import { Tower } from "../scr/entities/Tower.js";
import { Zombie, setZombieMapConfig } from "../scr/entities/Zombie.js";
import { Bullet, LightningBullet } from "../scr/entities/Bullet.js";
import { ZombieBullet, ZombieLightning } from "../scr/entities/ZombieProjectiles.js";
import { setTowerStats } from "../scr/data/towerUpgrades.js";
import { restoreCondition } from "../scr/systems/savedTeams.js";
import { playerData } from "../scr/systems/playerData.js";
import { waveRoster, buildSpawnSchedule, LAST_SPAWN_TIME } from "../scr/systems/waveGenerator.js";
import { loadZombieAttackManifest } from "../scr/render/zombieAttacks.js";
import { clearHealerPulses } from "../scr/systems/survival.js";
import { advanceCombatStep } from "../scr/systems/combatStep.js";

let queue = [], spawned = 0, tick = 0, outcome = "ongoing";
const prototypes = { Tower, Zombie, Bullet, LightningBullet, ZombieBullet, ZombieLightning };

export async function initialize() {
  await loadZombieAttackManifest();
  canvasRef.canvas = { width: 400, height: 775 };
  setZombieMapConfig(canvasRef.canvas);
}

export function start({ wave, team, challengeSession = null, skins = {}, zombieSkins = {}, envelope = false }) {
  Object.assign(playerData, { skins: { equipped: skins }, zombieSkin: { equipped: zombieSkins } });
  Object.assign(state, {
    towers: [], zombies: [], bullets: [], zombieProjectiles: [], poisonPools: [], fireWalls: [],
    buildSlots: buildSlotLayout(), focusedZombie: null, wave, waveElapsed: 0,
    waveOutcome: "active", planning: false, waveStarting: false, waveCompleting: false,
    waveTowerDeaths: 0, totalZombiesKilled: 0, challengeSession,
    effects: { particles: [], rings: [], shake: 0, blood: [], stains: [], damage: [], zombieDeaths: [] },
  });
  clearHealerPulses();
  for (const [i, supplied] of team.entries()) {
    if (!supplied) continue;
    const spec = typeof supplied === "string" ? { type: supplied } : supplied;
    const slot = state.buildSlots[spec.slotIndex ?? i];
    const tower = new Tower(slot.x, slot.y, spec.type);
    tower.spawnTime = 0; // This timestamp affects only the visual placement glow.
    tower.slot = slot; slot.occupied = true; slot.towerRef = tower;
    setTowerStats(tower, spec.level ?? tower.getMaxLevel(), spec.modules || {}, spec.research || 0);
    tower.modules = { ...spec.modules };
    if (spec.targetMode) tower.targetMode = spec.targetMode;
    if (spec.targetPriority) tower.targetPriority = spec.targetPriority;
    if (spec.condition) restoreCondition(tower, spec.condition);
    if (envelope) {
      // The same documented upper-stat envelope as survival_lab, never a real
      // player's entitlement. Individual production snapshots use research/modules.
      tower.damage *= 1.2; tower.cooldownMax /= 1.1;
      tower.maxHp *= 1.2; tower.hp *= 1.2; tower.range *= 1.1; tower.aimRange *= 1.1;
    }
    state.towers.push(tower);
  }
  const enemies = waveRoster(wave, challengeSession);
  const limit = challengeSession?.timeLimitSeconds;
  queue = buildSpawnSchedule(wave, enemies, limit ? Math.min(LAST_SPAWN_TIME, limit - 10) : LAST_SPAWN_TIME);
  state.zombiesTotalThisWave = state.zombiesPendingSpawn = queue.length;
  spawned = tick = 0;
  outcome = "ongoing";
}

export function step(ticks = 120) {
  if (!Number.isSafeInteger(ticks) || ticks < 1 || ticks > 120) throw new Error("Probe chunk must be 1..120 ticks");
  for (let i = 0; i < ticks && outcome === "ongoing"; i++) {
    tick++;
    state.waveElapsed = tick / 60;
    while (spawned < queue.length && queue[spawned].at <= state.waveElapsed + 1e-9) {
      const { enemy: group, groupIndex, ordinal } = queue[spawned++];
      const zombie = new Zombie(group.type, group.hp, group.speed, group.damage, 0,
        !!group.isBoss, group.attackMode || "melee", group.armor || 0, groupIndex,
        group.regenPercent || 0, group.key);
      zombie.rewardOrdinal = ordinal;
      state.zombies.push(zombie);
      state.zombiesPendingSpawn--;
    }
    outcome = advanceCombatStep(1 / 60).status;
  }
  return { outcome, tick };
}

export function summary() {
  return {
    outcome, tick, wave: state.wave, kills: state.totalZombiesKilled,
    towerDeaths: state.waveTowerDeaths, spawned, total: queue.length,
    remaining: state.zombies.length,
    remainingHp: state.zombies.reduce((sum, z) => sum + Math.max(0, z.hp), 0),
    towers: state.towers.map(tower => ({ type: tower.type, hp: tower.hp, progress: tower.respawnProgress,
      assistUsed: tower.rebuildAssistUsed, shots: tower.shotIndex })),
  };
}

function encode(root) {
  const seen = new Map(), nodes = [];
  function visit(value) {
    if (value == null || ["boolean", "string"].includes(typeof value)) return value;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new Error("Nonfinite probe snapshot");
      return value;
    }
    if (typeof value !== "object") throw new Error("Unexpected checkpoint value");
    if (seen.has(value)) return { ref: seen.get(value) };
    const ref = nodes.length;
    seen.set(value, ref);
    const proto = Object.getPrototypeOf(value);
    const type = Array.isArray(value) ? "Array" : proto === Object.prototype || proto === null ? "Object"
      : Object.entries(prototypes).find(([, ctor]) => ctor.prototype === proto)?.[0];
    if (!type) throw new Error("Unregistered checkpoint prototype");
    const row = { type, values: type === "Array" ? [] : {} };
    nodes.push(row);
    if (type === "Array") row.values = value.map(visit);
    else for (const key of Object.keys(value)) {
      if (value === state && key === "towerLimit") continue;
      const item = value[key];
      if (item === undefined) continue;
      // The lightning origin callback only draws the beam. Its damage is
      // already resolved in the constructor and update() only ages its life.
      if (key === "muzzlePosition" && type === "LightningBullet") continue;
      row.values[key] = visit(item);
    }
    return { ref };
  }
  return { root: visit(root), nodes };
}

function decode(graph) {
  // Probe input is produced by encode(), never exposed as a client upload API.
  const values = graph.nodes.map(node => node.type === "Array" ? [] :
    node.type === "Object" ? {} : Object.create(prototypes[node.type].prototype));
  const visit = value => value && typeof value === "object" ? values[value.ref] : value;
  graph.nodes.forEach((node, i) => {
    if (node.type === "Array") values[i].push(...node.values.map(visit));
    else for (const [key, value] of Object.entries(node.values)) values[i][key] = visit(value);
  });
  return visit(graph.root);
}

export function snapshot() {
  return encode({ field: state, queue, spawned, tick, outcome, cosmetics: playerData });
}

export function restore(graph) {
  const saved = decode(graph);
  Object.assign(state, saved.field);
  Object.assign(playerData, saved.cosmetics);
  ({ queue, spawned, tick, outcome } = saved);
  clearHealerPulses(); // Snapshots occur only at complete fixed-step boundaries.
}
