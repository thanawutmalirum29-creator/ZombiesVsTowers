import { ApiError, requireValue } from './errors.js';
import { onlyKeys } from './security.js';
import { dayOf, activeSessionSql, activeSessionArgs } from './repository.js';
import { publicRewardedOffers } from '../scr/shared/rewardedOfferCatalog.js';
import { H5_PLACEMENTS } from '../scr/shared/adControlPolicy.js';
import { adPolicy } from './adPolicy.js';

export const PLACEMENTS = Object.freeze(Object.keys(H5_PLACEMENTS));
export function advertisementConfig(config, settings = {}) {
  const policy = adPolicy(config, settings);
  return { mode: policy.mode, environment: config.environment, provider: config.adsProvider,
    publisherId: policy.mode === 'OFF' ? '' : policy.publisherId, approved: policy.readiness.h5.configurationReady,
    privacyReady: policy.privacyReady, consent: policy.consent, approvedOrigins: policy.readiness.website.approvedOrigins,
    minimumIntervalSeconds: policy.minimumIntervalSeconds, dailyLimit: policy.dailyLimit,
    configurationReady: policy.configurationReady, reason: policy.reason,
    masterEnabled: policy.masterEnabled, emergencyDisabled: policy.emergencyDisabled,
    effectiveFormats: policy.effectiveFormats, readiness: policy.readiness, display: policy.display,
    placements: policy.placements, configurationVersion: 1,
    rewardVerificationAvailable: false, rewardedEconomyEnabled: false,
    rewardedOffers: publicRewardedOffers() };
}
export async function createAdClaim(body, { config, settings, repository, auth, now }) {
  onlyKeys(body, ['placementId', 'idempotencyKey']);
  const { placementId, idempotencyKey } = body;
  requireValue(typeof placementId === 'string' && Object.hasOwn(H5_PLACEMENTS, placementId) && H5_PLACEMENTS[placementId].type === 'reward',
    'INVALID_PLACEMENT', 'ตำแหน่งโฆษณาไม่ถูกต้อง');
  requireValue(typeof idempotencyKey === 'string' && /^[A-Za-z0-9_-]{16,96}$/.test(idempotencyKey), 'IDEMPOTENCY_REQUIRED', 'รหัสรายการไม่ถูกต้อง');
  const ads = advertisementConfig(config, settings);
  const prior = await repository.first('SELECT * FROM advertisement_claims WHERE player_id=? AND idempotency_key=?', auth.player_id, idempotencyKey);
  if (prior) {
    requireValue(prior.placement_id === placementId, 'IDEMPOTENCY_CONFLICT', 'รหัสรายการถูกใช้กับตำแหน่งอื่นแล้ว', 409);
    return publicClaim(prior, true);
  }
  if (ads.mode !== 'TEST' || config.environment === 'production' || !ads.placements[placementId]) {
    throw new ApiError('AD_REWARDS_UNAVAILABLE', 'ยังไม่เปิดรางวัลโฆษณาออนไลน์', 503);
  }
  const id = crypto.randomUUID(), day = dayOf(now), reward = JSON.stringify({ type: 'test_marker', amount: 0, economicValue: false });
  let result;
  try {
    result = await repository.run(`INSERT INTO advertisement_claims(id,player_id,placement_id,reward_json,day,ordinal,mode,status,idempotency_key,created_at,expires_at)
      SELECT ?,?,?,?,?,COALESCE(MAX(ordinal),0)+1,'TEST','pending',?,?,? FROM advertisement_claims WHERE player_id=? AND day=?
      HAVING COUNT(*)<? AND NOT EXISTS (
        SELECT 1 FROM advertisement_claims WHERE player_id=? AND day IN (?,?) AND created_at>?
      ) AND ${activeSessionSql}`, id, auth.player_id, placementId, reward, day, idempotencyKey, now, now + 300000,
      auth.player_id, day, ads.dailyLimit, auth.player_id, day, dayOf(now - 86400000), now - ads.minimumIntervalSeconds * 1000,
      ...activeSessionArgs(auth, now));
  } catch (error) {
    const existing = await repository.first('SELECT * FROM advertisement_claims WHERE player_id=? AND idempotency_key=?', auth.player_id, idempotencyKey);
    if (!existing) throw error;
    requireValue(existing.placement_id === placementId, 'IDEMPOTENCY_CONFLICT', 'รหัสรายการถูกใช้แล้ว', 409);
    return publicClaim(existing, true);
  }
  requireValue(result.meta.changes > 0, 'AD_DAILY_LIMIT', 'พักการทดสอบอย่างน้อย 10 นาที และไม่เกินจำนวนที่กำหนดต่อวัน', 429);
  return publicClaim(await repository.first('SELECT * FROM advertisement_claims WHERE id=? AND player_id=?', id, auth.player_id), false);
}
function publicClaim(row, replayed) {
  return { claimId: row.id, placementId: row.placement_id, expiresAt: row.expires_at, status: row.status,
    verification: row.provider_verification, reward: JSON.parse(row.reward_json), rewardGranted: false, replayed };
}
export function rejectAdCallback() {
  throw new ApiError('UNVERIFIED_AD_CALLBACK', 'ข้อมูลจากหน้าโฆษณาไม่ใช่หลักฐานสำหรับรับทรัพยากรออนไลน์', 403);
}
