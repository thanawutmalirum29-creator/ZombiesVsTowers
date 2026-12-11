import { ROW_KEY } from "./balanceSave.js";

// A lock alone does not guarantee that WebKit has propagated another tab's
// localStorage write to this document. Keep the committed row in the same
// origin-wide IDB transaction that serializes its read/modify/write.
let database;
const REVISION = "_campaignRevision";
function storageMutex() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open("tvz-save-lock", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("writers");
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = null; };
      resolve(db);
    };
    request.onerror = () => { database = null; reject(request.error); };
  });
  return database;
}

function parseRow(raw) {
  try {
    const row = JSON.parse(raw);
    return row && typeof row === "object" && !Array.isArray(row) ? row : null;
  } catch { return null; }
}

function revisionOf(raw) {
  const n = parseRow(raw)?.[REVISION];
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function reconcile(record) {
  let raw = localStorage.getItem(ROW_KEY);
  const revision = revisionOf(raw);
  const imports = [...(record?.imports || [])];
  // Old localStorage views, including the original unversioned migration
  // source, must not overwrite a newer committed wallet or encounter.
  if (record && raw !== record.raw &&
      (revision !== null ? revision < record.revision : imports.includes(raw))) {
    raw = record.raw;
    localStorage.setItem(ROW_KEY, raw);
  } else if (revision === null && !imports.includes(raw)) {
    // Preserve compatibility with legacy localStorage saves and deliberate
    // unversioned imports. Ordinary game writes are stamped below.
    imports.push(raw);
    if (imports.length > 4) imports.shift();
  }
  return { raw, imports };
}

function transact(db, operation) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("writers", "readwrite");
    const store = tx.objectStore("writers");
    let value, failure, settled = false;
    tx.oncomplete = () => failure ? reject(failure) : resolve(value);
    tx.onabort = () => reject(failure || tx.error || new Error("Campaign save transaction aborted"));
    const request = store.get("campaign");
    request.onsuccess = () => {
      const record = request.result;
      let baseline;
      try {
        baseline = reconcile(record);
        Promise.resolve(operation()).then(
          result => { value = result; settled = true; },
          error => { failure = error; settled = true; }
        );
      } catch (error) {
        failure = error;
        settled = true;
        if (!baseline) { tx.abort(); return; }
      }

      // A few actions await the page-ownership Web Lock query. Keep this IDB
      // transaction active until the action settles; no other tab can read
      // an intermediate wallet or replay a consumed encounter ticket.
      function finish() {
        if (!settled) {
          store.get("campaign").onsuccess = finish;
          return;
        }
        try {
          const raw = localStorage.getItem(ROW_KEY);
          const row = parseRow(raw);
          if (row && raw !== record?.raw) {
            const revision = Math.max(record?.revision || 0, revisionOf(raw) || 0) + 1;
            row[REVISION] = revision;
            const committed = JSON.stringify(row);
            localStorage.setItem(ROW_KEY, committed);
            store.put({ raw: committed, revision, imports: baseline.imports }, "campaign");
          }
        } catch (error) {
          failure ||= error;
          tx.abort();
        }
      }
      finish();
    };
  });
}

export function campaignTransaction(operation) {
  if (typeof window === "undefined" || typeof window.document === "undefined") return operation();
  // Retain compatibility with unusual hosts exposing Web Locks but no IDB.
  // Modern browsers use the shared journal rather than timing-dependent
  // localStorage propagation between tabs.
  if (!globalThis.indexedDB && globalThis.navigator?.locks) {
    return navigator.locks.request("tvz-campaign-row", operation);
  }
  return storageMutex().then(db => transact(db, operation));
}
