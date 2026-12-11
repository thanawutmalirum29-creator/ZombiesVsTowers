// Battle lifecycle contracts. This module deliberately has NO reward callback.
// The browser combat engine does not yet produce a replay that this Worker can
// verify. A session ID, seed, checksum or elapsed time cannot establish a kill.
// Keep the public battle-start route closed until an audited verifier is wired.
export const BATTLE_RULESET_VERSION = "survival-s2-online-foundation-1";
export const BATTLE_VERIFICATION = Object.freeze({
  available: false,
  version: BATTLE_RULESET_VERSION,
  reason: "REPLAY_KERNEL_NOT_READY",
  message: "ระบบตรวจสอบการต่อสู้ออนไลน์ยังไม่พร้อม กรุณาเล่นโหมดเดิมระหว่างนี้",
});

export const BATTLE_LIMITS = Object.freeze({
  checkpointBytes: 16 * 1024,
  snapshotBytes: 128 * 1024,
  commandsPerCheckpoint: 32,
  ticksPerCheckpoint: 120,
  // Transport lease, not a campaign defeat timer. Expiry never deletes a save.
  leaseMilliseconds: 24 * 60 * 60 * 1000,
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
  if (session.rulesetVersion !== BATTLE_RULESET_VERSION) {
    fail("BATTLE_RULESET_CHANGED", "กติกาการต่อสู้เปลี่ยนแล้ว กรุณากู้คืนสถานะ");
  }
  if (session.status !== "active") fail("BATTLE_CLOSED", "การต่อสู้นี้สิ้นสุดแล้ว");
  if (now >= session.expiresAt) fail("BATTLE_EXPIRED", "การเชื่อมต่อรอบนี้หมดอายุ ข้อมูลบัญชียังอยู่");
}

export function assertBattleVerificationReady() {
  if (!BATTLE_VERIFICATION.available) {
    fail("BATTLE_VERIFICATION_UNAVAILABLE", BATTLE_VERIFICATION.message, 503);
  }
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
    schemaVersion: 1, rulesetVersion: BATTLE_RULESET_VERSION,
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
    if (![1, 2].includes(command.speed)) fail("INVALID_BATTLE_SPEED", "ความเร็วไม่ถูกต้อง", 400);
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
