import { FESTIVALS, THEMES, selectedTheme, nextBangkokMidnight } from './seasonalCalendar.js';
import { startupMetadata } from './startupAssets.js';

// One appearance update at Bangkok midnight, or on return to the page. There
// is no Worker polling, account access, gameplay change or automatic reload.
export function initSeasonalPage({ doc = document, win = window, clock = () => Date.now() } = {}) {
  const gate = doc.getElementById('contentGate');
  const cover = gate?.querySelector('.content-loader-cover img');
  const themeMeta = doc.querySelector('meta[name="zvt-startup-theme"]');
  const pinned = THEMES.includes(new URL(win.location.href).searchParams.get('theme'));
  let timer = null;
  let destroyed = false;
  const setLink = (id, href) => { const el = doc.getElementById(id); if (el) el.setAttribute('href', href); };
  function promote() {
    const controller = win.navigator.serviceWorker?.controller;
    if (!controller) return;
    const urls = [cover?.getAttribute('src'), doc.getElementById('seasonalFavicon')?.getAttribute('href')]
      .filter(value => typeof value === 'string' && value.startsWith('/assets/content-loader/'));
    try { if (urls.length) controller.postMessage({ type: 'ZVT_STARTUP_IMAGES', urls }); }
    catch { /* Optional artwork caching never blocks the game. */ }
  }
  function update() {
    if (destroyed || pinned || doc.visibilityState === 'hidden') return;
    const theme = selectedTheme(new URL(win.location.href), clock());
    if (themeMeta?.content === theme) return;
    const assets = startupMetadata(theme);
    if (themeMeta) themeMeta.content = theme;
    if (gate) gate.dataset.festival = theme;
    setLink('seasonalFavicon', assets.favicon.url);
    setLink('seasonalTouchIcon', assets.touchIcon.url);
    setLink('seasonalWebManifest', assets.webManifest);
    // The loader's decoder keeps its ready fallback until this image decodes.
    if (cover) cover.setAttribute('src', assets.cover.url);
    setLink('seasonalCoverPreload', assets.cover.url);
    const shareText = theme === 'default' ? 'ซอมบี้บุกหอคอยกลางป่าใต้แสงจันทร์' : `ซอมบี้บุกหอคอยในเทศกาล${FESTIVALS[theme]}`;
    for (const selector of ['meta[property="og:image"]', 'meta[name="twitter:image"]']) {
      const meta = doc.querySelector(selector);
      if (meta) { const prior = new URL(meta.content, win.location.href); meta.content = prior.origin + assets.shareImage; }
    }
    for (const selector of ['meta[property="og:image:alt"]', 'meta[name="twitter:image:alt"]']) {
      const meta = doc.querySelector(selector); if (meta) meta.content = 'Zombies vs Towers ' + shareText;
    }
    promote();
  }
  function schedule() {
    if (timer !== null) win.clearTimeout(timer);
    timer = null;
    if (!destroyed && !pinned) timer = win.setTimeout(() => { update(); schedule(); }, Math.max(1, nextBangkokMidnight(clock()) - clock()));
  }
  function resume() { update(); schedule(); }
  function suspend() { if (timer !== null) win.clearTimeout(timer); timer = null; }
  win.navigator.serviceWorker?.addEventListener('controllerchange', promote);
  doc.addEventListener('visibilitychange', resume);
  win.addEventListener('pageshow', resume);
  win.addEventListener('pagehide', suspend);
  cover?.addEventListener('load', promote);
  update(); promote(); schedule();
  return () => {
    destroyed = true; suspend();
    win.navigator.serviceWorker?.removeEventListener('controllerchange', promote);
    doc.removeEventListener('visibilitychange', resume);
    win.removeEventListener('pageshow', resume); win.removeEventListener('pagehide', suspend);
    cover?.removeEventListener('load', promote);
  };
}
