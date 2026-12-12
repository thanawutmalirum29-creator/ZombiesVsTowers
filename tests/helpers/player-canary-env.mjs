// Local workerd + actual public createApp HTTP routes + private replay DO + D1.
// Fixture controls only inject time/configuration/failures; they never call the
// internal battle coordinator or authorize a player request themselves.
import { Miniflare } from 'miniflare';
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, dirname, sep } from 'node:path';
import { createGameService } from '../../scr/systems/gameService.js';
import { randomToken, sha256 } from '../../server/security.js';
import { PLAYER_CANARY_ORIGIN } from '../../server/playerBattleAccess.js';
export const CANARY_TIME = Date.parse('2026-12-11T12:00:00Z');
export const TESTER_SUBJECT = '900000001';
export const CANARY_END = CANARY_TIME + 48 * 60 * 60 * 1000;

export async function localPlayerCanary({ env: changes = {} } = {}) {
  const root = resolve(new URL('../..', import.meta.url).pathname), modules = {};
  async function include(path) {
    const full = resolve(root, path), name = relative(root, full).split(sep).join('/');
    if (name.startsWith('../') || name.startsWith('/')) throw Error('Fixture module escaped repository');
    if (modules[name]) return;
    const contents = await readFile(full, 'utf8'); modules[name] = { type: 'esm', contents };
    const imports = [...contents.matchAll(/\b(?:import|export)\s+(?:[^'";]*?\s+from\s*)?['"]([^'"]+)['"]/g),
      ...contents.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)];
    for (const match of imports) {
      if (match[1].startsWith('.')) await include(relative(root, resolve(dirname(full), match[1])));
      else if (match[1] !== 'cloudflare:workers') throw Error('Unexpected fixture import ' + match[1]);
    }
  }
  await include('worker/player-staging.mjs');
  modules['canary-test-entry.mjs'] = { type: 'esm', contents: `
    import { createApp } from './server/index.js';
    import { createPlayerBattleService } from './server/playerBattleService.js';
    import { PlayerBattleService as ProductionPlayerBattleService } from './worker/player-battle.mjs';
    export { PlayerReplayHelper } from './worker/player-replay.mjs';
    let clock = ${CANARY_TIME}, mode = null, calls = 0, lastWire = null, overrides = {}, pair = [], held = [], telemetry = [], receiptQueries = 0;
    let serviceCalls = 0, serviceRows = [], serviceNames = new Set(), frontMetrics = [];
    // Test-only clock/failure injection around the real production DO class.
    // No fixture header, route or override exists in the deployed entry point.
    export class PlayerBattleService extends ProductionPlayerBattleService {
      constructor(ctx, env) { super(ctx, env); this.fixtureEnv = env; }
      async fetch(request) {
        const control = JSON.parse(request.headers.get('X-Fixture-Battle-Control'));
        const headers = new Headers(request.headers); headers.delete('X-Fixture-Battle-Control');
        let invocationTime = control.now, measured;
        const runtime = { ...this.fixtureEnv, ...control.env }, binding = runtime.PLAYER_REPLAY;
        const database = runtime.DB; let batches = 0;
        runtime.DB = { prepare: sql => database.prepare(sql), async batch(statements) {
          batches++;
          if (batches === 2 && control.mode === 'public-close-before-commit')
            await database.prepare("UPDATE game_configuration SET revision=revision+1,value_json=json_set(value_json,'$.battlesEnabled',json('false')) WHERE id=1").run();
          if (batches === 2 && control.mode === 'public-revoke-before-commit')
            await database.prepare('UPDATE sessions SET revoked_at=? WHERE player_id=?').bind(invocationTime, request.headers.get('X-Player-ID')).run();
          return database.batch(statements);
        } };
        runtime.PLAYER_REPLAY = { idFromName: name => binding.idFromName(name), get: id => ({ async fetch(wire) {
          const response = await binding.get(id).fetch(wire);
          if (control.mode === 'revoke') await runtime.DB.prepare('UPDATE sessions SET revoked_at=? WHERE player_id=?')
            .bind(invocationTime, request.headers.get('X-Player-ID')).run();
          if (control.mode === 'settings-revision') await runtime.DB.prepare('UPDATE game_configuration SET revision=revision+1 WHERE id=1').run();
          if (control.mode === 'expire-window') invocationTime = ${CANARY_END};
          return response;
        } }) };
        this.runtime = runtime;
        this.app = createPlayerBattleService({ now: () => invocationTime, observe: record => { measured = record; }, logCanary: () => {} });
        const response = await super.fetch(new Request(request, { headers }));
        const outgoing = new Headers(response.headers);
        outgoing.set('X-Fixture-Battle-Rows', JSON.stringify(measured || {}));
        return new Response(response.body, { status: response.status, headers: outgoing });
      }
    }
    const app = createApp({ now: () => clock, observe: record => frontMetrics.push(record), logCanary: record => {
      if (mode === 'telemetry-failure') throw Error('Fixture logger failure');
      telemetry.push(record);
    } });
    export default { async fetch(request, env, ctx) {
      const path = new URL(request.url).pathname;
      if (path === '/__fixture/control') {
        const value = await request.json();
        if (Object.hasOwn(value, 'now')) clock = value.now;
        if (Object.hasOwn(value, 'mode')) mode = value.mode;
        if (value.env) Object.assign(overrides, value.env);
        return Response.json({ now: clock });
      }
      if (path === '/__fixture/stats') return Response.json({ calls, lastWire, now: clock, held: held.length, telemetry, receiptQueries,
        serviceCalls, serviceRows, serviceNames: [...serviceNames], frontMetrics });
      if (path === '/__fixture/release') {
        const pending = held; held = []; for (const release of pending) release();
        return Response.json({ released: pending.length });
      }
      const selectedMode = mode, player = request.headers.get('X-Player-ID');
      const activeEnv = { ...env, ...overrides };
      const db = env.DB;
      activeEnv.DB = { prepare: sql => {
        if (sql === 'SELECT id,intent_hash,command,result_json,result_revision,created_at FROM transactions WHERE player_id=? AND idempotency_key=?') receiptQueries++;
        return db.prepare(sql);
      }, async batch(statements) {
        if (selectedMode === 'before-reserve-identity') {
          await db.prepare('DELETE FROM auth_identities WHERE player_id=?').bind(player).run(); mode = null;
        }
        if (selectedMode === 'before-reserve-settings') {
          await db.prepare('UPDATE game_configuration SET revision=revision+1 WHERE id=1').run(); mode = null;
        }
        return db.batch(statements);
      } };
      if (overrides.PLAYER_REPLAY_MISSING !== true) activeEnv.PLAYER_REPLAY = {
        idFromName: name => env.PLAYER_REPLAY.idFromName(name), get: id => ({ async fetch(wire) {
          calls++; lastWire = { body: await wire.clone().json(), headers: [...wire.headers.keys()] };
          if (selectedMode === 'pair') await new Promise(resolve => {
            const timer = setTimeout(resolve, 1000); pair.push(() => { clearTimeout(timer); resolve(); });
            if (pair.length === 2) { const pending = pair; pair = []; pending.forEach(release => release()); }
          });
          const response = await env.PLAYER_REPLAY.get(id).fetch(wire);
          // Hold an actual replay proposal before the front can commit. The
          // original invocation retains its captured environment; tests can
          // now close the scope and order a terminal winner versus abandon.
          if (selectedMode === 'hold-helper' && path === '/api/battles/checkpoint')
            await new Promise(resolve => held.push(resolve));
          if (selectedMode === 'remove-identity') await db.prepare('DELETE FROM auth_identities WHERE player_id=?').bind(player).run();
          if (selectedMode === 'revoke') await db.prepare('UPDATE sessions SET revoked_at=? WHERE player_id=?').bind(clock, player).run();
          if (selectedMode === 'settings-revision') await db.prepare('UPDATE game_configuration SET revision=revision+1 WHERE id=1').run();
          if (selectedMode === 'registration-open') await db.prepare("UPDATE game_configuration SET value_json=json_set(value_json,'$.registrationOpen',json('true')) WHERE id=1").run();
          if (selectedMode === 'maintenance') await db.prepare("UPDATE game_configuration SET revision=revision+1,value_json=json_set(value_json,'$.maintenance',json('true')) WHERE id=1").run();
          if (selectedMode === 'expire-window') clock = ${CANARY_END};
          if (selectedMode === 'environment-close') overrides.PLAYER_BATTLE_CANARY_ENABLED = 'false';
          if (selectedMode === 'helper-loss') throw Error('Fixture binding response loss');
          return response;
        } })
      }; else delete activeEnv.PLAYER_REPLAY;
      if (overrides.PLAYER_BATTLE_SERVICE_MISSING !== true) activeEnv.PLAYER_BATTLE_SERVICE = {
        idFromName: name => { serviceNames.add(name); return env.PLAYER_BATTLE_SERVICE.idFromName(name); },
        get: id => ({ async fetch(wire) {
          serviceCalls++;
          if (selectedMode === 'battle-service-loss') throw Error('Fixture private service unavailable');
          const headers = new Headers(wire.headers);
          headers.set('X-Fixture-Battle-Control', JSON.stringify({ now: clock, mode: selectedMode, env: overrides }));
          const response = await env.PLAYER_BATTLE_SERVICE.get(id).fetch(new Request(wire, { headers }));
          serviceRows.push(JSON.parse(response.headers.get('X-Fixture-Battle-Rows') || '{}'));
          const outgoing = new Headers(response.headers); outgoing.delete('X-Fixture-Battle-Rows');
          return new Response(response.body, { status: response.status, headers: outgoing });
        } })
      }; else delete activeEnv.PLAYER_BATTLE_SERVICE;
      const response = await app.fetch(request, activeEnv, ctx);
      if (selectedMode === 'response-loss' && path.startsWith('/api/battles/') && request.method === 'POST' && response.status === 200)
        return new Response('Fixture response lost after real HTTP action committed', { status: 503 });
      return response;
    } };` };
  const settings = {
    ENVIRONMENT: 'staging', APP_ORIGIN: PLAYER_CANARY_ORIGIN, ONLINE_ENABLED: 'true',
    GITHUB_CLIENT_ID: 'test-client', GITHUB_CLIENT_SECRET: 'test-only-provider-secret',
    TURNSTILE_SITE_KEY: 'test-site', TURNSTILE_SECRET_KEY: 'test-only-turnstile-secret',
    BETA_ONLY: 'true', REGISTRATION_OPEN: 'false', BATTLES_ENABLED: 'false', LEADERBOARD_ENABLED: 'false',
    PLAYER_REPLAY_MODE: 'durable-object', ALLOWED_IDENTITIES: 'github:900000001,github:900000002,google:900000001',
    PLAYER_BATTLE_CANARY_ENABLED: 'true', PLAYER_BATTLE_CANARY_IDENTITIES: 'github:900000001',
    PLAYER_BATTLE_CANARY_START_AT: new Date(CANARY_TIME - 60000).toISOString(),
    PLAYER_BATTLE_CANARY_END_AT: new Date(CANARY_END).toISOString(), ...changes,
  };
  const path = await mkdtemp(join(tmpdir(), 'zvt-player-canary-')), name = 'zvt-player-canary-test';
  const mf = new Miniflare({ host: '127.0.0.1', port: 0, resourcePersistencePath: path, cf: false,
    telemetry: { enabled: false }, enableDevRegistry: false,
    workers: [{ config: { name, compatibilityDate: '2026-12-01',
      manifest: { mainModule: 'canary-test-entry.mjs', modules },
      exports: { PlayerReplayHelper: { type: 'durable-object', storage: 'sqlite' }, PlayerBattleService: { type: 'durable-object', storage: 'sqlite' } },
      env: { DB: { type: 'd1', id: crypto.randomUUID() },
        PLAYER_REPLAY: { type: 'durable-object', worker: name, exportName: 'PlayerReplayHelper' },
        PLAYER_BATTLE_SERVICE: { type: 'durable-object', worker: name, exportName: 'PlayerBattleService' },
        ...Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, { type: 'json', value }])) } },
      dev: { outboundService: { type: 'fetcher', handler: () => new Response('External calls disabled in canary tests', { status: 502 }) } } }],
  });
  const close = async () => { await mf.dispose(); await rm(path, { recursive: true, force: true }); };
  try {
    const db = await mf.getD1Database('DB');
    for (const file of (await readdir(join(root, 'migrations'))).filter(file => file.endsWith('.sql')).sort()) {
      const sql = await readFile(join(root, 'migrations', file), 'utf8');
      await db.batch(sql.replace(/^\s*--.*$/gm, '').split(';').map(x => x.trim()).filter(Boolean).map(x => db.prepare(x)));
    }
    // The canary requires both public registration switches closed. Accounts
    // below are existing verified-identity fixtures, not an invitation bypass.
    await db.prepare("UPDATE game_configuration SET value_json=json_set(value_json,'$.registrationOpen',json('false')) WHERE id=1").run();
    const fixture = { mf, db, close,
      async control(value) { return (await mf.dispatchFetch(PLAYER_CANARY_ORIGIN + '/__fixture/control', { method: 'POST', body: JSON.stringify(value) })).json(); },
      async stats() { return (await mf.dispatchFetch(PLAYER_CANARY_ORIGIN + '/__fixture/stats')).json(); },
      async release() { return (await mf.dispatchFetch(PLAYER_CANARY_ORIGIN + '/__fixture/release', { method: 'POST' })).json(); },
      async seed({ subject = TESTER_SUBJECT, provider = 'github', towers = 3, challenge = null } = {}) {
        const id = crypto.randomUUID(), token = randomToken(), tokenHash = await sha256(token), csrf = await sha256('csrf:' + token);
        const service = createGameService({ playerId: id, authoritative: true, now: () => CANARY_TIME });
        if (challenge) await service.api.startChallenge(challenge);
        for (let slot = 0; slot < towers; slot++) await service.api.placeTower('normal', slot);
        const state = service.exportState();
        await db.batch([
          db.prepare('INSERT INTO players(id,display_name,created_at) VALUES (?,?,?)').bind(id, state.campaign.name, CANARY_TIME),
          db.prepare('INSERT INTO auth_identities(provider,subject,player_id,created_at) VALUES (?,?,?,?)').bind(provider, subject, id, CANARY_TIME),
          db.prepare('INSERT INTO player_state(player_id,state_json,updated_at) VALUES (?,?,?)').bind(id, JSON.stringify(state), CANARY_TIME),
          db.prepare('INSERT INTO sessions(token_hash,player_id,issued_at,expires_at) VALUES (?,?,?,?)').bind(tokenHash, id, CANARY_TIME, CANARY_TIME + 604800000),
        ]);
        return { id, token, tokenHash, csrf, state,
          async request(path, { body, method = body === undefined ? 'GET' : 'POST', headers = {}, origin = PLAYER_CANARY_ORIGIN } = {}) {
            const response = await mf.dispatchFetch(origin + path, { method,
              headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json',
                Cookie: '__Host-tvz_session=' + token, 'X-CSRF-Token': csrf, 'X-Player-ID': id, ...headers },
              ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
            const text = await response.text(); let value; try { value = JSON.parse(text); } catch { /* response-loss fixture */ }
            return { status: response.status, value, text };
          },
          action(action, body, options = {}) { return this.request('/api/battles/' + action, { ...options, body }); },
          async record() { const row = await db.prepare('SELECT revision,state_json FROM player_state WHERE player_id=?').bind(id).first(); return { revision: row.revision, state: JSON.parse(row.state_json) }; },
          async battle() { const row = await db.prepare('SELECT snapshot_json FROM battle_sessions WHERE player_id=? ORDER BY created_at DESC LIMIT 1').bind(id).first(); return row ? JSON.parse(row.snapshot_json) : null; },
        };
      },
    };
    return fixture;
  } catch (error) { await close(); throw error; }
}
