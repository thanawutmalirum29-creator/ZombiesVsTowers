import { releaseAllAdSurfaces } from './adSurface.js';

const AGE_BANDS = new Set(['unknown', 'minor', 'adult']);
const ACCEPTED_EVENTS = new Set(['tcloaded', 'useractioncomplete']);
const GOOGLE_VENDOR = 755;

/** TWA hints only restrict delivery. They never enable an ad, prove an app's
 * identity, or replace a server authorization decision. Native ads are absent. */
export function knownNativeAdContext(browser = globalThis.window, doc = globalThis.document) {
  try {
    const query = new URL(browser.location.href).searchParams;
    if (query.has('zvt_native') || /^android-app:/.test(doc?.referrer || '')) return true;
    if (browser.sessionStorage?.getItem('zvt-native-context-v1')) return true;
    return browser.matchMedia?.('(display-mode: standalone)')?.matches === true && /Android/i.test(browser.navigator?.userAgent || '');
  } catch { return true; }
}

/** Conservative eligibility, not a legal compliance claim. Unknown/minor age,
 * unknown or unreviewed region, opted-out browser, missing CMP or unsupported
 * regional signal never requests an SDK. A local preference is NOT CMP consent. */
export function evaluateAdConsent(config = {}, { ageBand = 'unknown', optedIn = false, tcData = null,
  cmpSuccess = false, native = false, globalPrivacyControl = false } = {}) {
  const region = config.consent?.region || 'unknown';
  const closed = reason => ({ allowed: false, reason, ageBand, region });
  if (config.mode !== 'LIVE') return closed('ads_off');
  if (native) return closed('native_ads_not_configured');
  if (config.privacyReady !== true) return closed('privacy_not_ready');
  if (ageBand !== 'adult') return closed(ageBand === 'minor' ? 'age_ineligible' : 'age_unknown');
  if (!optedIn || globalPrivacyControl) return closed('privacy_opt_out');
  if (!/^[A-Z]{2}$/.test(region) || !config.consent?.reviewedRegions?.includes(region)) return closed('region_not_reviewed');
  if (!Number.isSafeInteger(config.consent?.cmpId) || config.consent.cmpId <= 0) return closed('cmp_not_configured');
  if (!cmpSuccess || !tcData || tcData.cmpId !== config.consent.cmpId || tcData.cmpStatus !== 'loaded' ||
      !ACCEPTED_EVENTS.has(tcData.eventStatus) || typeof tcData.tcString !== 'string' || !tcData.tcString)
    return closed('cmp_not_ready');
  // Require explicit Google + relevant purpose consent, including outside the
  // EEA if the reviewed CMP is configured there. No NPA/LI/unknown-region bypass.
  if (tcData.vendor?.consents?.[GOOGLE_VENDOR] !== true ||
      ![1, 3, 4].every(id => tcData.purpose?.consents?.[id] === true)) return closed('cmp_consent_required');
  return { allowed: true, reason: 'consented', ageBand, region };
}

export function createAdConsentGate({ browser = globalThis.window, document: doc = globalThis.document,
  onChange = () => {} } = {}) {
  let ageBand = 'unknown', optedIn = false, tcData = null, cmpSuccess = false;
  let listening = false, listenerId, cmpFunction, generation = 0, lastCmpId = 0;
  const changed = () => { onChange(); };
  function disconnect() {
    generation++; listening = false; tcData = null; cmpSuccess = false;
    if (cmpFunction && listenerId !== undefined) { try { cmpFunction('removeEventListener', 2, () => {}, listenerId); } catch { /* Fail closed. */ } }
    listenerId = undefined; cmpFunction = null; lastCmpId = 0;
  }
  function connect(config) {
    if (config.mode !== 'LIVE' || config.privacyReady !== true || !config.consent?.cmpId) {
      if (listening) disconnect();
      return;
    }
    if (lastCmpId && lastCmpId !== config.consent.cmpId) disconnect();
    if (listening || typeof browser?.__tcfapi !== 'function') return;
    listening = true; lastCmpId = config.consent.cmpId; cmpFunction = browser.__tcfapi.bind(browser);
    const epoch = generation;
    try {
      cmpFunction('addEventListener', 2, (data, success) => {
        if (epoch !== generation) return;
        listenerId = data?.listenerId; tcData = data || null; cmpSuccess = success === true; changed();
      });
    } catch { disconnect(); changed(); }
  }
  return {
    get(config) {
      connect(config);
      return evaluateAdConsent(config, { ageBand, optedIn, tcData, cmpSuccess,
        native: knownNativeAdContext(browser, doc), globalPrivacyControl: browser?.navigator?.globalPrivacyControl === true });
    },
    // Integrate with a reviewed age/audience screen; never derive age from the
    // account name/email. This preference remains in memory and is not sent out.
    setAudience({ ageBand: nextAge = 'unknown', optedIn: nextChoice = false } = {}) {
      if (!AGE_BANDS.has(nextAge) || typeof nextChoice !== 'boolean') throw TypeError('Invalid advertisement audience choice');
      ageBand = nextAge; optedIn = nextChoice; changed();
    },
    reset() { disconnect(); ageBand = 'unknown'; optedIn = false; changed(); },
  };
}

let gate;
function runtime() {
  return gate ||= createAdConsentGate({ onChange() {
    releaseAllAdSurfaces();
    globalThis.window?.dispatchEvent(new Event('zvt:ad-consent'));
  } });
}
export function getAdConsent(config) { return runtime().get(config); }
export function setAdAudience(choice) { runtime().setAudience(choice); }
export function resetAdConsent() { gate?.reset(); }

