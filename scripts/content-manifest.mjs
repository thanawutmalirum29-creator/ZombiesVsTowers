import { readdir, readFile, lstat, writeFile, mkdir } from "node:fs/promises";
import { extname } from "node:path";
import { canonicalJSON, isPublicContentPath, sha256, validateManifest, verifyEnvelope } from "../assets/content-loader/core.js";
import { CANONICAL_ORIGIN, MANIFEST_URL } from "../assets/content-loader/trust.js";

const defaultRoot = new URL("../", import.meta.url);
const mimeTypes = { ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".txt": "text/plain", ".png": "image/png", ".webp": "image/webp",
  ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".avif": "image/avif", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf", ".flac": "audio/flac", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav" };
const privateName = /\.(?:pem|key|p12|pfx|jks|keystore|sql|zvtbackup|env|apk|aab)(?:\.|$)|(?:password|passphrase|storepass|keypass|keystore|signing)/i;
const bytes = value => new TextEncoder().encode(value);

function packName(path) {
  if (path.startsWith("/scr/")) return "runtime";
  if (path.startsWith("/assets/fonts/")) return "fonts";
  if (path.startsWith("/assets/audio/")) return "audio";
  if (path.endsWith(".css")) return "styles";
  if (/\/tower|\/elemental/.test(path)) return "tower-art";
  if (/\/zombie|\/outpost-zombies|\/songkran-zombie/.test(path)) return "zombie-art";
  return "world-art";
}

export async function contentInventory(root = defaultRoot) {
  const files = [];
  async function walk(relative) {
    if (relative === "assets/content-loader" || relative === "assets/backup-tools.js") return;
    const url = new URL(relative, root), info = await lstat(url);
    if (info.isSymbolicLink()) throw Error("Content inventory cannot include a symbolic link: " + relative);
    if (privateName.test(relative)) throw Error("Private artifact cannot enter a content pack: " + relative);
    if (info.isDirectory()) {
      for (const name of (await readdir(url)).sort()) await walk(relative + "/" + name);
      return;
    }
    const path = "/" + relative, mime = mimeTypes[extname(path).toLowerCase()];
    if (!info.isFile() || !isPublicContentPath(path) || !mime) throw Error("Unreviewed content file or type: " + relative);
    const body = await readFile(url);
    files.push({ url: path, bytes: body.byteLength, sha256: await sha256(body), mime });
  }
  await walk("scr"); await walk("assets");
  const groups = new Map();
  for (const file of files) { const name = packName(file.url); if (!groups.has(name)) groups.set(name, []); groups.get(name).push(file); }
  const packs = [];
  for (const name of [...groups.keys()].sort()) {
    const entries = groups.get(name).sort((a, b) => a.url < b.url ? -1 : a.url > b.url ? 1 : 0);
    packs.push({ id: name, bytes: entries.reduce((sum, file) => sum + file.bytes, 0), sha256: await sha256(bytes(canonicalJSON(entries))), files: entries });
  }
  return packs;
}

export async function prepareManifest(root = defaultRoot) {
  const configuration = JSON.parse(await readFile(new URL("content/release.json", root), "utf8"));
  if (Object.keys(configuration).sort().join("|") !== ["version", "sequence", "appBuildMin", "apiVersion", "rulesetVersion", "createdAt"].sort().join("|")) throw Error("Invalid content release configuration.");
  const manifest = { schema: 1, origin: CANONICAL_ORIGIN, ...configuration, entryPoint: "/scr/main.js", packs: await contentInventory(root) };
  validateManifest(manifest);
  return manifest;
}

export async function verifyContentRelease({ root = defaultRoot, writeServerMetadata = true } = {}) {
  let envelope;
  try { envelope = JSON.parse(await readFile(new URL("content/manifest.json", root), "utf8")); }
  catch { throw Error("Signed content manifest is missing or malformed. The owner must sign the reviewed release; CI never generates a signing key."); }
  const release = await verifyEnvelope(envelope);
  const actual = await prepareManifest(root);
  if (canonicalJSON(actual) !== canonicalJSON(release.manifest)) {
    throw Error("Signed content manifest is stale: game files or release versions changed. Regenerate the kernel, review, and sign a new content release before deployment.");
  }
  if (writeServerMetadata) {
    await mkdir(new URL("server/", root), { recursive: true });
    await writeFile(new URL("server/contentVersion.generated.js", root),
      "// Generated from the verified signed content manifest. Public values only.\n"
      + `export const CONTENT_VERSION = ${JSON.stringify(release.manifest.version)};\n`
      + `export const CONTENT_MANIFEST_URL = ${JSON.stringify(MANIFEST_URL)};\n`
      + `export const CONTENT_MANIFEST_SHA256 = ${JSON.stringify(release.digest)};\n`);
  }
  return release;
}

