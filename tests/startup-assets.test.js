import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { verifyStartupArtwork, SOURCE_ARTWORK_COMMIT } from '../scripts/check-startup-assets.mjs';
import { STARTUP_PREVIEWS } from '../server/startupPreviews.generated.js';
import { THEMES, nextBangkokMidnight } from '../assets/content-loader/seasonalCalendar.js';
import { startupMetadata } from '../assets/content-loader/startupAssets.js';
import { BOOTSTRAP_PATHS } from '../assets/content-loader/trust.js';

test('all supplied icon bytes stay identical to the owner artwork commit and deployment hashes match', async () => {
  const result = await verifyStartupArtwork();
  assert.equal(result.sourceCommit, SOURCE_ARTWORK_COMMIT); assert.equal(result.originalFiles, 13);
  assert.equal(result.assets, 31);
});
test('only the chosen tiny cover is embedded, while full covers are optional bootstrap artwork', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.equal(Object.values(STARTUP_PREVIEWS).filter(data => html.includes(data)).length, 1);
  for (const theme of THEMES) {
    assert.match(STARTUP_PREVIEWS[theme], /^data:image\/webp;base64,/);
    const bytes = Buffer.from(STARTUP_PREVIEWS[theme].split(',')[1], 'base64');
    assert.ok(bytes.length <= 6144); assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    const { cover, favicon, touchIcon } = startupMetadata(theme);
    for (const asset of [cover, favicon, touchIcon]) assert.ok(!BOOTSTRAP_PATHS.includes(asset.url.split('?')[0]));
  }
});
test('midnight wakeup is bounded to one appearance check per Bangkok day', () => {
  for (const now of [Date.parse('2026-09-30T16:59:59Z'), Date.parse('2026-09-30T17:00:00Z'), Date.parse('2027-01-01T00:00:00Z')]) {
    const next = nextBangkokMidnight(now);
    assert.ok(next > now && next - now <= 86400000);
    assert.equal(new Date(next).getUTCHours(), 17);
  }
});

test('each public document has one PNG tab icon and a touch icon before game startup', async () => {
  const { favicon, touchIcon } = startupMetadata('default');
  for (const page of ['index', 'about', 'privacy', 'terms', '404']) {
    const html = await readFile(new URL('../' + page + '.html', import.meta.url), 'utf8');
    const links = html.match(/<link [^>]*rel="(?:shortcut )?icon"[^>]*>/g) || [];
    assert.equal(links.length, 1, page);
    assert.ok(links[0].includes(favicon.url), page);
    assert.ok(html.includes('rel="apple-touch-icon" sizes="180x180" href="' + touchIcon.url + '"'), page);
  }
});
