import { ContentError, sha256 } from "./core.js";

export const DATABASE_NAME = "zvt-content-v1";
export const BLOB_CACHE_NAME = "zvt-content-blobs-v1";
const emptyState = () => ({ active: null, previous: null, highestSequence: 0, highestDigest: null });
const storageFailure = error => error && typeof error === "object" ? error
  : new ContentError("STORAGE_FAILED", "บันทึกชุดเนื้อหาไม่สำเร็จ");

export class ContentStore {
  constructor({ indexedDB = globalThis.indexedDB, caches = globalThis.caches, origin = globalThis.location?.origin, storage = globalThis.navigator?.storage } = {}) {
    this.indexedDB = indexedDB; this.caches = caches; this.origin = origin; this.storage = storage;
    this.database = null;
  }
  open() {
    if (this.database) return this.database;
    const opening = new Promise((resolve, reject) => {
      let failed = false;
      const fail = error => { failed = true; reject(error); };
      const request = this.indexedDB.open(DATABASE_NAME, 1);
      request.onupgradeneeded = () => {
        for (const name of ["meta", "versions", "partials", "clients"]) request.result.createObjectStore(name);
      };
      request.onsuccess = () => {
        const db = request.result;
        if (failed) { db.close(); return; }
        const forget = () => { if (this.database === opening) this.database = null; };
        db.onclose = forget;
        db.onversionchange = () => { forget(); db.close(); };
        resolve(db);
      };
      request.onerror = () => fail(storageFailure(request.error));
      request.onblocked = () => fail(new ContentError("STORAGE_BLOCKED", "ปิดแท็บเกมอื่นแล้วลองอีกครั้ง"));
    });
    this.database = opening;
    opening.catch(() => { if (this.database === opening) this.database = null; });
    return opening;
  }
  async transaction(stores, mode, callback) {
    let tx;
    for (let attempt = 0; attempt < 2; attempt++) {
      const opening = this.open(), db = await opening;
      try { tx = db.transaction(stores, mode); break; }
      catch (error) {
        if (error?.name !== "InvalidStateError") throw error;
        if (this.database === opening) this.database = null;
        try { db.close(); } catch { /* The stale handle may already be closed. */ }
        // Safe only before callback/transaction creation. Errors after this
        // boundary keep their original result and never retry a write.
        if (attempt) throw error;
      }
    }
    return new Promise((resolve, reject) => {
      let value, failure;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(storageFailure(failure || tx.error));
      // A request's error bubbles before the default action aborts its transaction.
      // tx.error can still be null here (including in WebKit). Do not suppress that
      // abort or settle early: callers must observe the original error AFTER rollback.
      tx.onerror = event => { failure ||= event.target?.error || tx.error; };
      try { callback(tx, result => { value = result; }); }
      catch (error) {
        failure = storageFailure(error);
        try { tx.abort(); } catch { reject(failure); }
      }
    });
  }
  async get(store, key) {
    return this.transaction([store], "readonly", (tx, done) => {
      const request = tx.objectStore(store).get(key); request.onsuccess = () => done(request.result ?? null);
    });
  }
  async put(store, key, value) { return this.transaction([store], "readwrite", tx => tx.objectStore(store).put(value, key)); }
  async remove(store, key) { return this.transaction([store], "readwrite", tx => tx.objectStore(store).delete(key)); }
  async all(store) {
    return this.transaction([store], "readonly", (tx, done) => {
      const request = tx.objectStore(store).getAll(); request.onsuccess = () => done(request.result);
    });
  }
  async state() { return await this.get("meta", "state") || emptyState(); }
  async version(id) { return id ? this.get("versions", id) : null; }
  async active() { return this.version((await this.state()).active); }
  blobURL(hash) { return `${this.origin}/__zvt_content__/sha256/${hash}`; }
  async readBlob(file, { verify = true } = {}) {
    const cache = await this.caches.open(BLOB_CACHE_NAME);
    const response = await cache.match(this.blobURL(file.sha256));
    if (!response) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength !== file.bytes || (verify && await sha256(bytes) !== file.sha256)) {
      await cache.delete(this.blobURL(file.sha256));
      return null;
    }
    return bytes;
  }
  async writeBlob(file, bytes) {
    if (bytes.byteLength !== file.bytes || await sha256(bytes) !== file.sha256) throw new ContentError("HASH_MISMATCH", "ไฟล์ที่ดาวน์โหลดไม่ตรงกับลายเซ็นชุดเนื้อหา");
    const cache = await this.caches.open(BLOB_CACHE_NAME);
    const url = this.blobURL(file.sha256);
    // WebKit can retain a record whose body was lost on navigation: match()
    // misses it while put() silently updates the unreadable record. Delete
    // only that missing hash entry before writing the newly verified bytes.
    // Existing readable files and all other cache/account data are retained.
    if (!await cache.match(url)) await cache.delete(url);
    await cache.put(url, new Response(bytes, { headers: {
      "Content-Type": file.mime, "Content-Length": String(file.bytes), "X-ZVT-SHA256": file.sha256, "Cache-Control": "no-store",
    } }));
    await this.remove("partials", file.sha256);
  }
  async partial(file) {
    const value = await this.get("partials", file.sha256);
    if (!value || value.hash !== file.sha256 || value.total !== file.bytes || !Number.isSafeInteger(value.received)
      || value.received <= 0 || value.received >= file.bytes || !value.ranges || Date.now() - value.updatedAt > 7 * 86400000) return null;
    // Keep older Blob checkpoints readable, but persist only ArrayBuffers now.
    // WebKit's ephemeral IndexedDB cannot store Blob/File-backed values.
    const blob = value.bytes instanceof ArrayBuffer ? new Blob([value.bytes]) : value.blob;
    if (!(blob instanceof Blob) || blob.size !== value.received) return null;
    return { blob, received: value.received, ranges: true, etag: value.etag };
  }
  async savePartial(file, value) {
    if (!value.ranges || !Number.isSafeInteger(value.received) || value.received <= 0 || value.received >= file.bytes) return;
    if (!(value.blob instanceof Blob) || value.blob.size !== value.received) throw new ContentError("INVALID_PARTIAL", "ข้อมูลดาวน์โหลดต่อไม่ครบถ้วน");
    // Finish the asynchronous conversion before opening the write transaction.
    const bytes = await value.blob.arrayBuffer();
    await this.put("partials", file.sha256, { hash: file.sha256, total: file.bytes, bytes,
      received: value.received, ranges: true, etag: value.etag, updatedAt: Date.now() });
  }
  async stage(release) { await this.put("meta", "pending", { ...release, createdAt: Date.now() }); }
  async activate(release) {
    // All async hashing and CacheStorage writes must finish BEFORE this transaction.
    return this.transaction(["meta", "versions"], "readwrite", (tx, done) => {
      const meta = tx.objectStore("meta"), versions = tx.objectStore("versions");
      const request = meta.get("state");
      request.onsuccess = () => {
        const old = request.result || emptyState();
        if (release.manifest.sequence < old.highestSequence
          || (release.manifest.sequence === old.highestSequence && old.highestDigest && old.highestDigest !== release.digest)) { tx.abort(); return; }
        const next = { active: release.id, previous: old.active === release.id ? old.previous : old.active,
          highestSequence: release.manifest.sequence, highestDigest: release.digest };
        versions.put({ id: release.id, envelope: release.envelope, digest: release.digest, state: "complete", completedAt: Date.now() }, release.id);
        meta.put(next, "state"); meta.delete("pending"); done(next);
      };
    });
  }
  async rollback(failedId) {
    return this.transaction(["meta", "versions"], "readwrite", (tx, done) => {
      const meta = tx.objectStore("meta"), request = meta.get("state");
      request.onsuccess = () => {
        const state = request.result || emptyState();
        if (state.active !== failedId || !state.previous) { done(null); return; }
        const prior = tx.objectStore("versions").get(state.previous);
        prior.onsuccess = () => {
          if (prior.result?.state !== "complete") { done(null); return; }
          const next = { ...state, active: state.previous, previous: state.active };
          // Highest accepted sequence is retained: rollback cannot authorize a replay.
          meta.put(next, "state"); done(next.active);
        };
      };
    });
  }
  async estimate() {
    try { return await this.storage?.estimate() || {}; } catch { return {}; }
  }
  async assertSpace(missingBytes) {
    const { usage, quota } = await this.estimate();
    // Allow a verified cache copy and a resumable partial during the same update.
    if (Number.isFinite(quota) && Number.isFinite(usage) && quota - usage < missingBytes * 2 + 5 * 1024 * 1024) {
      throw new ContentError("STORAGE_QUOTA", "พื้นที่เก็บเนื้อหาไม่พอ ล้างชุดเก่าที่ไม่ได้ใช้หรือเพิ่มพื้นที่ว่าง แล้วลองอีกครั้ง");
    }
  }
  async cleanup(liveClientIds = null) {
    const state = await this.state(), pending = await this.get("meta", "pending");
    const clients = await this.all("clients");
    const retained = new Set([state.active, state.previous].filter(Boolean));
    for (const client of clients) {
      if (liveClientIds ? liveClientIds.includes(client.id) : Date.now() - client.updatedAt < 86400000) retained.add(client.version);
      else await this.remove("clients", client.id);
    }
    const hashes = new Set();
    let removedVersions = 0;
    for (const version of await this.all("versions")) {
      if (retained.has(version.id)) for (const pack of version.envelope.manifest.packs) for (const file of pack.files) hashes.add(file.sha256);
      else { await this.remove("versions", version.id); removedVersions++; }
    }
    if (pending && Date.now() - pending.createdAt < 7 * 86400000) {
      for (const file of pending.files) hashes.add(file.sha256);
    } else if (pending) await this.remove("meta", "pending");
    for (const partial of await this.all("partials")) {
      if (!hashes.has(partial.hash) || Date.now() - partial.updatedAt > 7 * 86400000) await this.remove("partials", partial.hash);
    }
    const cache = await this.caches.open(BLOB_CACHE_NAME);
    let removedBlobs = 0;
    for (const request of await cache.keys()) {
      if (!hashes.has(new URL(request.url).pathname.split("/").at(-1))) { await cache.delete(request); removedBlobs++; }
    }
    return { removedVersions, removedBlobs };
  }
}
