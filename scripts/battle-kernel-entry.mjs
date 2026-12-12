// Compiled into an isolated factory by build-battle-kernel.mjs. Combat formulas
// remain in their production modules; this file owns clocks, inputs and state.
import { state, buildSlotLayout } from '../scr/core/state.js';
import { canvasRef } from '../scr/core/canvasRef.js';
import { Tower } from '../scr/entities/Tower.js';
import { Zombie, setZombieMapConfig } from '../scr/entities/Zombie.js';
import { Bullet, LightningBullet } from '../scr/entities/Bullet.js';
import { ZombieBullet, ZombieLightning } from '../scr/entities/ZombieProjectiles.js';
import { setTowerStats } from '../scr/data/towerUpgrades.js';
import { TOWER_TYPES, MAX_TOWER_LEVEL } from '../scr/data/towerTypes.js';
import { restoreCondition } from '../scr/systems/savedTeams.js';
import { playerData } from '../scr/systems/playerData.js';
import { buildSpawnSchedule, LAST_SPAWN_TIME } from '../scr/systems/waveGenerator.js';
import { loadZombieAttackManifest, getZombieAttackClip } from '../scr/render/zombieAttacks.js';
import { clearHealerPulses } from '../scr/systems/survival.js';
import { advanceCombatStep } from '../scr/systems/combatStep.js';
import { rewardBattleEffects, applyRewardTowerStats, advanceRewardClock,
  rewardSpeedLimit, REWARD_TIME_UNITS_PER_SECOND } from '../scr/shared/rewardedBattleEffects.js';
import { kills, emitPresentation, drainPresentation } from './battle-kernel-bridge.mjs';
export { drainPresentation };

let queue = [], spawned = 0, tick = 0, elapsedUnits = 0, speed = 1, outcome = 'ongoing';
let rewardBoost = null, rewardBoostRemainingUnits = 0, ordinarySpeedLimit = 1;
const prototypes = { Tower, Zombie, Bullet, LightningBullet, ZombieBullet, ZombieLightning };
const fields = ['towers', 'zombies', 'bullets', 'zombieProjectiles', 'poisonPools', 'fireWalls', 'buildSlots',
  'focusedZombie', 'wave', 'waveElapsed', 'waveOutcome', 'waveTowerDeaths', 'totalZombiesKilled',
  'zombiesTotalThisWave', 'zombiesPendingSpawn', 'waveBoss', 'challengeSession'];
export async function initialize() {
  await loadZombieAttackManifest();
  canvasRef.canvas = { width: 400, height: 775 };
  setZombieMapConfig(canvasRef.canvas);
}
export function start(spec) {
  const rewardEffects = rewardBattleEffects(spec.rewardBoost, spec.mode);
  rewardBoost = spec.rewardBoost ? { ...spec.rewardBoost } : null;
  rewardBoostRemainingUnits = rewardEffects.remainingUnits;
  ordinarySpeedLimit = spec.prestigeLevel >= 1 ? 2 : 1;
  // Match authoritative command validation exactly. The generator separately
  // checks this catalog fits the versioned integer exponent domain.
  for (const member of spec.team) {
    const config = Object.hasOwn(TOWER_TYPES, member.type) ? TOWER_TYPES[member.type] : null;
    if (!config || !Number.isSafeInteger(member.level) || member.level < 1 || member.level > (config.maxLevel || MAX_TOWER_LEVEL))
      throw Error('Tower level is outside the authoritative battle catalog');
  }
  Object.assign(playerData, { skins: { equipped: spec.skins || {} }, zombieSkin: { equipped: spec.zombieSkins || {} } });
  Object.assign(state, { towers: [], zombies: [], bullets: [], zombieProjectiles: [], poisonPools: [], fireWalls: [],
    buildSlots: buildSlotLayout(), focusedZombie: null, wave: spec.wave, waveElapsed: 0, waveOutcome: 'active',
    planning: false, waveStarting: false, waveCompleting: false, waveTowerDeaths: 0, totalZombiesKilled: 0,
    waveBoss: null, challengeSession: spec.challengeSession || null,
    effects: { particles: [], rings: [], shake: 0, blood: [], stains: [], damage: [], zombieDeaths: [] } });
  clearHealerPulses(); kills.length = 0; drainPresentation();
  for (const member of spec.team) {
    const slot = state.buildSlots[member.slotIndex];
    const tower = new Tower(slot.x, slot.y, member.type);
    tower.spawnTime = 0;
    tower.id = member.id; tower.totalInvest = member.totalInvest || 0; tower.creditInvest = member.creditInvest || 0;
    tower.slot = slot; slot.occupied = true; slot.towerRef = tower;
    setTowerStats(tower, member.level, member.modules || {}, member.research || 0);
    tower.modules = { ...member.modules };
    if (member.targetMode) tower.targetMode = member.targetMode;
    if (member.targetPriority) tower.targetPriority = member.targetPriority;
    if (member.condition) restoreCondition(tower, member.condition);
    applyRewardTowerStats(tower, rewardEffects);
    state.towers.push(tower);
  }
  const limit = spec.challengeSession?.timeLimitSeconds;
  queue = buildSpawnSchedule(spec.wave, spec.enemies, limit ? Math.min(LAST_SPAWN_TIME, limit - 10) : LAST_SPAWN_TIME);
  state.zombiesTotalThisWave = state.zombiesPendingSpawn = queue.length;
  spawned = tick = elapsedUnits = 0; speed = 1; outcome = 'ongoing';
}
function apply(command) {
  if (command.kind === 'focus') state.focusedZombie = state.zombies.find(z => z.groupIndex === command.group && z.rewardOrdinal === command.ordinal && z.hp > 0) || null;
  else if (command.kind === 'clear_focus') state.focusedZombie = null;
  else if (command.kind === 'target') {
    const tower = state.towers.find(t => t.slot.index === command.slot);
    if (tower) { tower.targetMode = command.mode; tower.targetPriority = command.priority; }
  } else if (command.kind === 'speed') {
    if (command.speed === 3 && rewardSpeedLimit(rewardBoost, rewardBoostRemainingUnits, ordinarySpeedLimit) !== 3) {
      const error = Error('Rewarded speed is not active'); error.code = 'BATTLE_SPEED_NOT_UNLOCKED'; error.status = 400; throw error;
    }
    speed = command.speed;
  }
  else if (command.kind === 'retreat') { outcome = 'retreated'; state.waveOutcome = 'retreated'; }
}
export function step(ticks = 120, commands = []) {
  if (!Number.isSafeInteger(ticks) || ticks < 1 || ticks > 120) throw Error('Replay chunk must be 1..120 ticks');
  let cursor = 0;
  for (let i = 0; i < ticks && outcome === 'ongoing'; i++) {
    while (cursor < commands.length && commands[cursor].tick === tick + 1) apply(commands[cursor++]);
    if (outcome !== 'ongoing') break;
    const limit = state.challengeSession?.timeLimitSeconds;
    if (limit != null && elapsedUnits >= limit * REWARD_TIME_UNITS_PER_SECOND) { outcome = 'timeout'; state.waveOutcome = 'timeout'; break; }
    // Integer units represent one third of the original 1/120-second clock,
    // so 1x/2x/3x all advance exactly without accumulating floating drift.
    const elapsed = speed === 3 ? 2 : speed === 2 ? 3 : 6;
    tick++; elapsedUnits += elapsed;
    if (rewardBoost?.offerId === 'speed_x3_5m') {
      rewardBoostRemainingUnits = advanceRewardClock(rewardBoostRemainingUnits, elapsed);
      if (!rewardBoostRemainingUnits && speed === 3) speed = ordinarySpeedLimit;
    }
    state.waveElapsed = tick / 60;
    while (spawned < queue.length && queue[spawned].at <= state.waveElapsed + 1e-9) {
      const { enemy: group, groupIndex, ordinal } = queue[spawned++];
      const zombie = new Zombie(group.type, group.hp, group.speed, group.damage, 0, !!group.isBoss,
        group.attackMode || 'melee', group.armor || 0, groupIndex, group.regenPercent || 0, group.key);
      zombie.rewardOrdinal = ordinal;
      state.zombies.push(zombie); state.zombiesPendingSpawn--;
      if (group.isBoss) state.waveBoss = zombie;
    }
    outcome = advanceCombatStep(1 / 60).status;
    // These are presentation-only death tails; gameplay poison pools remain.
    for (const death of state.effects.zombieDeaths) emitPresentation('death', death);
    state.effects.zombieDeaths.length = 0;
  }
  return summary();
}
export function summary() {
  return { outcome, tick, elapsedUnits, elapsedSeconds: elapsedUnits / REWARD_TIME_UNITS_PER_SECOND, speed,
    rewardBoostRemainingUnits, wave: state.wave,
    kills: state.totalZombiesKilled, towerDeaths: state.waveTowerDeaths, spawned, total: queue.length,
    remaining: state.zombies.length, remainingHp: state.zombies.reduce((sum, z) => sum + Math.max(0, z.hp), 0),
    towers: state.towers.map(t => ({ type: t.type, hp: t.hp, progress: t.respawnProgress, assistUsed: t.rebuildAssistUsed, shots: t.shotIndex })) };
}
function encode(root) {
  const seen = new Map(), nodes = [];
  function visit(value) {
    if (value === null || ['boolean', 'string'].includes(typeof value)) return value;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw Error('Nonfinite kernel snapshot');
      // JSON otherwise erases the sign. Exact-axis projectile velocities can
      // legitimately be -0; preserve them without normalizing combat state.
      return Object.is(value, -0) ? { number: '-0' } : value;
    }
    if (typeof value !== 'object') throw Error('Unexpected kernel value');
    if (seen.has(value)) return { ref: seen.get(value) };
    const ref = nodes.length; if (ref >= 16000) throw Error('Kernel object limit exceeded');
    seen.set(value, ref);
    const proto = Object.getPrototypeOf(value);
    const clip = value.type && value.skin && getZombieAttackClip(value.type, value.skin) === value;
    const type = clip ? 'AttackClip' : Array.isArray(value) ? 'Array' : proto === Object.prototype || proto === null ? 'Object'
      : Object.entries(prototypes).find(([, ctor]) => ctor.prototype === proto)?.[0];
    if (!type) throw Error('Unregistered kernel prototype');
    const row = { type, values: type === 'Array' ? [] : {} }; nodes.push(row);
    if (type === 'AttackClip') row.values = { type: value.type, skin: value.skin };
    else if (type === 'Array') row.values = value.map(visit);
    else for (const key of Object.keys(value)) {
      const item = value[key];
      if (item === undefined || (type === 'LightningBullet' && key === 'muzzlePosition')) continue;
      row.values[key] = visit(item);
    }
    return { ref };
  }
  return { root: visit(root), nodes };
}
function decode(graph) {
  // Only server-owned persisted checkpoints or its authenticated response are
  // decoded. The HTTP protocol never accepts a graph/snapshot from a client.
  if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length > 16000) throw Error('Invalid kernel graph');
  const root = graph.root;
  if (!root || typeof root !== 'object' || Array.isArray(root) || Object.keys(root).length !== 1 || !Object.hasOwn(root, 'ref') ||
      !Number.isSafeInteger(root.ref) || root.ref < 0 || root.ref >= graph.nodes.length || graph.nodes[root.ref]?.type !== 'Object')
    throw Error('Invalid kernel graph root');
  const values = graph.nodes.map(node => node.type === 'AttackClip' ? getZombieAttackClip(node.values.type, node.values.skin)
    : node.type === 'Array' ? [] : node.type === 'Object' ? {}
    : Object.hasOwn(prototypes, node.type) ? Object.create(prototypes[node.type].prototype) : (() => { throw Error('Invalid kernel prototype'); })());
  const visit = value => {
    if (value === null || ['boolean', 'string'].includes(typeof value)) return value;
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || Object.is(value, -0)) throw Error('Invalid kernel numeric scalar');
      return value;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid kernel graph scalar');
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === 'number' && value.number === '-0') return -0;
    if (keys.length === 1 && keys[0] === 'ref' && Number.isSafeInteger(value.ref) && value.ref >= 0 && value.ref < values.length)
      return values[value.ref];
    throw Error('Invalid kernel graph scalar');
  };
  graph.nodes.forEach((node, i) => {
    if (node.type === 'AttackClip') return;
    if (node.type === 'Array') values[i].push(...node.values.map(visit));
    else for (const [key, value] of Object.entries(node.values)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) throw Error('Invalid kernel key');
      values[i][key] = visit(value);
    }
  });
  return visit(graph.root);
}
export function snapshot() {
  return encode({ field: Object.fromEntries(fields.map(key => [key, state[key]])), spawned, tick, elapsedUnits, speed, rewardBoostRemainingUnits, outcome, kills });
}
export function restore(graph) {
  const saved = decode(graph);
  Object.assign(state, saved.field);
  ({ spawned, tick, elapsedUnits, speed, rewardBoostRemainingUnits, outcome } = saved);
  kills.length = 0; kills.push(...saved.kills);
  clearHealerPulses();
}
export function killLedger() { return kills.map(pair => [...pair]); }
export function view() { return Object.fromEntries(fields.map(key => [key, state[key]])); }
