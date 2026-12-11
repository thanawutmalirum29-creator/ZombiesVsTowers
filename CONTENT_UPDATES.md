# Signed content updates and Online Alpha startup

The Android app is a Trusted Web Activity for the fixed production origin:

`https://zombiesvstowers.thanawutmalirum29.workers.dev`

The same web release may be exercised on the explicitly allowed staging origin:

`https://zombiesvstowers-staging.thanawutmalirum29.workers.dev`

The manifest's canonical origin remains the production identity on both environments. Localhost is allowed for development and isolated tests. No origin supplied by a query string, account response, manifest URL, or user input can change the trusted release origin.

## What the player sees

Legacy opens the existing local game. An **Online Alpha** button starts the managed content flow. A remembered online account or a return from GitHub OAuth enters this flow before importing game code. The loader checks the live `/api/status` endpoint, the manifest signature and compatible versions, then displays total content size, additional download size, reusable files, partial progress and approximate available storage. The first missing-content download requires a player action. A complete cached version starts without downloading those files again.

The loader verifies the SHA-256 of every file before a single IndexedDB transaction activates the complete release. The service worker pins each game document to that release. All subsequent game scripts, styles, art and audio come from its verified hash-addressed cache. An unlisted, missing or corrupted file fails closed instead of being replaced with an unchecked network response.

Before starting Online Alpha, the browser must successfully reach the real server with matching versions. Account initialization then checks the session and loads server-owned state. A cached content version alone never enables online play. When the browser goes offline, an API network failure occurs, or the player returns to the tab, the content gate pauses the game. Reconnection checks live health again and awaits account recovery and battle checkpoint/resume recovery before allowing play to continue. There is no periodic status polling.

Legacy remains an explicit separate choice. It preserves local saves and cannot turn local progress into online rewards. If a complete version was downloaded before, Legacy can also use it offline. Offline Online Alpha always remains blocked. A first visit still needs a network connection because no complete game has been stored yet.

## Files and responsibilities

| File | Responsibility |
| --- | --- |
| `assets/content-loader/trust.js` | Fixed public content key, allowed origins and supported bootstrap/API/ruleset versions. |
| `assets/content-loader/core.js` | Strict manifest schema, canonical JSON, ES256 verification, replay protection, path exclusions and compatibility checks. |
| `assets/content-loader/store.js` | Hash-addressed CacheStorage, IndexedDB version/partial/client records, atomic version pointer and cleanup. |
| `assets/content-loader/updater.js` | Fresh health checks, differential planning, resumable verified downloads and activation. |
| `assets/content-loader/bootstrap.js` | Player-facing gate, lifecycle handling, authentication handoff and awaited recovery callbacks. |
| `sw.js` | Per-document verified release serving; private requests always use the network. |
| `content/release.json` | Public release version, monotonically increasing sequence, compatibility and release timestamp. |
| `content/manifest.json` | Committed public signed inventory. It is produced by the owner release command. |
| `server/contentVersion.generated.js` | Public constants generated only after the signed inventory passes verification. |
| `scripts/content-release.mjs` | Inspect, sign locally with the existing external identity, or verify a release. |

The inventory groups assets into runtime, fonts, audio, styles, tower art, zombie art and world art. These are logical packs of independently hashed files. Downloading only changed files avoids fetching a large art archive again when a small script changes. Pack hashes cover the canonical file index; each file also has its own signed SHA-256 and exact byte count.

## Signature and trust boundary

The persistent release identity is ECDSA P-256 with SHA-256 (`ES256`), key ID `zvt-content-p256-c25e23d4c7c4c134`. Its public JWK is pinned in `trust.js`. The signature covers:

```text
UTF8("ZVT-CONTENT-MANIFEST-V1\n" + canonicalJSON(manifest))
```

Canonical JSON recursively sorts object keys, preserves array order and permits only plain JSON values and safe integer numbers. The signature is a 64-byte IEEE P1363 `r || s` value, encoded with unpadded base64url. The signed schema fixes the canonical origin, entry module, compatibility versions, release sequence, pack inventory, paths, MIME types, byte lengths and hashes. Private paths, duplicate entries, query strings, traversal, unexpected fields and oversized manifests/files are rejected.

`index.html`, the loader directory and the service worker form the HTTPS bootstrap trust boundary. They are deliberately outside the game inventory to avoid a self-referential signature. The browser initially trusts their TLS origin and the installed service worker. The worker stores a complete bootstrap snapshot for offline recovery; it switches the shell pointer only after all shell files have been written. Release signing protects game packs from corruption and unauthorized substitution relative to this trusted bootstrap. It does not defend against an attacker who can replace the site's HTML, worker and pinned public key. Review and protect source-control/deployment access accordingly.

The Android application signing key, Google Play upload key and content-signing key are three separate identities. A content update must never generate or replace an Android signing identity.

## Release procedure

1. Finalize and review all game, server, art and battle-rule changes. The battle kernel generator must use the same production rules that the browser and Worker execute. The release helper runs `buildBattleKernel()` before computing the inventory.
2. Edit `content/release.json`. For changed content, use both a new `version` and a strictly higher `sequence`; update the UTC `createdAt` timestamp. Keep API/ruleset compatibility synchronized with the server and loader. The signing command refuses a changed release with a reused version or sequence.
3. Inspect the public inventory:

   ```sh
   node scripts/content-release.mjs inspect
   ```

4. Sign on the owner's machine, using the existing encrypted private key and its separate password file. Supply paths through these environment variables; never put passwords on command lines:

   ```sh
   ZVT_CONTENT_SIGNING_KEY_FILE=/absolute/private/path/content-signing-encrypted.pem \
   ZVT_CONTENT_SIGNING_PASSWORD_FILE=/absolute/private/path/content-password.txt \
   node scripts/content-release.mjs sign
   ```

   The helper unlocks the key locally, checks its derived public key against the pin, signs the inventory, then verifies it again before reporting success. It never creates a key. A missing, wrong or inaccessible key fails the command. Only the public manifest and generated public server constants are written to the project.

5. Run verification and the normal build:

   ```sh
   node scripts/content-release.mjs verify
   npm run test:build
   npm run build
   ```

6. Commit the reviewed source, release configuration, signed manifest and generated public constants together. Deploy the same reviewed build to staging and verify startup, authentication and battle behavior there before enabling production.

The normal build regenerates the battle kernel, checks public-file boundaries, verifies the pinned signature and compares the signed inventory against every actual shipped game file. A missing, invalid or stale manifest stops the build. There is no unsigned build flag or automatic CI signing. CI and Cloudflare need the committed public manifest only; they never need the private signing key or its password.

If runtime content changes after signing, increment the version and sequence and sign again. Restoring an older signed inventory for release is blocked on browsers that have already accepted a later sequence. The intended rollback release is a **new higher sequence** containing the known-good content and compatible server rules.

## Download, storage and rollback details

Downloads use same-origin, credential-free, redirect-rejecting requests with `cache: no-store`. A hash query explicitly bypasses a previously pinned service-worker version while the updater fetches new bytes. At most three files download concurrently. Checkpointed partial blobs live in IndexedDB; completed verified files live in `zvt-content-blobs-v1`. No content update writes to account storage or local game-save keys.

Partial resume is conditional on the actual server response. An uncompressed response with `Accept-Ranges: bytes`, or a valid partial response, permits checkpoints. On retry, the downloader sends `Range` and a strong `If-Range` ETag when available. It validates the returned start, end, total length and ETag, then rechecks the full signed file hash. A server returning `200` instead of `206` causes a safe full restart of that file. Invalid ranges or hash mismatches discard the partial. Compressed byte streams are not resumed with decoded-byte offsets. Cloudflare/HTTP compression behavior can therefore change whether a particular file can resume; resume is not claimed for every production response.

Quota checks use `navigator.storage.estimate()` and reserve space for both a partial and its verified copy plus a safety margin. The estimate is advisory; an actual quota error still aborts activation. The player can request persistent storage and clean old content. Cleanup touches only this updater's own caches and records, preserving the active version, previous complete version, live-client pins and a recent pending update. Abandoned partials expire after seven days. Browsers may evict site storage; every cached read checks its hash and a missing file prompts repair.

Cache writes are not transactional. The updater therefore completes and verifies all new bytes first, performs a final live version check, then changes the active/previous pointers in one IndexedDB transaction. Download failure leaves the previous active release unchanged. If a newly activated signed runtime fails during startup, the worker verifies the previous release again before atomically restoring it. The highest accepted sequence is retained through this rollback. Online play still requires the server's current matching content and ruleset, so a local rollback cannot silently run old online rules. The previous complete content remains useful for explicitly chosen Legacy play.

The service worker never caches API, session, authentication, OAuth callback/result, admin or query-bearing responses. Non-GET, cross-origin and authenticated requests also bypass its content caches. Authentication return markers such as `?auth=github` remain available to account UI until it consumes the short-lived result; they never become offline HTML snapshots.

## Version and integration contract

`GET /api/status` is a public, `no-store` endpoint. `ok` means the status handler ran; `configured` means configuration exists. Neither field proves that an OAuth provider or a battle has passed a live test. The loader separately requires `onlineEnabled`, non-maintenance state, compatible `appMinVersion`, `apiVersion`, `rulesetVersion`, the exact `contentManifestUrl`, a matching `contentVersion`, and available state/command endpoints.

The current TWA has no native JavaScript version bridge or hardware-backed attestation. `APP_BUILD` is explicitly the **web bootstrap protocol build**, displayed as a web-app build. It cannot prove the installed APK version or Android signing certificate. Native minimum-version enforcement would require a separately reviewed Android change; this web release does not invent that proof.

`window.zvtContent.ensureOnlineReady()` rejects unmanaged documents with `CONTENT_RELOAD_REQUIRED`. `requestOnline()` saves the online preference and reloads through the managed gate while preserving auth return markers. `chooseLegacy()` performs an explicit reload into the separate local mode. It never switches an already-running transport to Legacy halfway through a pending online command.

`registerSynchronizer(callback)` accepts multiple async callbacks and returns an unsubscribe function. Recovery awaits every registered callback before dispatching `zvt:content-network-ready`. Account recovery delegates to the battle synchronizer so a pending checkpoint is retried with its original idempotency key and a battle's server epoch/state is resumed before simulation continues. `zvt:content-network-blocked` pauses the runtime immediately. A pre-login document without a synchronizer can recheck public health without reloading and destroying a pending Google popup callback.

## Verification and limits

Run isolated signature/download/build tests with:

```sh
node --test tests/content-loader.test.js tests/content-release.test.js tests/static-build.test.js
```

Run real Chromium service-worker and IndexedDB tests with a Playwright-installed browser, or set `CHROMIUM_PATH` to an installed Chromium executable:

```sh
node --test tests/content-browser.test.js
```

Browser fixtures use disposable ephemeral test keys and a tiny synthetic game; production code has no trust-key override. They cover complete activation, private response exclusion, zero-repeat content downloads, offline Online blocking, cached Legacy, awaited account/battle recovery, corrupt-cache refusal, rollback with retained replay protection, and a real interrupted HTTP stream resumed from an IndexedDB partial.

These tests establish loader behavior. They are not evidence of a successful real GitHub login, real server battle, production HTTP Range support, Android device installation or Google Play publication. Validate those independently against the deployed staging release and the final signed Android artifact.

Primary API references: [W3C Web Cryptography](https://www.w3.org/TR/webcrypto/), [Cache API](https://developer.mozilla.org/en-US/docs/Web/API/Cache), [HTTP Range requests](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Range_requests), and [StorageManager estimates](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/estimate).
