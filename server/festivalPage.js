// No account/database calls: HTML, favicon, share image and native startup
// metadata resolve one public theme using Bangkok time.
import { FESTIVALS, THEMES, festivalOn, selectedTheme, nextBangkokMidnight } from '../assets/content-loader/seasonalCalendar.js';
import { startupMetadata } from '../assets/content-loader/startupAssets.js';
import { STARTUP_PREVIEWS } from './startupPreviews.generated.js';
export { festivalOn };

function linkHref(html, id, value) {
  return html.replace(new RegExp('(<link\\b[^>]*\\bid="' + id + '"[^>]*\\bhref=")[^"]*"'), '$1' + value + '"');
}
export function renderGamePage(html, url, timestamp = Date.now()) {
  const theme = selectedTheme(url, timestamp), assets = startupMetadata(theme);
  const requested = url.searchParams.get('theme');
  if (THEMES.includes(requested)) html = html.replace(/(<meta property="og:url" content="[^"]+)"/, '$1?theme=' + theme + '"');
  html = html.replace('data-festival="default"', 'data-festival="' + theme + '"')
    .replace(/(<meta name="zvt-startup-theme" content=")[^"]*"/, '$1' + theme + '"')
    .replaceAll(/\/assets\/content-loader\/outpost-strip\.webp(?:\?v=[a-f0-9]{64})?/g, assets.cover.url)
    .replaceAll(/\/assets\/content-loader\/zombies-vs-towers\.jpg(?:\?v=[a-f0-9]{64})?/g, assets.shareImage);
  html = linkHref(html, 'seasonalFavicon', assets.favicon.url);
  html = linkHref(html, 'seasonalTouchIcon', assets.touchIcon.url);
  html = linkHref(html, 'seasonalWebManifest', assets.webManifest);
  html = html.replace(STARTUP_PREVIEWS.default, STARTUP_PREVIEWS[theme]);
  if (theme !== 'default') html = html.replaceAll('ซอมบี้บุกหอคอยกลางป่าใต้แสงจันทร์', 'ซอมบี้บุกหอคอยในเทศกาล' + FESTIVALS[theme]);
  return html;
}

export function serveStartupMetadata(request, timestamp = Date.now()) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  const assets = startupMetadata(selectedTheme(new URL(request.url), timestamp));
  const maxAge = Math.max(0, Math.min(300, Math.floor((nextBangkokMidnight(timestamp) - timestamp) / 1000)));
  const etag = '"' + assets.assetVersion + '-' + assets.theme + '"';
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=' + maxAge + ', must-revalidate', ETag: etag };
  if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : JSON.stringify(assets), { headers });
}

export async function serveGamePage(request, assets, timestamp) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return assets.fetch(request);
  const url = new URL(request.url);
  const source = await assets.fetch(new Request(new URL('/', url)));
  if (source.status !== 200 || !source.headers.get('content-type')?.includes('text/html')) return source;
  const headers = new Headers(source.headers);
  for (const key of ['content-length', 'content-encoding', 'etag', 'last-modified', 'accept-ranges']) headers.delete(key);
  headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
  const html = renderGamePage(await source.text(), url, timestamp);
  return new Response(request.method === 'HEAD' ? null : html, { headers });
}
