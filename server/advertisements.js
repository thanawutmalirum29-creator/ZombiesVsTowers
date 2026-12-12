import { ApiError, requireValue } from './errors.js';
import { onlyKeys } from './security.js';
import { dayOf, activeSessionSql, activeSessionArgs } from './repository.js';
import { publicRewardedOffers } from '../scr/shared/rewardedOfferCatalog.js';

export const PLACEMENTS = ['daily_reward_bonus', 'wave_reward_bonus', 'shop_free_reward', 'return_to_base'];
export function advertisementConfig(config, settings = {}) {
  let mode = settings.adsMode || config.adsMode;
  // Deployment and database switches must both allow ads. Neither bypasses
  // provider approval, production isolation or missing server verification.
  if (config.adsMode === 'OFF' || (config.environment === 'production' && mode === 'TEST') ||
      (mode === 'LIVE' && (!config.adsApproved || !config.adsPrivacyReady || !/^ca-pub-\d{16}$/.test(config.publisherId) || config.adsProvider !== 'google-h5'))) mode = 'OFF';
  return { mode, environment: config.environment, provider: config.adsProvider,
    publisherId: mode === 'OFF' ? '' : config.publisherId, approved: config.adsApproved,
    privacyReady: config.adsPrivacyReady === true, minimumIntervalSeconds: 600,
    configurationReady: config.adsMode === 'LIVE' && config.adsProvider === 'google-h5' && config.adsApproved === true && config.adsPrivacyReady === true && /^ca-pub-\d{16}$/.test(config.publisherId),
    reason: !config.adsApproved ? 'provider_approval_required' : !config.adsPrivacyReady ? 'privacy_setup_required'
      : !/^ca-pub-\d{16}$/.test(config.publisherId) ? 'publisher_required' : mode === 'OFF' ? 'owner_switch_off' : null,
    dailyLimit: Math.min(3, Math.max(0, settings.adDailyLimit ?? 3)),
    placements: Object.fromEntries(PLACEMENTS.map(id => [id, Boolean(settings.placements?.[id]) &&
      (id === 'return_to_base' || mode === 'TEST') && mode !== 'OFF'])),
    rewardVerificationAvailable: false, rewardedEconomyEnabled: false,
    rewardedOffers: publicRewardedOffers() };
}
export async function createAdClaim(body, { config, settings, repository, auth, now }) {
  onlyKeys(body, ['placementId', 'idempotencyKey']);
  const { placementId, idempotencyKey } = body;
  requireValue(PLACEMENTS.includes(placementId) && placementId !== 'return_to_base', 'INVALID_PLACEMENT', 'ตำแหน่งโฆษณาไม่ถูกต้อง');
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
      HAVING COUNT(*)<? AND ${activeSessionSql}`, id, auth.player_id, placementId, reward, day, idempotencyKey, now, now + 300000, auth.player_id, day, ads.dailyLimit, ...activeSessionArgs(auth, now));
  } catch (error) {
    const existing = await repository.first('SELECT * FROM advertisement_claims WHERE player_id=? AND idempotency_key=?', auth.player_id, idempotencyKey);
    if (!existing) throw error;
    requireValue(existing.placement_id === placementId, 'IDEMPOTENCY_CONFLICT', 'รหัสรายการถูกใช้แล้ว', 409);
    return publicClaim(existing, true);
  }
  requireValue(result.meta.changes > 0, 'AD_DAILY_LIMIT', 'ครบจำนวนการทดสอบโฆษณาประจำวันแล้ว', 429);
  return publicClaim(await repository.first('SELECT * FROM advertisement_claims WHERE id=? AND player_id=?', id, auth.player_id), false);
}
function publicClaim(row, replayed) {
  return { claimId: row.id, placementId: row.placement_id, expiresAt: row.expires_at, status: row.status,
    verification: row.provider_verification, reward: JSON.parse(row.reward_json), rewardGranted: false, replayed };
}
export function rejectAdCallback() {
  throw new ApiError('UNVERIFIED_AD_CALLBACK', 'ข้อมูลจากหน้าโฆษณาไม่ใช่หลักฐานสำหรับรับทรัพยากรออนไลน์', 403);
}
