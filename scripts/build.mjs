import { cp, mkdir, rm, readdir, readFile } from "node:fs/promises";
import { buildAdminAssets } from "./build-admin-assets.mjs";

const root = new URL("../", import.meta.url);
const output = new URL("dist/", root);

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
await auditRuntime(new URL("scr/", root));
await buildAdminAssets();
const entryPoint = await readFile(new URL("index.html", root), "utf8");
auditUI(entryPoint, "index.html");
if (retiredCode.test(entryPoint)) {
  throw Error("Retired developer control in game entry point");
}
await rm(output, { recursive: true, force: true });
await mkdir(output);
for (const entry of ["index.html", "assets", "scr", "backup-tools.html", "privacy.html", "terms.html", "_headers", "404.html"]) {
  await cp(new URL(entry, root), new URL(entry, output), { recursive: true });
}
// Public assets must never contain provider secrets, SQL backups, the Worker,
// deployment configuration, migrations, tests or experimental replay kernels.
const forbidden = /(?:^|\/)(?:admin|server|migrations|devtools|tests|operation-output|node_modules)(?:\/|$)|(?:\.pem|\.sql|\.zvtbackup|\.env|\.dev\.vars|wrangler[^/]*\.jsonc?)$/i;
async function auditOutput(folder, prefix = "") {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (forbidden.test(path)) throw Error("Private development artifact in static assets: " + path);
    if (entry.isDirectory()) await auditOutput(new URL(entry.name + "/", folder), path + "/");
  }
}
await auditOutput(output);
console.log("Built static game in dist/");
