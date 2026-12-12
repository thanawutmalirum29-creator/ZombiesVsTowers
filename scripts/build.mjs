import { cp, mkdir, rm, readdir, readFile, lstat } from "node:fs/promises";
import { buildBattleKernel } from "./build-battle-kernel.mjs";
import { verifyContentRelease } from "./content-manifest.mjs";
import { verifyStartupArtwork } from "./check-startup-assets.mjs";

const root = new URL("../", import.meta.url);
const output = new URL("dist/", root);
const publicEntries = ["index.html", "about.html", "assets", "scr", "sw.js", "favicon.ico", "content/manifest.json", "ads.txt", "privacy.html", "terms.html", "_headers", "404.html", ".well-known/assetlinks.json"];

// The Android directory and signing material are never website assets. Audit
// before copying so a rejected build cannot leave private files in dist/.
const forbidden = /(?:^|\/)backup-tools\.(?:html|js)(?:$|\.)|(?:^|\/)(?:admin|console|control|android|server|migrations|devtools|tests|operation-output|node_modules|\.gradle)(?:\/|$)|\.(?:pem|key|jks|keystore|p12|pfx|pepk|apk|aab|apks|apkm|xapk|idsig)(?:\.|$)|(?:\.sql|\.zvtbackup|\.env(?:\.[^/]*)?|\.dev\.vars(?:\.[^/]*)?|wrangler[^/]*\.jsonc?)$|(?:^|\/)(?:[^/]*(?:password|passphrase|storepass|keypass)[^/]*|(?:keystore|signing|local)\.properties|[^/]*\.(?:pass|pwd))$/i;
async function auditPublicPath(url, path) {
  if (forbidden.test(path)) throw Error("Private development artifact in static assets: " + path);
  const stat = await lstat(url);
  if (stat.isSymbolicLink()) throw Error("Symbolic link in static assets: " + path);
  if (stat.isDirectory()) {
    const folder = url.href.endsWith("/") ? url : new URL(url.href + "/");
    for (const name of await readdir(url)) {
      await auditPublicPath(new URL(name, folder), path + "/" + name);
    }
  }
}

function validateAssetLinks(links, publicConfig) {
  const identity = Object.fromEntries(publicConfig.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !line.startsWith("#")).map(line => {
      const equals = line.indexOf("=");
      if (equals < 1) throw Error("Invalid public Android identity");
      return [line.slice(0, equals).trim(), line.slice(equals + 1).trim()];
    }));
  const certificate = String(identity.appSigningCertificateSha256 || "").replaceAll(":", "").toUpperCase();
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/.test(identity.applicationId)
      || !/^[A-F0-9]{64}$/.test(certificate)) throw Error("Invalid public Android identity");
  const expectedCertificate = certificate.match(/.{2}/g).join(":");
  const link = Array.isArray(links) && links.length === 1 ? links[0] : null;
  const target = link?.target;
  const exactKeys = (value, keys) => value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join(",") === keys.sort().join(",");
  if (!exactKeys(link, ["relation", "target"]) || !exactKeys(target, ["namespace", "package_name", "sha256_cert_fingerprints"])
      || JSON.stringify(link.relation) !== '["delegate_permission/common.handle_all_urls"]'
      || target.namespace !== "android_app" || target.package_name !== identity.applicationId
      || !Array.isArray(target.sha256_cert_fingerprints) || target.sha256_cert_fingerprints.length !== 1
      || typeof target.sha256_cert_fingerprints[0] !== "string"
      || target.sha256_cert_fingerprints[0] !== expectedCertificate) {
    throw Error("Invalid Android Digital Asset Links: publish only the app signing certificate");
  }
}

// Fail closed if an old developer module or its bypass is accidentally
// restored. The normal simulation/asset tools under tests/ and devtools/
// remain available to maintainers but never ship with the static game.
const retiredFile = /^(?:devState|devTools|debugConsole)\.js$/;
const retiredCode = /\b(?:DEV_MODE|DEV_PAUSE|DEV_TOWER_IMMORTAL|GAME_SPEED|clearWaveInstantFull|creditDevOnlyKill|initDevTools|initDebugConsole)\b|(?:devState|devTools|debugConsole)\.js/;
// Keep old system pickers and browser confirmation dialogs out of the game.
const nativeGameUI = /<(?:select|option|dialog)\b|\bwindow\s*\.\s*(?:alert|confirm|prompt)\s*\(|(?:^|[\s;=({])(?:alert|confirm|prompt)\s*\(/im;
const retiredFieldUI = /(?:quickBuildBtn|slotPicker|slotButtons|buildLabel)\b/;
function auditUI(source, path) {
  if (nativeGameUI.test(source)) throw Error("Native browser control in game UI: " + path);
  if (retiredFieldUI.test(source)) throw Error("Retired duplicate field control: " + path);
}
async function auditRuntime(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), folder);
    if (entry.isDirectory()) await auditRuntime(url);
    else if (entry.isFile()) {
      if (retiredFile.test(entry.name)) throw Error("Retired developer module: " + url.pathname);
      if (entry.name.endsWith(".js")) {
        const source = await readFile(url, "utf8");
        if (retiredCode.test(source)) throw Error("Retired developer control in runtime: " + url.pathname);
        auditUI(source, url.pathname);
      }
    }
  }
}
await buildBattleKernel();
await verifyStartupArtwork();
await auditRuntime(new URL("scr/", root));
const entryPoint = await readFile(new URL("index.html", root), "utf8");
auditUI(entryPoint, "index.html");
if (retiredCode.test(entryPoint)) {
  throw Error("Retired developer control in game entry point");
}
for (const entry of publicEntries) await auditPublicPath(new URL(entry, root), entry);
validateAssetLinks(JSON.parse(await readFile(new URL(".well-known/assetlinks.json", root), "utf8")),
  await readFile(new URL("android/app-config.properties", root), "utf8"));
await verifyContentRelease({ root });
await rm(output, { recursive: true, force: true });
await mkdir(new URL(".well-known/", output), { recursive: true });
await mkdir(new URL("content/", output), { recursive: true });
for (const entry of publicEntries) {
  await cp(new URL(entry, root), new URL(entry, output), { recursive: true });
}
await auditPublicPath(output, "dist");
console.log("Built static game in dist/");
