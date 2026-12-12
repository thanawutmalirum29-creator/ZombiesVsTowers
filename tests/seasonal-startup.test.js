import test from 'node:test';
import assert from 'node:assert/strict';
import { initSeasonalPage } from '../assets/content-loader/seasonal.js';
import { startupMetadata } from '../assets/content-loader/startupAssets.js';

function fixture({ theme = 'default', url = 'https://game.invalid/', now = Date.parse('2026-09-30T16:59:59Z') } = {}) {
  const events = new Map(), timers = new Map(), promoted = []; let id = 0, clock = now;
  const listen = prefix => ({ addEventListener: (name, fn) => events.set(prefix + name, fn), removeEventListener: name => events.delete(prefix + name) });
  const element = (attributes = {}) => ({ ...listen('cover:'), attributes, setAttribute(key, value) { this.attributes[key] = value; }, getAttribute(key) { return this.attributes[key] ?? null; } });
  const original = startupMetadata(theme), cover = element({ src: original.cover.url });
  const gate = { dataset: { festival: theme }, querySelector: () => cover };
  const nodes = { contentGate: gate, seasonalFavicon: element({ href: original.favicon.url }),
    seasonalTouchIcon: element({ href: original.touchIcon.url }), seasonalWebManifest: element({ href: original.webManifest }),
    seasonalCoverPreload: element({ href: original.cover.url }) };
  const metas = { 'meta[name="zvt-startup-theme"]': { content: theme },
    'meta[property="og:image"]': { content: 'https://game.invalid' + original.shareImage },
    'meta[name="twitter:image"]': { content: 'https://game.invalid' + original.shareImage },
    'meta[property="og:image:alt"]': { content: 'old' }, 'meta[name="twitter:image:alt"]': { content: 'old' } };
  const doc = { ...listen('doc:'), visibilityState: 'visible', getElementById: key => nodes[key], querySelector: key => metas[key] };
  const win = { ...listen('win:'), location: new URL(url), navigator: { serviceWorker: { ...listen('sw:'), controller: { postMessage: value => promoted.push(value) } } },
    setTimeout: (fn, delay) => { timers.set(++id, { fn, delay }); return id; }, clearTimeout: value => timers.delete(value) };
  return { doc, win, nodes, metas, cover, gate, events, timers, promoted, clock: () => clock, setClock: value => { clock = value; } };
}

test('an open page switches favicon, share metadata and cover together at Bangkok midnight', () => {
  const f = fixture(); const stop = initSeasonalPage(f);
  assert.equal(f.timers.size, 1); const timer = [...f.timers.values()][0]; assert.equal(timer.delay, 1000);
  f.setClock(Date.parse('2026-09-30T17:00:00Z')); timer.fn();
  const expected = startupMetadata('halloween');
  assert.equal(f.gate.dataset.festival, 'halloween');
  assert.equal(f.cover.getAttribute('src'), expected.cover.url);
  assert.equal(f.nodes.seasonalFavicon.getAttribute('href'), expected.favicon.url);
  assert.equal(f.nodes.seasonalTouchIcon.getAttribute('href'), expected.touchIcon.url);
  assert.equal(f.nodes.seasonalWebManifest.getAttribute('href'), expected.webManifest);
  assert.equal(f.metas['meta[property="og:image"]'].content, 'https://game.invalid' + expected.shareImage);
  assert.equal(f.metas['meta[name="twitter:image"]'].content, 'https://game.invalid' + expected.shareImage);
  assert.equal([...f.timers.values()][0].delay, 86400000);
  assert.ok(f.promoted.every(row => row.urls.length === 2), 'only the used cover and favicon are promoted');
  stop(); assert.equal(f.timers.size, 0); assert.equal(f.events.size, 0);
});
test('reopening a prior-day shell fixes its theme immediately and default resumes after a festival', () => {
  const f = fixture({ theme: 'songkran', now: Date.parse('2026-04-30T17:00:00Z') });
  const stop = initSeasonalPage(f); assert.equal(f.gate.dataset.festival, 'default');
  assert.equal(f.cover.getAttribute('src'), startupMetadata('default').cover.url); stop();
});
test('explicit preview theme is stable across days and creates no calendar timer', () => {
  const f = fixture({ theme: 'songkran', url: 'https://game.invalid/?theme=songkran', now: Date.parse('2026-12-12T12:00:00Z') });
  const stop = initSeasonalPage(f); assert.equal(f.timers.size, 0); assert.equal(f.gate.dataset.festival, 'songkran');
  f.events.get('doc:visibilitychange')(); assert.equal(f.gate.dataset.festival, 'songkran'); stop();
});
test('background tabs defer appearance changes until visible and missing cache support does not block them', () => {
  const f = fixture(); delete f.win.navigator.serviceWorker;
  const stop = initSeasonalPage(f); f.doc.visibilityState = 'hidden';
  f.setClock(Date.parse('2026-09-30T17:00:00Z')); [...f.timers.values()][0].fn();
  assert.equal(f.gate.dataset.festival, 'default');
  f.doc.visibilityState = 'visible'; f.events.get('doc:visibilitychange')();
  assert.equal(f.gate.dataset.festival, 'halloween'); stop();
});
