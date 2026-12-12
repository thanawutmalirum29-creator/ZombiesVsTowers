import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { STARTUP_ASSETS } from '../assets/content-loader/startupCatalog.js';
import { THEMES } from '../assets/content-loader/seasonalCalendar.js';
import { startupMetadata } from '../assets/content-loader/startupAssets.js';

const root = new URL('../', import.meta.url);
// Git blob identities from the owner's supplied artwork commit. Original
// artwork is immutable; PWA size variants are separate files.
export const SOURCE_ARTWORK_COMMIT = '6b3dda99da9109354c6d4e47286e219b1648b5bf';
const sourceBlobs = {
  'christmas-180.png': 'd10ff71e74cc710da9bcc8c5b7cdf5bd0d2b3c45', 'christmas.png': '24050d98d5d3e46a6707bc80df85f601a52ab2f6',
  'default-180.png': '53201e6b4cac2cb8d4cecade32272b928269dbec', 'default.png': 'f12c9392846525c14f5481ad942541dd00e6931a',
  'favicon.ico': '315b3f95edc3c8da8f78fe72f386596c043e3290',
  'halloween-180.png': 'e41330185945c6d0c7dd292507f1ec61eb6703bd', 'halloween.png': 'f3d736638de7a407ad54660c189deb422f64d628',
  'loy-krathong-180.png': '35a225dc22abf11dc1977ddb8ca9403dcdd19c81', 'loy-krathong.png': '80cbff23dc81fa00dee5d8dfd1b22760ef65c8b7',
  'lunar-new-year-180.png': '7c74f7655a9cadb55cf618d16224758c24d68534', 'lunar-new-year.png': '60629d5bcadd2ab9a74a681ef6a8d127d04234db',
  'songkran-180.png': 'd540c2b8c19ea580ca008ae8982a678189614ce6', 'songkran.png': 'f7ca0a38927e42638a7ed86e446a2fa544fca89f',
};
export async function verifyStartupArtwork() {
  for (const [name, expected] of Object.entries(sourceBlobs)) {
    const bytes = await readFile(new URL('assets/content-loader/icons/' + name, root));
    const actual = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    if (actual !== expected) throw new Error('Supplied artwork changed: ' + name);
  }
  let totalBytes = 0;
  for (const [path, asset] of Object.entries(STARTUP_ASSETS)) {
    if (!path.startsWith('/assets/content-loader/') && path !== '/favicon.ico') throw new Error('Unsafe startup asset path');
    const bytes = await readFile(new URL(path.slice(1), root));
    if (bytes.length !== asset.bytes || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) throw new Error('Stale startup asset hash: ' + path);
    const max = asset.kind === 'installIcon' ? 384 * 1024 : 256 * 1024;
    if (!bytes.length || bytes.length > max) throw new Error('Oversized startup artwork: ' + path);
    if (asset.mime === 'image/png' && (bytes.readUInt32BE(16) !== asset.width || bytes.readUInt32BE(20) !== asset.height)) throw new Error('Incorrect PNG dimensions');
    totalBytes += bytes.length;
  }
  const fallback = await readFile(new URL('favicon.ico', root));
  if (!fallback.equals(await readFile(new URL('assets/content-loader/icons/favicon.ico', root)))) throw new Error('Root ICO must preserve supplied artwork');
  for (const theme of THEMES) {
    const manifest = JSON.parse(await readFile(new URL('assets/content-loader/manifests/' + theme + '.webmanifest', root), 'utf8'));
    if (manifest.id !== '/' || manifest.start_url !== '/' || manifest.scope !== '/' || manifest.display !== 'standalone') throw new Error('Invalid same-origin install manifest');
    for (const size of [192, 512]) {
      const path = '/assets/content-loader/icons/pwa/' + theme + '-' + size + '.png';
      const entry = manifest.icons.find(icon => icon.sizes === size + 'x' + size);
      if (entry?.src !== path + '?v=' + STARTUP_ASSETS[path].sha256 || entry.purpose !== 'any') throw new Error('Invalid install icon');
    }
    const metadata = startupMetadata(theme);
    if (metadata.cover.width !== 720 || metadata.cover.height !== 378 || metadata.cover.bytes > 256 * 1024) throw new Error('Invalid native startup artwork');
  }
  return { sourceCommit: SOURCE_ARTWORK_COMMIT, originalFiles: Object.keys(sourceBlobs).length, assets: Object.keys(STARTUP_ASSETS).length, totalBytes };
}
