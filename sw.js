// Bootstrap protocol build 5: signed resource, commerce and native compatibility policy; resumable in-app content updates.
import { ContentStore } from "/assets/content-loader/store.js";
import { isNeverCacheRequest, isPublicContentPath, sha256, verifyEnvelope, ContentError } from "/assets/content-loader/core.js";
import { BOOTSTRAP_PATHS } from "/assets/content-loader/trust.js";
import { createStartupImageCache } from "/assets/content-loader/startupCache.js";

const store = new ContentStore({ origin: self.location.origin });
const clientVersions = new Map();
const shells = new Set(BOOTSTRAP_PATHS);
const startupImages = createStartupImageCache({ origin: self.location.origin });

async function cacheBootstrap() {
  // Bootstrap integrity is the HTTPS/SW trust boundary; game packs have a separate pinned signer.
  const responses = [];
  for (const path of BOOTSTRAP_PATHS) {
    // Workers Static Assets canonically redirects /index.html to /. Fetch the
    // public root directly, while retaining the stable /index.html cache key.
    // Redirects remain forbidden for every bootstrap response.
    const requestPath = path === "/index.html" ? "/" : path;
    const response = await fetch(requestPath, { credentials: "omit", cache: "no-store", redirect: "error" });
    if (!response.ok || response.redirected || /private|no-store/i.test(response.headers.get("Cache-Control") || "")) {
      throw new Error("Public bootstrap could not be cached safely.");
    }
    const body = new Uint8Array(await response.arrayBuffer());
    responses.push({ path, body, mime: response.headers.get("Content-Type") || "application/octet-stream", hash: await sha256(body) });
  }
  const digest = await sha256(new TextEncoder().encode(responses.map(row => row.path + ":" + row.hash).join("\n")));
  const name = "zvt-content-shell-v1-" + digest;
  const cache = await caches.open(name);
  for (const { path, body, mime } of responses) await cache.put(path, new Response(body, { headers: { "Content-Type": mime, "Cache-Control": "no-store" } }));
  // A shell is visible offline only after every bootstrap file has been written.
  await store.put("meta", "shell", { name });
}

self.addEventListener("install", event => event.waitUntil(cacheBootstrap().then(() => self.skipWaiting())));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

async function verifiedVersion(id) {
  const record = await store.version(id);
  if (record?.state !== "complete") throw new ContentError("CACHE_INCOMPLETE", "ชุดเนื้อหายังไม่พร้อมใช้งาน");
  const release = await verifyEnvelope(record.envelope);
  if (release.id !== id || release.digest !== record.digest) throw new ContentError("INVALID_SIGNATURE", "ข้อมูลชุดเนื้อหาในเครื่องไม่ถูกต้อง");
  return release;
}

async function allFilesPresent(release) {
  for (const file of release.files) if (!await store.readBlob(file)) throw new ContentError("CACHE_INCOMPLETE", "ชุดเนื้อหาไม่ครบหรือมีไฟล์เสียหาย");
}

self.addEventListener("message", event => {
  const port = event.ports?.[0];
  const data = event.data;
  if (!event.source?.id || (!port && data?.type !== "ZVT_STARTUP_IMAGES")) return;
  event.waitUntil((async () => {
    try {
      const client = await self.clients.get(event.source.id);
      if (!client || new URL(client.url).origin !== self.location.origin) throw new Error("Invalid content client.");
      if (data?.type === "ZVT_STARTUP_IMAGES") {
        // Only a same-origin live window can promote the exact public artwork
        // it already requested before its first service worker took control.
        if (client.type !== "window") throw new Error("Invalid startup image client.");
        const result = await startupImages.promote(data.urls);
        port?.postMessage(result);
      } else if (data?.type === "ZVT_CONTENT_PIN") {
        if (!["online", "legacy"].includes(data.mode)) throw new Error("Invalid content mode.");
        const release = await verifiedVersion(data.version);
        await allFilesPresent(release);
        const pin = { id: client.id, version: release.id, mode: data.mode, updatedAt: Date.now() };
        await store.put("clients", client.id, pin);
        clientVersions.set(client.id, { ...pin, release, files: new Map(release.files.map(file => [file.url, file])) });
        port.postMessage({ ok: true, version: release.manifest.version });
      } else if (data?.type === "ZVT_CONTENT_UNPIN") {
        await store.remove("clients", client.id); clientVersions.delete(client.id); port.postMessage({ ok: true });
      } else if (data?.type === "ZVT_CONTENT_CLEANUP") {
        if (!navigator.locks) throw new Error("Content cleanup needs browser Web Locks.");
        const result = await navigator.locks.request("zvt-content-update", async () => {
          const live = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
          return store.cleanup(live.map(value => value.id));
        });
        const shell = await store.get("meta", "shell");
        // Only our own bootstrap caches are eligible; never touch account or unrelated site storage.
        for (const name of await caches.keys()) if (name.startsWith("zvt-content-shell-v1-") && name !== shell?.name) await caches.delete(name);
        port.postMessage({ ok: true, ...result });
      } else if (data?.type === "ZVT_CONTENT_ROLLBACK") {
        const state = await store.state();
        if (!state.previous || state.active !== data.failedVersion) { port.postMessage({ ok: true, rolledBack: false }); return; }
        const previous = await verifiedVersion(state.previous);
        await allFilesPresent(previous);
        const restored = await store.rollback(data.failedVersion);
        port.postMessage({ ok: true, rolledBack: Boolean(restored), version: restored ? previous.manifest.version : null });
      } else throw new Error("Unknown content request.");
    } catch (error) { port?.postMessage({ ok: false, code: error.code || (data?.type === "ZVT_STARTUP_IMAGES" ? "STARTUP_IMAGE_ERROR" : "CONTENT_ERROR"), message: error.message }); }
  })());
});

async function pinFor(clientId) {
  if (!clientId) return null;
  if (clientVersions.has(clientId)) return clientVersions.get(clientId);
  const pin = await store.get("clients", clientId);
  if (!pin) return null;
  const release = await verifiedVersion(pin.version);
  const value = { ...pin, release, files: new Map(release.files.map(file => [file.url, file])) };
  clientVersions.set(clientId, value);
  return value;
}

function bytesResponse(file, bytes, range) {
  const headers = { "Content-Type": file.mime, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes" };
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const start = match?.[1] ? Number(match[1]) : Math.max(0, bytes.length - Number(match?.[2]));
    const end = match?.[1] ? (match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1) : bytes.length - 1;
    if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || start < 0 || start >= bytes.length || end < start) {
      return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${bytes.length}` } });
    }
    return new Response(bytes.slice(start, end + 1), { status: 206, headers: { ...headers, "Content-Length": String(end - start + 1), "Content-Range": `bytes ${start}-${end}/${bytes.length}` } });
  }
  return new Response(bytes, { headers: { ...headers, "Content-Length": String(bytes.length) } });
}

async function serveContent(event, url) {
  const pin = await pinFor(event.clientId);
  if (!pin) return fetch(event.request);
  const file = pin.files.get(url.pathname);
  if (!file) throw new ContentError("UNLISTED_CONTENT", "ไฟล์นี้ไม่อยู่ในชุดเนื้อหาที่ตรวจลายเซ็นแล้ว");
  const bytes = await store.readBlob(file);
  if (!bytes) throw new ContentError("CACHE_INCOMPLETE", "ไฟล์เกมในเครื่องหายไปหรือเสียหาย ต้องตรวจชุดเนื้อหาใหม่");
  return bytesResponse(file, bytes, event.request.headers.get("Range"));
}

async function serveBootstrap(request, path) {
  try { return await fetch(request, { cache: "no-store" }); }
  catch (error) {
    const shell = await store.get("meta", "shell");
    const cache = shell ? await caches.open(shell.name) : null;
    const response = await cache?.match(path);
    if (response) return response;
    throw error;
  }
}

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  // This exact public-image exception is evaluated before the blanket query
  // guard. Every API/auth/account/unknown/query-bearing request keeps that guard.
  if (startupImages.match(event.request)) {
    event.respondWith(startupImages.serve(event.request, { waitUntil: pending => event.waitUntil(pending) }));
    return;
  }
  if (isNeverCacheRequest(event.request, self.location.origin)) {
    // Includes every API, OAuth callback, session, admin path and query-bearing URL.
    event.respondWith(fetch(event.request, { cache: "no-store" }));
    return;
  }
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  if (shells.has(path)) { event.respondWith(serveBootstrap(event.request, path)); return; }
  if (!isPublicContentPath(path)) return;
  event.respondWith(serveContent(event, url).catch(async error => {
    const client = await self.clients.get(event.clientId);
    client?.postMessage({ type: "ZVT_CONTENT_INVALID", code: error.code || "CONTENT_ERROR" });
    return new Response("Verified game content is unavailable. Open the content updater.", { status: 503, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
  }));
});
