import test from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineEnv, TEST_TIME } from './helpers/online-env.mjs';
import { sha256 } from '../server/security.js';
import { Miniflare } from 'miniflare';
import { readFile } from 'node:fs/promises';

const ok = result => assert.equal(result.status, 200, result.text);
const denied = (result, status, code) => {
  assert.equal(result.status, status, result.text);
  assert.equal(result.json.error.code, code, result.text);
};

test('GitHub exchange runs in workerd and rejects every redirect without forwarding credentials', { timeout: 180000 }, async t => {
  const modules = {};
  for (const name of ['auth', 'security', 'errors']) modules['server/' + name + '.js'] = {
    type: 'esm', contents: await readFile(new URL('../server/' + name + '.js', import.meta.url), 'utf8'),
  };
  modules['index.js'] = { type: 'esm', contents: `
    import { createGitHubVerifier } from './server/auth.js';
    const verify = createGitHubVerifier();
    export default { async fetch() {
      try { return Response.json(await verify('runtime_test_code', {
        env: { GITHUB_CLIENT_ID: 'runtime_test_client', GITHUB_CLIENT_SECRET: 'synthetic_secret' },
        redirectUri: 'https://game.example/api/auth/github/callback', codeVerifier: 'synthetic_verifier',
      })); } catch (error) { return Response.json({ code: error.code }, { status: error.status || 500 }); }
    } };
  ` };
  let phase = '', status = 200;
  const calls = [];
  const mf = new Miniflare({ host: '127.0.0.1', port: 0, cf: false,
    telemetry: { enabled: false }, enableDevRegistry: false,
    workers: [{ config: { name: 'oauth-runtime-test', compatibilityDate: '2026-12-01',
      manifest: { mainModule: 'index.js', modules } },
    dev: { outboundService: { type: 'fetcher', handler: async request => {
      calls.push(request.url);
      const token = request.url === 'https://github.com/login/oauth/access_token';
      const profile = request.url === 'https://api.github.com/user';
      assert.ok(token || profile, 'must never contact the redirect destination');
      if (token) {
        assert.equal(request.method, 'POST');
        const body = new URLSearchParams(await request.text());
        assert.equal(body.get('code_verifier'), 'synthetic_verifier');
        assert.equal(body.get('client_secret'), 'synthetic_secret');
      } else assert.equal(request.headers.get('Authorization'), 'Bearer gho_runtime_fixture');
      if ((phase === 'token' && token) || (phase === 'profile' && profile))
        return new Response(null, { status, headers: { Location: 'https://untrusted.example/collect' } });
      return Response.json(token ? { access_token: 'gho_runtime_fixture', token_type: 'bearer', scope: '' }
        : { id: 12345, type: 'User' });
    } } } }],
  });
  t.after(() => mf.dispose());
  const success = await mf.dispatchFetch('https://game.example/verify');
  assert.equal(success.status, 200, await success.clone().text());
  assert.deepEqual(await success.json(), { provider: 'github', subject: '12345' });
  assert.equal(calls.length, 2);
  for (phase of ['token', 'profile']) for (status of [301, 302, 303, 307, 308]) {
    calls.length = 0;
    const response = await mf.dispatchFetch('https://game.example/verify');
    assert.equal(response.status, phase === 'token' ? 503 : 401);
    assert.equal(calls.length, phase === 'token' ? 1 : 2);
  }
});

test('GitHub OAuth uses a real isolated D1 store and mocked provider HTTP only', { timeout: 180000 }, async t => {
  const fixture = await createOnlineEnv({ env: { GOOGLE_CLIENT_ID: '', GITHUB_CLIENT_ID: 'unit-github-client', GITHUB_CLIENT_SECRET: 'unit-github-secret' } });
  t.after(() => fixture.close());
  const scenario = (name, operation) => t.test(name, async () => {
    fixture.now = TEST_TIME;
    Object.assign(fixture.env, { GOOGLE_CLIENT_ID: '', GITHUB_CLIENT_ID: 'unit-github-client', GITHUB_CLIENT_SECRET: 'unit-github-secret',
      ONLINE_ENABLED: 'true', REGISTRATION_OPEN: 'true', BETA_ONLY: 'false', ADMIN_IDENTITIES: '', ALLOWED_IDENTITIES: '',
      ADMIN_GOOGLE_SUBS: '', ALLOWED_GOOGLE_SUBS: '', MAINTENANCE: 'false', MAX_PLAYERS: '250' });
    await fixture.settings({ maintenance: false, registrationOpen: true, budgetLevel: 'normal' });
    await operation();
  });

  await scenario('GitHub-only configuration enables GitHub and hides unconfigured Google without exposing secrets', async () => {
    const client = fixture.client(), response = await client.request('/api/config'); ok(response);
    assert.equal(response.json.configured, true);
    assert.deepEqual(response.json.authProviders, { github: true, google: false });
    assert.equal(response.json.googleClientId, '');
    assert.equal(response.json.accountLinking, false);
    assert.equal(response.text.includes(fixture.env.GITHUB_CLIENT_SECRET), false);
    denied(await client.post('/api/auth/nonce', {}), 503, 'AUTH_NOT_CONFIGURED');
    fixture.env.GITHUB_CLIENT_SECRET = '';
    assert.equal((await client.request('/api/config')).json.configured, false);
    denied(await client.startGithub(), 503, 'AUTH_NOT_CONFIGURED');
  });

  await scenario('public status reports the version contract and operational gates without probing providers or exposing secrets', async () => {
    const client = fixture.client(), before = fixture.providerCalls.length;
    fixture.env.BATTLES_ENABLED = 'true'; fixture.env.LEADERBOARD_ENABLED = 'true';
    await fixture.settings({ battlesEnabled: true });
    const status = await client.request('/api/status'); ok(status);
    assert.equal(status.response.headers.get('Cache-Control'), 'no-store');
    assert.equal(status.json.ok, true);
    assert.equal(status.json.apiVersion, 'online-alpha-1');
    assert.equal(status.json.appMinVersion, 1);
    assert.equal(status.json.rulesetVersion, 'survival-s2-online-alpha-1');
    assert.equal(status.json.contentManifestUrl, '/content/manifest.json');
    assert.equal(typeof status.json.contentVersion, 'string');
    assert.deepEqual(status.json.endpoints.auth, { github: true, google: false });
    assert.equal(status.json.endpoints.battles, false, 'environment strings cannot bypass compiled release evidence');
    assert.equal(status.json.endpoints.leaderboard, false);
    assert.equal(status.text.includes(fixture.env.GITHUB_CLIENT_SECRET), false);
    assert.equal(status.text.includes(fixture.env.TURNSTILE_SECRET_KEY), false);
    assert.equal(fixture.providerCalls.length, before);
    await fixture.settings({ maintenance: true });
    const paused = await client.request('/api/status'); ok(paused);
    assert.equal(paused.json.maintenance, true);
    assert.equal(paused.json.registrationOpen, false);
    assert.equal(paused.json.endpoints.commands, false);
    fixture.env.ONLINE_ENABLED = 'false';
    const disabled = await client.request('/api/status'); ok(disabled);
    assert.equal(disabled.json.onlineEnabled, false);
    assert.deepEqual(disabled.json.endpoints.auth, { github: false, google: false });
  });

  await scenario('Turnstile, exact origin and allowed fields are checked before allocating an OAuth request', async () => {
    const client = fixture.client(), before = fixture.providerCalls.filter(url => url.startsWith('https://github.com/')).length;
    denied(await client.startGithub('forged'), 403, 'TURNSTILE_FAILED');
    denied(await client.post('/api/auth/github/start', { turnstileToken: 'test-turnstile' }, { headers: { Origin: 'https://attacker.example' } }), 403, 'INVALID_ORIGIN');
    denied(await client.post('/api/auth/github/start', { turnstileToken: 'test-turnstile', returnTo: 'https://attacker.example' }), 400, 'UNKNOWN_FIELD');
    assert.equal(fixture.providerCalls.filter(url => url.startsWith('https://github.com/')).length, before);
  });

  await scenario('start creates independent state, PKCE S256 and an HttpOnly secure Lax binding for five minutes', async () => {
    const client = fixture.client(), start = await client.startGithub(); ok(start);
    assert.equal(start.authorization.origin, 'https://github.com');
    assert.equal(start.authorization.pathname, '/login/oauth/authorize');
    assert.equal(start.authorization.searchParams.get('redirect_uri'), fixture.env.APP_ORIGIN + '/api/auth/github/callback');
    assert.equal(start.authorization.searchParams.get('client_id'), fixture.env.GITHUB_CLIENT_ID);
    assert.equal(start.authorization.searchParams.get('scope'), '');
    assert.equal(start.authorization.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(start.authorization.searchParams.get('prompt'), 'select_account');
    assert.match(start.state, /^[A-Za-z0-9_-]{43}$/);
    const binding = client.jar.get('__Host-tvz_oauth_github');
    assert.notEqual(start.state, binding);
    const setCookie = start.response.headers.getSetCookie()[0];
    for (const property of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=300', 'Path=/']) assert.ok(setCookie.includes(property));
    const row = await fixture.db.prepare('SELECT o.*,n.csrf_hash,n.address_key FROM oauth_requests o JOIN auth_nonces n ON n.nonce_hash=o.state_hash WHERE state_hash=?')
      .bind(await sha256(start.state)).first();
    assert.notEqual(row.state_hash, start.state);
    assert.equal(row.binding_hash, await sha256(binding));
    assert.equal(row.csrf_hash, row.binding_hash);
    assert.equal(start.authorization.searchParams.get('code_challenge'), await sha256(row.code_verifier));
    assert.equal(row.expires_at, fixture.now + 300000);
    assert.equal(row.address_key.includes(client.ip), false);
    assert.equal(start.text.includes(row.code_verifier), false);
  });

  await scenario('callback exchanges on the server, pins the numeric identity and sets a Strict game session', async () => {
    const client = fixture.client(), start = await client.startGithub(); ok(start);
    const callback = await client.finishGithub(start, 100001);
    assert.equal(callback.status, 303);
    assert.equal(callback.response.headers.get('Location'), '/?auth=github');
    assert.equal(callback.response.headers.get('Referrer-Policy'), 'no-referrer');
    const sessionCookie = callback.response.headers.getSetCookie().find(value => value.startsWith('__Host-tvz_session='));
    for (const property of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) assert.ok(sessionCookie.includes(property));
    assert.equal(client.jar.has('__Host-tvz_oauth_github'), false);
    const pending = await fixture.db.prepare('SELECT code_verifier,result_json FROM oauth_requests WHERE state_hash=?').bind(await sha256(start.state)).first();
    assert.equal(pending.code_verifier, null);
    assert.equal(pending.result_json.includes('gho_'), false);
    const result = await client.request('/api/auth/github/result'); ok(result);
    assert.equal(result.json.authenticated, true);
    assert.equal(client.jar.has('__Host-tvz_oauth_result'), false);
    const session = await client.request('/api/auth/session'); ok(session);
    assert.deepEqual(session.json.player.providers, ['github']);
    assert.match(client.playerId, /^[a-f0-9-]{36}$/);
    const identity = await fixture.db.prepare('SELECT provider,subject,player_id FROM auth_identities WHERE player_id=?').bind(client.playerId).first();
    assert.deepEqual(identity, { provider: 'github', subject: '100001', player_id: client.playerId });
    const record = fixture.githubCodes.get(callback.code);
    assert.equal(record.exchange.challenge, start.authorization.searchParams.get('code_challenge'));
    assert.equal(record.exchange.redirect, 'manual');
    assert.equal(record.profileRequest.apiVersion, '2026-03-10');
    assert.equal(record.profileRequest.redirect, 'manual');
    assert.equal((await client.request('/api/auth/github/result')).json.error.code, 'LOGIN_EXPIRED');
  });

  await scenario('a second device resumes by GitHub ID after login/email changes and keeps the edited player name', async () => {
    const a = fixture.client(), b = fixture.client();
    assert.equal((await a.loginGithub(100002)).json.authenticated, true);
    ok(await a.command('renamePlayer', ['บัญชีทดสอบ']));
    assert.equal((await b.loginGithub(100002, { profile: { login: 'renamed-login', email: null, name: 'not the player name' } })).json.authenticated, true);
    assert.equal(a.playerId, b.playerId);
    const session = await b.request('/api/auth/session'); ok(session);
    assert.equal(session.json.player.name, 'บัญชีทดสอบ');
    const state = await b.request('/api/state'); ok(state);
    assert.equal(state.json.state.playerData.name, 'บัญชีทดสอบ');
    const other = fixture.client();
    assert.equal((await other.loginGithub(100003, { profile: { email: 'public-profile@example.invalid' } })).json.authenticated, true);
    assert.notEqual(other.playerId, a.playerId, 'matching email must not link accounts');
  });

  await scenario('equal Google subjects and GitHub IDs stay separate; legacy admin variables grant no player access', async () => {
    fixture.env.GOOGLE_CLIENT_ID = 'test-audience';
    const google = fixture.client(), github = fixture.client();
    ok(await google.login('100004'));
    assert.equal((await github.loginGithub(100004)).json.authenticated, true);
    assert.notEqual(google.playerId, github.playerId);
    fixture.env.BETA_ONLY = 'true';
    fixture.env.ADMIN_GOOGLE_SUBS = '100004';
    fixture.env.ADMIN_IDENTITIES = 'github:100004';
    denied(await google.request('/api/state'), 403, 'BETA_ACCESS_REQUIRED');
    denied(await github.request('/api/state'), 403, 'BETA_ACCESS_REQUIRED');
    fixture.env.ALLOWED_GOOGLE_SUBS = '100004';
    ok(await google.request('/api/state'));
    denied(await github.request('/api/state'), 403, 'BETA_ACCESS_REQUIRED');
    fixture.env.ALLOWED_IDENTITIES = 'github:100004';
    ok(await github.request('/api/state'));
    assert.equal('role' in (await github.request('/api/auth/session')).json.player, false);
  });

  await scenario('state from another browser and replay cannot reach the token endpoint', async () => {
    const owner = fixture.client(), attacker = fixture.client(), start = await owner.startGithub(); ok(start);
    const before = fixture.providerCalls.filter(url => url === 'https://github.com/login/oauth/access_token').length;
    const stolen = await attacker.request('/api/auth/github/callback?' + new URLSearchParams({ state: start.state, code: 'stolen' }));
    assert.equal(stolen.response.headers.get('Location'), '/?auth=github&result=expired');
    assert.equal(fixture.providerCalls.filter(url => url === 'https://github.com/login/oauth/access_token').length, before);
    const callback = await owner.finishGithub(start, 100005); assert.equal(callback.status, 303);
    const replay = await owner.finishGithub(start, 100005);
    assert.equal(replay.response.headers.get('Location'), '/?auth=github&result=expired');
    assert.equal(fixture.providerCalls.filter(url => url === 'https://github.com/login/oauth/access_token').length, before + 1);
  });

  await scenario('parallel callbacks consume a state once before exchanging an authorization code', async () => {
    const client = fixture.client(), start = await client.startGithub(); ok(start);
    const before = fixture.providerCalls.filter(url => url === 'https://github.com/login/oauth/access_token').length;
    const outcomes = await Promise.all([client.finishGithub(start, 100006), client.finishGithub(start, 100006)]);
    assert.deepEqual(outcomes.map(value => value.response.headers.get('Location')).sort(), ['/?auth=github', '/?auth=github&result=expired']);
    assert.equal(fixture.providerCalls.filter(url => url === 'https://github.com/login/oauth/access_token').length, before + 1);
    assert.equal((await fixture.db.prepare("SELECT COUNT(*) AS n FROM auth_identities WHERE provider='github' AND subject='100006'").first()).n, 1);
  });

  await scenario('expired state and duplicate query parameters fail without exchanging', async () => {
    const client = fixture.client(), start = await client.startGithub(); ok(start);
    const before = fixture.providerCalls.filter(url => url === 'https://github.com/login/oauth/access_token').length;
    const duplicate = await client.request('/api/auth/github/callback?state=' + start.state + '&state=' + start.state + '&code=nope');
    assert.equal(duplicate.response.headers.get('Location'), '/?auth=github&result=expired');
    fixture.now += 300001;
    const expired = await client.finishGithub(start, 100007);
    assert.equal(expired.response.headers.get('Location'), '/?auth=github&result=expired');
    assert.equal(fixture.providerCalls.filter(url => url === 'https://github.com/login/oauth/access_token').length, before);
  });

  await scenario('GitHub cancellation returns a private one-time result and never creates an account', async () => {
    const client = fixture.client(), start = await client.startGithub(); ok(start);
    const before = fixture.providerCalls.filter(url => url === 'https://github.com/login/oauth/access_token').length;
    const callback = await client.request('/api/auth/github/callback?' + new URLSearchParams({ state: start.state, error: 'access_denied', error_description: '<script>untrusted</script>' }));
    assert.equal(callback.status, 303);
    assert.equal(callback.text.includes('untrusted'), false);
    const result = await client.request('/api/auth/github/result'); ok(result);
    assert.equal(result.json.error.code, 'OAUTH_CANCELLED');
    assert.equal(result.text.includes('untrusted'), false);
    assert.equal((await client.request('/api/auth/session')).json.authenticated, false);
    assert.equal(fixture.providerCalls.filter(url => url === 'https://github.com/login/oauth/access_token').length, before);
  });

  await scenario('broader token scopes, invalid numeric identity and provider outages never create a game session', async () => {
    for (const [provider, expected] of [
      [{ scope: 'repo,user' }, 'GITHUB_SCOPE_REJECTED'],
      [{ exchangeFailure: true }, 'IDENTITY_UNAVAILABLE'],
      [{ profileFailure: true }, 'GITHUB_AUTH_FAILED'],
      [{ profile: { id: '100008' } }, 'GITHUB_AUTH_FAILED'],
      [{ profile: { id: Number.MAX_SAFE_INTEGER + 1 } }, 'GITHUB_AUTH_FAILED'],
      [{ profile: { type: 'Bot' } }, 'GITHUB_AUTH_FAILED'],
    ]) {
      const client = fixture.client(), result = await client.loginGithub(100008, provider);
      assert.equal(result.json.authenticated, false);
      assert.equal(result.json.error.code, expected);
      assert.equal(client.jar.has('__Host-tvz_session'), false);
      assert.equal(result.text.includes('unit-github-secret'), false);
      assert.equal(result.text.includes('gho_unit_'), false);
    }
    assert.equal((await fixture.db.prepare("SELECT COUNT(*) AS n FROM auth_identities WHERE provider='github' AND subject='100008'").first()).n, 0);
  });

  await scenario('closed beta creates only explicitly invited player identities and respects the database stop switch', async () => {
    fixture.env.BETA_ONLY = 'true'; fixture.env.REGISTRATION_OPEN = 'false';
    const player = fixture.client(), rejected = await player.loginGithub(100009);
    assert.equal(rejected.json.error.code, 'BETA_ACCESS_REQUIRED');
    assert.deepEqual(rejected.json.error.details, { provider: 'github', subject: '100009', identity: 'github:100009' });
    assert.equal(rejected.callback.response.headers.get('Location').includes('100009'), false);
    fixture.env.ADMIN_IDENTITIES = 'github:100009';
    assert.equal((await player.loginGithub(100009)).json.error.code, 'BETA_ACCESS_REQUIRED');
    fixture.env.ALLOWED_IDENTITIES = 'github:100009';
    await fixture.settings({ registrationOpen: false });
    assert.equal((await player.loginGithub(100009)).json.error.code, 'LOGIN_DENIED');
    await fixture.settings({ registrationOpen: true });
    assert.equal((await player.loginGithub(100009)).json.authenticated, true);
    assert.equal('role' in (await player.request('/api/auth/session')).json.player, false);
    const originalPlayer = player.playerId;
    fixture.env.ALLOWED_IDENTITIES = '';
    denied(await player.request('/api/state'), 403, 'BETA_ACCESS_REQUIRED');
    fixture.env.ALLOWED_IDENTITIES = 'github:100009';
    await fixture.settings({ registrationOpen: false });
    assert.equal((await player.loginGithub(100009)).json.authenticated, true);
    assert.equal(player.playerId, originalPlayer, 'existing owner player identity survives extraction and closed registration');
  });

  await scenario('GitHub sessions retain CSRF, cross-account guards, logout-all, export and deletion', async () => {
    const a = fixture.client(), b = fixture.client();
    assert.equal((await a.loginGithub(100010)).json.authenticated, true);
    assert.equal((await b.loginGithub(100010)).json.authenticated, true);
    denied(await a.post('/api/auth/logout', {}, { headers: { 'X-CSRF-Token': 'wrong' } }), 403, 'CSRF_REJECTED');
    denied(await a.request('/api/state', { headers: { 'X-Player-ID': crypto.randomUUID() } }), 409, 'ACCOUNT_CHANGED');
    const exported = await a.request('/api/account/export'); ok(exported);
    assert.equal(exported.json.identities[0].provider, 'github');
    assert.equal(exported.json.identities[0].subject, '100010');
    assert.equal(exported.text.includes('gho_unit_'), false);
    ok(await a.post('/api/auth/logout-all', {}));
    denied(await b.request('/api/state'), 401, 'SESSION_EXPIRED');
    assert.equal((await a.loginGithub(100010)).json.authenticated, true);
    const id = a.playerId;
    ok(await a.post('/api/account/delete', { confirmPlayerId: id }));
    assert.equal(await fixture.db.prepare('SELECT id FROM players WHERE id=?').bind(id).first(), null);
    assert.equal(await fixture.db.prepare("SELECT subject FROM auth_identities WHERE provider='github' AND subject='100010'").first(), null);
    assert.equal((await a.request('/api/auth/session')).json.authenticated, false);
  });

  await scenario('OAuth starts share the durable per-address challenge cap and results are not cross-site readable', async () => {
    const client = fixture.client();
    for (let i = 0; i < 10; i++) ok(await client.startGithub());
    denied(await client.startGithub(), 429, 'RATE_LIMITED');
    denied(await client.request('/api/auth/github/result', { headers: { 'Sec-Fetch-Site': 'cross-site' } }), 403, 'INVALID_ORIGIN');
  });
});
