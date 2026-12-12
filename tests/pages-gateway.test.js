import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getConfig } from '../server/config.js';
import { pagesOrigin } from '../server/appOrigins.js';
import { requireOrigin, sha256 } from '../server/security.js';
import { createApp } from '../server/index.js';
import { createOnlineEnv } from './helpers/online-env.mjs';
import { onRequest } from '../functions/api/[[path]].js';
import { onRequest as gitGateway } from '../pages/functions/api/[[path]].js';

const ORIGINAL = 'https://zombiesvstowers.thanawutmalirum29.workers.dev';
const PAGES = 'https://zvt-play-20261212.pages.dev';
const runtime = { APP_ORIGIN: ORIGINAL, PAGES_ORIGIN: PAGES, ENVIRONMENT: 'production' };
const request = (origin = PAGES, path = '/api/state', init = {}) => new Request(origin + path, init);

test('only the exact configured Pages production origin joins the unchanged canonical origin', () => {
  assert.equal(getConfig(runtime).origin, ORIGINAL);
  assert.equal(getConfig(runtime, request(ORIGINAL)).origin, ORIGINAL);
  assert.equal(getConfig(runtime, request()).origin, PAGES);
  for (const origin of ['https://other.pages.dev', 'https://preview.zvt-play-20261212.pages.dev',
    'https://zvt-play-20261212.pages.dev.evil.example', 'http://zvt-play-20261212.pages.dev', 'https://zvt-play-20261212.pages.dev:8443']) {
    assert.throws(() => getConfig(runtime, request(origin, '/api/config', {
      headers: { Origin: PAGES, 'X-Forwarded-Host': new URL(PAGES).hostname, 'X-Forwarded-Proto': 'https' },
    })), error => error.code === 'INVALID_ORIGIN');
  }
  for (const origin of ['*', 'https://*.pages.dev', PAGES + '/', PAGES + '?trusted=true', PAGES + '#trusted',
    'https://user:secret@zvt-play-20261212.pages.dev', 'https://preview.zvt-play-20261212.pages.dev']) assert.equal(pagesOrigin(origin), '');
  for (const environment of ['development', 'staging'])
    assert.throws(() => getConfig({ ...runtime, ENVIRONMENT: environment }, request()), error => error.code === 'INVALID_ORIGIN');
  const config = getConfig(runtime, request());
  assert.doesNotThrow(() => requireOrigin(request(PAGES, '/api/commands', { method: 'POST',
    headers: { Origin: PAGES, 'Sec-Fetch-Site': 'same-origin' } }), config));
  for (const headers of [{ Origin: ORIGINAL }, { Origin: PAGES, 'Sec-Fetch-Site': 'cross-site' }])
    assert.throws(() => requireOrigin(request(PAGES, '/api/commands', { method: 'POST', headers }), config));
});

test('Google stays available on the original origin while Pages needs an explicit provider-origin gate', async t => {
  const env = { ...runtime, ONLINE_ENABLED: 'true', GOOGLE_CLIENT_ID: 'test-google-client',
    GITHUB_CLIENT_ID: 'test-github-client', GITHUB_CLIENT_SECRET: 'test-github-secret',
    TURNSTILE_SITE_KEY: 'test-turnstile-site', TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
    PAGES_GOOGLE_ENABLED: 'false', DB: { prepare() { throw Error('Disabled Pages Google login must not access D1'); } } };
  assert.deepEqual(getConfig(env, request(ORIGINAL)).authProviders, { google: true, github: true });
  assert.deepEqual(getConfig(env, request(PAGES)).authProviders, { google: false, github: true });
  assert.equal(getConfig(env).authProviders.google, true);
  for (const value of [undefined, '', 'false', 'TRUE', 'yes', 1])
    assert.equal(getConfig({ ...env, PAGES_GOOGLE_ENABLED: value }, request(PAGES)).authProviders.google, false);
  assert.equal(getConfig({ ...env, PAGES_GOOGLE_ENABLED: 'true' }, request(PAGES)).authProviders.google, true);
  assert.equal(getConfig({ ...env, GOOGLE_CLIENT_ID: '', PAGES_GOOGLE_ENABLED: 'true' }, request(PAGES)).authProviders.google, false);

  let providerCalls = 0;
  const app = createApp({ fetcher() { providerCalls++; throw Error('Disabled Pages Google must not contact a provider'); } });
  for (const path of ['/api/auth/nonce', '/api/auth/google']) {
    const response = await app.fetch(request(PAGES, path, { method: 'POST', body: '{}',
      headers: { Origin: PAGES, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' } }), env);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, 'AUTH_NOT_CONFIGURED');
  }
  assert.equal(providerCalls, 0);

  const fixture = await createOnlineEnv({ env: { ...runtime, PAGES_GOOGLE_ENABLED: 'false',
    GITHUB_CLIENT_ID: 'test-github-client', GITHUB_CLIENT_SECRET: 'test-github-secret' } });
  t.after(fixture.close);
  const original = await fixture.client().login('existing-google-identity');
  assert.equal(original.status, 200, original.text);
  const canonicalConfig = await fixture.app.fetch(request(ORIGINAL, '/api/config'), fixture.env);
  const canonical = await canonicalConfig.json();
  assert.equal(canonical.authProviders.google, true); assert.equal(canonical.googleClientId, fixture.env.GOOGLE_CLIENT_ID);
  const pagesConfig = await fixture.app.fetch(request(PAGES, '/api/config'), fixture.env);
  const pages = await pagesConfig.json();
  assert.deepEqual(pages.authProviders, { github: true, google: false }); assert.equal(pages.googleClientId, '');
  assert.equal(pages.configured, true);
  const enabledConfig = await fixture.app.fetch(request(PAGES, '/api/config'), { ...fixture.env, PAGES_GOOGLE_ENABLED: 'true' });
  assert.equal((await enabledConfig.json()).authProviders.google, true);
  const nonce = await fixture.app.fetch(request(PAGES, '/api/auth/nonce', { method: 'POST', body: '{}',
    headers: { Origin: PAGES, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' } }),
  { ...fixture.env, PAGES_GOOGLE_ENABLED: 'true' });
  assert.equal(nonce.status, 200, await nonce.clone().text());
  assert.match(nonce.headers.get('Set-Cookie'), /^__Host-tvz_login=/);
});

test('gateway preserves the exact same-origin request, cookies and OAuth response without retry or external fetch', async () => {
  const seen = [], payload = JSON.stringify({ command: 'claimDailyLogin', args: [], expectedRevision: 7, idempotencyKey: 'unchanged-request-identity' });
  const headers = { Origin: PAGES, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json',
    Cookie: '__Host-tvz_session=synthetic', 'X-CSRF-Token': 'synthetic-csrf', 'X-Player-ID': 'synthetic-player', 'CF-Connecting-IP': '198.18.1.1' };
  const env = { PAGES_ORIGIN: PAGES, GAME_SERVICE: { async fetch(wire) {
    seen.push({ url: wire.url, method: wire.method, headers: Object.fromEntries(wire.headers), body: await wire.text(), redirect: wire.redirect });
    const response = Response.json({ ok: true });
    response.headers.append('Set-Cookie', '__Host-tvz_session=synthetic; Secure; HttpOnly; SameSite=Strict; Path=/');
    response.headers.append('Set-Cookie', '__Host-tvz_login=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return response;
  } } };
  const answer = await onRequest({ env, request: request(PAGES, '/api/commands', { method: 'POST', headers, body: payload }) });
  assert.equal(answer.status, 200); assert.equal(answer.headers.get('Cache-Control'), 'no-store');
  assert.equal(answer.headers.getSetCookie().length, 2);
  assert.deepEqual(seen, [{ url: PAGES + '/api/commands', method: 'POST', headers: Object.fromEntries(new Headers(headers)), body: payload, redirect: 'manual' }]);
  assert.equal(answer.headers.has('Access-Control-Allow-Origin'), false);
  const redirect = await onRequest({ request: request(PAGES, '/api/auth/github/callback?state=synthetic'), env: {
    PAGES_ORIGIN: PAGES, GAME_SERVICE: { fetch: async () => new Response(null, { status: 303, headers: { Location: '/?auth=github' } }) },
  } });
  assert.equal(redirect.status, 303); assert.equal(redirect.headers.get('Location'), '/?auth=github');
  let calls = 0;
  const outage = await onRequest({ request: request(), env: { PAGES_ORIGIN: PAGES, GAME_SERVICE: { fetch() { calls++; throw Error('synthetic secret'); } } } });
  assert.equal(outage.status, 503); assert.equal(calls, 1);
  assert.equal((await outage.text()).includes('synthetic secret'), false);
});

test('gateway rejects previews, cross-site writes and malformed routes before invoking any game service', async () => {
  let calls = 0;
  const env = { PAGES_ORIGIN: PAGES, GAME_SERVICE: { fetch() { calls++; return Response.json({ ok: true }); } } };
  const cases = [
    [request('https://preview.zvt-play-20261212.pages.dev'), 403],
    [request('https://other.pages.dev'), 403],
    [request(PAGES, '/admin'), 404],
    [request(PAGES, '/apiary'), 404],
    [request(PAGES, '/api/state', { method: 'OPTIONS' }), 405],
    [request(PAGES, '/api/state', { method: 'POST', headers: { Origin: ORIGINAL } }), 403],
    [request(PAGES, '/api/state', { method: 'POST', headers: { Origin: PAGES, 'Sec-Fetch-Site': 'cross-site' } }), 403],
    [request(PAGES, '/api/state', { method: 'POST', headers: { Origin: PAGES, 'Content-Length': '16385' }, body: '{}' }), 413],
  ];
  for (const [wire, expected] of cases) assert.equal((await onRequest({ request: wire, env })).status, expected);
  assert.equal(calls, 0);
  assert.equal((await onRequest({ request: request(), env: {} })).status, 403);
  assert.equal((await onRequest({ request: request(), env: { PAGES_ORIGIN: PAGES } })).status, 503);
});

test('Git and CLI Pages use the same no-database gateway and only route the homepage and API through Functions', async () => {
  assert.equal(gitGateway, onRequest);
  const cli = JSON.parse(await readFile(new URL('../wrangler.pages.jsonc', import.meta.url), 'utf8'));
  const git = JSON.parse(await readFile(new URL('../pages/wrangler.jsonc', import.meta.url), 'utf8'));
  const projectRoot = new URL('../pages/', import.meta.url);
  const gitOutput = new URL(git.pages_build_output_dir, projectRoot);
  const cliOutput = new URL(cli.pages_build_output_dir, new URL('../', import.meta.url));
  assert.equal(gitOutput.href, cliOutput.href, 'CLI and Git must publish the same asset directory');
  assert.ok(gitOutput.pathname.startsWith(projectRoot.pathname), 'Pages output must stay inside its configured project root');
  for (const config of [cli, git]) {
    assert.equal(config.name, 'zvt-play-20261212');
    assert.equal(config.vars.PAGES_ORIGIN, PAGES);
    assert.deepEqual(config.services, [{ binding: 'GAME_SERVICE', service: 'zombiesvstowers' }]);
    assert.equal(config.d1_databases, undefined); assert.equal(config.durable_objects, undefined);
    assert.equal(config.env.preview.vars.PAGES_ORIGIN, ''); assert.deepEqual(config.env.preview.services, []);
  }
  const build = await readFile(new URL('../scripts/build-pages.mjs', import.meta.url), 'utf8');
  assert.match(build, /include: \['\/', '\/startup\.json', '\/api\/\*'\]/);
  const worker = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  assert.deepEqual(worker.assets.run_worker_first, ['/', '/startup.json', '/api/*', '/admin', '/admin/*']);
  assert.match(build, /import '\.\/build\.mjs'/, 'same signature/public-asset audit must run for Pages');
  const trust = await readFile(new URL('../assets/content-loader/trust.js', import.meta.url), 'utf8');
  assert.ok(trust.includes(PAGES)); assert.ok(trust.includes(ORIGINAL));
});

test('two approved origins authenticate the same GitHub identity into the same D1 account with separate secure cookies', { timeout: 90000 }, async t => {
  const fixture = await createOnlineEnv({ env: { ...runtime, GOOGLE_CLIENT_ID: '', GITHUB_CLIENT_ID: 'test-github-client',
    GITHUB_CLIENT_SECRET: 'test-github-secret' } });
  t.after(fixture.close);
  const codes = new Map(), calls = [];
  const app = createApp({ now: () => fixture.now, fetcher: async (url, options) => {
    calls.push(String(url));
    if (String(url) === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      const body = JSON.parse(options.body), origin = body.response === 'pages-test-token' ? PAGES : ORIGINAL;
      return Response.json({ success: ['pages-test-token', 'original-test-token'].includes(body.response),
        hostname: new URL(origin).hostname, action: 'login', challenge_ts: new Date(fixture.now).toISOString() });
    }
    if (String(url) === 'https://github.com/login/oauth/access_token') {
      const values = new URLSearchParams(options.body), code = codes.get(values.get('code'));
      if (!code || code.used || values.get('redirect_uri') !== code.origin + '/api/auth/github/callback'
        || await sha256(values.get('code_verifier')) !== code.challenge) return Response.json({ error: 'bad_verification_code' });
      assert.equal(options.redirect, 'manual'); code.used = true;
      return Response.json({ access_token: 'gho_test_pages_identity', token_type: 'bearer', scope: '' });
    }
    if (String(url) === 'https://api.github.com/user') return Response.json({ id: 987654321, type: 'User' });
    throw Error('Unexpected provider: ' + url);
  } });
  function client(origin) {
    const jar = new Map(); let player, csrf;
    return { origin, jar, async request(path, { body, headers = {} } = {}) {
      const wire = request(origin, path, { method: body === undefined ? 'GET' : 'POST', headers: {
        Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.18.5.1',
        Cookie: [...jar].map(([name, value]) => name + '=' + value).join('; '),
        ...(player ? { 'X-Player-ID': player, 'X-CSRF-Token': csrf } : {}), ...headers,
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const response = origin === PAGES ? await onRequest({ request: wire,
        env: { PAGES_ORIGIN: PAGES, GAME_SERVICE: { fetch: upstream => app.fetch(upstream, fixture.env) } } }) : await app.fetch(wire, fixture.env);
      for (const value of response.headers.getSetCookie()) {
        assert.match(value, /^__Host-tvz_/); assert.match(value, /; HttpOnly;/); assert.match(value, /; Secure$/); assert.doesNotMatch(value, /Domain=/i);
        const [pair] = value.split(';'), equals = pair.indexOf('=');
        if (value.includes('Max-Age=0')) jar.delete(pair.slice(0, equals)); else jar.set(pair.slice(0, equals), pair.slice(equals + 1));
      }
      const text = await response.text(); let data; try { data = JSON.parse(text); } catch { /* expected OAuth redirect */ }
      if (data?.player?.id) { player = data.player.id; csrf = data.csrfToken; }
      return { status: response.status, data, text, response };
    }, async login() {
      const result = await this.request('/api/auth/github/start', { body: { turnstileToken: origin === PAGES ? 'pages-test-token' : 'original-test-token' } });
      assert.equal(result.status, 200, result.text);
      const auth = new URL(result.data.authorizationUrl), code = crypto.randomUUID().replaceAll('-', '');
      assert.equal(auth.searchParams.get('redirect_uri'), origin + '/api/auth/github/callback');
      codes.set(code, { origin, challenge: auth.searchParams.get('code_challenge') });
      const callback = await this.request('/api/auth/github/callback?' + new URLSearchParams({ state: auth.searchParams.get('state'), code }),
        { headers: { Origin: 'https://github.com', 'Sec-Fetch-Site': 'cross-site' } });
      assert.equal(callback.status, 303, callback.text); assert.equal(callback.response.headers.get('Location'), '/?auth=github');
      assert.equal((await this.request('/api/auth/github/result')).data.authenticated, true);
      const session = await this.request('/api/auth/session'); assert.equal(session.status, 200, session.text); return session.data;
    } };
  }
  const original = client(ORIGINAL), pages = client(PAGES);
  assert.equal((await pages.request('/api/auth/session')).data.authenticated, false);
  const originalSession = await original.login();
  assert.equal((await pages.request('/api/auth/session')).data.authenticated, false, 'host cookies are not automatically copied');
  const pageSession = await pages.login();
  assert.equal(pageSession.player.id, originalSession.player.id);
  assert.notEqual(pages.jar.get('__Host-tvz_session'), original.jar.get('__Host-tvz_session'));
  assert.equal((await fixture.db.prepare('SELECT COUNT(*) AS n FROM players').first()).n, 1);
  const before = await original.request('/api/state');
  const changed = await original.request('/api/commands', { body: { command: 'claimDailyLogin', args: [], expectedRevision: before.data.revision, idempotencyKey: crypto.randomUUID() } });
  assert.equal(changed.status, 200, changed.text);
  assert.deepEqual((await pages.request('/api/state')).data, (await original.request('/api/state')).data);
  const wrongHost = await pages.request('/api/auth/github/start', { body: { turnstileToken: 'original-test-token' } });
  assert.equal(wrongHost.status, 403, wrongHost.text); assert.equal(wrongHost.data.error.code, 'TURNSTILE_FAILED');
  assert.equal(calls.filter(value => value === 'https://github.com/login/oauth/access_token').length, 2);
});
