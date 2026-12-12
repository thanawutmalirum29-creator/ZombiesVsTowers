// This snapshot is created by battleRoute after the public release gate has
// passed. It is never accepted from a request, and does not enable that gate.
import { ApiError, requireValue } from './errors.js';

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
