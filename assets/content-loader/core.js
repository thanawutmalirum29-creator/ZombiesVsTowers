import { CONTENT_PUBLIC_JWK, CANONICAL_ORIGIN, APP_BUILD, API_VERSION, RULESET_VERSION, MANIFEST_URL } from "./trust.js";

export const SIGNING_DOMAIN = "ZVT-CONTENT-MANIFEST-V1\n";
export const LIMITS = Object.freeze({ manifestBytes: 1024 * 1024, files: 2000, packs: 32, fileBytes: 64 * 1024 * 1024, totalBytes: 512 * 1024 * 1024 });
const utf8 = new TextEncoder();
const idPattern = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const hashPattern = /^[0-9a-f]{64}$/;
const mimes = new Set(["text/javascript", "application/javascript", "application/json", "text/css", "text/plain", "image/png", "image/webp", "image/svg+xml",
  "image/jpeg", "image/gif", "image/avif", "image/x-icon", "font/woff", "font/woff2", "font/ttf", "font/otf", "audio/flac", "audio/mpeg", "audio/ogg", "audio/wav", "application/octet-stream"]);

export class ContentError extends Error {
  constructor(code, message) { super(message); this.name = "ContentError"; this.code = code; }
}
function fail(code, message) { throw new ContentError(code, message); }
function exactKeys(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join("|") === [...keys].sort().join("|");
}
export function canonicalJSON(value, depth = 0) {
  if (depth > 16) fail("INVALID_MANIFEST", "Manifest nesting is too deep.");
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" && Number.isSafeInteger(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(item => canonicalJSON(item, depth + 1)).join(",") + "]";
  if (value && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalJSON(value[key], depth + 1)).join(",") + "}";
  }
  fail("INVALID_MANIFEST", "Only canonical JSON values and safe integers are permitted.");
}
export function signingBytes(manifest) { return utf8.encode(SIGNING_DOMAIN + canonicalJSON(manifest)); }
export async function sha256(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
export function decodeSignature(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(value)) fail("INVALID_SIGNATURE", "Invalid ES256 signature encoding.");
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/") + "==");
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (bytes.length !== 64) fail("INVALID_SIGNATURE", "ES256 signatures must use 64-byte IEEE P1363 encoding.");
  return bytes;
}
export function isPublicContentPath(path) {
  if (typeof path !== "string" || !/^\/(?:scr|assets)\/[A-Za-z0-9_./-]+$/.test(path)) return false;
  if (path.split("/").some(part => !part || part === "." || part === "..")) {
    // The leading slash is the one expected empty component.
    if (path.slice(1).split("/").some(part => !part || part === "." || part === "..")) return false;
  }
  return !path.startsWith("/assets/content-loader") && path !== "/assets/backup-tools.js"
    && !/(?:^|\/)(?:api|admin|auth|oauth|callback|session|private|passwords?)(?:\/|$)/i.test(path)
    && !/\.(?:pem|key|p12|pfx|jks|keystore|sql|zvtbackup|env|apk|aab)(?:\.|$)/i.test(path);
}
export function isNeverCacheRequest(request, origin) {
  let url;
  try { url = new URL(typeof request === "string" ? request : request.url, origin); } catch { return true; }
  const method = typeof request === "string" ? "GET" : request.method;
  const headers = typeof request === "string" ? new Headers() : request.headers;
  return method !== "GET" || url.origin !== origin || Boolean(url.search) || Boolean(url.username || url.password)
    || /%(?:2f|5c|2e|00)/i.test(url.pathname)
    || /^\/(?:api|admin|auth|oauth|callback|session|login|logout|private)(?:\/|\.|$)/i.test(url.pathname)
    || ["authorization", "x-player-id", "x-csrf-token"].some(name => headers?.has(name));
}

export function validateManifest(manifest, expectedOrigin = CANONICAL_ORIGIN) {
  if (!exactKeys(manifest, ["schema", "origin", "version", "sequence", "appBuildMin", "apiVersion", "rulesetVersion", "createdAt", "entryPoint", "packs"])
    || manifest.schema !== 1 || manifest.origin !== expectedOrigin || !idPattern.test(manifest.version)
    || !Number.isSafeInteger(manifest.sequence) || manifest.sequence < 1
    || !Number.isSafeInteger(manifest.appBuildMin) || manifest.appBuildMin < 1
    || !idPattern.test(manifest.apiVersion) || !idPattern.test(manifest.rulesetVersion)
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(manifest.createdAt) || !Number.isFinite(Date.parse(manifest.createdAt))
    || manifest.entryPoint !== "/scr/main.js" || !Array.isArray(manifest.packs) || manifest.packs.length < 1 || manifest.packs.length > LIMITS.packs) {
    fail("INVALID_MANIFEST", "Invalid signed content manifest.");
  }
  const urls = new Set(), packIds = new Set(), files = [];
  let totalBytes = 0;
  for (const pack of manifest.packs) {
    if (!exactKeys(pack, ["id", "bytes", "sha256", "files"]) || !idPattern.test(pack.id) || packIds.has(pack.id)
      || !hashPattern.test(pack.sha256) || !Number.isSafeInteger(pack.bytes) || !Array.isArray(pack.files) || !pack.files.length) fail("INVALID_MANIFEST", "Invalid content pack.");
    packIds.add(pack.id);
    let packBytes = 0, lastURL = "";
    for (const file of pack.files) {
      if (!exactKeys(file, ["url", "bytes", "sha256", "mime"]) || !isPublicContentPath(file.url) || urls.has(file.url)
        || file.url <= lastURL || !hashPattern.test(file.sha256) || !mimes.has(file.mime)
        || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || file.bytes > LIMITS.fileBytes) fail("INVALID_MANIFEST", "Invalid or private content file.");
      urls.add(file.url); lastURL = file.url; packBytes += file.bytes; files.push(file);
      if (files.length > LIMITS.files) fail("INVALID_MANIFEST", "Too many content files.");
    }
    if (packBytes !== pack.bytes) fail("INVALID_MANIFEST", "Content pack byte count does not match.");
    totalBytes += packBytes;
  }
  if (!urls.has(manifest.entryPoint) || totalBytes > LIMITS.totalBytes) fail("INVALID_MANIFEST", "Content entry point or total size is invalid.");
  return { files, totalBytes };
}

export async function verifyEnvelope(envelope, { publicJwk = CONTENT_PUBLIC_JWK, expectedOrigin = CANONICAL_ORIGIN, highestSequence = 0, highestDigest = null } = {}) {
  if (!exactKeys(envelope, ["manifest", "signature"]) || !exactKeys(envelope.signature, ["alg", "kid", "value"])
    || envelope.signature.alg !== "ES256" || envelope.signature.kid !== publicJwk.kid || publicJwk.d) fail("INVALID_SIGNATURE", "Unknown content signer.");
  const summary = validateManifest(envelope.manifest, expectedOrigin);
  const key = await crypto.subtle.importKey("jwk", publicJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, decodeSignature(envelope.signature.value), signingBytes(envelope.manifest))) {
    fail("INVALID_SIGNATURE", "Content manifest signature verification failed.");
  }
  for (const pack of envelope.manifest.packs) {
    if (await sha256(utf8.encode(canonicalJSON(pack.files))) !== pack.sha256) fail("INVALID_MANIFEST", "Content pack index hash does not match.");
  }
  const digest = await sha256(signingBytes(envelope.manifest));
  if (envelope.manifest.sequence < highestSequence
    || (envelope.manifest.sequence === highestSequence && highestDigest && digest !== highestDigest)) {
    fail("MANIFEST_ROLLBACK", "An older or conflicting content release was rejected.");
  }
  return { ...summary, envelope, manifest: envelope.manifest, digest, id: envelope.manifest.version + "." + digest };
}

export function requireOnlineStatus(status, manifest = null) {
  if (!status || status.ok !== true || status.onlineEnabled !== true || status.configured !== true || status.maintenance === true) {
    fail("ONLINE_UNAVAILABLE", "Online Alpha ยังไม่พร้อมให้บริการ เลือก Legacy หรือกลับมาลองใหม่");
  }
  if (Number.isSafeInteger(status.appMinVersion) && status.appMinVersion > APP_BUILD
    || manifest && manifest.appBuildMin > APP_BUILD) {
    fail("BOOTSTRAP_UPDATE_REQUIRED", "ตัวเปิดเว็บเกมต้องอัปเดต กรุณาโหลดหน้าใหม่เพื่อตรวจรุ่นล่าสุด ไม่จำเป็นต้องติดตั้ง APK ใหม่สำหรับการอัปเดตเว็บนี้");
  }
  if (!Number.isSafeInteger(status.appMinVersion) || status.apiVersion !== API_VERSION
    || status.rulesetVersion !== RULESET_VERSION || !idPattern.test(status.contentVersion)
    || status.contentManifestUrl !== MANIFEST_URL || !status.endpoints || status.endpoints.state !== true || status.endpoints.commands !== true) {
    fail("VERSION_MISMATCH", "เวอร์ชันแอป เนื้อหา หรือกติกาไม่ตรงกับเซิร์ฟเวอร์ กรุณาอัปเดตก่อนเล่นออนไลน์");
  }
  if (manifest && (manifest.version !== status.contentVersion || manifest.apiVersion !== status.apiVersion
    || manifest.rulesetVersion !== status.rulesetVersion || manifest.appBuildMin > APP_BUILD)) {
    fail("VERSION_MISMATCH", "ชุดเนื้อหานี้ไม่ตรงกับเซิร์ฟเวอร์ จึงยังเปิด Online Alpha ไม่ได้");
  }
  return status;
}
export function contentBytes(value) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

