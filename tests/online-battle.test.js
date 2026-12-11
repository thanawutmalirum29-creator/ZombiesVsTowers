import test from "node:test";
import assert from "node:assert/strict";
import {
  BATTLE_RULESET_VERSION, BATTLE_VERIFICATION, BATTLE_LIMITS, BattleError,
  createBattleSession, appendCheckpoint, battleView, recoverBattleSession,
  revokeBattleSession, verifyBattleResult, assertBattleVerificationReady, battleAvailability,
} from "../server/battle.js";

const context = { playerId: "player-00000001", ownerSessionId: "session-device-01", now: 1_800_000_000_000 };
const input = { ...context, playerRevision: 7, battleId: "battle-00000001", seed: "a".repeat(32),
  snapshot: { wave: 1, prestigeLevel: 0, placedTowers: [{ slotIndex: 0, type: "normal", level: 1 }],
    teamGeneration: 3, balanceVersion: 2 }, mode: "campaign" };
const checkpoint = (session, overrides = {}) => ({
  battleId: session.battleId, rulesetVersion: BATTLE_RULESET_VERSION,
  ownershipEpoch: session.ownershipEpoch, sequence: 1, fromTick: 0, toTick: 120,
  commands: [{ tick: 10, kind: "focus", group: 0, ordinal: 0 }], ...overrides,
});
const result = (session, overrides = {}) => ({ battleId: session.battleId,
  rulesetVersion: BATTLE_RULESET_VERSION, ownershipEpoch: session.ownershipEpoch,
  outcome: "clear", tick: 2400, ...overrides });
const code = expected => error => error instanceof BattleError && error.code === expected;

test("public battle gate stays closed regardless of IDs, seeds or client promises", () => {
  assert.equal(BATTLE_VERIFICATION.available, false);
  assert.equal(Object.isFrozen(BATTLE_VERIFICATION), true);
  assert.throws(assertBattleVerificationReady, code("BATTLE_VERIFICATION_UNAVAILABLE"));
  assert.equal(battleAvailability({ onlineEnabled: true, battlesEnabled: true, leaderboardEnabled: true },
    { battlesEnabled: true, leaderboardEnabled: true }).available, false, 'configuration cannot authorize this unsigned/unreleased math candidate');
});

test("session copies a server snapshot and binds identity, revision and version", async () => {
  const session = await createBattleSession(input);
  assert.equal(session.playerRevision, 7);
  assert.equal(session.rulesetVersion, BATTLE_RULESET_VERSION);
  assert.equal(session.expiresAt, context.now + BATTLE_LIMITS.leaseMilliseconds);
  assert.equal(session.snapshotHash.length, 64);
  assert.notEqual(session.snapshot, input.snapshot);
  assert.deepEqual(session.snapshot, input.snapshot);
  assert.equal(session.verificationStatus, "unsupported");
  assert.equal(session.checkpoint.tick, 0);
  const sorted = await createBattleSession({ ...input, snapshot: { ...input.snapshot,
    placedTowers: [{ level: 1, type: "normal", slotIndex: 0 }] } });
  assert.equal(sorted.snapshotHash, session.snapshotHash);
});

test("lifecycle rejects invalid identities, modes, non-JSON or oversized snapshots", async () => {
  await assert.rejects(createBattleSession({ ...input, playerId: "x" }), code("INVALID_BATTLE_CONTEXT"));
  await assert.rejects(createBattleSession({ ...input, mode: "give_rewards" }), code("INVALID_BATTLE_MODE"));
  await assert.rejects(createBattleSession({ ...input, snapshot: { wave: NaN } }), code("INVALID_BATTLE_PAYLOAD"));
  await assert.rejects(createBattleSession({ ...input, snapshot: { call: () => 1 } }), code("INVALID_BATTLE_PAYLOAD"));
  await assert.rejects(createBattleSession({ ...input, snapshot: { data: "x".repeat(131073) } }), code("BATTLE_SNAPSHOT_TOO_LARGE"));
  await assert.rejects(createBattleSession({ ...input, seed: "not-a-random-seed" }), code("INVALID_BATTLE_SEED"));
});

test("another player cannot read, append, recover, revoke or submit a result", async () => {
  const session = await createBattleSession(input);
  const intruder = { ...context, playerId: "player-00000002" };
  assert.throws(() => battleView(session, intruder), code("BATTLE_NOT_FOUND"));
  assert.throws(() => recoverBattleSession(session, intruder), code("BATTLE_NOT_FOUND"));
  assert.throws(() => revokeBattleSession(session, intruder), code("BATTLE_NOT_FOUND"));
  assert.throws(() => verifyBattleResult(session, result(session), intruder), code("BATTLE_NOT_FOUND"));
  await assert.rejects(appendCheckpoint(session, checkpoint(session), intruder), code("BATTLE_NOT_FOUND"));
});

test("checkpoint acknowledgement is bounded, duplicate-safe and never verified", async () => {
  const initial = await createBattleSession(input);
  const submission = checkpoint(initial);
  const first = await appendCheckpoint(initial, submission, context);
  assert.equal(initial.revision, 0, "pure transition must not change uncommitted input");
  assert.equal(first.verified, false);
  assert.equal(first.session.verificationStatus, "unsupported");
  assert.equal(first.session.checkpoint.sequence, 1);
  assert.equal(first.session.checkpoint.tick, 120);
  assert.equal(first.session.revision, 1);
  assert.equal(first.session.checkpoint.digest.length, 64);
  assert.equal("commands" in first.session.checkpoint, false, "no unbounded command log");
  const retry = await appendCheckpoint(first.session, submission, context);
  assert.equal(retry.duplicate, true);
  assert.equal(retry.session, first.session);
  assert.equal(retry.verified, false);
  await assert.rejects(appendCheckpoint(first.session,
    { ...submission, commands: [] }, context), code("BATTLE_CHECKPOINT_CONFLICT"));
  await assert.rejects(appendCheckpoint(first.session,
    checkpoint(initial, { sequence: 3, fromTick: 120, toTick: 240, commands: [] }), context), code("BATTLE_CHECKPOINT_CONFLICT"));
});

test("per-frame requests are unnecessary: one acknowledgement contains two seconds of commands", async () => {
  const initial = await createBattleSession(input);
  const first = await appendCheckpoint(initial, checkpoint(initial), context);
  const second = await appendCheckpoint(first.session, checkpoint(initial, {
    sequence: 2, fromTick: 120, toTick: 240,
    commands: [{ tick: 200, kind: "target", slot: 0, mode: "nearest", priority: "air" }],
  }), context);
  assert.equal(second.session.checkpoint.tick, 240);
  assert.equal(second.session.revision, 2);
  assert.equal(second.session.status, "active");
});

test("client rewards, kills, HP, skips and impossible command payloads are rejected", async () => {
  const session = await createBattleSession(input);
  const bad = [
    { rewards: { diamonds: 999 } }, { kills: 1 }, { hp: 9999 },
    { toTick: 121 }, { toTick: Infinity }, { toTick: 0 },
    { sequence: 1.1 }, { commands: Array(33).fill({ tick: 1, kind: "clear_focus" }) },
    { commands: [{ tick: 0, kind: "clear_focus" }] },
    { commands: [{ tick: 10, kind: "give_money" }] },
    { commands: [{ tick: 10, kind: "focus", group: -1, ordinal: 0 }] },
    { commands: [{ tick: 10, kind: "target", slot: 10, mode: "nearest", priority: "air" }] },
    { commands: [{ tick: 10, kind: "clear_focus", rewards: 1 }] },
    { commands: [{ tick: 11, kind: "clear_focus" }, { tick: 10, kind: "clear_focus" }] },
  ];
  for (const overrides of bad) {
    await assert.rejects(appendCheckpoint(session, checkpoint(session, overrides), context), BattleError);
  }
});

test("speed unlock comes from the private server snapshot", async () => {
  const locked = await createBattleSession(input);
  const commands = [{ tick: 1, kind: "speed", speed: 2 }];
  await assert.rejects(appendCheckpoint(locked, checkpoint(locked, { commands }), context), code("BATTLE_SPEED_NOT_UNLOCKED"));
  const unlocked = await createBattleSession({ ...input, snapshot: { ...input.snapshot, prestigeLevel: 1 } });
  const accepted = await appendCheckpoint(unlocked, checkpoint(unlocked, { commands }), context);
  assert.equal(accepted.verified, false);
});

test("switching devices invalidates the old ownership epoch and preserves account snapshot", async () => {
  const session = await createBattleSession(input);
  const otherDevice = { ...context, ownerSessionId: "session-device-02" };
  assert.equal(battleView(session, otherDevice).ownedByThisSession, false);
  await assert.rejects(appendCheckpoint(session, checkpoint(session), otherDevice), code("BATTLE_OTHER_DEVICE"));
  const recovered = recoverBattleSession(session, otherDevice);
  assert.equal(recovered.ownershipEpoch, 2);
  assert.equal(recovered.revision, 1);
  assert.deepEqual(recovered.snapshot, session.snapshot);
  assert.throws(() => revokeBattleSession(recovered, context), code("BATTLE_OTHER_DEVICE"));
  await assert.rejects(appendCheckpoint(recovered, checkpoint(session), context), code("BATTLE_OTHER_DEVICE"));
  await assert.rejects(appendCheckpoint(recovered, checkpoint(session), otherDevice), code("STALE_BATTLE_CHECKPOINT"));
  assert.equal(recoverBattleSession(recovered, otherDevice), recovered);
});

test("resume response reveals no private auth ID, loot seed, snapshot or checksum", async () => {
  const session = await createBattleSession(input);
  const view = battleView(session, context);
  for (const field of ["playerId", "ownerSessionId", "seed", "snapshot", "snapshotHash"]) assert.equal(field in view, false);
  assert.equal("digest" in view.checkpoint, false);
  assert.equal(view.verified, false);
});

test("abandon, revoked session and expired lease close without rewards or save reset", async () => {
  for (const reason of ["abandoned", "session_revoked", "expired"]) {
    const session = await createBattleSession(input);
    const ctx = reason === "expired" ? { ...context, now: session.expiresAt } : context;
    const revoked = revokeBattleSession(session, ctx, reason);
    assert.equal(revoked.status, reason);
    assert.equal(revoked.snapshot, session.snapshot);
    assert.equal("rewards" in revoked, false);
    assert.equal(revokeBattleSession(revoked, ctx, reason), revoked);
    await assert.rejects(appendCheckpoint(revoked, checkpoint(revoked), ctx), code("BATTLE_CLOSED"));
  }
  const session = await createBattleSession(input);
  const expired = { ...context, now: session.expiresAt };
  assert.equal(battleView(session, expired).status, "expired");
  await assert.rejects(appendCheckpoint(session, checkpoint(session), expired), code("BATTLE_EXPIRED"));
  assert.throws(() => revokeBattleSession(session, context, "expired"), code("BATTLE_NOT_EXPIRED"));
});

test("every result remains untrusted: clear, partial loss, disconnect, retreat and timed challenge", async () => {
  for (const mode of ["campaign", "practice", "challenge"]) {
    const session = await createBattleSession({ ...input, mode });
    for (const outcome of ["clear", "all_down", "retreated", "timeout"]) {
      assert.throws(() => verifyBattleResult(session, result(session, { outcome }), context), code("BATTLE_VERIFICATION_UNAVAILABLE"));
    }
    assert.throws(() => verifyBattleResult(session, result(session, { verified: true }), context), code("INVALID_BATTLE_PAYLOAD"));
    assert.throws(() => verifyBattleResult(session, result(session, { rewards: { money: 999 } }), context), code("INVALID_BATTLE_PAYLOAD"));
    assert.throws(() => verifyBattleResult(session, result(session, { rulesetVersion: "old" }), context), code("INVALID_BATTLE_RESULT"));
  }
});
