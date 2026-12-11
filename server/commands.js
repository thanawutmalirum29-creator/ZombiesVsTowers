import { createGameService } from '../scr/systems/gameService.js';
import { allMembers, validateTeams } from '../scr/systems/savedTeams.js';
import { TOWER_TYPES, MAX_TOWER_LEVEL } from '../scr/data/towerTypes.js';
import { MODULES, moduleFits } from '../scr/data/modules.js';
import { cryptoRandom } from './auth.js';
import { ApiError, requireValue } from './errors.js';
import { canonical, onlyKeys, sha256 } from './security.js';
import { enforcePolicy } from './config.js';
import { assertNoActiveBattle } from './battleRepository.js';
import { publicClientState } from './statePrivacy.js';

export const READ_COMMANDS = new Set(['getAchievements', 'getDailyQuests', 'getPrestige', 'getChallenges']);
const MUTATIONS = Object.freeze({
  renamePlayer: [1, 1], unlockTeam: [1, 1], activateTeam: [1, 3], renameTeam: [2, 2],
  placeTower: [2, 3], deployAirSupply: [1, 2], upgradeTower: [1, 2], moveTower: [2, 3], setTowerTarget: [3, 4], sellTower: [1, 2],
  craftTower: [1, 1], researchTower: [1, 1], claimBossModule: [2, 2], craftModule: [1, 1], salvageModule: [1, 1], equipModule: [3, 4], evolve: [1, 3],
  equipTowerSkin: [2, 2], equipMapTheme: [1, 1], equipZombieSkin: [2, 2], claimAchievement: [1, 1], claimDailyLogin: [0, 0], claimDailyQuest: [1, 1],
  prestige: [0, 0], startChallenge: [1, 1], exitChallenge: [0, 0],
});
const NO_PUBLIC_REWARDS = new Set(['killZombie', 'completeWave', 'failWave', 'heartbeat', 'startWave', 'startChallenge']);
const LEADERBOARDS = new Set(['getLeaderboard', 'getMyRank', 'getChallengeLeaderboard', 'getMyChallengeLeaderboard']);
const TARGET_MODES = ['nearest', 'maxHpLow', 'maxHpHigh', 'hpPercentLow', 'bossFirst'];
const TARGET_PRIORITIES = ['ground', 'air'];
const integer = (value, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= minimum && value <= maximum;
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const slot = value => integer(value, 0, 9);
const team = value => integer(value, 1, 5);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const optional = validate => value => value == null || validate(value);
const contextArgument = optional(object);
// A JSON scalar must retain its type across the command boundary. For example,
// Object.hasOwn(catalog, ['normal']) coerces that array into a valid catalog key,
// but persisting it as tower.type would corrupt the account's browser state.
const PARAMETERS = Object.freeze({
  renamePlayer: [value => typeof value === 'string'], unlockTeam: [team],
  activateTeam: [team, optional(integer), value => value == null || (object(value) && Object.keys(value).length === 0)],
  renameTeam: [team, value => typeof value === 'string'],
  placeTower: [identifier, slot, contextArgument], deployAirSupply: [slot, contextArgument],
  upgradeTower: [slot, contextArgument], moveTower: [slot, slot, contextArgument],
  setTowerTarget: [slot, value => ['targetMode', 'targetPriority'].includes(value), identifier, contextArgument],
  sellTower: [slot, contextArgument], craftTower: [identifier], researchTower: [identifier],
  claimBossModule: [value => integer(value, 1), identifier], craftModule: [identifier], salvageModule: [identifier],
  equipModule: [slot, value => ['attack', 'utility'].includes(value), optional(identifier), contextArgument],
  evolve: [identifier, optional(slot), contextArgument],
  equipTowerSkin: [identifier, identifier], equipMapTheme: [identifier], equipZombieSkin: [identifier, identifier],
  claimAchievement: [identifier], claimDailyLogin: [], claimDailyQuest: [identifier], prestige: [],
  startChallenge: [identifier], exitChallenge: [],
});

export function gameService(playerId, state, now) {
  return createGameService({ initialState: state, playerId, authoritative: true, now: () => now, random: cryptoRandom, makeId: () => crypto.randomUUID() });
}
export async function initialState(playerId, now) {
  const service = gameService(playerId, null, now);
  await service.api.getState();
  return service.exportState();
}
export function publicState(playerId, record, now) {
  const service = gameService(playerId, record.state, now);
  const state = publicClientState({ ...service.clientState(), balanceVersion: service.committedMirror()?.balanceVersion });
  requireValue(state, 'STATE_UNAVAILABLE', 'สถานะบัญชียังไม่พร้อม', 503);
  return { state, revision: record.revision, playerId, serverTime: now };
}
function validateArguments(command, args) {
  const limits = Object.hasOwn(MUTATIONS, command) ? MUTATIONS[command] : null;
  requireValue(limits && Array.isArray(args) && args.length >= limits[0] && args.length <= limits[1], 'INVALID_COMMAND', 'คำสั่งหรือจำนวนข้อมูลไม่ถูกต้อง');
  requireValue(JSON.stringify(args).length <= 8192, 'BODY_TOO_LARGE', 'ข้อมูลคำสั่งใหญ่เกินกำหนด', 413);
  if (command === 'activateTeam') {
    requireValue(args[2] == null || (typeof args[2] === 'object' && !Array.isArray(args[2]) && !Object.keys(args[2]).length),
      'CLIENT_STATE_REJECTED', 'สถานะเลือดป้อมต้องมาจากการต่อสู้ที่ตรวจสอบแล้ว');
  }
  if (command === 'renamePlayer' || command === 'renameTeam') {
    const name = command === 'renamePlayer' ? args[0] : args[1];
    requireValue(typeof name === 'string' && name.trim().length >= 1 && name.trim().length <= (command === 'renamePlayer' ? 16 : 24) && !/[\u0000-\u001f\u007f]/.test(name),
      'INVALID_NAME', 'ชื่อยาวเกินกำหนดหรือมีอักขระที่ไม่รองรับ');
  }
  for (let index = 0; index < args.length; index++) {
    requireValue(PARAMETERS[command][index](args[index]), 'INVALID_ARGUMENT', 'ชนิดหรือค่าข้อมูลคำสั่งไม่ถูกต้อง');
  }
  if (command === 'setTowerTarget') {
    requireValue((args[1] === 'targetMode' ? TARGET_MODES : TARGET_PRIORITIES).includes(args[2]),
      'INVALID_ARGUMENT', 'โหมดเล็งป้อมไม่ถูกต้อง');
  }
  const contexts = { placeTower: 2, deployAirSupply: 1, upgradeTower: 1, moveTower: 2, setTowerTarget: 3, sellTower: 1, equipModule: 3, evolve: 2 };
  const context = args[contexts[command]];
  if (contexts[command] != null && context != null) {
    requireValue(typeof context === 'object' && !Array.isArray(context), 'INVALID_CONTEXT', 'ข้อมูลทีมไม่ถูกต้อง');
    onlyKeys(context, ['team', 'generation', 'expected', 'memberVersion', 'destinationExpected', 'destinationMemberVersion']);
    requireValue(Number.isSafeInteger(context.team) && context.team >= 1 && context.team <= 5 && Number.isSafeInteger(context.generation) && context.generation >= 0,
      'INVALID_CONTEXT', 'ข้อมูลทีมไม่ถูกต้อง');
    for (const key of ['expected', 'destinationExpected']) {
      if (Object.hasOwn(context, key)) requireValue(context[key] === null || identifier(context[key]), 'INVALID_CONTEXT', 'รหัสป้อมในทีมไม่ถูกต้อง');
    }
    for (const key of ['memberVersion', 'destinationMemberVersion']) {
      if (context[key] != null) requireValue(typeof context[key] === 'string' && context[key].length <= 4096,
        'INVALID_CONTEXT', 'เวอร์ชันป้อมในทีมไม่ถูกต้อง');
    }
  }
}
function validateNextState(state, playerId) {
  const row = state.campaign;
  requireValue(row.id === playerId, 'STATE_OWNER_MISMATCH', 'เจ้าของสถานะไม่ตรงกัน', 500);
  for (const key of ['money', 'diamonds', 'upgrade_credit', 'level', 'exp', 'total_money_earned', 'total_zombies_killed', 'wave', 'best_wave', 'prestige_level']) {
    requireValue(Number.isSafeInteger(row[key]) && row[key] >= 0, 'INVALID_SERVER_STATE', 'สถานะบัญชีไม่ถูกต้อง รายการถูกยกเลิก', 409);
  }
  try { validateTeams(row); }
  catch { throw new ApiError('INVALID_SERVER_STATE', 'ข้อมูลทีมไม่ถูกต้อง รายการถูกยกเลิก', 409); }
  requireValue(integer(row.modules.parts) && integer(row.saved_teams.generation) &&
    Object.keys(row.tower_inventory).every(type => Object.hasOwn(TOWER_TYPES, type)) &&
    Object.keys(row.modules.stock).every(id => Object.hasOwn(MODULES, id)),
  'INVALID_SERVER_STATE', 'ข้อมูลคลังไม่ถูกต้อง รายการถูกยกเลิก', 409);
  for (const tower of allMembers(row)) {
    requireValue(identifier(tower.id) && typeof tower.type === 'string' && Object.hasOwn(TOWER_TYPES, tower.type) &&
      integer(tower.level, 1, TOWER_TYPES[tower.type].maxLevel || MAX_TOWER_LEVEL) && integer(tower.totalInvest) &&
      integer(tower.creditInvest ?? 0) && (tower.creditInvest ?? 0) <= tower.totalInvest &&
      (tower.targetMode == null || TARGET_MODES.includes(tower.targetMode)) &&
      (tower.targetPriority == null || TARGET_PRIORITIES.includes(tower.targetPriority)),
    'INVALID_SERVER_STATE', 'ข้อมูลป้อมไม่ถูกต้อง รายการถูกยกเลิก', 409);
    requireValue(tower.modules == null || (object(tower.modules) && Object.entries(tower.modules).every(([socket, id]) =>
      ['attack', 'utility'].includes(socket) && typeof id === 'string' && Object.hasOwn(MODULES, id) && moduleFits(tower.type, socket, id))),
    'INVALID_SERVER_STATE', 'ข้อมูลโมดูลไม่ถูกต้อง รายการถูกยกเลิก', 409);
  }
}
function stripResult(command, result) {
  if (command === 'renamePlayer') return { shape: 'state', value: null };
  const { state: _state, ...value } = result || {};
  return { shape: 'result', value };
}
async function responseFromReceipt(repository, auth, receipt, intentHash, now, replayed) {
  requireValue(receipt.intent_hash === intentHash, 'IDEMPOTENCY_CONFLICT', 'รหัสรายการนี้ถูกใช้กับคำสั่งอื่นแล้ว', 409);
  const current = publicState(auth.player_id, await repository.state(auth.player_id), now);
  const saved = JSON.parse(receipt.result_json);
  return { ...current, result: saved.shape === 'state' ? current.state : { ...saved.value, state: current.state },
    transactionId: receipt.id, transactionRevision: receipt.result_revision, replayed };
}
export async function executeCommand(body, { repository, auth, config, settings, now }) {
  onlyKeys(body, ['command', 'args', 'expectedRevision', 'idempotencyKey']);
  const { command, args = [], expectedRevision, idempotencyKey: key } = body;
  requireValue(typeof command === 'string', 'INVALID_COMMAND', 'ไม่พบคำสั่ง');
  if (NO_PUBLIC_REWARDS.has(command)) throw new ApiError('BATTLE_VERIFICATION_UNAVAILABLE', 'คำสั่งนี้ใช้ได้ผ่านการต่อสู้ที่เซิร์ฟเวอร์ตรวจสอบเท่านั้น', 503);
  if (['rollGacha', 'recruitTower', 'exchangeTower'].includes(command)) throw new ApiError('RETIRED_COMMAND', 'ระบบนี้ยกเลิกแล้ว ใช้โรงสร้างป้อมจากพิมพ์เขียว');
  requireValue(Number.isSafeInteger(expectedRevision) && expectedRevision >= 0, 'REVISION_REQUIRED', 'ต้องระบุเวอร์ชันสถานะที่แสดงอยู่');
  requireValue(typeof key === 'string' && /^[A-Za-z0-9_-]{16,96}$/.test(key), 'IDEMPOTENCY_REQUIRED', 'รหัสรายการไม่ถูกต้อง');
  validateArguments(command, args);
  const intentHash = await sha256(canonical({ command, args, expectedRevision }));
  const prior = await repository.receipt(auth.player_id, key);
  // Recovery of a committed operation remains available during maintenance.
  if (prior) return responseFromReceipt(repository, auth, prior, intentHash, now, true);
  enforcePolicy(config, settings, 'command');
  const record = await repository.state(auth.player_id);
  if (record.revision !== expectedRevision) {
    // An identical request may commit between our receipt lookup and state
    // read. Recover that receipt before reporting a conflicting user action.
    const raced = await repository.receipt(auth.player_id, key);
    if (raced) return responseFromReceipt(repository, auth, raced, intentHash, now, true);
    throw new ApiError('REVISION_CONFLICT', 'สถานะเปลี่ยนจากอีกหน้าจอ กรุณาโหลดข้อมูลล่าสุด', 409);
  }
  const service = gameService(auth.player_id, record.state, now);
  await assertNoActiveBattle(repository, auth);
  let result;
  try { result = await service.api[command](...args); }
  catch (error) { throw new ApiError('GAME_RULE_REJECTED', error.message, 409); }
  const nextState = service.exportState();
  validateNextState(nextState, auth.player_id);
  const committed = await repository.commit({ auth, expectedRevision, key, intentHash, command,
    result: stripResult(command, result), nextState, beforeState: record.state, now });
  return responseFromReceipt(repository, auth, committed.receipt, intentHash, now, committed.replayed);
}
export async function executeQuery(body, { repository, auth, now }) {
  onlyKeys(body, ['command', 'args']);
  const { command, args = [] } = body;
  if (LEADERBOARDS.has(command)) throw new ApiError('LEADERBOARD_DISABLED', 'ยังไม่เปิดอันดับแข่งขันจนกว่าระบบตรวจสอบการต่อสู้จะพร้อม', 503);
  requireValue(READ_COMMANDS.has(command) && Array.isArray(args) && args.length === 0, 'INVALID_COMMAND', 'ไม่รองรับคำสั่งอ่านข้อมูลนี้');
  const service = gameService(auth.player_id, (await repository.state(auth.player_id)).state, now);
  return { result: await service.api[command]() };
}
