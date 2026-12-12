// Public release-verification identity. The private content key is never shipped.
export const CONTENT_PUBLIC_JWK = Object.freeze({
  kty: "EC", crv: "P-256", x: "DqU3yXWchPsqrQiOoHfafy97HL10sRWN2lyFIwzXoug",
  y: "0uGjmS03-m_4JliKtzbz26LCvvMVaIBAtf3OttCWjTQ", kid: "zvt-content-p256-c25e23d4c7c4c134", alg: "ES256", use: "sig",
});
export const CANONICAL_ORIGIN = "https://zombiesvstowers.thanawutmalirum29.workers.dev";
export const TRUSTED_WEB_ORIGINS = Object.freeze([CANONICAL_ORIGIN, "https://zombiesvstowers-staging.thanawutmalirum29.workers.dev", "https://zvt-play-20261212.pages.dev"]);
// This is the web bootstrap protocol build, not an attestation of the installed APK.
export const APP_BUILD = 5;
export const APP_VERSION = "2.0.3";
export const API_VERSION = "online-alpha-1";
export const RULESET_VERSION = "survival-s2-online-alpha-3";
export const MANIFEST_URL = "/content/manifest.json";
export const BOOTSTRAP_PATHS = Object.freeze(["/index.html", "/assets/content-loader/bootstrap.js", "/assets/content-loader/style.css",
  "/assets/content-loader/player-shell.css",
  "/assets/content-loader/scene.js", "/assets/content-loader/seasonal.js", "/assets/content-loader/seasonalCalendar.js",
  "/assets/content-loader/startupCatalog.js", "/assets/content-loader/startupAssets.js", "/assets/content-loader/startupCache.js",
  "/assets/content-loader/core.js", "/assets/content-loader/store.js", "/assets/content-loader/updater.js", "/assets/content-loader/compatibility.js", "/assets/content-loader/trust.js"]);

