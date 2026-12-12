import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { festivalOn, renderGamePage, serveStartupMetadata } from '../server/festivalPage.js';
import { startupMetadata } from '../assets/content-loader/startupAssets.js';
import { STARTUP_PREVIEWS } from '../server/startupPreviews.generated.js';
import { createApp } from '../server/index.js';
import { onRequest } from '../pages/functions/index.js';
import { CANONICAL_ORIGIN } from '../assets/content-loader/trust.js';

const template = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const { vars: { PAGES_ORIGIN } } = JSON.parse(await readFile(new URL('../pages/wrangler.jsonc', import.meta.url)));
const winter = Date.parse('2026-12-12T12:00:00Z');
const themes = ['christmas', 'lunar-new-year', 'songkran', 'halloween', 'loy-krathong'];

test('season changes at Bangkok midnight and follows the lunar year', () => {
  for (const [date, expected] of [
    ['2026-09-30T16:59:59Z', 'default'], ['2026-09-30T17:00:00Z', 'halloween'],
    ['2026-10-31T17:00:00Z', 'loy-krathong'], ['2026-11-30T17:00:00Z', 'christmas'],
    ['2027-01-05T16:59:59Z', 'christmas'], ['2027-01-05T17:00:00Z', 'default'],
    ['2026-02-17', 'lunar-new-year'], ['2027-02-06', 'lunar-new-year'], ['2028-01-26', 'lunar-new-year'],
    ['2026-03-15', 'default'], ['2026-03-31T17:00:00Z', 'songkran'], ['2026-04-30T17:00:00Z', 'default'],
  ]) assert.equal(festivalOn(Date.parse(date)), expected, date);
});

test('automatic and explicit themes use the same public cover and share artwork without passing along other parameters', () => {
  const render = search => renderGamePage(template, new URL('/' + search, CANONICAL_ORIGIN), winter);
  const automatic = render('');
  assert.ok(automatic.includes('data-festival="christmas"'));
  assert.ok(automatic.includes('property="og:url" content="' + CANONICAL_ORIGIN + '/"'));
  for (const id of ['constructor', '__proto__', '../path', '"><script>', '']) {
    assert.ok(render('?theme=' + encodeURIComponent(id)) === automatic);
  }
  for (const theme of [...themes, 'default']) {
    const html = render('?private=do-not-share&theme=' + theme);
    const assets = startupMetadata(theme), image = assets.shareImage, cover = assets.cover.url;
    assert.ok(html.includes('data-festival="' + theme + '"'));
    assert.ok(html.includes('property="og:url" content="' + CANONICAL_ORIGIN + '/?theme=' + theme + '"'));
    assert.ok(!html.includes('do-not-share'));
    for (const key of ['og:image', 'twitter:image']) assert.ok(html.includes('"' + key + '" content="' + CANONICAL_ORIGIN + image + '"'));
    assert.ok(html.includes('rel="preload" as="image" href="' + cover + '"'));
    assert.ok(html.includes('src="' + cover + '"'));
    assert.ok(html.includes('id="seasonalFavicon" rel="icon" type="image/png" sizes="64x64" href="' + assets.favicon.url + '"'));
    assert.ok(html.includes('id="seasonalTouchIcon" rel="apple-touch-icon" sizes="180x180" href="' + assets.touchIcon.url + '"'));
    assert.ok(html.includes('id="seasonalWebManifest" rel="manifest" href="' + assets.webManifest + '"'));
    assert.ok(html.indexOf('id="seasonalFavicon"') < html.indexOf('<script'), 'icon is declared before any JavaScript');
    assert.ok(!html.includes('data-content-href="assets/art/favicon.png"'));
    if (html.includes('data-startup-preview')) assert.ok(html.includes(STARTUP_PREVIEWS[theme]));
  }
});

test('Workers and Pages render the correct origin, preserve security headers and discard stale validators', async () => {
  const worker = createApp({ now: () => winter });
  for (const origin of [CANONICAL_ORIGIN, PAGES_ORIGIN]) {
    const env = { ASSETS: { async fetch(req) {
      assert.equal(req.url, origin + '/');
      assert.equal(req.headers.get('if-none-match'), null);
      assert.equal(req.headers.get('cookie'), null);
      return new Response(template.replaceAll(CANONICAL_ORIGIN, origin), { headers: {
        'Content-Type': 'text/html', 'Content-Length': '124', ETag: '"old"', 'X-Frame-Options': 'DENY',
      } });
    } } };
    for (const method of ['GET', 'HEAD']) {
      const request = new Request(origin + '/?theme=songkran', { method, headers: { 'If-None-Match': '"old"', Cookie: 'session=ignored' } });
      const response = origin === PAGES_ORIGIN ? await onRequest({ request, env }) : await worker.fetch(request, env);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
      assert.equal(response.headers.get('ETag'), null);
      assert.equal(response.headers.get('Content-Length'), null);
      assert.match(response.headers.get('Cache-Control'), /must-revalidate/);
      const html = await response.text();
      if (method === 'HEAD') assert.equal(html, '');
      else assert.ok(html.includes('property="og:image" content="' + origin + startupMetadata('songkran').shareImage + '"'));
    }
  }
});

test('public native startup metadata has no player data, supports HEAD/304 and expires at Bangkok midnight', async () => {
  for (const theme of [...themes, 'default']) {
    const req = new Request(CANONICAL_ORIGIN + '/startup.json?theme=' + theme + '&auth_result=private', { headers: { Cookie: 'secret=ignored' } });
    const response = serveStartupMetadata(req, winter);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), startupMetadata(theme));
    assert.equal(response.headers.get('Set-Cookie'), null);
    assert.equal(response.headers.get('Cache-Control'), 'public, max-age=300, must-revalidate');
    const cached = serveStartupMetadata(new Request(req.url, { headers: { 'If-None-Match': response.headers.get('ETag') } }), winter);
    assert.equal(cached.status, 304); assert.equal(await cached.text(), '');
    const head = serveStartupMetadata(new Request(req.url, { method: 'HEAD' }), winter);
    assert.equal(head.status, 200); assert.equal(await head.text(), '');
  }
  const before = Date.parse('2026-09-30T16:59:59Z');
  const a = serveStartupMetadata(new Request(CANONICAL_ORIGIN + '/startup.json'), before);
  assert.equal(a.headers.get('Cache-Control'), 'public, max-age=1, must-revalidate');
  const b = serveStartupMetadata(new Request(CANONICAL_ORIGIN + '/startup.json', { headers: { 'If-None-Match': a.headers.get('ETag') } }), before + 1000);
  assert.equal(b.status, 200); assert.equal((await b.json()).theme, 'halloween');
  assert.equal(serveStartupMetadata(new Request(CANONICAL_ORIGIN + '/startup.json', { method: 'POST' }), winter).status, 405);
});

test('startup metadata routes do not need the player database on Workers or Pages', async () => {
  const { onRequest: pagesStartup } = await import('../pages/functions/startup.json.js');
  const request = new Request(CANONICAL_ORIGIN + '/startup.json?theme=default');
  const worker = createApp({ now: () => winter });
  assert.deepEqual(await (await worker.fetch(request, {})).json(), startupMetadata('default'));
  assert.deepEqual(await (await pagesStartup({ request, env: {} })).json(), startupMetadata('default'));
});
