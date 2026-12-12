import test from 'node:test';
import assert from 'node:assert/strict';
import { ContentStore } from '../assets/content-loader/store.js';
import { OnlineTransport } from '../scr/services/onlineTransport.js';

// Deterministic lifecycle faults complement the actual browser/database tests.
// This fixture never retries requests itself and records the write boundary.
function lifecycle({ transactionError, operationError, requestError, openError, manual = false } = {}) {
  const requests = [], handles = [], counts = { openings: 0, begun: 0, operations: 0, aborts: 0 };
  const indexedDB = { open() {
    counts.openings++;
    const handle = {
      closed: false,
      close() { this.closed = true; },
      transaction() {
        if (this.closed) throw new DOMException('The database connection is closing.', 'InvalidStateError');
        if (transactionError) throw transactionError;
        counts.begun++;
        let aborted = false;
        const tx = {
          error: null,
          abort() {
            if (aborted) return;
            aborted = true; counts.aborts++;
            queueMicrotask(() => tx.onabort());
          },
          objectStore() {
            const operation = () => {
              counts.operations++;
              if (operationError) throw operationError;
              const request = { result: 'original-durable-value' };
              queueMicrotask(() => {
                if (aborted) return;
                if (requestError) {
                  tx.onerror({ target: { error: requestError } });
                  tx.abort();
                } else {
                  request.onsuccess?.();
                  if (!aborted) tx.oncomplete();
                }
              });
              return request;
            };
            return { get: operation, put: operation, delete: operation };
          },
        };
        return tx;
      },
    };
    handles.push(handle);
    const request = { result: handle, error: openError };
    requests.push(request);
    if (!manual) queueMicrotask(() => openError ? request.onerror() : request.onsuccess());
    return request;
  } };
  return { indexedDB, requests, handles, counts };
}

async function withStore(kind, fixture, operation) {
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const idbDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  try {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: fixture.indexedDB });
    const store = kind === 'content' ? new ContentStore({ indexedDB: fixture.indexedDB }) : new OnlineTransport().journal;
    await operation({ store, read: () => kind === 'content' ? store.get('meta', 'state') : store.getItem('pending'),
      write: () => kind === 'content' ? store.put('meta', 'state', 'next') : store.setItem('pending', 'next') });
  } finally {
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor); else delete globalThis.window;
    if (idbDescriptor) Object.defineProperty(globalThis, 'indexedDB', idbDescriptor); else delete globalThis.indexedDB;
  }
}

for (const kind of ['journal', 'content']) {
  test(`${kind}: concurrent callers reopen one closed handle and stale events cannot forget its replacement`, async () => {
    const fixture = lifecycle();
    await withStore(kind, fixture, async ({ read }) => {
      assert.equal(await read(), 'original-durable-value');
      const stale = fixture.handles[0]; stale.close();
      assert.deepEqual(await Promise.all(Array.from({ length: 6 }, read)), Array(6).fill('original-durable-value'));
      assert.equal(fixture.counts.openings, 2);
      stale.onclose(); stale.onversionchange();
      assert.equal(await read(), 'original-durable-value');
      assert.equal(fixture.counts.openings, 2, 'late events from the old connection must not clear the replacement');
      fixture.handles[1].onclose();
      await read();
      assert.equal(fixture.counts.openings, 3, 'an abnormal close invalidates the current connection');
    });
  });

  test(`${kind}: a closing replacement stops after one reopen before any operation`, async () => {
    const cause = new DOMException('The database connection is closing.', 'InvalidStateError');
    const fixture = lifecycle({ transactionError: cause });
    await withStore(kind, fixture, async ({ write }) => {
      await assert.rejects(write(), error => error === cause);
      assert.deepEqual(fixture.counts, { openings: 2, begun: 0, operations: 0, aborts: 0 });
    });
  });

  test(`${kind}: unrelated transaction creation failures do not reopen`, async () => {
    const cause = new DOMException('Missing required object store.', 'NotFoundError');
    const fixture = lifecycle({ transactionError: cause });
    await withStore(kind, fixture, async ({ write }) => {
      await assert.rejects(write(), error => error === cause);
      assert.equal(fixture.counts.openings, 1); assert.equal(fixture.counts.operations, 0);
    });
  });

  test(`${kind}: InvalidStateError after a write transaction begins aborts without replaying the operation`, async () => {
    const cause = new DOMException('Synthetic operation failure after transaction creation.', 'InvalidStateError');
    const fixture = lifecycle({ operationError: cause });
    await withStore(kind, fixture, async ({ write }) => {
      await assert.rejects(write(), error => error === cause);
      assert.deepEqual(fixture.counts, { openings: 1, begun: 1, operations: 1, aborts: 1 });
    });
  });

  test(`${kind}: a request failure preserves its cause through rollback and never retries a started write`, async () => {
    const cause = new DOMException('Storage request failed.', 'UnknownError');
    const fixture = lifecycle({ requestError: cause });
    await withStore(kind, fixture, async ({ write }) => {
      await assert.rejects(write(), error => error === cause);
      assert.deepEqual(fixture.counts, { openings: 1, begun: 1, operations: 1, aborts: 1 });
    });
  });

  test(`${kind}: failed open is reported and only a later explicit call opens again`, async () => {
    const cause = new DOMException('Database opening failed.', 'UnknownError');
    const fixture = lifecycle({ openError: cause });
    await withStore(kind, fixture, async ({ read }) => {
      await assert.rejects(read(), error => error === cause);
      assert.equal(fixture.counts.openings, 1);
      await assert.rejects(read(), error => error === cause);
      assert.equal(fixture.counts.openings, 2); assert.equal(fixture.counts.begun, 0);
    });
  });
}

test('content: blocked opening is recoverable, and its late success closes only the obsolete handle', async () => {
  const fixture = lifecycle({ manual: true });
  await withStore('content', fixture, async ({ read }) => {
    const blocked = read();
    fixture.requests[0].onblocked();
    await assert.rejects(blocked, { code: 'STORAGE_BLOCKED' });
    const replacement = read();
    assert.equal(fixture.counts.openings, 2);
    fixture.requests[0].onsuccess();
    assert.equal(fixture.handles[0].closed, true);
    fixture.requests[1].onsuccess();
    assert.equal(await replacement, 'original-durable-value');
    assert.equal(await read(), 'original-durable-value');
    assert.equal(fixture.counts.openings, 2);
  });
});
