import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattleKernel } from '../scr/shared/battleKernel.generated.js';
import { prepareVerifiedBattle, advanceVerifiedBattle } from '../server/battle.js';
import { createGameService } from '../scr/systems/gameService.js';
import { waveRoster } from '../scr/systems/waveGenerator.js';
import { createReplayInput, compactPrepared, expandProposal } from '../server/playerReplay.js';
import { SYNTHETIC_OWNER } from '../server/playerReplayProtocol.js';

const now = 1800000000000;
const context = { playerId: 'reward-kernel-player', ownerSessionId: 'reward-kernel-owner', playerRevision: 0, now };
const boost = (offerId = 'speed_x3_5m', remainingUnits = 108000) => ({
  schemaVersion: 1, grantId: 'reward-grant-kernel', grantRevision: 0, offerId,
  remainingUnits: offerId === 'speed_x3_5m' ? remainingUnits : 0,
  remainingWaves: offerId === 'speed_x3_5m' ? 0 : 1,
});
const setup = (rewardBoost, prestigeLevel = 0) => ({ mode: 'practice', wave: 1, prestigeLevel,
  team: [{ id: 'reward-test-tower', type: 'normal', slotIndex: 0, level: 1,
    condition: { health: .4, cooldown: 0, respawnProgress: 1 } }],
  enemies: waveRoster(1).map(enemy => ({ ...enemy, count: 1, hp: 1e12, damage: 0, speed: 0 })),
  challengeSession: null, ...(rewardBoost ? { rewardBoost } : {}),
});
const checkpoint = (session, commands = [], ticks = 120) => ({ battleId: session.battleId,
  rulesetVersion: session.rulesetVersion, ownershipEpoch: session.ownershipEpoch,
  sequence: session.checkpoint.sequence + 1, fromTick: session.checkpoint.tick,
  toTick: session.checkpoint.tick + ticks, commands });
async function account() {
  const game = createGameService({ playerId: context.playerId, authoritative: true });
  await game.api.getState(); await game.api.placeTower('normal', 0);
  const state = game.exportState(); state.campaign.best_wave = state.campaign.wave = 2;
  return state;
}

test('rewarded 3x runs exactly 300 active seconds and expires to the earned ordinary speed', async () => {
  for (const prestige of [0, 1]) {
    const kernel = await createBattleKernel(123); kernel.start(setup(boost(), prestige));
    kernel.step(120, [{ tick: 1, kind: 'speed', speed: 3 }]);
    for (let chunk = 1; chunk < 450; chunk++) kernel.step(120);
    assert.equal(kernel.summary().tick, 54000);
    assert.equal(kernel.summary().elapsedUnits, 108000);
    assert.equal(kernel.summary().elapsedSeconds, 300);
    assert.equal(kernel.summary().rewardBoostRemainingUnits, 0);
    assert.equal(kernel.summary().speed, prestige ? 2 : 1);
    assert.throws(() => kernel.step(1, [{ tick: 54001, kind: 'speed', speed: 3 }]),
      error => error.code === 'BATTLE_SPEED_NOT_UNLOCKED');
    kernel.step(1);
    assert.equal(kernel.summary().elapsedUnits, 108000 + (prestige ? 3 : 6));
  }
});

test('3x timer, commands, expiry and full graph are identical across chunk sizes and JSON reconnects', async () => {
  const spec = setup(boost('speed_x3_5m', 481), 1);
  const a = await createBattleKernel(27); let b = await createBattleKernel(27);
  a.start(spec); b.start(spec);
  const commands = [{ tick: 1, kind: 'speed', speed: 3 }, { tick: 40, kind: 'speed', speed: 1 },
    { tick: 60, kind: 'speed', speed: 3 }];
  for (let group = 0; group < 4; group++) {
    const from = a.summary().tick;
    a.step(120, commands.filter(command => command.tick > from && command.tick <= from + 120));
    for (let quarter = 0; quarter < 4; quarter++) {
      const start = b.summary().tick;
      b.step(30, commands.filter(command => command.tick > start && command.tick <= start + 30));
      const saved = JSON.parse(JSON.stringify(b.snapshot()));
      const resumed = await createBattleKernel(27); resumed.start(spec); resumed.restore(saved); b = resumed;
    }
    assert.deepEqual(a.summary(), b.summary()); assert.deepEqual(a.snapshot(), b.snapshot());
  }
  assert.equal(a.summary().rewardBoostRemainingUnits, 0);
  assert.equal(a.summary().speed, 2);
});

test('battle buffs change only constructed practice towers and preserve damaged health ratios', async () => {
  const plain = await createBattleKernel(7); plain.start(setup());
  const original = { hp: plain.view().towers[0].hp, maxHp: plain.view().towers[0].maxHp,
    damage: plain.view().towers[0].damage };
  for (const offerId of ['attack_10_1wave', 'shield_10_1wave']) {
    const spec = setup(boost(offerId)), unchanged = structuredClone(spec);
    const kernel = await createBattleKernel(7); kernel.start(spec);
    const tower = kernel.view().towers[0];
    assert.equal(tower.damage, original.damage * (offerId === 'attack_10_1wave' ? 1.1 : 1));
    assert.equal(tower.maxHp, original.maxHp * (offerId === 'shield_10_1wave' ? 1.1 : 1));
    assert.equal(tower.hp, original.hp * (offerId === 'shield_10_1wave' ? 1.1 : 1));
    assert.ok(Math.abs(tower.hp / tower.maxHp - .4) < Number.EPSILON);
    assert.deepEqual(spec, unchanged, 'server setup and saved inventory are not overwritten');
    assert.throws(() => kernel.start({ ...spec, mode: 'campaign' }));
    assert.throws(() => kernel.start({ ...spec, mode: 'challenge' }));
    const restored = await createBattleKernel(7); restored.start(spec); restored.restore(JSON.parse(JSON.stringify(kernel.snapshot())));
    assert.deepEqual(restored.snapshot(), kernel.snapshot(), 'resume never reapplies a multiplier');
  }
});

test('server-authorized farm boost permits 3x, while browser fields, ordinary battles and expired commands fail', async () => {
  const original = await account(), grant = boost();
  const prepared = await prepareVerifiedBattle({ ...context, account: original,
    options: { practice: true, practiceStage: 1 }, rewardBoost: grant, randomWords: [91] });
  assert.equal(prepared.session.mode, 'practice');
  assert.deepEqual(prepared.session.snapshot.rewardBoost, grant);
  assert.deepEqual(prepared.nextState.campaign.placed_towers, original.campaign.placed_towers);
  const updated = await advanceVerifiedBattle(prepared.session,
    checkpoint(prepared.session, [{ tick: 1, kind: 'speed', speed: 3 }], 600),
    { ...context, account: prepared.nextState, now: now + 4000 });
  assert.equal(updated.session.summary.tick, 600);
  assert.equal(updated.session.summary.elapsedUnits, 1200);
  assert.equal(updated.session.summary.rewardBoostRemainingUnits, 106800);
  assert.equal(updated.nextState.campaign.wave, 2, 'practice cannot advance campaign ranking');
  assert.equal(updated.nextState.campaign.best_wave, 2);
  await assert.rejects(prepareVerifiedBattle({ ...context, account: original, rewardBoost: grant }),
    error => error.code === 'INVALID_BATTLE_OPTIONS');
  await assert.rejects(prepareVerifiedBattle({ ...context, account: original,
    options: { practice: true, rewardBoost: grant } }), error => error.code === 'INVALID_BATTLE_PAYLOAD');
  const ordinary = await prepareVerifiedBattle({ ...context, account: original });
  await assert.rejects(advanceVerifiedBattle(ordinary.session,
    checkpoint(ordinary.session, [{ tick: 1, kind: 'speed', speed: 3 }]),
    { ...context, account: ordinary.nextState, now: now + 2000 }), error => error.code === 'BATTLE_SPEED_NOT_UNLOCKED');
  const short = await prepareVerifiedBattle({ ...context, account: original,
    options: { practice: true, practiceStage: 1 }, rewardBoost: boost('speed_x3_5m', 2) });
  const expired = await advanceVerifiedBattle(short.session,
    checkpoint(short.session, [{ tick: 1, kind: 'speed', speed: 3 }], 1),
    { ...context, account: short.nextState, now: now + 100 });
  await assert.rejects(advanceVerifiedBattle(expired.session,
    checkpoint(expired.session, [{ tick: 2, kind: 'speed', speed: 3 }], 1),
    { ...context, account: expired.nextState, now: now + 1000 }), error => error.code === 'BATTLE_SPEED_NOT_UNLOCKED');
});

test('private replay proposal cannot substitute a grant or increase the authenticated boost clock', async () => {
  const original = await account(), grant = boost();
  const document = await createReplayInput('start', { options: { practice: true, practiceStage: 1 } },
    { revision: 0, state: original }, null, { player_id: context.playerId, tokenHash: context.ownerSessionId },
    now, 'x'.repeat(43), grant);
  const prepared = await prepareVerifiedBattle({ ...context, battleId: document.input.battleId, account: original,
    ownerSessionId: SYNTHETIC_OWNER, options: document.input.options, rewardBoost: document.input.rewardBoost });
  const proposal = compactPrepared(prepared, document.input);
  await expandProposal(proposal, document.input);
  const substituted = structuredClone(proposal);
  substituted.session.snapshot.rewardBoost.grantId = 'different-server-grant';
  await assert.rejects(expandProposal(substituted, document.input));
  const inflated = structuredClone(proposal);
  inflated.session.summary.rewardBoostRemainingUnits++;
  inflated.session.kernel.graph.nodes[inflated.session.kernel.graph.root.ref].values.rewardBoostRemainingUnits++;
  await assert.rejects(expandProposal(inflated, document.input));
  await assert.rejects(createReplayInput('start', { options: {} }, { revision: 0, state: original }, null,
    { player_id: context.playerId, tokenHash: context.ownerSessionId }, now, 'x'.repeat(43), grant));
});
