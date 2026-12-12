import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOnlineEnv } from './helpers/online-env.mjs';
import { Repository } from '../server/repository.js';
import { createIsolatedRewardAuthority, createRewardIntent, recordVerifiedReward, prepareRewardBoost,
  rewardBattleEligibility, rewardBattleStatements, rewardedBoostAccount } from '../server/rewardedBoosts.js';
import { rewardBattleEffects, applyRewardTowerStats, advanceRewardClock, rewardSpeedLimit, REWARD_BATTLE_RULES } from '../scr/shared/rewardedBattleEffects.js';
import { REWARDED_OFFERS } from '../scr/shared/rewardedOfferCatalog.js';
import { createGameService } from '../scr/systems/gameService.js';
import { executeBattleAction } from '../server/battleRoutes.js';
import { BattleRepository } from '../server/battleRepository.js';

const config = { environment: 'staging', adsMode: 'TEST' };
const authority = createIsolatedRewardAuthority({ environment: 'staging', verify: async event => event });
async function setup(t) {
  const env = await createOnlineEnv(); t.after(() => env.close());
  const seeded = await env.seedAccount();
  const repository = new Repository(env.db), auth = { player_id: seeded.id, tokenHash: seeded.tokenHash };
  return { env, repository, auth, config, authority, now: env.now };
}
const body = offerId => ({ placementId: 'wave_reward_bonus', offerId, idempotencyKey: crypto.randomUUID() });
async function grant(context, offerId = 'speed_x3_5m') {
  const intent = await createRewardIntent(body(offerId), context);
  const proof = await authority.verifyEvent({ verified: true, environment: 'staging', claimId: intent.claimId,
    playerId: context.auth.player_id, providerEventId: crypto.randomUUID(), offerId, issuedAt: context.now }, context.now);
  return { ...await recordVerifiedReward(proof, context), proof, intent };
}
async function farmingAccount(ctx) {
  const current = await ctx.repository.state(ctx.auth.player_id);
  const game = createGameService({ initialState: current.state, playerId: ctx.auth.player_id, authoritative: true });
  for (let i = 0; i < 3; i++) await game.api.placeTower('normal', i);
  const state = game.exportState();
  state.campaign.best_wave = state.campaign.wave = state.campaign.run_best_wave = 2;
  await ctx.repository.run('UPDATE player_state SET state_json=? WHERE player_id=?', JSON.stringify(state), ctx.auth.player_id);
  return state;
}
const startBody = () => ({ options: { practice: true, practiceStage: 1 }, expectedRevision: 0, idempotencyKey: crypto.randomUUID() });
const checkpoint = (battle, commands = []) => ({ battleId: battle.battleId, rulesetVersion: battle.rulesetVersion,
  ownershipEpoch: battle.ownershipEpoch, sequence: battle.checkpoint.sequence + 1,
  fromTick: battle.checkpoint.tick, toTick: battle.checkpoint.tick + 120, commands });

test('player-visible benefit terms agree with the exact combat rules', () => {
  assert.deepEqual(Object.keys(REWARD_BATTLE_RULES).sort(), REWARDED_OFFERS.map(offer => offer.id).sort());
  for (const offer of REWARDED_OFFERS) for (const field of ['effect', 'multiplier', 'activePlaySeconds', 'waves'])
    assert.equal(offer[field], REWARD_BATTLE_RULES[offer.id][field]);
});

test('production and forged client callbacks cannot create a reward intent or verified grant', async () => {
  assert.throws(() => createIsolatedRewardAuthority({ environment: 'production', verify: async x => x }), { code: 'REWARD_PROVIDER_UNAVAILABLE' });
  let queries = 0;
  const repository = { first() { queries++; throw Error('no database work permitted'); } };
  await assert.rejects(createRewardIntent(body('speed_x3_5m'), { repository, config: { environment: 'production', adsMode: 'LIVE' }, authority }), { code: 'AD_REWARDS_UNAVAILABLE' });
  await assert.rejects(recordVerifiedReward({ verified: true, providerVerified: true }, { repository, config, authority }), { code: 'UNVERIFIED_AD_CALLBACK' });
  await assert.rejects(recordVerifiedReward({ verified: true }, { repository, config: { environment: 'production', adsMode: 'TEST' }, authority }), { code: 'AD_REWARDS_UNAVAILABLE' });
  assert.equal(queries, 0);
});

test('duplicate and concurrent verified provider events grant exactly once without changing a wallet', async t => {
  const ctx = await setup(t);
  const before = await ctx.repository.state(ctx.auth.player_id);
  const request = body('speed_x3_5m');
  const intents = await Promise.all([createRewardIntent(request, ctx), createRewardIntent(request, ctx)]);
  assert.equal(intents[0].claimId, intents[1].claimId);
  const proof = await authority.verifyEvent({ verified: true, environment: 'staging', claimId: intents[0].claimId,
    playerId: ctx.auth.player_id, providerEventId: crypto.randomUUID(), offerId: request.offerId, issuedAt: ctx.now }, ctx.now);
  const receipts = await Promise.all([recordVerifiedReward(proof, ctx), recordVerifiedReward(proof, ctx)]);
  assert.equal(receipts[0].grant.grantId, receipts[1].grant.grantId);
  assert.equal((await ctx.repository.first('SELECT COUNT(*) AS n FROM rewarded_boosts')).n, 1);
  assert.equal(receipts[0].grant.remainingUnits, 108000);
  assert.deepEqual(await ctx.repository.state(ctx.auth.player_id), before);
  await assert.rejects(createRewardIntent(body('attack_10_1wave'), { ...ctx, now: ctx.now + 601000 }), { code: 'REWARD_LIMIT' });
  await assert.rejects(createRewardIntent({ ...request, offerId: 'attack_10_1wave' }, ctx), { code: 'IDEMPOTENCY_CONFLICT' });
});

test('expired, mismatched, recycled and cross-environment events cannot grant a boost', async t => {
  const ctx = await setup(t);
  const intent = await createRewardIntent(body('shield_10_1wave'), ctx);
  const event = { verified: true, environment: 'staging', claimId: intent.claimId, playerId: ctx.auth.player_id,
    providerEventId: crypto.randomUUID(), offerId: 'shield_10_1wave', issuedAt: ctx.now };
  await assert.rejects(authority.verifyEvent({ ...event, environment: 'production' }, ctx.now), { code: 'UNVERIFIED_AD_CALLBACK' });
  const mismatch = await authority.verifyEvent({ ...event, offerId: 'speed_x3_5m' }, ctx.now);
  await assert.rejects(recordVerifiedReward(mismatch, ctx), { code: 'REWARD_CLAIM_EXPIRED' });
  const proof = await authority.verifyEvent(event, ctx.now);
  await assert.rejects(recordVerifiedReward(proof, { ...ctx, now: ctx.now + 901000 }), { code: 'REWARD_CLAIM_EXPIRED' });
  const valid = await recordVerifiedReward(proof, ctx);
  const other = await ctx.env.seedAccount();
  const otherProof = await authority.verifyEvent({ ...event, playerId: other.id }, ctx.now);
  await assert.rejects(recordVerifiedReward(otherProof, ctx), { code: 'REWARD_EVENT_CONFLICT' });
  assert.equal(valid.grant.remainingWaves, 1);
});

test('server-only farming snapshots reject ranked modes and never modify inventory objects', async t => {
  const ctx = await setup(t); await grant(ctx, 'attack_10_1wave');
  assert.equal(await prepareRewardBoost(ctx.repository, ctx.auth.player_id, 'campaign', ctx.now), null);
  assert.equal(await prepareRewardBoost(ctx.repository, ctx.auth.player_id, 'challenge', ctx.now), null);
  const boost = await prepareRewardBoost(ctx.repository, ctx.auth.player_id, 'practice', ctx.now);
  assert.throws(() => rewardBattleEffects(boost, 'challenge'));
  const persistedTower = { damage: 100, maxHp: 200, hp: 100, level: 3 }, battleTower = { ...persistedTower };
  applyRewardTowerStats(battleTower, rewardBattleEffects(boost, 'practice'));
  assert.equal(battleTower.damage, 110.00000000000001);
  assert.deepEqual(persistedTower, { damage: 100, maxHp: 200, hp: 100, level: 3 });
  assert.equal(battleTower.hp, 100);
  assert.equal(battleTower.level, 3);
});

test('reservation and terminal consumption participate in the same battle receipt transaction', async t => {
  const ctx = await setup(t), created = await grant(ctx);
  const boost = await prepareRewardBoost(ctx.repository, ctx.auth.player_id, 'practice', ctx.now);
  const session = { battleId: crypto.randomUUID(), mode: 'practice', status: 'active', snapshot: { rewardBoost: boost }, summary: { rewardBoostRemainingUnits: 108000 } };
  const context = { session, previous: null, playerId: ctx.auth.player_id, now: ctx.now, transactionId: crypto.randomUUID() };
  // No receipt means no reservation, even if a caller accidentally executes a
  // statement outside the batch; the ordinary battle path also gates its CAS.
  await ctx.repository.batch(rewardBattleStatements(ctx.repository, context));
  assert.equal((await rewardedBoostAccount(ctx)).grant.status, 'ready');
  const eligibility = rewardBattleEligibility(context);
  assert.equal((await ctx.repository.first(`SELECT 1 AS allowed WHERE ${eligibility.sql}`, ...eligibility.args)).allowed, 1);
  const receipt = (id, revision) => ctx.repository.statement(`INSERT INTO transactions(id,player_id,idempotency_key,intent_hash,command,base_revision,result_revision,result_json,created_at)
    VALUES (?,?,?,'isolated-proof','battle:start',?,?, '{}',?)`, id, ctx.auth.player_id, crypto.randomUUID(), revision - 1, revision, ctx.now);
  await ctx.repository.batch([receipt(context.transactionId, 1), ...rewardBattleStatements(ctx.repository, context)]);
  assert.equal((await rewardedBoostAccount(ctx)).grant.status, 'reserved');
  assert.equal(await ctx.repository.first(`SELECT 1 AS allowed WHERE ${eligibility.sql}`, ...eligibility.args), null);
  assert.equal(await prepareRewardBoost(ctx.repository, ctx.auth.player_id, 'practice', ctx.now), null);
  const completed = { ...session, status: 'completed', summary: { rewardBoostRemainingUnits: 100800 } };
  const end = { ...context, session: completed, previous: session, transactionId: crypto.randomUUID(), now: ctx.now + 20000 };
  await ctx.repository.batch([receipt(end.transactionId, 2), ...rewardBattleStatements(ctx.repository, end)]);
  const next = await prepareRewardBoost(ctx.repository, ctx.auth.player_id, 'practice', end.now);
  assert.equal(next.grantId, created.grant.grantId);
  assert.equal(next.remainingUnits, 100800);
  assert.equal(next.grantRevision, 2);
  // Retrying the old terminal write cannot credit the consumed time again.
  await ctx.repository.batch(rewardBattleStatements(ctx.repository, end));
  assert.equal((await prepareRewardBoost(ctx.repository, ctx.auth.player_id, 'practice', end.now)).remainingUnits, 100800);
});

test('speed timer runs on bounded active-play units and expires to the ordinary unlock', () => {
  const boost = { schemaVersion: 1, grantId: crypto.randomUUID(), grantRevision: 0, offerId: 'speed_x3_5m', remainingUnits: 108000, remainingWaves: 0 };
  assert.equal(rewardSpeedLimit(boost, 108000, 1), 3);
  let remaining = 108000;
  for (let second = 0; second < 300; second++) remaining = advanceRewardClock(remaining, 360);
  assert.equal(remaining, 0);
  assert.equal(rewardSpeedLimit(boost, remaining, 1), 1);
  assert.equal(rewardSpeedLimit(boost, remaining, 2), 2);
  assert.equal(advanceRewardClock(1, 6), 0);
  assert.throws(() => advanceRewardClock(108000, 3601));
});

test('account deletion removes grants and a late provider event cannot resurrect the player', async t => {
  const ctx = await setup(t), created = await grant(ctx, 'shield_10_1wave');
  await ctx.repository.deleteAccount(ctx.auth, ctx.now);
  assert.equal((await ctx.repository.first('SELECT COUNT(*) AS n FROM rewarded_boosts')).n, 0);
  await assert.rejects(recordVerifiedReward(created.proof, ctx), { code: 'REWARD_CLAIM_EXPIRED' });
  assert.equal((await ctx.repository.first('SELECT COUNT(*) AS n FROM players')).n, 0);
});

test('a verified x3 grant runs in the actual farming replay and returns only its unused active time on abandon', async t => {
  const ctx = await setup(t); const before = await farmingAccount(ctx); await grant(ctx);
  const start = startBody(), active = new BattleRepository(ctx.repository);
  const started = await executeBattleAction('start', start, { ...ctx, rankingsAllowed: true });
  assert.equal(started.battle.mode, 'practice');
  assert.equal(started.battle.setup.rewardBoost.offerId, 'speed_x3_5m');
  assert.equal((await rewardedBoostAccount(ctx)).grant.status, 'reserved');
  const battle = await active.active(ctx.auth.player_id);
  const body = { expectedRevision: started.revision, idempotencyKey: crypto.randomUUID(),
    checkpoint: checkpoint(battle, [{ tick: 1, kind: 'speed', speed: 3 }]) };
  const progressed = await executeBattleAction('checkpoint', body, { ...ctx, now: ctx.now + 1000, rankingsAllowed: true });
  assert.equal(progressed.battle.summary.speed, 3);
  assert.equal(progressed.battle.summary.elapsedUnits, 240);
  assert.equal(progressed.battle.summary.rewardBoostRemainingUnits, 107760);
  assert.equal((await rewardedBoostAccount(ctx)).grant.remainingUnits, 108000, 'no extra ledger write per checkpoint');
  const abandoned = await executeBattleAction('abandon', { battleId: battle.battleId, expectedRevision: progressed.revision,
    idempotencyKey: crypto.randomUUID() }, { ...ctx, now: ctx.now + 1500, rankingsAllowed: true });
  assert.equal((await rewardedBoostAccount(ctx)).grant.remainingUnits, 107760);
  assert.equal((await rewardedBoostAccount(ctx)).grant.status, 'ready');
  assert.equal((await ctx.repository.state(ctx.auth.player_id)).state.campaign.best_wave, before.campaign.best_wave);
  assert.equal((await active.rankings('campaign', ctx.auth.player_id)).leaderboard.length, 0);
  const resumedGrant = await prepareRewardBoost(ctx.repository, ctx.auth.player_id, 'practice', ctx.now + 1500);
  assert.equal(resumedGrant.remainingUnits, 107760);
});

test('one-wave benefits roll back with a failed battle transaction and are consumed once on retreat', async t => {
  const ctx = await setup(t); await farmingAccount(ctx); const created = await grant(ctx, 'attack_10_1wave');
  const before = await ctx.repository.state(ctx.auth.player_id), start = startBody();
  const broken = new Repository({ prepare: (...args) => ctx.env.db.prepare(...args),
    batch: statements => ctx.env.db.batch([...statements, ctx.env.db.prepare('INSERT INTO absent_reward_atomic_table(id) VALUES (1)')]) });
  await assert.rejects(executeBattleAction('start', start, { ...ctx, repository: broken }));
  assert.equal((await rewardedBoostAccount(ctx)).grant.status, 'ready');
  assert.deepEqual(await ctx.repository.state(ctx.auth.player_id), before);
  assert.equal(await ctx.repository.receipt(ctx.auth.player_id, start.idempotencyKey), null);
  const good = await executeBattleAction('start', start, ctx);
  assert.equal(good.battle.setup.rewardBoost.grantId, created.grant.grantId);
  const retreat = { battleId: good.battle.battleId, expectedRevision: good.revision, idempotencyKey: crypto.randomUUID() };
  await executeBattleAction('abandon', retreat, ctx);
  const retry = await executeBattleAction('abandon', retreat, ctx);
  assert.equal(retry.replayed, true);
  assert.equal((await ctx.repository.first('SELECT status FROM rewarded_boosts WHERE id=?', created.grant.grantId)).status, 'consumed');
  assert.equal(await prepareRewardBoost(ctx.repository, ctx.auth.player_id, 'practice', ctx.now), null);
  assert.deepEqual((await ctx.repository.state(ctx.auth.player_id)).state.campaign.placed_towers, before.state.campaign.placed_towers);
});

test('a client cannot smuggle an earned or invented boost into a campaign or challenge start', async t => {
  const ctx = await setup(t); await farmingAccount(ctx); await grant(ctx, 'shield_10_1wave');
  const attempted = startBody(); attempted.options.rewardBoost = { offerId: 'shield_10_1wave', remainingWaves: 999 };
  await assert.rejects(executeBattleAction('start', attempted, ctx), { code: 'INVALID_BATTLE_PAYLOAD' });
  assert.equal((await rewardedBoostAccount(ctx)).grant.status, 'ready');
  const ordinary = await executeBattleAction('start', { ...startBody(), options: {} }, ctx);
  assert.equal(ordinary.battle.mode, 'campaign');
  assert.equal(ordinary.battle.setup.rewardBoost, undefined);
  assert.equal((await rewardedBoostAccount(ctx)).grant.status, 'ready');
});
