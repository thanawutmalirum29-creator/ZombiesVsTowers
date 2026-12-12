import { STARTUP_ASSETS, STARTUP_ASSET_VERSION } from './startupCatalog.js';
import { THEMES } from './seasonalCalendar.js';

export function startupAsset(path) {
  const asset = STARTUP_ASSETS[path];
  if (!asset) throw new Error('Unknown public startup artwork');
  return { url: `${path}?v=${asset.sha256}`, sha256: asset.sha256, bytes: asset.bytes,
    width: asset.width, height: asset.height };
}
export function startupMetadata(theme) {
  if (!THEMES.includes(theme)) throw new Error('Unknown startup theme');
  return { schema: 1, assetVersion: STARTUP_ASSET_VERSION, theme,
    cover: startupAsset(theme === 'default' ? '/assets/content-loader/outpost-strip.webp' : `/assets/content-loader/festivals/${theme}.webp`),
    favicon: startupAsset(`/assets/content-loader/icons/${theme}.png`),
    touchIcon: startupAsset(`/assets/content-loader/icons/${theme}-180.png`),
    webManifest: `/assets/content-loader/manifests/${theme}.webmanifest?v=${STARTUP_ASSET_VERSION}`,
    shareImage: `/assets/content-loader/${theme === 'default' ? 'zombies-vs-towers.jpg' : `festivals/${theme}.jpg`}?v=${STARTUP_ASSET_VERSION}` };
}
