// Lightweight, pinned facade for the public gate and saved-record recovery.
// tests/player-replay.test.js compares it with the unchanged production core.
// Importing this module must never initialize the combat kernel.
import { ApiError } from './errors.js';
import { publicBattleAvailability } from './battleReleasePolicy.js';
export const BATTLE_RULESET_VERSION = 'survival-s2-online-alpha-3';
export const BATTLE_MATH_VERSION = 'zvt-binary64-spatial-1';
export const KERNEL_SNAPSHOT_VERSION = 3;
export const KERNEL_SOURCE_HASH = '7791b5ff83c9b9e33ad93ce8d7e5cddb58d5ddf9b465413b79e9f90f455ceaaf';
export const BATTLE_LIMITS = Object.freeze({ checkpointBytes: 16384, snapshotBytes: 131072,
  commandsPerCheckpoint: 32, ticksPerCheckpoint: 600, leaseMilliseconds: 86400000, kernelBytes: 262144 });
export const BATTLE_VERIFICATION = Object.freeze({ available: false, version: BATTLE_RULESET_VERSION,
  rulesetVersion: BATTLE_RULESET_VERSION, mathVersion: BATTLE_MATH_VERSION,
  kernelSnapshotVersion: KERNEL_SNAPSHOT_VERSION, kernelHash: KERNEL_SOURCE_HASH,
  reason: 'PUBLIC_BATTLE_RELEASE_CLOSED',
  message: 'การต่อสู้ออนไลน์ยังปิดอยู่ ข้อมูลและรายการที่ยืนยันแล้วยังคงอยู่' });
export function isCurrentKernelSnapshot(saved) {
  return !!saved && typeof saved === 'object' && !Array.isArray(saved)
    && Object.keys(saved).sort().join(',') === 'graph,kernelHash,mathVersion,randomState,rulesetVersion,schemaVersion'
    && saved.schemaVersion === KERNEL_SNAPSHOT_VERSION && saved.rulesetVersion === BATTLE_RULESET_VERSION
    && saved.mathVersion === BATTLE_MATH_VERSION && saved.kernelHash === KERNEL_SOURCE_HASH
    && Number.isSafeInteger(saved.randomState) && saved.randomState >= 0 && saved.randomState <= 0xffffffff
    && !!saved.graph && Array.isArray(saved.graph.nodes);
}
export function assertBattleReplayCompatible(session) {
  if (session?.rulesetVersion !== BATTLE_RULESET_VERSION || session.mathVersion !== BATTLE_MATH_VERSION
    || session.verificationStatus !== 'server_replay' || session.kernelHash !== KERNEL_SOURCE_HASH || !isCurrentKernelSnapshot(session.kernel))
    throw new ApiError('BATTLE_RULESET_CHANGED', 'กติกาการต่อสู้เปลี่ยนแล้ว กรุณาถอนกำลังเพื่อเก็บผลที่ยืนยันแล้ว', 409);
}
export function battleAvailability(config = {}, settings = {}) {
  return publicBattleAvailability(BATTLE_VERIFICATION, BATTLE_LIMITS, config, settings);
}
export function verifiedBattleView(session, { includeKernel = false } = {}) {
  const view = { battleId: session.battleId, rulesetVersion: session.rulesetVersion, kernelHash: session.kernelHash,
    mathVersion: session.mathVersion, mode: session.mode, status: session.status, revision: session.revision,
    ownershipEpoch: session.ownershipEpoch, checkpoint: { sequence: session.checkpoint.sequence, tick: session.checkpoint.tick },
    summary: session.summary, expiresAt: session.expiresAt, verified: session.verificationStatus === 'server_replay' };
  if (includeKernel) Object.assign(view, { seed: Number.parseInt(session.seed.slice(0, 8), 16), setup: session.snapshot, kernel: session.kernel });
  return view;
}
