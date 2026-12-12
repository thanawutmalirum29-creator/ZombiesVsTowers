import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { festivalOn, renderGamePage } from '../server/festivalPage.js';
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
    const base = '/assets/content-loader/';
    const image = base + (theme === 'default' ? 'zombies-vs-towers.jpg' : 'festivals/' + theme + '.jpg');
    const cover = base + (theme === 'default' ? 'outpost-strip.webp' : 'festivals/' + theme + '.webp');
    assert.ok(html.includes('data-festival="' + theme + '"'));
    assert.ok(html.includes('property="og:url" content="' + CANONICAL_ORIGIN + '/?theme=' + theme + '"'));
    assert.ok(!html.includes('do-not-share'));
    for (const key of ['og:image', 'twitter:image']) assert.ok(html.includes('"' + key + '" content="' + CANONICAL_ORIGIN + image + '"'));
    assert.ok(html.includes('rel="preload" as="image" href="' + cover + '"'));
    assert.ok(html.includes('<img src="' + cover + '"'));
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
      else assert.ok(html.includes('property="og:image" content="' + origin + '/assets/content-loader/festivals/songkran.jpg"'));
    }
  }
});
