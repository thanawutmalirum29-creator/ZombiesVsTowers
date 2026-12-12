// Public configuration schema only. Owner notes are never provider approval.
export const AD_CONTROL_SCHEMA_VERSION = 1;
export const BANNER_PLACEMENTS = Object.freeze({
  banner_base: Object.freeze({ label: 'ศูนย์บัญชาการ' }),
  banner_wave_result: Object.freeze({ label: 'สรุปผลการต่อสู้' }),
  banner_workshop: Object.freeze({ label: 'โรงสร้างป้อม' }),
  banner_quests: Object.freeze({ label: 'ภารกิจ' }),
  banner_leaderboard: Object.freeze({ label: 'อันดับ' }),
  banner_guide: Object.freeze({ label: 'วิธีเล่น' }),
  banner_modules: Object.freeze({ label: 'คลังโมดูล' }),
});
export const H5_PLACEMENTS = Object.freeze({
  daily_reward_bonus: Object.freeze({ type: 'reward', label: 'โบนัสรางวัลรายวัน' }),
  wave_reward_bonus: Object.freeze({ type: 'reward', label: 'โบนัสหลังจบเวฟ' }),
  shop_free_reward: Object.freeze({ type: 'reward', label: 'รางวัลสมัครใจในร้านค้า' }),
  return_to_base: Object.freeze({ type: 'browse', label: 'ช่วงกลับฐาน' }),
  after_battle: Object.freeze({ type: 'next', label: 'ช่วงพักหลังบันทึกผลการต่อสู้' }),
});
export const ALL_AD_PLACEMENTS = Object.freeze([...Object.keys(BANNER_PLACEMENTS), ...Object.keys(H5_PLACEMENTS)]);
export const AD_FORMATS = Object.freeze(['banner', 'interstitial', 'rewarded', 'android']);
export const REPORTED_AD_STATUSES = Object.freeze({
  website: Object.freeze(['unknown', 'pending', 'approved', 'rejected']),
  display: Object.freeze(['unknown', 'not_applied', 'pending', 'approved', 'rejected']),
  h5: Object.freeze(['unknown', 'not_applied', 'pending', 'approved', 'rejected']),
  admob: Object.freeze(['unknown', 'not_configured', 'pending', 'approved', 'rejected']),
  privacy: Object.freeze(['unknown', 'not_ready', 'ready']),
  adsTxt: Object.freeze(['unknown', 'not_detected', 'detected']),
});
export const AD_ID_PATTERNS = Object.freeze({
  publisherId: /^ca-pub-\d{16}$/,
  bannerAdUnit: /^\d{8,20}$/,
  androidAppId: /^ca-app-pub-\d{16}~\d{10}$/,
  androidAdUnit: /^ca-app-pub-\d{16}\/\d{10}$/,
});
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => record(value) && Object.hasOwn(value, key);
const stringId = (value, pattern) => typeof value === 'string' && (value === '' || pattern.test(value));
const keys = (value, allowed, label) => {
  if (!record(value) || Object.keys(value).some(key => !allowed.includes(key))) throw new TypeError('ข้อมูล' + label + 'ไม่ถูกต้อง');
};

export function defaultAdControls() {
  return {
    schemaVersion: AD_CONTROL_SCHEMA_VERSION,
    masterEnabled: false, emergencyDisabled: false,
    formats: Object.fromEntries(AD_FORMATS.map(key => [key, false])),
    placements: Object.fromEntries(ALL_AD_PLACEMENTS.map(key => [key, false])),
    minimumIntervalSeconds: 600, dailyLimit: 3,
    publisherId: '',
    bannerAdUnits: Object.fromEntries(Object.keys(BANNER_PLACEMENTS).map(key => [key, ''])),
    androidAppId: '', androidAdUnits: { banner: '', interstitial: '', rewarded: '' },
    // Initial information supplied by the owner; it does not grant permission.
    reported: { website: 'pending', display: 'pending', h5: 'not_applied', admob: 'not_configured', privacy: 'not_ready', adsTxt: 'unknown' },
  };
}

/** Strict owner-write validation. Unknown keys cannot smuggle readiness flags. */
export function validateAdControlsPatch(value) {
  const defaults = defaultAdControls();
  keys(value, Object.keys(defaults), 'ตั้งค่าโฆษณา');
  if (own(value, 'schemaVersion') && value.schemaVersion !== AD_CONTROL_SCHEMA_VERSION) throw new TypeError('รุ่นการตั้งค่าโฆษณาไม่รองรับ');
  for (const key of ['masterEnabled', 'emergencyDisabled'])
    if (own(value, key) && typeof value[key] !== 'boolean') throw new TypeError('สวิตช์โฆษณาต้องเป็น boolean');
  for (const key of ['formats', 'placements']) if (own(value, key)) {
    keys(value[key], Object.keys(defaults[key]), key);
    if (Object.values(value[key]).some(item => typeof item !== 'boolean')) throw new TypeError('สวิตช์ตำแหน่งโฆษณาไม่ถูกต้อง');
  }
  if (own(value, 'minimumIntervalSeconds') && (!Number.isSafeInteger(value.minimumIntervalSeconds) || value.minimumIntervalSeconds < 600 || value.minimumIntervalSeconds > 86400))
    throw new TypeError('เว้นโฆษณาตั้งแต่ 600 ถึง 86400 วินาที');
  if (own(value, 'dailyLimit') && (!Number.isSafeInteger(value.dailyLimit) || value.dailyLimit < 0 || value.dailyLimit > 3))
    throw new TypeError('จำนวนครั้งต่อวันต้องอยู่ระหว่าง 0 ถึง 3');
  for (const key of ['publisherId', 'androidAppId'])
    if (own(value, key) && !stringId(value[key], AD_ID_PATTERNS[key])) throw new TypeError('รหัส ' + key + ' ไม่ถูกต้อง');
  for (const [key, pattern] of [['bannerAdUnits', AD_ID_PATTERNS.bannerAdUnit], ['androidAdUnits', AD_ID_PATTERNS.androidAdUnit]]) if (own(value, key)) {
    keys(value[key], Object.keys(defaults[key]), key);
    if (Object.values(value[key]).some(item => !stringId(item, pattern))) throw new TypeError('รหัสหน่วยโฆษณาไม่ถูกต้อง');
  }
  if (own(value, 'reported')) {
    keys(value.reported, Object.keys(REPORTED_AD_STATUSES), 'รายงานสถานะ');
    for (const [key, item] of Object.entries(value.reported))
      if (!REPORTED_AD_STATUSES[key].includes(item)) throw new TypeError('สถานะที่รายงานไม่ถูกต้อง');
  }
  return value;
}

/** Missing or malformed saved settings fail closed without changing the DB. */
export function normalizeAdControls(value) {
  const defaults = defaultAdControls();
  if (!record(value)) return defaults;
  try { validateAdControlsPatch(value); } catch { return { ...defaults, emergencyDisabled: true }; }
  return { ...defaults, ...value, ...Object.fromEntries(['formats', 'placements', 'bannerAdUnits', 'androidAdUnits', 'reported']
    .map(key => [key, { ...defaults[key], ...value[key] }])) };
}

export function mergeAdControls(previous, patch) {
  validateAdControlsPatch(patch);
  const base = normalizeAdControls(previous);
  return normalizeAdControls({ ...base, ...patch, ...Object.fromEntries(['formats', 'placements', 'bannerAdUnits', 'androidAdUnits', 'reported']
    .map(key => [key, { ...base[key], ...patch[key] }])) });
}
