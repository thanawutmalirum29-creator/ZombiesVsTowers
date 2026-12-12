import { ApiError, requireValue } from './errors.js';
import { onlyKeys, sameString } from './security.js';
import { activeSessionSql, activeSessionArgs, dayOf } from './repository.js';
import { rewardOffer, REWARDED_OFFER_POLICY } from '../scr/shared/rewardedOfferCatalog.js';
import { validRewardBoost, REWARD_TIME_UNITS_PER_SECOND } from '../scr/shared/rewardedBattleEffects.js';

const proofs = new WeakMap(), testAuthorities = new WeakSet();
const TEST_ENVIRONMENTS = new Set(['development', 'staging']);
const EVENT_AGE_MS = 10 * 60 * 1000, CLAIM_LIFETIME_MS = 5 * 60 * 1000, BOOST_LIFETIME_MS = 24 * 60 * 60 * 1000;
const text = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{8,128}$/.test(value);
const key = value => typeof value === 'string' && /^[A-Za-z0-9_-]{16,96}$/.test(value);
const placements = new Set(['daily_reward_bonus', 'wave_reward_bonus', 'shop_free_reward']);

// No production provider implements this trust boundary yet. The browser's
// Google H5 adViewed callback is never handed to recordVerifiedReward().
// Test authority is constructed only by isolated server tests, not any HTTP
// route, environment variable, public configuration or browser callback.
export function createIsolatedRewardAuthority({ environment, verify }) {
  requireValue(TEST_ENVIRONMENTS.has(environment) && typeof verify === 'function', 'REWARD_PROVIDER_UNAVAILABLE', 'ยังไม่มีผู้ให้บริการยืนยันรางวัลออนไลน์', 503);
  const authority = Object.freeze({ environment, provider: 'isolated-test',
    async verifyEvent(input, now) {
      const event = await verify(input);
      requireValue(event?.verified === true && event.environment === environment &&
        text(event.claimId) && text(event.playerId) && text(event.providerEventId) && rewardOffer(event.offerId) &&
        Number.isSafeInteger(event.issuedAt) && event.issuedAt <= now && event.issuedAt >= now - EVENT_AGE_MS,
      'UNVERIFIED_AD_CALLBACK', 'ไม่พบหลักฐานยืนยันรางวัลจากผู้ให้บริการ', 403);
      const proof = Object.freeze({ environment, provider: 'isolated-test', claimId: event.claimId,
        playerId: event.playerId, providerEventId: event.providerEventId, offerId: event.offerId, issuedAt: event.issuedAt });
      proofs.set(proof, authority); return proof;
    },
  });
  testAuthorities.add(authority); return authority;
}

function requireTestAuthority(authority, config) {
  requireValue(testAuthorities.has(authority) && TEST_ENVIRONMENTS.has(config.environment) &&
    authority.environment === config.environment && config.adsMode === 'TEST',
  'AD_REWARDS_UNAVAILABLE', 'ยังไม่เปิดรางวัลโฆษณาออนไลน์', 503);
}

/** Prepared intent path. Current production always fails closed before DB work.
 * The eventual approved SSV adapter must replace the isolated-only authority. */
export async function createRewardIntent(body, { repository, auth, config, settings = {}, now, authority }) {
  onlyKeys(body, ['placementId', 'offerId', 'idempotencyKey']);
  requireTestAuthority(authority, config);
  const { placementId, offerId, idempotencyKey } = body;
  requireValue(placements.has(placementId) && rewardOffer(offerId) && key(idempotencyKey), 'INVALID_REWARD_OFFER', 'รางวัลที่เลือกไม่ถูกต้อง');
  const prior = await repository.first('SELECT * FROM advertisement_claims WHERE player_id=? AND idempotency_key=?', auth.player_id, idempotencyKey);
  if (prior) {
    const planned = JSON.parse(prior.reward_json);
    requireValue(prior.placement_id === placementId && planned.offerId === offerId, 'IDEMPOTENCY_CONFLICT', 'รหัสรายการใช้กับรางวัลอื่นแล้ว', 409);
    return { claimId: prior.id, offerId, expiresAt: prior.expires_at, replayed: true };
  }
  // One read on deliberate opt-in only. No polling or per-frame ledger reads.
  await repository.run("UPDATE rewarded_boosts SET status='expired',revision=revision+1,updated_at=? WHERE player_id=? AND status='ready' AND expires_at<=?", now, auth.player_id, now);
  const claimId = crypto.randomUUID(), day = dayOf(now), expiresAt = now + CLAIM_LIFETIME_MS;
  const reward = JSON.stringify({ type: 'verified_boost', schemaVersion: 1, offerId });
  const dailyLimit = Math.min(REWARDED_OFFER_POLICY.maximumViewsPerDay, Math.max(0, settings.adDailyLimit ?? 3));
  let result;
  try { result = await repository.run(`INSERT INTO advertisement_claims(id,player_id,placement_id,reward_json,day,ordinal,mode,status,idempotency_key,created_at,expires_at)
    SELECT ?,?,?,?,?,COALESCE(MAX(ordinal),0)+1,'TEST','pending',?,?,? FROM advertisement_claims WHERE player_id=? AND day=?
    HAVING COUNT(*)<? AND ${activeSessionSql}
      AND NOT EXISTS(SELECT 1 FROM battle_sessions WHERE player_id=? AND status='active')
      AND NOT EXISTS(SELECT 1 FROM rewarded_boosts WHERE player_id=? AND status IN ('ready','reserved'))
      AND NOT EXISTS(SELECT 1 FROM advertisement_claims WHERE player_id=? AND created_at>?)
      AND NOT EXISTS(SELECT 1 FROM advertisement_claims WHERE player_id=? AND status='pending' AND expires_at>?)`,
  claimId, auth.player_id, placementId, reward, day, idempotencyKey, now, expiresAt, auth.player_id, day, dailyLimit,
  ...activeSessionArgs(auth, now), auth.player_id, auth.player_id, auth.player_id,
  now - REWARDED_OFFER_POLICY.minimumIntervalSeconds * 1000, auth.player_id, now - EVENT_AGE_MS); }
  catch (error) {
    const raced = await repository.first('SELECT * FROM advertisement_claims WHERE player_id=? AND idempotency_key=?', auth.player_id, idempotencyKey);
    if (!raced) throw error;
    requireValue(raced.placement_id === placementId && JSON.parse(raced.reward_json).offerId === offerId,
      'IDEMPOTENCY_CONFLICT', 'รหัสรายการใช้กับรางวัลอื่นแล้ว', 409);
    return { claimId: raced.id, offerId, expiresAt: raced.expires_at, replayed: true };
  }
  if (!result.meta.changes) {
    const raced = await repository.first('SELECT * FROM advertisement_claims WHERE player_id=? AND idempotency_key=?', auth.player_id, idempotencyKey);
    if (raced) {
      requireValue(raced.placement_id === placementId && JSON.parse(raced.reward_json).offerId === offerId,
        'IDEMPOTENCY_CONFLICT', 'รหัสรายการใช้กับรางวัลอื่นแล้ว', 409);
      return { claimId: raced.id, offerId, expiresAt: raced.expires_at, replayed: true };
    }
  }
  requireValue(result.meta.changes === 1, 'REWARD_LIMIT', 'รางวัลเดิมยังใช้งานอยู่หรือยังไม่ถึงเวลารับครั้งถัดไป', 409);
  return { claimId, offerId, expiresAt, replayed: false };
}

/** Only an opaque server-created proof can reach this method. JSON cannot forge
 * it; repeating the provider event resolves the same grant, never a new one. */
export async function recordVerifiedReward(proof, { repository, config, now, authority }) {
  requireTestAuthority(authority, config);
  requireValue(proofs.get(proof) === authority && proof.environment === config.environment && proof.provider === authority.provider,
    'UNVERIFIED_AD_CALLBACK', 'ข้อมูลจากเบราว์เซอร์ไม่ใช่หลักฐานรับรางวัล', 403);
  const prior = await repository.first('SELECT * FROM rewarded_boosts WHERE provider=? AND provider_event_id=?', proof.provider, proof.providerEventId);
  if (prior) {
    requireValue(prior.player_id === proof.playerId && prior.claim_id === proof.claimId && prior.offer_id === proof.offerId,
      'REWARD_EVENT_CONFLICT', 'หลักฐานโฆษณาถูกใช้กับรายการอื่นแล้ว', 409);
    return { grant: publicRewardBoost(prior), replayed: true };
  }
  const claim = await repository.first('SELECT * FROM advertisement_claims WHERE id=? AND player_id=?', proof.claimId, proof.playerId);
  requireValue(claim && claim.status === 'pending' && claim.mode === 'TEST' && claim.created_at <= proof.issuedAt &&
    proof.issuedAt < claim.expires_at && now <= claim.expires_at + EVENT_AGE_MS &&
    JSON.parse(claim.reward_json).offerId === proof.offerId,
  'REWARD_CLAIM_EXPIRED', 'คำขอรับรางวัลหมดอายุหรือไม่ตรงกับหลักฐาน', 409);
  const offer = rewardOffer(proof.offerId), grantId = crypto.randomUUID();
  const insert = repository.statement(`INSERT INTO rewarded_boosts(id,player_id,claim_id,provider,provider_event_id,offer_id,status,remaining_units,remaining_waves,created_at,expires_at,updated_at)
    SELECT ?,?,?,?,?,?,'ready',?,?,?,?,? WHERE EXISTS(SELECT 1 FROM advertisement_claims WHERE id=? AND player_id=? AND status='pending')
      AND EXISTS(SELECT 1 FROM players WHERE id=? AND status='active')`,
  grantId, proof.playerId, proof.claimId, proof.provider, proof.providerEventId, proof.offerId,
  offer.activePlaySeconds * REWARD_TIME_UNITS_PER_SECOND, offer.waves, now, now + BOOST_LIFETIME_MS, now,
  proof.claimId, proof.playerId, proof.playerId);
  try {
    const results = await repository.batch([insert,
      repository.statement(`UPDATE advertisement_claims SET status='completed',provider_verification='server_verified_test',provider_event_id=?
        WHERE id=? AND player_id=? AND status='pending' AND EXISTS(SELECT 1 FROM rewarded_boosts WHERE id=?)`,
      proof.provider + ':' + proof.providerEventId, proof.claimId, proof.playerId, grantId)]);
    requireValue(results[0].meta.changes === 1 && results[1].meta.changes === 1, 'REWARD_CLAIM_EXPIRED', 'บัญชีหรือคำขอรับรางวัลเปลี่ยนแล้ว', 409);
  } catch (error) {
    const raced = await repository.first('SELECT * FROM rewarded_boosts WHERE provider=? AND provider_event_id=?', proof.provider, proof.providerEventId);
    if (raced && raced.player_id === proof.playerId && raced.claim_id === proof.claimId && raced.offer_id === proof.offerId)
      return { grant: publicRewardBoost(raced), replayed: true };
    throw error;
  }
  return { grant: publicRewardBoost(await repository.first('SELECT * FROM rewarded_boosts WHERE id=?', grantId)), replayed: false };
}

export function publicRewardBoost(row) {
  if (!row) return null;
  return { grantId: row.id, offerId: row.offer_id, status: row.status, remainingUnits: row.remaining_units,
    remainingWaves: row.remaining_waves, unitsPerSecond: REWARD_TIME_UNITS_PER_SECOND, expiresAt: row.expires_at };
}

export async function rewardedBoostAccount({ repository, auth, now }) {
  const row = await repository.first("SELECT * FROM rewarded_boosts WHERE player_id=? AND status IN ('ready','reserved')", auth.player_id);
  const grant = row?.status === 'ready' && row.expires_at <= now ? null : publicRewardBoost(row);
  return { serverTime: now, grant, providerReady: false, productionRewardsEnabled: false };
}

/** Read only on an explicitly requested farming start. The battle transaction
 * must include rewardBattleEligibility() before applying its returned snapshot. */
export async function prepareRewardBoost(repository, playerId, mode, now) {
  if (mode !== 'practice') return null;
  const row = await repository.first("SELECT * FROM rewarded_boosts WHERE player_id=? AND status='ready' AND expires_at>?", playerId, now);
  if (!row) return null;
  const boost = { schemaVersion: 1, grantId: row.id, grantRevision: row.revision, offerId: row.offer_id,
    remainingUnits: row.remaining_units, remainingWaves: row.remaining_waves };
  requireValue(validRewardBoost(boost), 'REWARD_STATE_INVALID', 'ข้อมูลสิทธิ์เสริมไม่ถูกต้อง', 503);
  return boost;
}

export function rewardBattleEligibility({ session, previous, playerId, now }) {
  const boost = session.snapshot?.rewardBoost;
  if (boost == null) return { sql: '1', args: [] };
  requireValue(session.mode === 'practice' && validRewardBoost(boost), 'REWARD_SCOPE_REJECTED', 'สิทธิ์เสริมใช้ได้เฉพาะโหมดฟาร์ม', 409);
  requireValue(previous ? sameString(JSON.stringify(previous.snapshot?.rewardBoost), JSON.stringify(boost)) : true,
    'REWARD_STATE_INVALID', 'สิทธิ์เสริมของรอบนี้เปลี่ยนไม่ได้', 409);
  return previous ? {
    sql: "EXISTS(SELECT 1 FROM rewarded_boosts WHERE id=? AND player_id=? AND status='reserved' AND battle_id=? AND revision=?)",
    args: [boost.grantId, playerId, session.battleId, boost.grantRevision + 1],
  } : {
    sql: "EXISTS(SELECT 1 FROM rewarded_boosts WHERE id=? AND player_id=? AND status='ready' AND battle_id IS NULL AND revision=? AND expires_at>? AND remaining_units=? AND remaining_waves=?)",
    args: [boost.grantId, playerId, boost.grantRevision, now, boost.remainingUnits, boost.remainingWaves],
  };
}

/** Add these statements to the SAME D1 batch as the existing battle receipt,
 * account CAS and checkpoint. Never call as a separate pre/post transaction. */
export function rewardBattleStatements(repository, { session, previous, playerId, now, transactionId }) {
  const boost = session.snapshot?.rewardBoost;
  if (boost == null) return [];
  const eligibility = rewardBattleEligibility({ session, previous, playerId, now });
  const committed = 'EXISTS(SELECT 1 FROM transactions WHERE id=? AND player_id=?)';
  if (!previous) return [repository.statement(`UPDATE rewarded_boosts SET status='reserved',battle_id=?,revision=revision+1,updated_at=?
    WHERE id=? AND ${committed} AND ${eligibility.sql}`,
  session.battleId, now, boost.grantId, transactionId, playerId, ...eligibility.args)];
  if (session.status === 'active') return [];
  const remaining = boost.offerId === 'speed_x3_5m' ? session.summary?.rewardBoostRemainingUnits : 0;
  requireValue(Number.isSafeInteger(remaining) && remaining >= 0 && remaining <= boost.remainingUnits,
    'REWARD_STATE_INVALID', 'เวลาสิทธิ์เสริมไม่ตรงกับผลการต่อสู้', 503);
  return [repository.statement(`UPDATE rewarded_boosts SET status=CASE WHEN ?>0 AND expires_at>? THEN 'ready' ELSE 'consumed' END,
    remaining_units=?,remaining_waves=0,battle_id=NULL,revision=revision+1,updated_at=? WHERE id=? AND ${committed} AND ${eligibility.sql}`,
  remaining, now, remaining, now, boost.grantId, transactionId, playerId, ...eligibility.args)];
}
