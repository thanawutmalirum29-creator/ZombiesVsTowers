// Public release selection and its D1 commit fence. The policy snapshot is
// created by battleRoute after this gate passes, never from request data.
import { ApiError, requireValue } from './errors.js';
import { resourcePolicy } from './resourcePolicy.js';

export const PUBLIC_BATTLE_BUDGET = Object.freeze({ globalAttemptsPerDay: 3000,
  playerAttemptsPerDay: 1500, playerAttemptsPerMinute: 90 });

export function publicBattleReleaseId(verification) {
  return 'player-battle-service-v1:' + verification.rulesetVersion + ':' + verification.kernelHash;
}

export function publicBattleAvailability(verification, limits, config = {}, settings = {}) {
  // An explicit operator release is pinned to the exact reviewed kernel. It
  // is not a browser token or a claim that configuration proves test results.
  // Defaults stay closed; the operator sets it only after the live evidence.
  const released = config.publicBattleRelease === publicBattleReleaseId(verification)
    && ['production', 'staging'].includes(config.environment)
    && config.playerBattleExecutionMode === 'durable-object' && config.playerReplayMode === 'direct'
    && config.battleServiceConfigured === true && config.configured === true;
  const available = released && config.onlineEnabled === true && config.battlesEnabled === true
    && settings.battlesEnabled === true && !config.maintenance && !settings.maintenance
    && ['normal', 'warn', 'degraded'].includes(settings.budgetLevel);
  return { ...verification, available, battles: available,
    reason: available ? 'AUTHORITATIVE_SERVER_REPLAY' : 'PUBLIC_BATTLE_RELEASE_CLOSED',
    message: available ? 'ผลการต่อสู้และรางวัลยืนยันด้วยการจำลองบนเซิร์ฟเวอร์'
      : 'การต่อสู้ออนไลน์ยังปิดอยู่ ข้อมูลและรายการที่ยืนยันแล้วยังคงอยู่',
    leaderboard: available && config.leaderboardEnabled === true && settings.leaderboardEnabled === true,
    maxTicksPerCheckpoint: limits.ticksPerCheckpoint,
    // A pacing recommendation, not a new validity fence. Lowering it must not
    // reject an already-persisted pending batch from a connected older client.
    checkpointTicks: Math.min(limits.ticksPerCheckpoint, resourcePolicy(settings).checkpointTicks) };
}

export function battleReleaseChanged() {
  return new ApiError('BATTLE_RELEASE_CHANGED', 'การต่อสู้ออนไลน์เปลี่ยนสถานะระหว่างทำรายการ กรุณากู้คืนรายการเดิมหรือถอนกำลัง', 409);
}

export function battleReleaseClosed() {
  return new ApiError('BATTLE_RELEASE_CLOSED', 'การต่อสู้ออนไลน์ปิดอยู่ รายการที่ยืนยันและการถอนกำลังยังคงกู้คืนได้', 409);
}

export function battleReleaseEligibility(policy) {
  if (!policy) return { sql: '1', args: [] };
  requireValue(Number.isSafeInteger(policy.settingsRevision) && policy.settingsRevision >= 0
    && typeof policy.rankingsAllowed === 'boolean', 'BATTLE_RELEASE_CHANGED', battleReleaseChanged().message, 409);
  // A configuration change during replay must fence the entire transition,
  // including reward and ranking writes. Environment values are immutable
  // for an invocation; D1 is the live stop switch checked inside its batch.
  return { sql: `EXISTS(SELECT 1 FROM game_configuration WHERE id=1 AND revision=?
    AND json_extract(value_json,'$.maintenance')=0
    AND json_extract(value_json,'$.battlesEnabled')=1
    AND json_extract(value_json,'$.budgetLevel') IN ('normal','warn','degraded')
    AND (?=0 OR json_extract(value_json,'$.leaderboardEnabled')=1))`,
  args: [policy.settingsRevision, policy.rankingsAllowed ? 1 : 0] };
}
