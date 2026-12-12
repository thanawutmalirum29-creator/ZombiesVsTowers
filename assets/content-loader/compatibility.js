import { ContentError } from './core.js';

export const NATIVE_POLICY_PATH = '/assets/native-compatibility.json';
export const APPLICATION_ID = 'com.zombiesvstowers.game';
const CONTEXT_KEY = 'zvt-native-context-v1';
const parameters = ['zvt_native', 'zvt_native_build', 'zvt_native_protocol', 'zvt_native_channel'];
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join('|') === [...keys].sort().join('|');
const positive = value => Number.isSafeInteger(value) && value >= 1 && value <= 2100000000;
const protocol = value => Number.isSafeInteger(value) && value >= 0 && value <= 10000;

// The launch hint affects compatibility UX only. It is not an attestation,
// account identity, payment proof, native capability grant or server authority.
export function nativeContext({ href, referrer = '', storage, replaceURL = () => {} }) {
  const url = new URL(href), marker = url.searchParams.get('zvt_native');
  let result = null;
  if (marker !== null) {
    const buildText = url.searchParams.get('zvt_native_build') || '', protocolText = url.searchParams.get('zvt_native_protocol') || '';
    const build = /^\d{1,10}$/.test(buildText) ? Number(buildText) : null;
    const version = /^\d{1,5}$/.test(protocolText) ? Number(protocolText) : null;
    const channel = url.searchParams.get('zvt_native_channel');
    if (marker === 'android') result = { platform: 'android', versionCode: positive(build) ? build : null,
      protocolVersion: protocol(version) ? version : null, channel: ['direct', 'play'].includes(channel) ? channel : 'unknown', source: 'launch_hint' };
    for (const key of parameters) url.searchParams.delete(key);
    replaceURL(url);
    try { if (result) storage?.setItem(CONTEXT_KEY, JSON.stringify(result)); else storage?.removeItem(CONTEXT_KEY); } catch { /* Optional tab-local UX context. */ }
    return result || { platform: 'web', source: 'browser' };
  }
  try {
    const source = new URL(referrer);
    if (source.protocol === 'android-app:' && source.hostname === APPLICATION_ID) {
      // The old launcher did not report a build. Do not equate today's web
      // bootstrap with the installed APK or invent a version from the referrer.
      result = { platform: 'android', versionCode: null, protocolVersion: null, channel: 'unknown', source: 'android_referrer' };
    }
  } catch { /* Ordinary browser visits usually have no Android referrer. */ }
  if (result) {
    try { storage?.removeItem(CONTEXT_KEY); } catch { /* No older launch hint can identify this new launch. */ }
    return result;
  }
  try {
    const saved = JSON.parse(storage?.getItem(CONTEXT_KEY) || 'null');
    if (saved?.platform === 'android' && saved.source === 'launch_hint' && (positive(saved.versionCode) || saved.versionCode === null)
      && (protocol(saved.protocolVersion) || saved.protocolVersion === null) && ['direct', 'play', 'unknown'].includes(saved.channel)) return saved;
  } catch { /* Storage is optional and never an authorization source. */ }
  return result || { platform: 'web', source: 'browser' };
}

export function validateNativePolicy(policy) {
  const reject = () => { throw new ContentError('NATIVE_POLICY_INVALID', 'ข้อมูลความเข้ากันได้ของแอปไม่ถูกต้อง จึงยังไม่เปิดชุดใหม่'); };
  if (!exact(policy, ['schema', 'applicationId', 'nativeMinVersionCode', 'nativeMinProtocolVersion', 'latestVersionCode', 'downloads'])
    || policy.schema !== 1 || policy.applicationId !== APPLICATION_ID || !positive(policy.nativeMinVersionCode)
    || !positive(policy.latestVersionCode) || policy.latestVersionCode < policy.nativeMinVersionCode
    || !protocol(policy.nativeMinProtocolVersion) || !exact(policy.downloads, ['direct', 'play'])) reject();
  for (const channel of ['direct', 'play']) {
    const item = policy.downloads[channel];
    if (item === null) continue;
    if (!exact(item, ['versionCode', 'versionName', 'url', 'sha256']) || item.versionCode !== policy.latestVersionCode
      || typeof item.versionName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,49}$/.test(item.versionName)) reject();
    let url; try { url = new URL(item.url); } catch { reject(); }
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) reject();
    if (channel === 'play') {
      if (url.origin !== 'https://play.google.com' || url.pathname !== '/store/apps/details'
        || url.searchParams.get('id') !== APPLICATION_ID || [...url.searchParams.keys()].length !== 1 || item.sha256 !== null) reject();
    } else if (url.origin !== 'https://github.com' || url.search
      || !/^\/thanawutmalirum29-creator\/ZombiesVsTowers\/releases\/download\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.apk$/.test(url.pathname)
      || !/^[a-f0-9]{64}$/.test(item.sha256 || '')) reject();
  }
  return policy;
}

export function nativeUpdateDecision(policy, context = { platform: 'web' }) {
  validateNativePolicy(policy);
  if (context.platform !== 'android') return { kind: 'content', required: false, download: null };
  const known = positive(context.versionCode) && protocol(context.protocolVersion);
  const needsNative = known && (context.versionCode < policy.nativeMinVersionCode || context.protocolVersion < policy.nativeMinProtocolVersion);
  const unknownNeedsCheck = !known && (policy.nativeMinVersionCode > 1 || policy.nativeMinProtocolVersion > 0);
  // A Play-installed app must use Play delivery. Unknown installation source
  // never receives a direct-APK update button by assumption.
  const download = ['direct', 'play'].includes(context.channel) ? policy.downloads[context.channel] : policy.downloads.play;
  return { kind: needsNative ? 'native_required' : unknownNeedsCheck ? 'native_version_unknown' : 'content',
    required: needsNative || unknownNeedsCheck, download: download || null,
    currentVersionCode: known ? context.versionCode : null, minimumVersionCode: policy.nativeMinVersionCode,
    optionalNativeUpdate: known && context.versionCode < policy.latestVersionCode && Boolean(download) };
}
