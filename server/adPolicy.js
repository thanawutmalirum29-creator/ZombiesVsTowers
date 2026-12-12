import { BANNER_PLACEMENTS, H5_PLACEMENTS, AD_ID_PATTERNS, normalizeAdControls } from '../scr/shared/adControlPolicy.js';

export function parseAdOrigins(text, allowed = []) {
  try {
    const value = JSON.parse(text || '[]');
    if (!Array.isArray(value) || value.length > 8) return [];
    return [...new Set(value.filter(origin => typeof origin === 'string' && allowed.includes(origin) &&
      new URL(origin).origin === origin && new URL(origin).protocol === 'https:'))];
  } catch { return []; }
}

export function parseDisplayUnits(text) {
  try {
    const value = JSON.parse(text || '{}');
    if (!value || Array.isArray(value) || typeof value !== 'object' || Object.keys(value).some(key => !Object.hasOwn(BANNER_PLACEMENTS, key))) return {};
    return Object.fromEntries(Object.entries(value).filter(([, id]) => typeof id === 'string' && AD_ID_PATTERNS.bannerAdUnit.test(id)));
  } catch { return {}; }
}

export function parseAdRegions(text) {
  try {
    const regions = JSON.parse(text || '[]');
    return Array.isArray(regions) && regions.length <= 250 && regions.every(region => typeof region === 'string' && /^[A-Z]{2}$/.test(region))
      ? [...new Set(regions)] : [];
  } catch { return []; }
}

/** Deployment capabilities and owner requests are independent, intersecting gates. */
export function adPolicy(config, settings = {}) {
  const controls = normalizeAdControls(settings.adControls);
  const caps = config.adCapabilities || {};
  const approvedOrigins = Array.isArray(caps.approvedOrigins) ? caps.approvedOrigins : [];
  const originApproved = approvedOrigins.includes(config.origin);
  const publisherId = controls.publisherId || config.publisherId || '';
  const publisherReady = AD_ID_PATTERNS.publisherId.test(publisherId) && publisherId === config.publisherId;
  const deploymentLive = config.adsMode === 'LIVE';
  const requestedMode = ['OFF', 'TEST', 'LIVE'].includes(settings.adsMode) ? settings.adsMode : 'OFF';
  const test = config.adsMode === 'TEST' && requestedMode === 'TEST' && ['development', 'staging'].includes(config.environment) && config.adsProvider === 'mock';
  const websiteReady = caps.websiteApproved === true && originApproved;
  // This says the operator has configured a reviewed certified CMP. Each
  // player's consent and audience eligibility are still checked before the SDK.
  const privacyReady = config.adsPrivacyReady === true && Number.isSafeInteger(caps.cmpId) && caps.cmpId > 0 &&
    Array.isArray(caps.reviewedRegions) && caps.reviewedRegions.length > 0;
  const baseReason = !deploymentLive ? 'deployment_off' : !config.adsApproved ? 'provider_approval_required'
    : !websiteReady ? 'website_approval_required' : !publisherReady ? 'publisher_required'
      : !privacyReady ? 'privacy_setup_required' : null;
  const units = Object.fromEntries(Object.keys(BANNER_PLACEMENTS).map(id => [id,
    AD_ID_PATTERNS.bannerAdUnit.test(controls.bannerAdUnits[id]) && caps.displayAdUnits?.[id] === controls.bannerAdUnits[id]
      ? controls.bannerAdUnits[id] : '']));
  const displayReason = baseReason || (caps.displayApproved !== true ? 'display_approval_required'
    : !Object.values(units).some(Boolean) ? 'display_ad_unit_required' : null);
  const h5Reason = baseReason || (caps.h5Approved !== true || config.adsProvider !== 'google-h5' ? 'h5_approval_required' : null);
  const readiness = {
    display: { approved: caps.displayApproved === true, configurationReady: displayReason === null, reason: displayReason,
      configuredUnitCount: Object.values(units).filter(Boolean).length },
    h5: { approved: caps.h5Approved === true, configurationReady: h5Reason === null, reason: h5Reason },
    admob: { approved: caps.admobApproved === true, configurationReady: false, reason: 'native_sdk_missing' },
    website: { approved: caps.websiteApproved === true, originApproved, origin: config.origin, approvedOrigins },
    privacy: { ready: privacyReady, cmpConfigured: Number.isSafeInteger(caps.cmpId) && caps.cmpId > 0,
      reason: privacyReady ? null : 'privacy_setup_required', agePolicy: 'adult_only', regionPolicy: 'reviewed_regions_with_consent',
      reviewedRegions: caps.reviewedRegions || [] },
    rewardVerification: { available: false, adapter: null, reason: 'server_verified_provider_required' },
  };
  const live = deploymentLive && requestedMode === 'LIVE';
  const master = controls.masterEnabled && !controls.emergencyDisabled && (test || live);
  const bannerEnabled = master && controls.formats.banner && (test || readiness.display.configurationReady);
  const interstitialEnabled = master && controls.formats.interstitial && (test || readiness.h5.configurationReady);
  const rewardedEnabled = master && controls.formats.rewarded && test;
  const effectiveFormats = { banner: bannerEnabled, interstitial: interstitialEnabled, rewarded: rewardedEnabled, android: false };
  const mode = Object.values(effectiveFormats).some(Boolean) ? (test ? 'TEST' : 'LIVE') : 'OFF';
  const minimumIntervalSeconds = controls.minimumIntervalSeconds;
  const dailyLimit = Math.min(3, controls.dailyLimit, Number.isSafeInteger(settings.adDailyLimit) ? Math.max(0, settings.adDailyLimit) : 0);
  const consent = { cmpId: caps.cmpId || 0, region: config.adRegion || 'unknown', reviewedRegions: caps.reviewedRegions || [],
    agePolicy: 'adult_only', requiresConsent: true };
  const display = { mode: bannerEnabled ? mode : 'OFF', environment: config.environment, enabled: bannerEnabled,
    provider: test ? 'mock' : 'google-display', publisherId: bannerEnabled ? publisherId : '',
    approved: !test && readiness.display.configurationReady, privacyReady, approvedOrigins,
    placements: Object.fromEntries(Object.keys(BANNER_PLACEMENTS).map(id => [id, bannerEnabled && controls.placements[id] && (test || Boolean(units[id]))])),
    adUnits: test ? Object.fromEntries(Object.keys(BANNER_PLACEMENTS).map(id => [id, ''])) : units,
    minimumControlGap: 150, minimumIntervalSeconds, consent };
  const placements = Object.fromEntries(Object.entries(H5_PLACEMENTS).map(([id, placement]) => [id,
    controls.placements[id] && (placement.type === 'reward' ? rewardedEnabled : interstitialEnabled)]));
  return { controls, mode, test, requestedMode, publisherId, readiness, effectiveFormats, placements, display,
    masterEnabled: master, emergencyDisabled: controls.emergencyDisabled, minimumIntervalSeconds, dailyLimit, privacyReady, consent,
    configurationReady: readiness.display.configurationReady || readiness.h5.configurationReady,
    reason: controls.emergencyDisabled ? 'emergency_stop' : !controls.masterEnabled ? 'owner_switch_off' : baseReason || (mode === 'OFF' ? 'format_disabled' : null) };
}
