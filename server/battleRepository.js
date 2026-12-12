import { Repository, activeSessionSql, activeSessionArgs, dayOf } from './repository.js';
import { ApiError, requireValue } from './errors.js';
import { BATTLE_RULESET_VERSION } from './battleMetadata.js';
import { PLAYER_REPLAY } from './playerReplayProtocol.js';
import { PLAYER_CANARY_SCOPE, playerCanaryEligibility, canaryClosed } from './playerBattleAccess.js';
import { battleReleaseEligibility, battleReleaseChanged, PUBLIC_BATTLE_BUDGET } from './battleReleasePolicy.js';
import { rewardBattleEligibility, rewardBattleStatements } from './rewardedBoosts.js';

export async function assertNoActiveBattle(repository, auth) {
  const row = await repository.first("SELECT id FROM battle_sessions WHERE player_id=? AND status='active'", auth.player_id);
  if (row) throw new ApiError('BATTLE_ACTIVE', 'จบหรือถอนกำลังจากการต่อสู้ก่อนทำรายการนี้', 409);
}
const DAY = 86400000;
export const BATTLE_DAILY_CHECKPOINT_CAP = 5000;
function battleEligibility(previous, auth, expectedRevision, now, lease) {
  const sql = previous
    ? `EXISTS(SELECT 1 FROM battle_sessions WHERE id=? AND player_id=? AND status='active' AND revision=?
      AND owner_session_hash=? AND account_revision=? AND ownership_epoch=?${lease ? ' AND expires_at>?' : ''})`
    : "NOT EXISTS(SELECT 1 FROM battle_sessions WHERE player_id=? AND status='active')";
  return { sql, args: previous ? [previous.battleId, auth.player_id, previous.revision, previous.ownerSessionId,
    expectedRevision, previous.ownershipEpoch, ...(lease ? [now] : [])] : [auth.player_id] };
}
export class BattleRepository extends Repository {
  constructor(repository) { super(repository.db, repository.observe); }
  async active(playerId) {
    const row = await this.first("SELECT snapshot_json FROM battle_sessions WHERE player_id=? AND status='active'", playerId);
    return row ? JSON.parse(row.snapshot_json) : null;
  }
  async battle(playerId, battleId) {
    const row = await this.first('SELECT snapshot_json FROM battle_sessions WHERE id=? AND player_id=?', battleId, playerId);
    return row ? JSON.parse(row.snapshot_json) : null;
  }
  async budget(auth, now, battlePolicy = null) {
    const row = await this.first('SELECT count FROM quota_counters WHERE key=?', 'battle:' + dayOf(now));
    requireValue((row?.count || 0) < (battlePolicy ? (battlePolicy.resourcePolicy || PUBLIC_BATTLE_BUDGET).globalAttemptsPerDay : BATTLE_DAILY_CHECKPOINT_CAP),
      'BATTLE_BUDGET', 'โควตาต่อสู้ออนไลน์วันนี้ถึงขีดจำกัด สถานะที่บันทึกแล้วยังอยู่', 429);
    const count = await this.first("SELECT COUNT(*) AS total FROM transactions WHERE player_id=? AND created_at>?", auth.player_id, now - 60000);
    requireValue(count.total < 65, 'RATE_LIMITED', 'ส่งคำสั่งการต่อสู้ถี่เกินไป กรุณารอสักครู่', 429);
  }

  /** Failed helper calls consume a durable allowance too. Three indexed
   * counters reserve in one atomic batch after auth/account/battle CAS.
   * No economic state or receipt is written by this separate reservation. */
  async reserveReplayAttempt({ auth, expectedRevision, previous, now, canaryAccess = null, battlePolicy = null }) {
    const marker = crypto.randomUUID(), eligibility = battleEligibility(previous, auth, expectedRevision, now, true);
    const scope = playerCanaryEligibility(canaryAccess, auth, now);
    const release = battleReleaseEligibility(battlePolicy);
    const valid = `${activeSessionSql} AND EXISTS(SELECT 1 FROM player_state WHERE player_id=? AND revision=?) AND ${eligibility.sql} AND ${scope.sql} AND ${release.sql}`;
    const args = [...activeSessionArgs(auth, now), auth.player_id, expectedRevision, ...eligibility.args, ...scope.args, ...release.args];
    const limits = battlePolicy ? (battlePolicy.resourcePolicy || PUBLIC_BATTLE_BUDGET) : PLAYER_REPLAY;
    const day = dayOf(now), counters = [
      ['player-replay:day:' + day, limits.globalAttemptsPerDay, now + 2 * DAY],
      ['player-replay:player:' + auth.player_id + ':' + day, limits.playerAttemptsPerDay, now + 2 * DAY],
      ['player-replay:minute:' + auth.player_id + ':' + Math.floor(now / 60000), limits.playerAttemptsPerMinute, now + 120000],
    ];
    const remaining = counters.slice(1).map(() => 'COALESCE((SELECT count FROM quota_counters WHERE key=?),0)<?').join(' AND ');
    const first = this.statement(`INSERT INTO quota_counters(key,count,last_event,expires_at) SELECT ?,1,?,?
      WHERE ${valid} AND ${remaining}
      ON CONFLICT(key) DO UPDATE SET count=count+1,last_event=excluded.last_event WHERE count<?`,
    counters[0][0], marker, counters[0][2], ...args, ...counters.slice(1).flatMap(([key, cap]) => [key, cap]), counters[0][1]);
    const rest = counters.slice(1).map(([key, cap, expires]) => this.statement(`INSERT INTO quota_counters(key,count,last_event,expires_at)
      SELECT ?,1,?,? WHERE EXISTS(SELECT 1 FROM quota_counters WHERE key=? AND last_event=?)
      ON CONFLICT(key) DO UPDATE SET count=count+1,last_event=excluded.last_event WHERE count<?`,
    key, marker, expires, counters[0][0], marker, cap));
    const results = await this.batch([first, ...rest]);
    if (!results[0].meta.changes) {
      if (!(await this.readSession(auth.tokenHash, now))) throw new ApiError('SESSION_EXPIRED', 'เซสชันหมดอายุหรือถูกเพิกถอน', 401);
      if ((await this.state(auth.player_id)).revision !== expectedRevision) throw new ApiError('REVISION_CONFLICT', 'สถานะเปลี่ยนแล้ว กรุณากู้คืนรอบล่าสุด', 409);
      if (previous && now >= previous.expiresAt) throw new ApiError('BATTLE_EXPIRED', 'การเชื่อมต่อรอบนี้หมดอายุ ข้อมูลบัญชียังอยู่', 409);
      if (canaryAccess && !await this.first(`SELECT 1 AS permitted WHERE ${scope.sql}`, ...scope.args)) throw canaryClosed();
      if (battlePolicy && !await this.first(`SELECT 1 AS permitted WHERE ${release.sql}`, ...release.args)) throw battleReleaseChanged();
      throw new ApiError('PLAYER_REPLAY_BUDGET', 'โควตาตรวจต่อสู้ชั่วคราวถึงขีดจำกัด รายการที่บันทึกแล้วและการถอนกำลังยังใช้ได้', 429);
    }
    requireValue(results.every(result => result.meta.changes === 1), 'PLAYER_REPLAY_BUDGET', 'ยังไม่สามารถจองโควตาตรวจต่อสู้ได้', 503);
  }

  /** Account, checkpoint, transaction, analytics and rankings commit together. */
  async commitBattle({ auth, expectedRevision, key, intentHash, command, session, previous,
    nextState, beforeState, result, now, rankings = [], canaryAccess = null, rankingsAllowed = false, battlePolicy = null }) {
    const canary = session.releaseScope === PLAYER_CANARY_SCOPE;
    requireValue(!session.releaseScope || canary, 'BATTLE_SCOPE_CONFLICT', 'ขอบเขตการทดสอบไม่ตรงกับรอบนี้', 409);
    requireValue(!previous?.releaseScope || previous.releaseScope === session.releaseScope,
      'BATTLE_SCOPE_CONFLICT', 'ขอบเขตการทดสอบเดิมเปลี่ยนไม่ได้', 409);
    requireValue(!canaryAccess || canary, 'BATTLE_SCOPE_CONFLICT', 'ขอบเขตการทดสอบไม่ตรงกับรอบนี้', 409);
    requireValue(!canary || command === 'battle:abandon' || canaryAccess?.scope === PLAYER_CANARY_SCOPE,
      'BATTLE_CANARY_CLOSED', canaryClosed().message, 403);
    // Canary rewards persist in Staging, but this scope can never create or
    // update ranks, even if a caller accidentally supplies ranking proposals.
    if (rankingsAllowed !== true || canary) rankings = [];
    const scope = playerCanaryEligibility(canary && command !== 'battle:abandon' ? canaryAccess : null, auth, now);
    const release = battleReleaseEligibility(battlePolicy);
    const id = crypto.randomUUID(), stateJson = JSON.stringify(nextState);
    requireValue(new TextEncoder().encode(stateJson).length <= 262144, 'STATE_LIMIT', 'บัญชีถึงขีดจำกัดข้อมูล', 409);
    session = { ...session, playerRevision: expectedRevision + 1 };
    const sessionJson = JSON.stringify(session), resultJson = JSON.stringify(result);
    requireValue(new TextEncoder().encode(sessionJson).length <= 512 * 1024, 'BATTLE_STATE_LIMIT', 'ข้อมูลรอบนี้เกินขีดจำกัด', 409);
    // `now` is the fresh post-replay commit clock. Abandon may close an expired
    // or old-ruleset record without replay; all other writes require its lease.
    const lease = command !== 'battle:abandon';
    const eligibility = battleEligibility(previous, auth, expectedRevision, now, lease);
    const rewardEligibility = rewardBattleEligibility({ session, previous, playerId: auth.player_id, now });
    const valid = `${activeSessionSql} AND EXISTS(SELECT 1 FROM player_state WHERE player_id=? AND revision=?)
      AND ${eligibility.sql}${lease ? ' AND ?>?' : ''} AND ${scope.sql} AND ${release.sql} AND ${rewardEligibility.sql}`;
    const validArgs = [...activeSessionArgs(auth, now), auth.player_id, expectedRevision, ...eligibility.args,
      ...(lease ? [session.expiresAt, now] : []), ...scope.args, ...release.args, ...rewardEligibility.args];
    const committed = 'EXISTS(SELECT 1 FROM transactions WHERE id=?)';
    const recovery = ['battle:resume', 'battle:abandon'].includes(command);
    const counter = (recovery ? 'battle-recovery:' : 'battle:') + dayOf(now);
    const after = nextState.campaign, before = beforeState.campaign;
    const money = after.money - before.money, diamonds = after.diamonds - before.diamonds;
    const statements = [
      this.statement(`INSERT INTO quota_counters(key,count,last_event,expires_at)
        SELECT ?,1,?,? WHERE ${valid}
        ON CONFLICT(key) DO UPDATE SET count=count+1,last_event=excluded.last_event WHERE count<?`,
      counter, id, now + 2 * DAY, ...validArgs, recovery ? 500
        : battlePolicy ? (battlePolicy.resourcePolicy || PUBLIC_BATTLE_BUDGET).globalAttemptsPerDay : BATTLE_DAILY_CHECKPOINT_CAP),
      this.statement(`INSERT INTO transactions(id,player_id,idempotency_key,intent_hash,command,base_revision,result_revision,result_json,created_at)
        SELECT ?,?,?,?,?,?,?,?,? WHERE ${valid} AND EXISTS(SELECT 1 FROM quota_counters WHERE key=? AND last_event=?)`,
      id, auth.player_id, key, intentHash, command, expectedRevision, expectedRevision + 1, resultJson, now, ...validArgs, counter, id),
      this.statement(`UPDATE player_state SET state_json=?,revision=revision+1,updated_at=? WHERE player_id=? AND revision=? AND ${committed}`,
        stateJson, now, auth.player_id, expectedRevision, id),
    ];
    if (previous) statements.push(this.statement(`UPDATE battle_sessions SET owner_session_hash=?,status=?,revision=?,snapshot_json=?,
      completed_at=?,transaction_id=?,authority_version=?,account_revision=?,ownership_epoch=? WHERE id=? AND revision=? AND ${committed}`,
    session.ownerSessionId, session.status, session.revision, sessionJson, session.closedAt || null, id,
    BATTLE_RULESET_VERSION, session.playerRevision, session.ownershipEpoch, session.battleId, previous.revision, id));
    else statements.push(this.statement(`INSERT INTO battle_sessions(id,player_id,owner_session_hash,status,ruleset_version,revision,snapshot_json,
      created_at,expires_at,completed_at,transaction_id,authority_version,account_revision,ownership_epoch)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${committed}`,
    session.battleId, auth.player_id, session.ownerSessionId, session.status, session.rulesetVersion, session.revision,
    sessionJson, session.createdAt, session.expiresAt, session.closedAt || null, id, BATTLE_RULESET_VERSION, session.playerRevision, session.ownershipEpoch, id));
    statements.push(...rewardBattleStatements(this, { session, previous, playerId: auth.player_id, now, transactionId: id }));
    statements.push(this.statement(`INSERT INTO analytics_daily(day,player_id,commands,waves,money_earned,money_spent,diamonds_earned,diamonds_spent,last_active_at)
      SELECT ?,?,1,?,?,?,?,?,? WHERE ${committed}
      ON CONFLICT(day,player_id) DO UPDATE SET commands=commands+1,waves=waves+excluded.waves,
      money_earned=money_earned+excluded.money_earned,money_spent=money_spent+excluded.money_spent,
      diamonds_earned=diamonds_earned+excluded.diamonds_earned,diamonds_spent=diamonds_spent+excluded.diamonds_spent,last_active_at=excluded.last_active_at`,
    dayOf(now), auth.player_id, previous?.status === 'active' && session.summary?.outcome === 'clear' ? 1 : 0,
    Math.max(0, money), Math.max(0, -money), Math.max(0, diamonds), Math.max(0, -diamonds), now, id));
    const proof = { battleId: session.battleId, rulesetVersion: session.rulesetVersion, kernelHash: session.kernelHash,
      outcome: session.summary?.outcome, tick: session.summary?.tick, kills: session.summary?.kills,
      elapsedUnits: session.summary?.elapsedUnits, checkpointDigest: session.checkpoint?.digest };
    for (const ranking of rankings) statements.push(this.statement(`INSERT INTO leaderboard(player_id,category,score,verified,updated_at,battle_id,detail_json)
      SELECT ?,?,?,1,?,?,? WHERE ${committed}
      ON CONFLICT(category,player_id) DO UPDATE SET score=excluded.score,verified=1,
      updated_at=excluded.updated_at,battle_id=excluded.battle_id,detail_json=excluded.detail_json
      WHERE excluded.score>score OR verified!=1 OR battle_id IS NULL`,
    auth.player_id, ranking.category, ranking.score, now, session.battleId, JSON.stringify({ ...ranking.details, proof }), id));
    statements.push(this.statement(`DELETE FROM transactions WHERE player_id=? AND result_revision<=? AND ${committed}`,
      auth.player_id, expectedRevision + 1 - 512, id));
    let committedResults;
    try { committedResults = await this.batch(statements); }
    catch (error) { const prior = await this.receipt(auth.player_id, key); if (prior) return { receipt: prior, replayed: true }; throw error; }
    if (!committedResults[1].meta.changes) {
      const prior = await this.receipt(auth.player_id, key);
      if (prior) return { receipt: prior, replayed: true };
      if (!(await this.readSession(auth.tokenHash, now))) throw new ApiError('SESSION_EXPIRED', 'เซสชันหมดอายุหรือถูกเพิกถอน', 401);
      const current = await this.state(auth.player_id);
      if (current.revision !== expectedRevision) throw new ApiError('REVISION_CONFLICT', 'สถานะเปลี่ยนจากอีกหน้าจอ กรุณากู้คืนการต่อสู้', 409);
      if (canaryAccess && !await this.first(`SELECT 1 AS permitted WHERE ${scope.sql}`, ...scope.args)) throw canaryClosed();
      if (battlePolicy && !await this.first(`SELECT 1 AS permitted WHERE ${release.sql}`, ...release.args)) throw battleReleaseChanged();
      const currentBattle = await this.active(auth.player_id);
      if (lease && (session.expiresAt <= now || currentBattle?.expiresAt <= now))
        throw new ApiError('BATTLE_EXPIRED', 'การเชื่อมต่อรอบนี้หมดอายุ ข้อมูลบัญชียังอยู่', 409);
      if (currentBattle) throw new ApiError('BATTLE_CONFLICT', 'รอบการต่อสู้เปลี่ยนจากอีกหน้าจอ กรุณากู้คืน', 409);
      throw new ApiError('BATTLE_BUDGET', 'โควตาการต่อสู้ถึงขีดจำกัด กรุณารอสักครู่', 429);
    }
    return { receipt: { id, intent_hash: intentHash, command, result_json: resultJson, result_revision: expectedRevision + 1 }, replayed: false };
  }

  async rankings(category, playerId) {
    const projection = `l.player_id AS playerId,p.display_name AS name,l.score,l.updated_at AS achievedAt,
      json_extract(ps.state_json,'$.campaign.level') AS level,l.score+1 AS bestWave,l.detail_json`;
    const leaderboard = await this.all(`SELECT ${projection}
      FROM leaderboard l JOIN players p ON p.id=l.player_id JOIN player_state ps ON ps.player_id=l.player_id
      WHERE l.category=? AND l.verified=1 AND l.battle_id IS NOT NULL AND p.status='active'
      ORDER BY l.score DESC,l.player_id LIMIT 50`, category);
    const mine = await this.first(`SELECT ${projection} FROM leaderboard l JOIN players p ON p.id=l.player_id JOIN player_state ps ON ps.player_id=l.player_id
      WHERE l.category=? AND l.player_id=? AND l.verified=1 AND l.battle_id IS NOT NULL AND p.status='active'`, category, playerId);
    // Do not scan an unbounded rank count. Alpha exposes the bounded top 50.
    const rank = leaderboard.findIndex(row => row.playerId === playerId);
    const project = (row, rank) => { const { detail_json, ...values } = row; return { ...values, ...JSON.parse(detail_json), rank }; };
    return { leaderboard: leaderboard.map((row, i) => project(row, i + 1)),
      me: mine ? project(mine, rank < 0 ? null : rank + 1) : null,
      myRank: rank < 0 ? null : rank + 1, myScore: mine?.score ?? null, rankedLimit: 50 };
  }
}
