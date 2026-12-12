// Appearance only: the same Bangkok calendar is used by HTML, web startup and
// native startup metadata. It never changes a player's map, skins or save.
export const FESTIVALS = Object.freeze({
  christmas: 'คริสต์มาส', 'lunar-new-year': 'ตรุษจีน', songkran: 'สงกรานต์',
  halloween: 'ฮาโลวีน', 'loy-krathong': 'ลอยกระทง',
});
export const THEMES = Object.freeze(['default', ...Object.keys(FESTIVALS)]);
let lunarCalendar;
function isLunarNewYear(timestamp, month, day) {
  try {
    lunarCalendar ??= new Intl.DateTimeFormat('en-u-ca-chinese', {
      timeZone: 'Asia/Bangkok', month: 'numeric', day: 'numeric',
    });
    if (lunarCalendar.resolvedOptions().calendar === 'chinese') {
      const lunar = Object.fromEntries(lunarCalendar.formatToParts(timestamp).map(p => [p.type, p.value]));
      return (lunar.month === '12' && +lunar.day >= 23) || (lunar.month === '1' && +lunar.day <= 15);
    }
  } catch { /* Retain the original seasonal fallback on small ICU builds. */ }
  return (month === 1 && day >= 20) || month === 2;
}
export function festivalOn(timestamp = Date.now()) {
  const local = new Date(timestamp + 7 * 60 * 60 * 1000);
  const month = local.getUTCMonth() + 1, day = local.getUTCDate();
  if (month === 12 || (month === 1 && day <= 5)) return 'christmas';
  if (month === 4) return 'songkran';
  if (month === 10) return 'halloween';
  if (month === 11) return 'loy-krathong';
  if (month <= 3 && isLunarNewYear(timestamp, month, day)) return 'lunar-new-year';
  return 'default';
}
export function selectedTheme(url, timestamp = Date.now()) {
  const requested = url.searchParams.get('theme');
  return THEMES.includes(requested) ? requested : festivalOn(timestamp);
}
export function nextBangkokMidnight(timestamp = Date.now()) {
  const offset = 7 * 60 * 60 * 1000;
  return (Math.floor((timestamp + offset) / 86400000) + 1) * 86400000 - offset;
}
