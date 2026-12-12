// Gameplay proposal validation, not the admin benchmark's fixture schema.
// All campaign fields are required, challenge rows deliberately omit saved_teams.
// Unchanged account properties are compared with the trusted D1 input. This is
// structural/transition validation; the private pinned core still derives loot.
import { TOWER_TYPES, MAX_TOWER_LEVEL } from '../scr/data/towerTypes.js';
import { MODULES } from '../scr/data/modules.js';
import { CHALLENGES } from '../scr/data/challenges.js';
import { ENEMY_BASE, practiceWave } from '../scr/data/waveConfig.js';
import { canonical } from './security.js';
import { BATTLE_LIMITS, isCurrentKernelSnapshot } from './battleMetadata.js';
import { PLAYER_REPLAY, exact, plain, integer, finite, nonnegative, identifier, invalid, limit, digest } from './playerReplayProtocol.js';
import { validRewardBoost, REWARD_TIME_UNITS_PER_SECOND } from '../scr/shared/rewardedBattleEffects.js';

const same = (a, b) => canonical(a) === canonical(b);
const text = value => typeof value === 'string';
const bool = value => typeof value === 'boolean';
const array = (value, check, max = PLAYER_REPLAY.accountBytes) => Array.isArray(value) && value.length <= max && value.every(check);
const map = (value, check, keyCheck = () => true) => plain(value) && Object.keys(value).every(key => keyCheck(key) && check(value[key]));
const towerId = value => text(value) && Object.hasOwn(TOWER_TYPES, value);
const moduleId = value => text(value) && Object.hasOwn(MODULES, value);
const challengeId = value => text(value) && Object.hasOwn(CHALLENGES, value);
const count = value => integer(value);
const date = value => value === null || (text(value) && /^\d{4}-\d{2}-\d{2}$/.test(value));
const modes = ['nearest', 'maxHpLow', 'maxHpHigh', 'bossFirst', 'hpPercentLow'];
const priorities = ['air', 'ground'];
const outcomes = ['ongoing', 'clear', 'all_down', 'retreated', 'timeout'];
const graphTypes = ['Array', 'Object', 'AttackClip', 'Tower', 'Zombie', 'Bullet', 'LightningBullet', 'ZombieBullet', 'ZombieLightning'];
const fieldKeys = ['towers', 'zombies', 'bullets', 'zombieProjectiles', 'poisonPools', 'fireWalls', 'buildSlots',
  'focusedZombie', 'wave', 'waveElapsed', 'waveOutcome', 'waveTowerDeaths', 'totalZombiesKilled',
  'zombiesTotalThisWave', 'zombiesPendingSpawn', 'waveBoss', 'challengeSession'];
const rowKeys = ['id', 'balance_version', 'blueprints', 'tower_research', 'interrupted_waves', 'upgrade_credit', 'modules',
  'claimed_first_clears', 'first_clear_legacy_through', 'healer_supply_claims', 'name', 'money', 'diamonds', 'wave',
  'best_wave', 'run_best_wave', 'armor_supply_checked', 'air_supply_checked', 'air_supply_swap', 'gacha_rules_version',
  'retired_gacha', 'level', 'exp', 'total_money_earned', 'total_zombies_killed', 'total_play_time', 'tower_inventory',
  'placed_towers', 'skins', 'map_theme', 'zombie_skin', 'active_wave', 'achievements', 'login_streak', 'last_login_date',
  'daily_quest_progress', 'daily_quest_date', 'prestige_level', 'prestige_bonus', 'challenge_session', 'challenge_best', 'challenge_progress'];
const sessionKeys = ['schemaVersion', 'rulesetVersion', 'mathVersion', 'kernelHash', 'battleId', 'playerId', 'playerRevision',
  'revision', 'mode', 'status', 'verificationStatus', 'ownershipEpoch', 'seed', 'snapshotHash', 'snapshot', 'createdAt',
  'updatedAt', 'expiresAt', 'checkpoint', 'kernel', 'summary', 'rewardCursor', 'settlementTickets'];
export const SESSION_DELTA_KEYS = ['revision', 'status', 'updatedAt', 'checkpoint', 'kernel', 'summary', 'rewardCursor'];

function validTower(tower, setup = false) {
  return exact(tower, ['id', 'slotIndex', 'type', 'level', 'totalInvest'],
    ['creditInvest', 'modules', 'targetMode', 'targetPriority', 'condition', ...(setup ? ['research'] : [])])
    && text(tower.id) && tower.id.length >= 1 && tower.id.length <= 256 && integer(tower.slotIndex, 0, 9)
    && towerId(tower.type) && integer(tower.level, 1, TOWER_TYPES[tower.type].maxLevel || MAX_TOWER_LEVEL)
    && nonnegative(tower.totalInvest) && (tower.creditInvest === undefined || nonnegative(tower.creditInvest))
    && (tower.modules === undefined || map(tower.modules, moduleId, key => ['attack', 'utility'].includes(key)))
    && (tower.targetMode === undefined || modes.includes(tower.targetMode))
    && (tower.targetPriority === undefined || priorities.includes(tower.targetPriority))
    && (tower.condition === undefined || plain(tower.condition))
    && (!setup || integer(tower.research));
}
const validTowers = (value, setup = false) => array(value, tower => validTower(tower, setup), 10)
  && new Set(value.map(tower => tower.slotIndex)).size === value.length
  && new Set(value.map(tower => tower.id)).size === value.length;
function validChallenge(value) {
  return value === null || (exact(value, ['id', 'level', 'timeLimitSeconds', 'waveStartedAt', 'waveDeadline',
    'wavesCompleted', 'allowedTowerType', 'bankedRewards'], ['endReason']) && challengeId(value.id)
    && integer(value.level, 1) && integer(value.wavesCompleted)
    && (value.timeLimitSeconds === null || nonnegative(value.timeLimitSeconds))
    && (value.waveStartedAt === null || nonnegative(value.waveStartedAt))
    && (value.waveDeadline === null || nonnegative(value.waveDeadline))
    && (value.allowedTowerType === null || towerId(value.allowedTowerType))
    && exact(value.bankedRewards, ['money', 'diamonds']) && integer(value.bankedRewards.money) && integer(value.bankedRewards.diamonds)
    && (value.endReason === undefined || (text(value.endReason) && value.endReason.length <= 256)));
}
const validLedger = value => exact(value, ['money', 'diamonds', 'exp', 'blueprints']) && integer(value.money)
  && integer(value.diamonds) && integer(value.exp) && map(value.blueprints, count, towerId);
function validGroup(group, loot = false) {
  if (!exact(group, ['key', 'type', 'attackMode', 'count', 'hp', 'speed', 'damage', 'armor'],
    ['regenPercent', 'spawnAt', 'isBoss', 'rewardWave', 'rewardIsBoss', ...(loot ? ['loot', 'killed'] : [])])
    || !Object.hasOwn(ENEMY_BASE, group.key) || !['air', 'ground'].includes(group.type)
    || !['melee', 'ranged', 'lightning'].includes(group.attackMode) || !integer(group.count, 1, 4096)
    || !['hp', 'speed', 'damage', 'armor'].every(key => nonnegative(group[key]))
    || ['regenPercent', 'spawnAt'].some(key => group[key] !== undefined && !nonnegative(group[key]))
    || (group.isBoss !== undefined && !bool(group.isBoss)) || (group.rewardWave !== undefined && !integer(group.rewardWave, 1))
    || (group.rewardIsBoss !== undefined && !bool(group.rewardIsBoss))) return false;
  return !loot || (array(group.loot, drop => exact(drop, ['money', 'exp', 'blueprint', 'claimed'])
    && integer(drop.money) && integer(drop.exp) && (drop.blueprint === null || towerId(drop.blueprint)) && bool(drop.claimed), 4096)
    && group.loot.length === group.count && (group.killed === undefined || integer(group.killed, 0, group.count))
    && (group.killed || 0) === group.loot.filter(drop => drop.claimed).length);
}
function validActive(value, interrupted = false) {
  return exact(value, ['wave', 'practice', 'enemies', 'earned'], ['id', 'owner']) && integer(value.wave, 1)
    && bool(value.practice) && array(value.enemies, group => validGroup(group, true), 128) && validLedger(value.earned)
    && (interrupted || (text(value.id) && text(value.owner)))
    && (value.id === undefined || text(value.id)) && (value.owner === undefined || text(value.owner));
}
function validTeams(value, row) {
  if (!exact(value, ['version', 'active', 'generation', 'teams']) || value.version !== 1 || !integer(value.active, 1, 5)
    || !integer(value.generation) || !Array.isArray(value.teams) || value.teams.length !== 5) return false;
  const ids = new Set();
  return value.teams.every((team, i) => {
    if (!exact(team, ['id', 'name', 'unlocked'], team.id === value.active ? [] : ['towers'])
      || team.id !== i + 1 || !text(team.name) || team.name.length > 24 || !bool(team.unlocked)
      || (i < 3 && !team.unlocked) || (i && team.unlocked && !value.teams[i - 1].unlocked)
      || (team.id === value.active && !team.unlocked)) return false;
    const members = team.id === value.active ? row.placed_towers : team.towers;
    if (!validTowers(members) || (!team.unlocked && members.length)) return false;
    for (const tower of members) { if (ids.has(tower.id)) return false; ids.add(tower.id); }
    return true;
  });
}
function validRow(row, playerId, campaign) {
  if (!exact(row, [...rowKeys, ...(campaign ? ['saved_teams'] : [])]) || row.id !== playerId
    || row.balance_version !== 3 || row.gacha_rules_version !== 1 || !text(row.name) || row.name.length > 16) return false;
  for (const key of ['money', 'diamonds', 'upgrade_credit', 'first_clear_legacy_through', 'exp', 'total_money_earned',
    'total_zombies_killed', 'login_streak', 'prestige_level']) if (!integer(row[key])) return false;
  for (const key of ['wave', 'best_wave', 'run_best_wave', 'level']) if (!integer(row[key], 1)) return false;
  if (!nonnegative(row.total_play_time) || !['armor_supply_checked', 'air_supply_checked', 'air_supply_swap'].every(key => bool(row[key]))
    || !map(row.blueprints, count, towerId) || !map(row.tower_research, count, towerId)
    || !map(row.tower_inventory, count, towerId) || !map(row.claimed_first_clears, value => value === true, key => /^[1-9][0-9]*$/.test(key))
    || !map(row.healer_supply_claims, value => value === true, key => ['first', 'second'].includes(key))
    || !map(row.interrupted_waves, value => validActive(value, true), key => /^(wave|practice)-[1-9][0-9]*$/.test(key))
    || !map(row.achievements, bool) || !map(row.challenge_progress, count, challengeId)
    || !map(row.challenge_best, value => exact(value, ['score', 'elapsedSeconds', 'achievedAt'])
      && integer(value.score) && nonnegative(value.elapsedSeconds) && text(value.achievedAt))
    || !date(row.last_login_date) || !date(row.daily_quest_date) || !validTowers(row.placed_towers)) return false;
  if (!exact(row.daily_quest_progress, ['counts', 'claimed']) || !map(row.daily_quest_progress.counts, count,
    key => ['kill', 'wave', 'craft', 'money', 'boss'].includes(key)) || !array(row.daily_quest_progress.claimed, text)
    || !exact(row.modules, ['parts', 'stock', 'offers']) || !integer(row.modules.parts) || !map(row.modules.stock, count, moduleId)
    || !array(row.modules.offers, offer => exact(offer, ['wave', 'choices']) && integer(offer.wave, 1)
      && array(offer.choices, moduleId, 3) && offer.choices.length === 3 && new Set(offer.choices).size === 3)
    || !exact(row.retired_gacha, ['supplyPoints'], ['firstDiamondUsed']) || !map(row.retired_gacha.supplyPoints, count)
    || (row.retired_gacha.firstDiamondUsed !== undefined && !bool(row.retired_gacha.firstDiamondUsed))
    || !exact(row.skins, ['unlocked', 'equipped']) || !plain(row.skins.unlocked) || !map(row.skins.equipped, text, towerId)
    || !exact(row.zombie_skin, ['equipped']) || !map(row.zombie_skin.equipped, text)
    || !exact(row.map_theme, ['owned', 'equipped']) || !array(row.map_theme.owned, text) || !text(row.map_theme.equipped)
    || !exact(row.prestige_bonus, ['moneyMultiplier']) || !finite(row.prestige_bonus.moneyMultiplier) || row.prestige_bonus.moneyMultiplier < 1
    || !validChallenge(row.challenge_session) || (campaign && row.challenge_session !== null)
    || (row.active_wave !== null && !validActive(row.active_wave)) || (campaign && !validTeams(row.saved_teams, row))) return false;
  return true;
}
export function assertAccount(account, playerId) {
  invalid(exact(account, ['campaign', 'challenge', 'encounterId']) && validRow(account.campaign, playerId, true)
    && (account.challenge === null || validRow(account.challenge, playerId, false))
    && (account.encounterId === null || text(account.encounterId)));
  limit(account, PLAYER_REPLAY.accountBytes);
}

export function assertKernel(kernel, summary, session) {
  invalid(isCurrentKernelSnapshot(kernel) && exact(kernel.graph, ['nodes', 'root'])
    && kernel.graph.nodes.length >= 1 && kernel.graph.nodes.length <= 16000);
  limit(kernel, PLAYER_REPLAY.kernelBytes);
  const { nodes, root } = kernel.graph;
  const ref = value => exact(value, ['ref']) && integer(value.ref, 0, nodes.length - 1);
  const encoded = value => value === null || text(value) || bool(value) || (finite(value) && !Object.is(value, -0))
    || (exact(value, ['number']) && value.number === '-0') || ref(value);
  invalid(ref(root));
  for (const node of nodes) {
    invalid(exact(node, ['type', 'values']) && graphTypes.includes(node.type)
      && (node.type === 'Array' ? Array.isArray(node.values) : plain(node.values)) && Object.values(node.values).every(encoded));
    if (node.type === 'AttackClip') invalid(exact(node.values, ['type', 'skin']) && text(node.values.type) && text(node.values.skin));
  }
  const saved = nodes[root.ref];
  invalid(saved.type === 'Object' && exact(saved.values, ['field', 'spawned', 'tick', 'elapsedUnits', 'speed', 'rewardBoostRemainingUnits', 'outcome', 'kills']));
  const raw = saved.values;
  invalid(ref(raw.field) && nodes[raw.field.ref].type === 'Object' && exact(nodes[raw.field.ref].values, fieldKeys)
    && ref(raw.kills) && nodes[raw.kills.ref].type === 'Array');
  const field = nodes[raw.field.ref].values;
  for (const key of ['towers', 'zombies', 'bullets', 'zombieProjectiles', 'poisonPools', 'fireWalls', 'buildSlots'])
    invalid(ref(field[key]) && nodes[field[key].ref].type === 'Array');
  invalid(field.wave === summary.wave && field.waveTowerDeaths === summary.towerDeaths && field.totalZombiesKilled === summary.kills
    && field.zombiesTotalThisWave === summary.total && field.zombiesPendingSpawn === summary.total - summary.spawned
    && field.waveOutcome === (summary.outcome === 'ongoing' ? 'active' : summary.outcome)
    && nodes[field.towers.ref].values.length === summary.towers.length && nodes[field.zombies.ref].values.length === summary.remaining);
  const scalar = value => exact(value, ['number']) && value.number === '-0' ? -0 : value;
  nodes[field.towers.ref].values.forEach((value, index) => {
    invalid(ref(value) && nodes[value.ref].type === 'Tower');
    const tower = nodes[value.ref].values, visible = summary.towers[index];
    for (const [stored, shown] of [['type', 'type'], ['hp', 'hp'], ['respawnProgress', 'progress'], ['rebuildAssistUsed', 'assistUsed'], ['shotIndex', 'shots']])
      invalid(Object.is(scalar(tower[stored]), visible[shown]));
  });
  for (const key of ['tick', 'elapsedUnits', 'speed', 'rewardBoostRemainingUnits', 'outcome', 'spawned']) invalid(raw[key] === summary[key]);
  const kills = nodes[raw.kills.ref].values, unique = new Set();
  invalid(kills.length === session.rewardCursor && kills.length === summary.kills);
  for (const entry of kills) {
    invalid(ref(entry) && nodes[entry.ref].type === 'Array');
    const pair = nodes[entry.ref].values;
    invalid(pair.length === 2 && integer(pair[0], 0, session.snapshot.enemies.length - 1)
      && integer(pair[1], 0, session.snapshot.enemies[pair[0]].count - 1));
    const key = pair.join(':'); invalid(!unique.has(key)); unique.add(key);
  }
}
function assertSummary(summary) {
  invalid(exact(summary, ['outcome', 'tick', 'elapsedUnits', 'elapsedSeconds', 'speed', 'rewardBoostRemainingUnits', 'wave', 'kills', 'towerDeaths',
    'spawned', 'total', 'remaining', 'remainingHp', 'towers']) && outcomes.includes(summary.outcome)
    && [1, 2, 3].includes(summary.speed) && summary.elapsedSeconds === summary.elapsedUnits / REWARD_TIME_UNITS_PER_SECOND
    && integer(summary.rewardBoostRemainingUnits, 0, 108000)
    && nonnegative(summary.remainingHp) && array(summary.towers, tower => exact(tower, ['type', 'hp', 'progress', 'assistUsed', 'shots'])
      && towerId(tower.type) && finite(tower.hp) && nonnegative(tower.progress) && nonnegative(tower.assistUsed) && integer(tower.shots, -1), 10));
  for (const key of ['tick', 'elapsedUnits', 'wave', 'kills', 'towerDeaths', 'spawned', 'total', 'remaining']) invalid(integer(summary[key]));
  invalid(summary.wave >= 1 && summary.kills <= summary.spawned && summary.spawned <= summary.total && summary.remaining <= summary.spawned
    && (summary.outcome !== 'clear' || summary.kills === summary.total));
}
function validSetup(value) {
  return exact(value, ['mode', 'wave', 'encounterId', 'enemies', 'startedPlayTime', 'team', 'skins', 'zombieSkins', 'prestigeLevel', 'challengeSession', 'teamGeneration'], ['rewardBoost'])
    && ['campaign', 'practice', 'challenge'].includes(value.mode)
    && (value.rewardBoost === undefined || (value.mode === 'practice' && value.challengeSession === null && validRewardBoost(value.rewardBoost)))
    && integer(value.wave, 1) && text(value.encounterId) && array(value.enemies, group => validGroup(group), 128)
    && nonnegative(value.startedPlayTime) && validTowers(value.team, true) && map(value.skins, text, towerId)
    && map(value.zombieSkins, text) && integer(value.prestigeLevel) && integer(value.teamGeneration) && validChallenge(value.challengeSession);
}
export function assertSession(session, input, completed = false) {
  invalid(exact(session, sessionKeys, ['closedAt']) && session.schemaVersion === 1 && session.rulesetVersion === PLAYER_REPLAY.rulesetVersion
    && session.mathVersion === PLAYER_REPLAY.mathVersion && session.kernelHash === PLAYER_REPLAY.kernelHash
    && session.verificationStatus === 'server_replay' && session.playerId === input.playerId && session.battleId === input.battleId
    && session.playerRevision === input.playerRevision && integer(session.revision) && integer(session.ownershipEpoch, 1)
    && ['campaign', 'practice', 'challenge'].includes(session.mode) && ['active', 'completed'].includes(session.status)
    && integer(session.createdAt) && integer(session.updatedAt, session.createdAt) && integer(session.expiresAt, session.createdAt + 1)
    && session.expiresAt === session.createdAt + BATTLE_LIMITS.leaseMilliseconds
    && text(session.seed) && /^[a-f0-9]{32}$/.test(session.seed) && text(session.snapshotHash) && /^[a-f0-9]{64}$/.test(session.snapshotHash)
    && array(session.settlementTickets, value => finite(value) && value >= 0 && value < 1, 3) && session.settlementTickets.length === 3
    && integer(session.rewardCursor) && validSetup(session.snapshot)
    && exact(session.checkpoint, ['sequence', 'tick', 'digest']) && integer(session.checkpoint.sequence) && integer(session.checkpoint.tick)
    && (session.checkpoint.sequence === 0 ? session.checkpoint.digest === null : /^[a-f0-9]{64}$/.test(session.checkpoint.digest)));
  limit(session.snapshot, BATTLE_LIMITS.snapshotBytes);
  // Leave room for the real 43-character owner hash and post-commit revision.
  limit({ ...session, ownerSessionId: 'x'.repeat(43), playerRevision: input.playerRevision + 1 }, PLAYER_REPLAY.sessionBytes);
  assertSummary(session.summary); assertKernel(session.kernel, session.summary, session);
  const boost = session.snapshot.rewardBoost;
  invalid(session.snapshot.mode === session.mode
    && session.summary.rewardBoostRemainingUnits === (boost?.offerId === 'speed_x3_5m'
      ? Math.max(0, boost.remainingUnits - session.summary.elapsedUnits) : 0)
    && (session.summary.speed !== 3 || (session.mode === 'practice' && boost?.offerId === 'speed_x3_5m'
      && session.summary.rewardBoostRemainingUnits > 0)));
  invalid(session.summary.tick === session.checkpoint.tick && session.summary.wave === session.snapshot.wave
    && session.summary.total === session.snapshot.enemies.reduce((sum, group) => sum + group.count, 0)
    && (session.status === 'active') === (session.summary.outcome === 'ongoing')
    && (session.status === 'active' ? session.closedAt === undefined : completed && session.closedAt === input.now));
}

function validChallengeResult(value, success) {
  return value !== null && exact(value, ['id', 'level', 'wavesCompleted', 'elapsedSeconds', 'success'],
    success ? ['score', 'isNewBest', 'rewardMoney', 'rewardDiamonds'] : ['reason']) && challengeId(value.id)
    && integer(value.level, 1) && integer(value.wavesCompleted) && nonnegative(value.elapsedSeconds) && value.success === success
    && (success ? integer(value.score) && value.isNewBest === true && integer(value.rewardMoney) && integer(value.rewardDiamonds)
      : text(value.reason) && value.reason.length <= 256);
}
function assertResult(result, session, input) {
  limit(result, PLAYER_REPLAY.resultBytes);
  if (input.action === 'start') { invalid(exact(result, ['kind']) && result.kind === 'start'); return; }
  if (session.status === 'active') { invalid(result === null); return; }
  invalid(plain(result));
  if (session.summary.outcome !== 'clear') {
    invalid(exact(result, ['challengeFailed'], session.mode === 'challenge' ? [] : ['waveLoot']));
    invalid(session.mode === 'challenge' ? validChallengeResult(result.challengeFailed, false) : result.challengeFailed === null && validLedger(result.waveLoot));
  } else if (result.challengeCompleted) {
    invalid(session.mode === 'challenge' && exact(result, ['challengeCompleted', 'nextWavePreview'])
      && validChallengeResult(result.challengeCompleted, false) && Array.isArray(result.nextWavePreview) && result.nextWavePreview.length === 0);
  } else {
    invalid(exact(result, ['completedWave', 'practice', 'nextWavePreview', 'waveLoot', 'rewardMoney', 'rewardDiamonds', 'rewardExp',
      'repeatDiamonds', 'supplyTower', 'challengeCompleted', 'challengeCleared', 'firstClearDiamonds', 'firstClearGold', 'moduleParts',
      'armorSupplyGranted', 'airSupplyGranted', 'healerSupplyGranted']) && result.completedWave === session.snapshot.wave
      && result.practice === (session.mode === 'practice') && result.challengeCompleted === null && validLedger(result.waveLoot)
      && bool(result.armorSupplyGranted) && bool(result.airSupplyGranted) && integer(result.healerSupplyGranted, 0, 2)
      && (result.supplyTower === null || towerId(result.supplyTower)) && Array.isArray(result.nextWavePreview));
    for (const key of ['rewardMoney', 'rewardDiamonds', 'rewardExp', 'repeatDiamonds', 'firstClearDiamonds', 'firstClearGold', 'moduleParts']) invalid(integer(result[key]));
    invalid(session.mode === 'challenge' ? validChallengeResult(result.challengeCleared, true) : result.challengeCleared === null);
    // Preview is presentation-only, but arbitrary response objects cannot enter a receipt.
    invalid(result.nextWavePreview.every(group => exact(group, ['key', 'type', 'attackMode', 'count', 'isBoss', 'armored', 'hp', 'damage', 'speed', 'armor', 'regenPercent'])
      && Object.hasOwn(ENEMY_BASE, group.key) && ['air', 'ground'].includes(group.type) && ['melee', 'ranged', 'lightning'].includes(group.attackMode)
      && integer(group.count, 1, 4096) && bool(group.isBoss) && bool(group.armored)
      && ['hp', 'damage', 'speed', 'armor', 'regenPercent'].every(key => nonnegative(group[key]))));
  }
  const challenge = result.challengeCleared || result.challengeCompleted || result.challengeFailed;
  if (challenge) invalid(challenge.id === session.snapshot.challengeSession.id && challenge.level === session.snapshot.wave);
}

const progressKeys = ['blueprints', 'money', 'level', 'exp', 'total_money_earned', 'total_zombies_killed', 'total_play_time',
  'placed_towers', 'active_wave', 'daily_quest_progress', 'daily_quest_date'];
const campaignClearKeys = ['modules', 'claimed_first_clears', 'healer_supply_claims', 'diamonds', 'armor_supply_checked',
  'air_supply_checked', 'air_supply_swap', 'tower_inventory'];
function unchanged(row, before, input, activeRow, session, result) {
  const completed = session.status === 'completed';
  const cleared = session.summary.outcome === 'clear' && result?.completedWave === session.snapshot.wave;
  const banked = !!input.account.challenge && cleared && result.challengeCleared?.success === true;
  const permitted = input.action === 'start'
    ? new Set(activeRow ? ['active_wave', 'interrupted_waves', 'challenge_session'] : [])
    : activeRow ? new Set([...progressKeys,
      ...(completed && before.challenge_session ? ['challenge_session'] : []),
      ...(cleared ? ['wave', 'best_wave', 'run_best_wave', ...(input.account.challenge ? [] : campaignClearKeys)] : [])])
      : new Set(banked ? ['money', 'diamonds', 'total_money_earned', 'challenge_best', 'challenge_progress'] : []);
  for (const key of Object.keys(before)) if (!permitted.has(key)) invalid(same(row[key], before[key]));
  invalid(same(row.modules.stock, before.modules.stock));
  if (input.action === 'checkpoint') invalid(same(row.interrupted_waves, before.interrupted_waves));
  // Only authoritative target selection and end-of-wave condition cleanup may
  // alter placed towers. Their identities, levels, investments and modules stay.
  const expected = structuredClone(before.placed_towers);
  if (input.action === 'checkpoint' && activeRow) {
    for (const command of input.checkpoint.commands) if (command.kind === 'target') {
      const tower = expected.find(member => member.slotIndex === command.slot);
      if (tower) { tower.targetMode = command.mode; tower.targetPriority = command.priority; }
    }
    if (completed) for (const tower of expected) delete tower.condition;
  }
  invalid(same(row.placed_towers, expected));
  if (input.action === 'checkpoint' && activeRow) {
    // Preserve the exact production operation order; never normalize floats
    // or accept a wall/play-time jump merely because the shape is numeric.
    const elapsed = Math.max(0, session.snapshot.startedPlayTime + session.summary.elapsedUnits / REWARD_TIME_UNITS_PER_SECOND - before.total_play_time);
    const ticks = session.summary.tick - input.session.summary.tick;
    invalid(Number.isFinite(elapsed) && elapsed <= ticks / 60 + 0.000001);
    // A transport batch contains at most five unchanged economy-adapter calls.
    // Reproduce their addition order exactly, including fractional play time;
    // one before + elapsed addition can round differently from the real core.
    let expectedTime = before.total_play_time, remaining = elapsed;
    for (let step = 0; step < 5; step++) {
      const seconds = step === 4 ? remaining : Math.min(2, remaining);
      expectedTime += seconds; remaining -= seconds;
      if (remaining <= 0) break;
    }
    invalid(remaining === 0 && row.total_play_time === expectedTime);
    const wave = cleared && !before.active_wave.practice ? before.active_wave.wave + 1 : before.wave;
    invalid(row.wave === wave && row.best_wave === (cleared ? Math.max(before.best_wave, wave) : before.best_wave)
      && row.run_best_wave === (cleared ? Math.max(before.run_best_wave, wave) : before.run_best_wave));
  }
}
export async function assertPrepared(prepared, input) {
  invalid(exact(prepared, ['session', 'nextState', 'result', 'duplicate']) && prepared.duplicate === false);
  const session = prepared.session, account = prepared.nextState;
  assertAccount(account, input.playerId); assertSession(session, input, true);
  invalid((account.challenge === null) === (input.account.challenge === null) && account.encounterId === session.snapshot.encounterId);
  unchanged(account.campaign, input.account.campaign, input, !account.challenge, session, prepared.result);
  if (account.challenge) unchanged(account.challenge, input.account.challenge, input, true, session, prepared.result);
  const row = account.challenge || account.campaign, before = input.account.challenge || input.account.campaign;
  invalid((session.mode === 'challenge') === !!account.challenge
    && (session.status === 'active' ? row.active_wave?.id === session.snapshot.encounterId : row.active_wave === null));
  if (session.status === 'active') {
    const enemies = row.active_wave.enemies.map(({ loot, killed, ...group }) => group);
    invalid(same(enemies, session.snapshot.enemies) && row.active_wave.wave === session.snapshot.wave && row.active_wave.owner === session.battleId
      && row.active_wave.practice === (session.mode === 'practice'));
  }
  if (input.action === 'start') {
    invalid(session.createdAt === input.now && session.updatedAt === input.now && session.revision === 0 && session.ownershipEpoch === 1
      && session.checkpoint.sequence === 0 && session.checkpoint.tick === 0 && session.summary.tick === 0 && session.summary.outcome === 'ongoing'
      && session.rewardCursor === 0 && session.seed.endsWith('0'.repeat(24))
      && session.mode === (account.challenge ? 'challenge' : input.options.practice ? 'practice' : 'campaign')
      && session.snapshot.wave === (input.options.practice ? input.options.practiceStage ?? practiceWave(before.best_wave) : before.wave)
      && session.snapshot.startedPlayTime === before.total_play_time && session.snapshot.prestigeLevel === account.campaign.prestige_level
      && session.snapshot.teamGeneration === (before.saved_teams?.generation || 0)
      && same(session.snapshot.team, row.placed_towers.map(tower => ({ ...tower, research: row.tower_research[tower.type.replace(/_evo1$/, '')] || 0 })))
      && same(session.snapshot.skins, row.skins.equipped) && same(session.snapshot.zombieSkins, row.zombie_skin.equipped)
      && same(session.snapshot.challengeSession, row.challenge_session));
    invalid(same(session.snapshot.rewardBoost ?? null, input.rewardBoost ?? null));
    invalid(session.snapshotHash === await digest(JSON.parse(canonical(session.snapshot))));
  } else {
    const previous = input.session, command = input.checkpoint;
    invalid(session.revision === previous.revision + 1 && session.updatedAt === input.now && session.ownershipEpoch === previous.ownershipEpoch
      && session.checkpoint.sequence === command.sequence && session.checkpoint.digest === await digest(JSON.parse(canonical(command)))
      && session.checkpoint.tick >= command.fromTick && session.checkpoint.tick <= command.toTick
      && (session.status !== 'active' || session.checkpoint.tick === command.toTick));
    for (const key of sessionKeys) if (!SESSION_DELTA_KEYS.includes(key)) invalid(same(session[key], previous[key]));
    if (session.status === 'active') {
      invalid(row.active_wave.enemies.length === before.active_wave.enemies.length);
      for (let i = 0; i < row.active_wave.enemies.length; i++) for (let j = 0; j < row.active_wave.enemies[i].loot.length; j++) {
        const next = row.active_wave.enemies[i].loot[j], prior = before.active_wave.enemies[i].loot[j];
        invalid(next.money === prior.money && next.exp === prior.exp && next.blueprint === prior.blueprint && (!prior.claimed || next.claimed));
      }
    }
    const ticks = session.summary.tick - previous.summary.tick;
    const elapsedUnits = session.summary.elapsedUnits - previous.summary.elapsedUnits;
    const minimumUnits = previous.snapshot.rewardBoost?.offerId === 'speed_x3_5m' ? 2 : 3;
    invalid(elapsedUnits >= ticks * minimumUnits && elapsedUnits <= ticks * 6
      && session.summary.kills >= previous.summary.kills && session.rewardCursor >= previous.rewardCursor);
  }
  assertResult(prepared.result, session, input);
  const clear = prepared.result?.challengeCleared;
  if (clear) {
    const best = account.campaign.challenge_best[clear.id + '/wave/' + clear.level];
    invalid(account.campaign.challenge_progress[clear.id] === clear.level && best?.score === clear.score
      && best.elapsedSeconds === Number(clear.elapsedSeconds.toFixed(2))
      && account.campaign.money - input.account.campaign.money === clear.rewardMoney
      && account.campaign.diamonds - input.account.campaign.diamonds === clear.rewardDiamonds);
  }
  return prepared;
}
