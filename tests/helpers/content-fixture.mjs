// Ephemeral signing identities used only by isolated unit fixtures.
import { generateKeyPairSync, sign } from 'node:crypto';
import { canonicalJSON, sha256, signingBytes, verifyEnvelope } from '../../assets/content-loader/core.js';
import { API_VERSION, APP_BUILD, CANONICAL_ORIGIN, MANIFEST_URL, RULESET_VERSION } from '../../assets/content-loader/trust.js';

export function testIdentity() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { privateKey, publicJwk: { ...publicKey.export({ format: 'jwk' }), kid: 'ephemeral-unit-test-only', alg: 'ES256', use: 'sig' } };
}
export async function testRelease(identity, { sequence = 1, values = { '/scr/main.js': 'export async function init() {}', '/assets/game.css': 'body { color: green; }' } } = {}) {
  const files = [], bodies = new Map();
  for (const url of Object.keys(values).sort()) {
    const body = typeof values[url] === 'string' ? new TextEncoder().encode(values[url]) : values[url];
    files.push({ url, bytes: body.byteLength, sha256: await sha256(body), mime: url.endsWith('.css') ? 'text/css' : url.endsWith('.json') ? 'application/json' : 'text/javascript' }); bodies.set(url, body);
  }
  const manifest = { schema: 1, origin: CANONICAL_ORIGIN, version: 'unit-content-' + sequence, sequence, appBuildMin: APP_BUILD,
    apiVersion: API_VERSION, rulesetVersion: RULESET_VERSION, createdAt: '2026-12-11T00:00:00Z', entryPoint: '/scr/main.js',
    packs: [{ id: 'unit-fixture', bytes: files.reduce((sum, file) => sum + file.bytes, 0), sha256: await sha256(new TextEncoder().encode(canonicalJSON(files))), files }] };
  const signature = sign('sha256', signingBytes(manifest), { key: identity.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const envelope = { manifest, signature: { alg: 'ES256', kid: identity.publicJwk.kid, value: signature } };
  return { release: await verifyEnvelope(envelope, { publicJwk: identity.publicJwk }), bodies };
}
export function statusFor(release, overrides = {}) {
  return { ok: true, onlineEnabled: true, configured: true, maintenance: false, appMinVersion: APP_BUILD,
    apiVersion: API_VERSION, rulesetVersion: RULESET_VERSION, contentVersion: release.manifest.version,
    contentManifestUrl: MANIFEST_URL, endpoints: { state: true, commands: true, battles: false, leaderboard: false }, ...overrides };
}
