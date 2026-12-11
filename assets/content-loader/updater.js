import { ContentError, LIMITS, requireOnlineStatus, verifyEnvelope } from "./core.js";
import { MANIFEST_URL } from "./trust.js";

const checkpointBytes = 512 * 1024;
const strongETag = value => typeof value === "string" && /^"[^"\r\n]*"$/.test(value) ? value : null;
const downloadFailure = error => error && typeof error === "object" ? error
  : new ContentError("DOWNLOAD_FAILED", "ดาวน์โหลดชุดเนื้อหาไม่สำเร็จ กรุณาลองอีกครั้ง");

export async function readBoundedJSON(response, maximum) {
  if (!response.ok || response.redirected || !response.headers.get("Content-Type")?.toLowerCase().includes("application/json")) {
    throw new ContentError("INVALID_RESPONSE", "เซิร์ฟเวอร์ส่งข้อมูลอัปเดตไม่ครบถ้วน");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new ContentError("INVALID_RESPONSE", "เบราว์เซอร์ไม่รองรับการอ่านข้อมูลอัปเดต");
  const chunks = []; let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > maximum) throw new ContentError("RESPONSE_TOO_LARGE", "ข้อมูลอัปเดตมีขนาดเกินกำหนด");
      chunks.push(value);
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  const data = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)); }
  catch { throw new ContentError("INVALID_RESPONSE", "ข้อมูลอัปเดตไม่ใช่ JSON ที่ถูกต้อง"); }
}

export class ContentUpdater {
  constructor({ store, fetcher = (...args) => fetch(...args), publicJwk, origin = globalThis.location?.origin,
    acquireLock = callback => navigator.locks.request("zvt-content-update", callback), onProgress = () => {}, onStatus = () => {} } = {}) {
    this.store = store; this.fetcher = fetcher; this.publicJwk = publicJwk; this.origin = origin;
    this.acquireLock = acquireLock; this.onProgress = onProgress; this.onStatus = onStatus;
  }
  async requestJSON(path, maximum, signal) {
    const controller = new AbortController(), abort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true }); if (signal?.aborted) abort();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await this.fetcher(new URL(path, this.origin), { credentials: "omit", cache: "no-store", redirect: "error",
        headers: { Accept: "application/json" }, signal: controller.signal });
      return await readBoundedJSON(response, maximum);
    } catch (error) {
      if (error instanceof ContentError || signal?.aborted) throw error;
      throw new ContentError("NETWORK_REQUIRED", "ต้องเชื่อมต่อเซิร์ฟเวอร์จริงก่อนเปิด Online Alpha");
    } finally { clearTimeout(timeout); signal?.removeEventListener("abort", abort); }
  }
  async status({ signal, manifest } = {}) {
    const status = await this.requestJSON("/api/status", 64 * 1024, signal);
    this.onStatus(status);
    return requireOnlineStatus(status, manifest);
  }
  async release(status, { signal } = {}) {
    const envelope = await this.requestJSON(MANIFEST_URL, LIMITS.manifestBytes, signal);
    const state = await this.store.state();
    const release = await verifyEnvelope(envelope, { publicJwk: this.publicJwk, highestSequence: state.highestSequence, highestDigest: state.highestDigest });
    requireOnlineStatus(status, release.manifest);
    return release;
  }
  async plan(release) {
    const unique = new Map(release.files.map(file => [file.sha256, file]));
    const missing = [], reused = new Set(); let resumedBytes = 0, missingBytes = 0;
    for (const file of unique.values()) {
      if (await this.store.readBlob(file)) reused.add(file.sha256);
      else {
        missing.push(file); missingBytes += file.bytes;
        resumedBytes += (await this.store.partial(file))?.received || 0;
      }
    }
    return { missing, missingBytes, resumedBytes, downloadBytes: missingBytes - resumedBytes,
      reusedFiles: release.files.filter(file => reused.has(file.sha256)).length, totalFiles: release.files.length,
      totalBytes: release.totalBytes, packCount: release.manifest.packs.length };
  }
  async download(file, { signal, progress = () => {} } = {}) {
    let previous = await this.store.partial(file);
    let offset = previous?.received || 0;
    const headers = new Headers();
    if (offset) { headers.set("Range", `bytes=${offset}-`); if (previous.etag) headers.set("If-Range", previous.etag); }
    const controller = new AbortController(), abort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true }); if (signal?.aborted) abort();
    let timeout, reader, received = offset, checkpoint = offset, parts = previous ? [previous.blob] : [], ranges = false, etag = null;
    const touch = () => { clearTimeout(timeout); timeout = setTimeout(() => controller.abort(), 30000); };
    const save = async () => {
      if (ranges && received > checkpoint && received < file.bytes) {
        const blob = new Blob(parts); await this.store.savePartial(file, { blob, received, ranges, etag });
        parts = [blob]; checkpoint = received;
      }
    };
    try {
      touch();
      // The hash query explicitly bypasses the SW's serving cache, including an older pinned client.
      const url = new URL(file.url, this.origin); url.searchParams.set("__zvt_content", file.sha256);
      const response = await this.fetcher(url, { headers, credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal });
      if (response.redirected || ![200, 206].includes(response.status)) throw new ContentError("DOWNLOAD_FAILED", "ดาวน์โหลดชุดเนื้อหาไม่สำเร็จ กรุณาลองอีกครั้ง");
      etag = strongETag(response.headers.get("ETag"));
      const encoding = response.headers.get("Content-Encoding");
      ranges = (!encoding || encoding === "identity") && (response.headers.get("Accept-Ranges")?.toLowerCase() === "bytes" || response.status === 206);
      if (response.status === 206) {
        const range = /^bytes ([0-9]+)-([0-9]+)\/([0-9]+)$/.exec(response.headers.get("Content-Range") || "");
        if (!offset || !ranges || !range || Number(range[1]) !== offset || Number(range[2]) !== file.bytes - 1
          || Number(range[3]) !== file.bytes || (previous.etag && previous.etag !== etag)) {
          throw new ContentError("INVALID_RANGE", "ข้อมูลดาวน์โหลดต่อไม่ตรงกับไฟล์เดิม ต้องเริ่มไฟล์นี้ใหม่");
        }
      } else if (offset) {
        // Servers may legitimately ignore Range or answer 200 after If-Range changed.
        progress({ file, restartedBytes: offset }); offset = received = checkpoint = 0; previous = null; parts = [];
        await this.store.remove("partials", file.sha256);
      }
      reader = response.body?.getReader();
      if (!reader) throw new ContentError("DOWNLOAD_FAILED", "อ่านข้อมูลดาวน์โหลดไม่ได้");
      while (true) {
        signal?.throwIfAborted(); touch();
        const { done, value } = await reader.read(); if (done) break;
        received += value.byteLength;
        if (received > file.bytes) throw new ContentError("SIZE_MISMATCH", "ไฟล์มีขนาดไม่ตรงกับรายการที่ลงลายเซ็นไว้");
        parts.push(value); progress({ file, received, transferred: value.byteLength });
        if (received - checkpoint >= checkpointBytes) await save();
      }
      if (received !== file.bytes) throw new ContentError("DOWNLOAD_INTERRUPTED", "ดาวน์โหลดขาดช่วง สามารถลองต่อจากส่วนที่เก็บไว้ได้");
      const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
      await this.store.writeBlob(file, bytes);
      progress({ file, complete: true, received });
    } catch (error) {
      const failure = downloadFailure(error);
      if (["INVALID_RANGE", "HASH_MISMATCH", "SIZE_MISMATCH"].includes(failure.code)) await this.store.remove("partials", file.sha256);
      else await save().catch(() => {});
      if (failure.name === "QuotaExceededError") throw new ContentError("STORAGE_QUOTA", "พื้นที่เก็บข้อมูลเต็ม ชุดที่ใช้อยู่ยังไม่ถูกเปลี่ยน");
      throw failure;
    } finally {
      clearTimeout(timeout); controller.abort(); await reader?.cancel().catch(() => {});
      signal?.removeEventListener("abort", abort);
    }
  }
  async install(release, { signal } = {}) {
    return this.acquireLock(async () => {
      signal?.throwIfAborted();
      const before = await this.store.state();
      // Recheck after the cross-tab lock, not just when the manifest was first fetched.
      release = await verifyEnvelope(release.envelope, { publicJwk: this.publicJwk, highestSequence: before.highestSequence, highestDigest: before.highestDigest });
      await this.status({ signal, manifest: release.manifest });
      await this.store.stage(release);
      await this.store.cleanup();
      const plan = await this.plan(release);
      await this.store.assertSpace(plan.missingBytes);
      this.onProgress({ phase: "downloading", plan, receivedBytes: 0, completedFiles: 0 });
      const controller = new AbortController(), abort = () => controller.abort(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true }); if (signal?.aborted) abort();
      let cursor = 0, receivedBytes = 0, completedFiles = 0, failure;
      const worker = async () => {
        while (cursor < plan.missing.length && !controller.signal.aborted) {
          const file = plan.missing[cursor++];
          try {
            await this.download(file, { signal: controller.signal, progress: event => {
              receivedBytes += event.transferred || 0;
              if (event.restartedBytes) plan.downloadBytes += event.restartedBytes;
              if (event.complete) completedFiles++;
              this.onProgress({ phase: "downloading", plan, receivedBytes, completedFiles, file: event.file.url });
            } });
          } catch (error) { failure ||= downloadFailure(error); controller.abort(); }
        }
      };
      try {
        await Promise.all(Array.from({ length: Math.min(3, Math.max(1, plan.missing.length)) }, worker));
        if (failure) throw failure;
        signal?.throwIfAborted();
        this.onProgress({ phase: "verifying", plan, receivedBytes, completedFiles });
        // Cache writes are not transactional. Verify the entire new version before the one atomic IDB pointer update.
        for (const file of release.files) if (!await this.store.readBlob(file)) throw new ContentError("CACHE_INCOMPLETE", "ชุดเนื้อหายังไม่ครบ จึงยังไม่เปลี่ยนเวอร์ชันที่ใช้");
        await this.status({ signal, manifest: release.manifest });
        const state = await this.store.activate(release);
        this.onProgress({ phase: "complete", plan, receivedBytes, completedFiles });
        return { release, state, changed: before.active !== release.id };
      } finally { signal?.removeEventListener("abort", abort); }
    });
  }
}
