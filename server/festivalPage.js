// Both hosts render the same public landing page. Social crawlers do not run
// the game, so the preview and loader must agree in the initial HTML.
const festivals = {
  christmas: 'คริสต์มาส',
  'lunar-new-year': 'ตรุษจีน',
  songkran: 'สงกรานต์',
  halloween: 'ฮาโลวีน',
  'loy-krathong': 'ลอยกระทง',
};

let lunarCalendar;
function isLunarNewYear(timestamp, month, day) {
  // From the last week of the lunar year through the Lantern Festival.
  try {
    lunarCalendar ??= new Intl.DateTimeFormat('en-u-ca-chinese', {
      timeZone: 'Asia/Bangkok', month: 'numeric', day: 'numeric',
    });
    if (lunarCalendar.resolvedOptions().calendar === 'chinese') {
      const lunar = Object.fromEntries(lunarCalendar.formatToParts(timestamp).map(p => [p.type, p.value]));
      return (lunar.month === '12' && +lunar.day >= 23) || (lunar.month === '1' && +lunar.day <= 15);
    }
  } catch { /* Small ICU builds may lack the calendar or time zone data. */ }
  return (month === 1 && day >= 20) || month === 2;
}

export function festivalOn(timestamp = Date.now()) {
  // Bangkok is UTC+7 year-round. Keep the calendar independent of the host.
  const local = new Date(timestamp + 7 * 60 * 60 * 1000);
  const month = local.getUTCMonth() + 1, day = local.getUTCDate();
  if (month === 12 || (month === 1 && day <= 5)) return 'christmas';
  if (month === 4) return 'songkran';
  if (month === 10) return 'halloween';
  if (month === 11) return 'loy-krathong';
  if (month <= 3 && isLunarNewYear(timestamp, month, day)) return 'lunar-new-year';
  return 'default';
}

export function renderGamePage(html, url, timestamp = Date.now()) {
  const requested = url.searchParams.get('theme');
  const pinned = requested === 'default' || Object.hasOwn(festivals, requested);
  const theme = pinned ? requested : festivalOn(timestamp);
  // Only the documented theme survives in a share URL, never login or app parameters.
  if (pinned) html = html.replace(/(<meta property="og:url" content="[^"]+)"/, `$1?theme=${theme}"`);
  if (theme === 'default') return html;
  return html
    .replace('data-festival="default"', `data-festival="${theme}"`)
    .replaceAll('/assets/content-loader/outpost-strip.webp', `/assets/content-loader/festivals/${theme}.webp`)
    .replaceAll('/assets/content-loader/zombies-vs-towers.jpg', `/assets/content-loader/festivals/${theme}.jpg`)
    .replaceAll('ซอมบี้บุกหอคอยกลางป่าใต้แสงจันทร์', `ซอมบี้บุกหอคอยในเทศกาล${festivals[theme]}`);
}

export async function serveGamePage(request, assets, timestamp) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return assets.fetch(request);
  const url = new URL(request.url);
  // The source is always the public, unpersonalized root document. Its ETag
  // and length cannot validate a different season, including after midnight.
  const source = await assets.fetch(new Request(new URL('/', url)));
  if (source.status !== 200 || !source.headers.get('content-type')?.includes('text/html')) return source;
  const headers = new Headers(source.headers);
  for (const key of ['content-length', 'content-encoding', 'etag', 'last-modified', 'accept-ranges']) headers.delete(key);
  headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
  const html = renderGamePage(await source.text(), url, timestamp);
  return new Response(request.method === 'HEAD' ? null : html, { headers });
}
