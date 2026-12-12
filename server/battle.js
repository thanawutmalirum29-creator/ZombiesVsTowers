// Lifecycle validation and authoritative replay use the actual production
// combat rules. Public launch stays closed until the documented parity and
// real edge-budget evidence passes; IDs/checksums alone never authorize loot.
import { createBattleKernel, KERNEL_SOURCE_HASH, BATTLE_RULESET_VERSION, BATTLE_MATH_VERSION,
  KERNEL_SNAPSHOT_VERSION, isCurrentKernelSnapshot } from '../scr/shared/battleKernel.generated.js';
import { createGameService } from '../scr/systems/gameService.js';
import { publicBattleAvailability } from './battleReleasePolicy.js';
import { validRewardBoost, REWARD_TIME_UNITS_PER_SECOND } from '../scr/shared/rewardedBattleEffects.js';
export { BATTLE_RULESET_VERSION, BATTLE_MATH_VERSION, KERNEL_SNAPSHOT_VERSION };
export const BATTLE_VERIFICATION = Object.freeze({
  available: false,
  version: BATTLE_RULESET_VERSION,
  rulesetVersion: BATTLE_RULESET_VERSION,
  mathVersion: BATTLE_MATH_VERSION,
  kernelSnapshotVersion: KERNEL_SNAPSHOT_VERSION,
  kernelHash: KERNEL_SOURCE_HASH,
  reason: "PUBLIC_BATTLE_RELEASE_CLOSED",
  message: "การต่อสู้ออนไลน์ยังปิดอยู่ ข้อมูลและรายการที่ยืนยันแล้วยังคงอยู่",
});

export const BATTLE_LIMITS = Object.freeze({
  checkpointBytes: 16 * 1024,
  snapshotBytes: 128 * 1024,
  commandsPerCheckpoint: 32,
  // Bounded ten-second batches amortize persistence without changing replay.
  // Earlier clients' 120-tick checkpoints remain valid.
  ticksPerCheckpoint: 600,
  // Transport lease, not a campaign defeat timer. Expiry never deletes a save.
  leaseMilliseconds: 24 * 60 * 60 * 1000,
  kernelBytes: 256 * 1024,
});

export class BattleError extends Error {
  constructor(code, message, status = 409) {
    super(message);
    this.name = "BattleError";
    this.code = code;
    this.status = status;
  }
}

const fail = (code, message, status) => { throw new BattleError(code, message, status); };
const integer = (n, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= min && n <= max;
const identifier = value => typeof value === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(value);
const byteLength = value => new TextEncoder().encode(value).byteLength;

function keys(value, allowed, code = "INVALID_BATTLE_PAYLOAD") {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
      Object.keys(value).some(key => !allowed.includes(key))) {
    fail(code, "รูปแบบข้อมูลการต่อสู้ไม่ถูกต้อง", 400);
  }
}

// Stable JSON is used only to identify duplicate submissions. It is NOT proof
// of a valid result, nor a signature clients can exchange for wallet credit.
function canonical(value, depth = 0) {
  if (depth > 24) fail("INVALID_BATTLE_PAYLOAD", "ข้อมูลการต่อสู้ซับซ้อนเกินไป", 400);
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(item => canonical(item, depth + 1)).join(",") + "]";
  if (value && typeof value === "object" &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key], depth + 1)).join(",") + "}";
  }
  fail("INVALID_BATTLE_PAYLOAD", "ข้อมูลการต่อสู้ต้องเป็น JSON ที่ถูกต้อง", 400);
}

async function digest(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
}

function identity(session, { playerId, ownerSessionId } = {}, { requireOwner = true } = {}) {
  // Do not reveal whether another player's battle exists.
  if (!session || session.playerId !== playerId) fail("BATTLE_NOT_FOUND", "ไม่พบการต่อสู้นี้", 404);
  if (requireOwner && session.ownerSessionId !== ownerSessionId) {
    fail("BATTLE_OTHER_DEVICE", "การต่อสู้นี้อยู่ในอุปกรณ์อื่น กรุณากู้คืนก่อน");
  }
}

function active(session, now) {
  if (!integer(now)) fail("INVALID_SERVER_TIME", "เวลาเซิร์ฟเวอร์ไม่ถูกต้อง", 500);
  if (session.rulesetVersion !== BATTLE_RULESET_VERSION || session.mathVersion !== BATTLE_MATH_VERSION || session.kernelHash !== KERNEL_SOURCE_HASH) {
    fail("BATTLE_RULESET_CHANGED", "กติกาการต่อสู้เปลี่ยนแล้ว กรุณากู้คืนสถานะ");
  }
  if (session.status !== "active") fail("BATTLE_CLOSED", "การต่อสู้นี้สิ้นสุดแล้ว");
  if (now >= session.expiresAt) fail("BATTLE_EXPIRED", "การเชื่อมต่อรอบนี้หมดอายุ ข้อมูลบัญชียังอยู่");
}

/** Old snapshots can be read for receipt/abandon recovery, never replayed or
 * transferred into a new prediction engine under the current ruleset. */
export function assertBattleReplayCompatible(session) {
  if (session?.rulesetVersion !== BATTLE_RULESET_VERSION || session.mathVersion !== BATTLE_MATH_VERSION ||
      session.verificationStatus !== 'server_replay' || session.kernelHash !== KERNEL_SOURCE_HASH || !isCurrentKernelSnapshot(session.kernel))
    fail('BATTLE_RULESET_CHANGED', 'กติกาการต่อสู้เปลี่ยนแล้ว กรุณาถอนกำลังเพื่อเก็บผลที่ยืนยันแล้ว', 409);
}

export function assertBattleVerificationReady(config = {}, settings = {}) {
  const availability = battleAvailability(config, settings);
  if (!availability.available) {
    fail("BATTLE_VERIFICATION_UNAVAILABLE", availability.message, 503);
  }
}

// The release selector is enabled only after the matching runtime evidence.
// It cannot move replay back onto the front Worker or replace D1 policy.
export function battleAvailability(config = {}, settings = {}) {
  return publicBattleAvailability(BATTLE_VERIFICATION, BATTLE_LIMITS, config, settings);
}

/**
 * Input snapshot MUST be assembled from the committed server account, never
 * accepted as a client save upload. Store this private record atomically with
 * the player revision and a unique active-battle constraint. Public issuance
 * must call assertBattleVerificationReady() first. This constructor remains
 * usable in isolated lifecycle tests while the public start gate stays closed.
 */
export async function createBattleSession({
  playerId, ownerSessionId, playerRevision, battleId = crypto.randomUUID(),
  now = Date.now(), snapshot, seed, mode = "campaign",
}) {
  if (![playerId, ownerSessionId, battleId].every(identifier) || !integer(playerRevision) || !integer(now)) {
    fail("INVALID_BATTLE_CONTEXT", "บริบทการต่อสู้ไม่ถูกต้อง", 400);
  }
  if (!["campaign", "practice", "challenge"].includes(mode)) fail("INVALID_BATTLE_MODE", "โหมดไม่ถูกต้อง", 400);
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    fail("INVALID_BATTLE_SNAPSHOT", "ไม่พบข้อมูลตั้งต้นจากเซิร์ฟเวอร์", 400);
  }
  const snapshotJSON = canonical(snapshot);
  if (byteLength(snapshotJSON) > BATTLE_LIMITS.snapshotBytes) fail("BATTLE_SNAPSHOT_TOO_LARGE", "ข้อมูลตั้งต้นเกินขีดจำกัด", 413);
  if (seed == null) seed = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
  if (typeof seed !== "string" || !/^[a-f0-9]{32}$/.test(seed)) fail("INVALID_BATTLE_SEED", "ข้อมูลสุ่มไม่ถูกต้อง", 400);
  return {
    schemaVersion: 1, rulesetVersion: BATTLE_RULESET_VERSION, mathVersion: BATTLE_MATH_VERSION, kernelHash: KERNEL_SOURCE_HASH,
    battleId, playerId, ownerSessionId, playerRevision, revision: 0,
    mode, status: "active", verificationStatus: "unsupported", ownershipEpoch: 1,
    seed, snapshotHash: await digest(snapshotJSON), snapshot: JSON.parse(snapshotJSON),
    createdAt: now, updatedAt: now, expiresAt: now + BATTLE_LIMITS.leaseMilliseconds,
    checkpoint: { sequence: 0, tick: 0, digest: null },
  };
}

function command(command, fromTick, toTick) {
  keys(command, ["tick", "kind", "group", "ordinal", "slot", "mode", "priority", "speed"]);
  if (!integer(command.tick, fromTick + 1, toTick)) fail("INVALID_BATTLE_TICK", "คำสั่งอยู่นอกช่วงการต่อสู้", 400);
  const base = ["tick", "kind"];
  if (command.kind === "focus") {
    keys(command, [...base, "group", "ordinal"]);
    if (!integer(command.group, 0, 127) || !integer(command.ordinal, 0, 4095)) fail("INVALID_BATTLE_TARGET", "เป้าหมายไม่ถูกต้อง", 400);
  } else if (command.kind === "clear_focus" || command.kind === "retreat") {
    keys(command, base);
  } else if (command.kind === "target") {
    keys(command, [...base, "slot", "mode", "priority"]);
    if (!integer(command.slot, 0, 9) ||
        !["nearest", "maxHpLow", "maxHpHigh", "bossFirst", "hpPercentLow"].includes(command.mode) ||
        !["air", "ground"].includes(command.priority)) fail("INVALID_BATTLE_TARGET", "คำสั่งป้อมไม่ถูกต้อง", 400);
  } else if (command.kind === "speed") {
    keys(command, [...base, "speed"]);
    if (![1, 2, 3].includes(command.speed)) fail("INVALID_BATTLE_SPEED", "ความเร็วไม่ถูกต้อง", 400);
  } else {
    fail("INVALID_BATTLE_COMMAND", "ไม่รู้จักคำสั่งการต่อสู้", 400);
  }
}

/**
 * Bounded UNVERIFIED command acknowledgement for the future replay transport.
 * No kill counts, client HP, balances, claimed rewards or outcome are accepted.
 * The returned row must use a DB compare-and-swap; this function does not lock.
 * Only the latest checkpoint digest is retained, so storage stays bounded.
 */
export async function appendCheckpoint(session, submission, { playerId, ownerSessionId, now = Date.now() }) {
  identity(session, { playerId, ownerSessionId });
  active(session, now);
  keys(submission, ["battleId", "rulesetVersion", "ownershipEpoch", "sequence", "fromTick", "toTick", "commands"]);
  if (submission.battleId !== session.battleId || submission.rulesetVersion !== session.rulesetVersion ||
      submission.ownershipEpoch !== session.ownershipEpoch) {
    fail("STALE_BATTLE_CHECKPOINT", "ข้อมูลรอบการต่อสู้เปลี่ยนแล้ว");
  }
  if (!integer(submission.sequence, 1) || !integer(submission.fromTick) ||
      !integer(submission.toTick, submission.fromTick + 1) ||
      submission.toTick - submission.fromTick > BATTLE_LIMITS.ticksPerCheckpoint ||
      !Array.isArray(submission.commands) || submission.commands.length > BATTLE_LIMITS.commandsPerCheckpoint) {
    fail("INVALID_BATTLE_CHECKPOINT", "ช่วงคำสั่งการต่อสู้ไม่ถูกต้อง", 400);
  }
  const payload = canonical(submission);
  if (byteLength(payload) > BATTLE_LIMITS.checkpointBytes) fail("BATTLE_CHECKPOINT_TOO_LARGE", "ข้อมูลคำสั่งเกินขีดจำกัด", 413);
  let tick = submission.fromTick;
  for (const item of submission.commands) {
    command(item, submission.fromTick, submission.toTick);
    if (item.tick < tick) fail("UNORDERED_BATTLE_COMMANDS", "ลำดับคำสั่งไม่ถูกต้อง", 400);
    tick = item.tick;
    if (item.kind === "speed" && item.speed === 2 && !(session.snapshot.prestigeLevel >= 1)) {
      fail("BATTLE_SPEED_NOT_UNLOCKED", "ยังไม่ได้ปลดล็อกความเร็วนี้", 400);
    }
    if (item.kind === 'speed' && item.speed === 3 && !(session.mode === 'practice'
      && validRewardBoost(session.snapshot.rewardBoost) && session.snapshot.rewardBoost.offerId === 'speed_x3_5m'
      && session.summary.rewardBoostRemainingUnits > 0)) {
      fail('BATTLE_SPEED_NOT_UNLOCKED', 'สิทธิ์ความเร็วโฆษณายังไม่พร้อมหรือหมดเวลาแล้ว', 400);
    }
  }
  const fingerprint = await digest(payload);
  if (submission.sequence === session.checkpoint.sequence && fingerprint === session.checkpoint.digest) {
    return { session, duplicate: true, verified: false };
  }
  if (submission.sequence !== session.checkpoint.sequence + 1 || submission.fromTick !== session.checkpoint.tick) {
    fail("BATTLE_CHECKPOINT_CONFLICT", "ส่งช่วงคำสั่งตามลำดับหรือกู้คืนสถานะล่าสุด");
  }
  return {
    session: { ...session, revision: session.revision + 1, updatedAt: now,
      checkpoint: { sequence: submission.sequence, tick: submission.toTick, digest: fingerprint } },
    duplicate: false, verified: false,
  };
}

export function battleView(session, { playerId, ownerSessionId, now = Date.now() }) {
  identity(session, { playerId, ownerSessionId }, { requireOwner: false });
  return {
    battleId: session.battleId, mode: session.mode,
    status: session.status === "active" && now >= session.expiresAt ? "expired" : session.status,
    revision: session.revision, rulesetVersion: session.rulesetVersion,
    mathVersion: session.mathVersion, kernelHash: session.kernelHash,
    createdAt: session.createdAt, updatedAt: session.updatedAt, expiresAt: session.expiresAt,
    ownedByThisSession: session.ownerSessionId === ownerSessionId,
    ownershipEpoch: session.ownershipEpoch,
    checkpoint: { sequence: session.checkpoint.sequence, tick: session.checkpoint.tick },
    verified: false, verificationAvailable: BATTLE_VERIFICATION.available,
  };
}

export function recoverBattleSession(session, { playerId, ownerSessionId, now = Date.now() }) {
  identity(session, { playerId, ownerSessionId }, { requireOwner: false });
  active(session, now);
  if (!identifier(ownerSessionId)) fail("INVALID_BATTLE_CONTEXT", "บริบทการต่อสู้ไม่ถูกต้อง", 400);
  if (session.ownerSessionId === ownerSessionId) return session;
  // Must be committed with a revision CAS before the new device can append.
  // A replay checksum is deliberately not promoted to a trusted checkpoint.
  return { ...session, ownerSessionId, ownershipEpoch: session.ownershipEpoch + 1,
    revision: session.revision + 1, updatedAt: now };
}

export function revokeBattleSession(session, { playerId, ownerSessionId, now = Date.now() }, reason = "abandoned") {
  identity(session, { playerId, ownerSessionId });
  if (!["abandoned", "session_revoked", "expired"].includes(reason)) fail("INVALID_BATTLE_REASON", "เหตุผลไม่ถูกต้อง", 400);
  if (session.status !== "active") return session;
  if (reason === "expired" && now < session.expiresAt) fail("BATTLE_NOT_EXPIRED", "การต่อสู้ยังไม่หมดอายุ");
  return { ...session, status: reason, revision: session.revision + 1, updatedAt: now, closedAt: now };
}

export function verifyBattleResult(session, submission, { playerId, ownerSessionId, now = Date.now() }) {
  identity(session, { playerId, ownerSessionId });
  active(session, now);
  keys(submission, ["battleId", "rulesetVersion", "ownershipEpoch", "outcome", "tick"]);
  if (submission.battleId !== session.battleId || submission.rulesetVersion !== session.rulesetVersion ||
      submission.ownershipEpoch !== session.ownershipEpoch ||
      !["clear", "all_down", "retreated", "timeout"].includes(submission.outcome) || !integer(submission.tick)) {
    fail("INVALID_BATTLE_RESULT", "ผลการต่อสู้ไม่ถูกต้อง", 400);
  }
  // Even a plausible loss can forge partial kills and thus mint resources.
  // Future verification must derive BOTH final outcome and earned kills from
  // trusted simulation state, then commit all rewards in the repository CAS.
  assertBattleVerificationReady();
  fail("BATTLE_VERIFICATION_UNAVAILABLE", BATTLE_VERIFICATION.message, 503);
}

function cryptographicRandom() {
  const words = new Uint32Array(128); let cursor = words.length;
  return () => {
    if (cursor === words.length) { crypto.getRandomValues(words); cursor = 0; }
    return words[cursor++] / 4294967296;
  };
}
function accountService(account, session, now, random) {
  return createGameService({ initialState: account, playerId: session.playerId, authoritative: true,
    now: () => now, random, makeId: () => session.battleId });
}
function kernelSize(checkpoint) {
  if (byteLength(JSON.stringify(checkpoint)) > BATTLE_LIMITS.kernelBytes) fail('BATTLE_STATE_LIMIT', 'สถานะการต่อสู้เกินขีดจำกัด กรุณากู้คืนหรือถอนกำลัง', 409);
}
let kernelReady;
async function replayKernel(seed, setup, saved, ticks = 0, commands = []) {
  const kernel = await (kernelReady ||= createBattleKernel(0));
  // After the one initialization await, this entire block is synchronous.
  // No live object escapes. Concurrent requests can only enter after the prior
  // snapshot/summary/ledger has been copied, and every entry resets all state.
  // This avoids rebuilding dozens of class/prototype definitions per chunk.
  kernel.reset(seed, setup);
  if (saved) kernel.restore(saved);
  // The signed kernel still executes its unchanged bounded 120-tick step.
  // One request can contain at most five steps; restore and serialize once.
  for (let remaining = ticks; remaining > 0 && kernel.summary().outcome === 'ongoing';) {
    const count = Math.min(120, remaining), from = kernel.summary().tick;
    kernel.step(count, commands.filter(command => command.tick > from && command.tick <= from + count));
    remaining -= count;
  }
  return { saved: kernel.snapshot(), summary: kernel.summary(), ledger: kernel.killLedger() };
}

/** Trusted command entry point. account is read from D1, never request JSON. */
export async function prepareVerifiedBattle({ account, options = {}, randomWords = crypto.getRandomValues(new Uint32Array(1)),
  rewardRandom = cryptographicRandom(), rewardBoost = null, ...context }) {
  keys(options, ['practice', 'practiceStage', 'generation']);
  if ((options.practice != null && typeof options.practice !== 'boolean') ||
    (options.practiceStage != null && !integer(options.practiceStage, 1)) ||
    (options.generation != null && !integer(options.generation))) fail('INVALID_BATTLE_OPTIONS', 'ข้อมูลเริ่มเวฟไม่ถูกต้อง', 400);
  const battleId = context.battleId || crypto.randomUUID();
  const service = accountService(account, { ...context, battleId }, context.now, rewardRandom);
  let result;
  try { result = await service.api.startWave(options); }
  catch (error) { fail('GAME_RULE_REJECTED', error.message, 409); }
  const nextState = service.exportState(), row = nextState.challenge || nextState.campaign;
  const mode = row.challenge_session ? 'challenge' : options.practice ? 'practice' : 'campaign';
  if (rewardBoost != null && (mode !== 'practice' || !validRewardBoost(rewardBoost)))
    fail('INVALID_BATTLE_OPTIONS', 'บัฟโฆษณาใช้ได้เฉพาะโหมดฟาร์มที่เซิร์ฟเวอร์อนุญาต', 400);
  const snapshot = {
    mode,
    wave: result.wave, encounterId: result.encounterId, enemies: result.enemies, startedPlayTime: row.total_play_time || 0,
    team: row.placed_towers.map(t => ({ ...t, research: row.tower_research[t.type.replace(/_evo1$/, '')] || 0 })),
    skins: row.skins?.equipped || {}, zombieSkins: row.zombie_skin?.equipped || {},
    prestigeLevel: nextState.campaign.prestige_level || 0, challengeSession: result.challengeSession,
    teamGeneration: row.saved_teams?.generation || 0,
    ...(rewardBoost ? { rewardBoost: { ...rewardBoost } } : {}),
  };
  const session = await createBattleSession({ ...context, battleId, snapshot,
    seed: randomWords[0].toString(16).padStart(8, '0') + '0'.repeat(24),
    mode });
  const replay = await replayKernel(randomWords[0], snapshot);
  const saved = replay.saved; kernelSize(saved);
  return { session: { ...session, verificationStatus: 'server_replay', kernelHash: KERNEL_SOURCE_HASH,
    // Loot is already materialized in the private account ledger. Only the
    // three independent draws for a possible first-boss module offer remain;
    // keep them private and stable across a failed/duplicated terminal commit.
    kernel: saved, summary: replay.summary, rewardCursor: 0,
    settlementTickets: Array.from({ length: 3 }, () => rewardRandom()) }, nextState, result };
}

/** Derives damage, kills, outcome and rewards exclusively from replay. */
export async function advanceVerifiedBattle(session, submission, { account, ...context }) {
  assertBattleReplayCompatible(session);
  const accepted = await appendCheckpoint(session, submission, context);
  if (accepted.duplicate) return { session, nextState: account, result: null, duplicate: true };
  const replay = await replayKernel(Number.parseInt(session.seed.slice(0, 8), 16), session.snapshot, session.kernel,
    submission.toTick - submission.fromTick, submission.commands);
  const summary = replay.summary;
  // Latency slack is bounded. Hiding/reloading never advances a challenge's
  // active-play clock, and an arbitrary client speed cannot outrun wall time.
  if (summary.elapsedUnits / REWARD_TIME_UNITS_PER_SECOND * 1000 > context.now - session.createdAt + 2250)
    fail('BATTLE_TOO_FAST', 'ช่วงการต่อสู้เร็วกว่าเวลาจริง กรุณารอสักครู่แล้วส่งรายการเดิม', 429);
  const saved = replay.saved; kernelSize(saved);
  const ledger = replay.ledger;
  let ticketCursor = 0;
  const service = accountService(account, session, context.now, () => {
    const ticket = session.settlementTickets?.[ticketCursor++];
    if (!Number.isFinite(ticket) || ticket < 0 || ticket >= 1) fail('BATTLE_RULESET_CHANGED', 'ข้อมูลสุ่มส่วนตัวของรอบนี้ไม่ตรงรุ่น กรุณาถอนกำลัง', 409);
    return ticket;
  });
  const targets = submission.commands.filter(command => command.kind === 'target');
  const row = account.challenge || account.campaign;
  let elapsedSeconds = Math.max(0, session.snapshot.startedPlayTime + summary.elapsedUnits / REWARD_TIME_UNITS_PER_SECOND - row.total_play_time);
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds > 10.000001)
    fail('INVALID_BATTLE_CHECKPOINT', 'ช่วงตรวจสอบการต่อสู้ไม่ถูกต้อง', 400);
  // Keep the pinned economy adapter's original two-second bound and formulas.
  // All verified kills are applied exactly once, and these in-memory steps
  // still produce one atomic account/checkpoint/reward commit below.
  service.applyVerifiedBattleProgress({ kills: ledger.slice(session.rewardCursor),
    elapsedSeconds: Math.min(2, elapsedSeconds), targets });
  elapsedSeconds -= Math.min(2, elapsedSeconds);
  for (let step = 1; elapsedSeconds > 0 && step < 5; step++) {
    const seconds = step === 4 ? elapsedSeconds : Math.min(2, elapsedSeconds);
    service.applyVerifiedBattleProgress({ kills: [], elapsedSeconds: seconds }); elapsedSeconds -= seconds;
  }
  let result = null;
  if (summary.outcome !== 'ongoing') {
    result = summary.outcome === 'clear' ? await service.api.completeWave(session.snapshot.encounterId)
      : await service.api.failWave(session.snapshot.encounterId);
  }
  const next = { ...accepted.session, kernel: saved, summary, rewardCursor: ledger.length,
    verificationStatus: 'server_replay',
    checkpoint: { ...accepted.session.checkpoint, tick: summary.tick },
    ...(summary.outcome !== 'ongoing' ? { status: 'completed', closedAt: context.now } : {}) };
  return { session: next, nextState: service.exportState(), result, duplicate: false };
}

export function verifiedBattleView(session, { includeKernel = false } = {}) {
  const view = { battleId: session.battleId, rulesetVersion: session.rulesetVersion, kernelHash: session.kernelHash,
    mathVersion: session.mathVersion,
    mode: session.mode, status: session.status, revision: session.revision, ownershipEpoch: session.ownershipEpoch,
    checkpoint: { sequence: session.checkpoint.sequence, tick: session.checkpoint.tick },
    summary: session.summary, expiresAt: session.expiresAt, verified: session.verificationStatus === 'server_replay' };
  if (includeKernel) Object.assign(view, { seed: Number.parseInt(session.seed.slice(0, 8), 16),
    setup: session.snapshot, kernel: session.kernel });
  return view;
}
