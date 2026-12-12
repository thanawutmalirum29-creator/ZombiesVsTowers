// Actual workerd front coordinator + SQLite-backed DO + local D1. The test
// dispatcher below is never an entry point in deployable Wrangler settings.
// Public /api routes keep the compiled battle gate; test-only routing exercises
// the same authenticated coordinator without claiming a released battle API.
import { Miniflare } from 'miniflare';
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, dirname, sep } from 'node:path';
import { createGameService } from '../../scr/systems/gameService.js';
import { randomToken, sha256 } from '../../server/security.js';
export const REPLAY_ORIGIN = 'https://player-game.example';
export const REPLAY_TIME = Date.parse('2026-12-11T12:00:00Z');

export async function localPlayerReplay({ rankingsAllowed = false } = {}) {
  const root = resolve(new URL('../..', import.meta.url).pathname), modules = {};
  async function include(path) {
    const full = resolve(root, path), name = relative(root, full).split(sep).join('/');
    if (name.startsWith('../') || name.startsWith('/')) throw Error('Test module escaped repository');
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
  modules['test-entry.mjs'] = { type: 'esm', contents: `
    import { createApp } from './server/index.js';
    import { authenticate } from './server/auth.js';
    import { getConfig } from './server/config.js';
    import { Repository } from './server/repository.js';
    import { requireOrigin, readJson } from './server/security.js';
    import { executeBattleAction } from './server/battleRoutes.js';
    import { executeCommand } from './server/commands.js';
    import { errorResponse, requireValue } from './server/errors.js';
    import { compactPrepared } from './server/playerReplay.js';
    export { PlayerReplayHelper } from './worker/player-replay.mjs';
    let clock = ${REPLAY_TIME}, calls = 0, lastWire = null, pair = [];
    const app = createApp({ now: () => clock });
    export default { async fetch(request, env, ctx) {
      const path = new URL(request.url).pathname;
      if (path === '/__test/clock') { clock = (await request.json()).now; return Response.json({ now: clock }); }
      if (path === '/__test/stats') return Response.json({ calls, lastWire, now: clock });
      if (path === '/__test/reference') {
        const input = await request.json(), core = await import('./server/battle.js');
        const prepared = await core.advanceVerifiedBattle({ ...input.session, ownerSessionId: 'private-replay-owner' }, input.checkpoint,
          { playerId: input.playerId, ownerSessionId: 'private-replay-owner', playerRevision: input.playerRevision, now: input.now, account: input.account });
        return Response.json(compactPrepared(prepared, input));
      }
      if (!path.startsWith('/__test/battle/')) return app.fetch(request, env, ctx);
      try {
        const config = getConfig(env), at = clock;
        let repository = new Repository(env.DB);
        requireOrigin(request, config);
        const auth = await authenticate(request, env, config, repository, clock, { csrf: true });
        requireValue(request.headers.get('X-Player-ID') === auth.player_id, 'ACCOUNT_CHANGED', 'wrong account', 409);
        const body = await readJson(request), action = path.slice('/__test/battle/'.length);
        const mode = request.headers.get('X-Test-Mode');
        const binding = { idFromName: name => env.PLAYER_REPLAY.idFromName(name), get: id => ({
          async fetch(wire) {
            calls++; const raw = await wire.clone().text();
            lastWire = { body: JSON.parse(raw), headers: [...wire.headers.keys()], bytes: new TextEncoder().encode(raw).length };
            if (mode === 'pair') await new Promise(resolve => {
              const timer = setTimeout(resolve, 1000); pair.push(() => { clearTimeout(timer); resolve(); });
              if (pair.length === 2) { const pending = pair; pair = []; pending.forEach(release => release()); }
            });
            let response = await env.PLAYER_REPLAY.get(id).fetch(wire);
            if (mode === 'helper-loss') throw Error('Synthetic lost binding response');
            if (mode === 'revoke') await env.DB.prepare('UPDATE sessions SET revoked_at=? WHERE token_hash=?').bind(clock, auth.tokenHash).run();
            if (mode === 'suspend') await env.DB.prepare("UPDATE players SET status='suspended' WHERE id=?").bind(auth.player_id).run();
            if (mode === 'revision-race') await executeCommand({ command: 'renamePlayer', args: ['another-tab'],
              expectedRevision: body.expectedRevision, idempotencyKey: crypto.randomUUID() },
              { repository, auth, now: clock, config, settings: await repository.settings() });
            if (mode === 'expire-session') {
              await env.DB.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=?').bind(clock + 1, auth.tokenHash).run(); clock += 2;
            }
            if (mode === 'expire-battle') clock += 86400001;
            if (mode === 'epoch-race') await env.DB.prepare("UPDATE battle_sessions SET ownership_epoch=ownership_epoch+1 WHERE player_id=? AND status='active'").bind(auth.player_id).run();
            if (mode === 'owner-race') await env.DB.prepare("UPDATE battle_sessions SET owner_session_hash='different-live-session' WHERE player_id=? AND status='active'").bind(auth.player_id).run();
            if (mode === 'lease-race') await env.DB.prepare("UPDATE battle_sessions SET expires_at=? WHERE player_id=? AND status='active'").bind(clock - 1, auth.player_id).run();
            if (mode === 'oversize-response') return new Response(' '.repeat(1048577), { headers: { 'Content-Type': 'application/json' } });
            if (mode?.startsWith('bad-') && response.status === 200) {
              const data = await response.json(), proposal = data.proposal;
              if (mode === 'bad-binding') data.inputDigest = '0'.repeat(64);
              if (mode === 'bad-player') data.playerId = 'different-player';
              if (mode === 'bad-wallet') delete proposal.nextState.campaign.money;
              if (mode === 'bad-extra') proposal.nextState.campaign.unreviewed = 1;
              if (mode === 'bad-immutable') proposal.delta.seed = 'f'.repeat(32);
              if (mode === 'bad-marker') (proposal.delta || proposal.session).kernel.graph.nodes[0].values.tick = { number: '-0', ref: 0 };
              if (mode === 'bad-reference') (proposal.delta || proposal.session).kernel.graph.nodes[0].values.field = { ref: 999999 };
              if (mode === 'bad-version') data.mathVersion = 'unreviewed-math';
              if (mode === 'bad-wave') proposal.nextState.campaign.wave = 9999;
              if (mode === 'bad-time') proposal.nextState.campaign.total_play_time = 9999999;
              if (mode === 'bad-elapsed-span') {
                const delta = proposal.delta;
                delta.summary.elapsedUnits += 360;
                delta.summary.elapsedSeconds = delta.summary.elapsedUnits / 360;
                delta.kernel.graph.nodes[delta.kernel.graph.root.ref].values.elapsedUnits = delta.summary.elapsedUnits;
                proposal.nextState.campaign.total_play_time += 1;
              }
              if (mode === 'bad-diamonds') proposal.nextState.campaign.diamonds++;
              if (mode === 'bad-inventory') proposal.nextState.campaign.tower_inventory.normal++;
              if (mode === 'bad-modules') proposal.nextState.campaign.modules.parts++;
              if (mode === 'bad-claim') proposal.nextState.campaign.claimed_first_clears['5'] = true;
              if (mode === 'bad-challenge-campaign') proposal.nextState.campaign.money++;
              if (mode === 'bad-result') proposal.result = { rewardMoney: 9999999, completedWave: 9999 };
              response = Response.json(data);
            }
            return response;
          }
        }) };
        if (mode?.startsWith('early-') || mode === 'reservation-receipt-race') {
          let intercepted = false;
          const winner = async () => {
            if (intercepted) return; intercepted = true;
            const winnerBody = mode === 'early-wrong-intent' ? { ...body, options: { practice: false } } : body;
            await executeBattleAction(action, winnerBody, { repository: new Repository(env.DB), auth, now: at, clock: () => clock,
              replayBinding: binding, config, settings: await new Repository(env.DB).settings(), rankingsAllowed: ${rankingsAllowed === true} });
            if (mode === 'early-revoke') await env.DB.prepare('UPDATE sessions SET revoked_at=? WHERE token_hash=?').bind(clock, auth.tokenHash).run();
          };
          const db = {
            prepare(sql) {
              if (mode.startsWith('early-') && sql === "SELECT snapshot_json FROM battle_sessions WHERE player_id=? AND status='active'")
                return { bind: (...args) => ({ async all() { await winner(); return env.DB.prepare(sql).bind(...args).all(); } }) };
              return env.DB.prepare(sql);
            },
            async batch(statements) { if (mode === 'reservation-receipt-race') await winner(); return env.DB.batch(statements); },
          };
          repository = new Repository(db);
        }
        const result = await executeBattleAction(action, body, { repository, auth, now: at, clock: () => clock,
          replayBinding: binding, config, settings: await repository.settings(), rankingsAllowed: ${rankingsAllowed === true} });
        if (mode === 'response-loss') return new Response('Synthetic lost HTTP response after commit', { status: 503 });
        return Response.json(result);
      } catch (error) { return errorResponse(error); }
    } };` };
  const path = await mkdtemp(join(tmpdir(), 'zvt-player-replay-')), name = 'zvt-player-replay-test';
  const mf = new Miniflare({ host: '127.0.0.1', port: 0, resourcePersistencePath: path, cf: false,
    telemetry: { enabled: false }, enableDevRegistry: false,
    workers: [{ config: { name, compatibilityDate: '2026-12-01', manifest: { mainModule: 'test-entry.mjs', modules },
      exports: { PlayerReplayHelper: { type: 'durable-object', storage: 'sqlite' } },
      env: { DB: { type: 'd1', id: crypto.randomUUID() }, PLAYER_REPLAY: { type: 'durable-object', worker: name, exportName: 'PlayerReplayHelper' },
        ENVIRONMENT: { type: 'json', value: 'staging' }, PLAYER_REPLAY_MODE: { type: 'json', value: 'durable-object' },
        ONLINE_ENABLED: { type: 'json', value: 'true' }, BETA_ONLY: { type: 'json', value: 'false' },
        APP_ORIGIN: { type: 'json', value: REPLAY_ORIGIN } } },
      dev: { outboundService: { type: 'fetcher', handler: () => new Response('External requests disabled in isolated tests', { status: 502 }) } } }],
  });
  const close = async () => { await mf.dispose(); await rm(path, { recursive: true, force: true }); };
  try {
    const db = await mf.getD1Database('DB');
    for (const file of (await readdir(join(root, 'migrations'))).filter(file => file.endsWith('.sql')).sort()) {
      const sql = await readFile(join(root, 'migrations', file), 'utf8');
      await db.batch(sql.replace(/^\s*--.*$/gm, '').split(';').map(x => x.trim()).filter(Boolean).map(x => db.prepare(x)));
    }
    const env = { mf, db, close, namespace: await mf.getDurableObjectNamespace('PLAYER_REPLAY'),
      async setTime(now) { await mf.dispatchFetch(REPLAY_ORIGIN + '/__test/clock', { method: 'POST', body: JSON.stringify({ now }) }); },
      async stats() { return (await mf.dispatchFetch(REPLAY_ORIGIN + '/__test/stats')).json(); },
      async reference(input) { return (await mf.dispatchFetch(REPLAY_ORIGIN + '/__test/reference', { method: 'POST', body: JSON.stringify(input) })).json(); },
      async seed({ mutate, challenge = null, towers = 3 } = {}) {
        const id = crypto.randomUUID(), token = randomToken(), hash = await sha256(token), csrf = await sha256('csrf:' + token);
        const service = createGameService({ playerId: id, authoritative: true, now: () => REPLAY_TIME, makeId: () => crypto.randomUUID() });
        if (challenge) await service.api.startChallenge(challenge);
        for (let i = 0; i < towers; i++) await service.api.placeTower('normal', i);
        const state = service.exportState(); mutate?.(state);
        await db.batch([
          db.prepare('INSERT INTO players(id,display_name,created_at) VALUES (?,?,?)').bind(id, state.campaign.name, REPLAY_TIME),
          db.prepare("INSERT INTO auth_identities(provider,subject,player_id,created_at) VALUES ('google',?,?,?)").bind('fixture-' + id, id, REPLAY_TIME),
          db.prepare('INSERT INTO player_state(player_id,state_json,updated_at) VALUES (?,?,?)').bind(id, JSON.stringify(state), REPLAY_TIME),
          db.prepare('INSERT INTO sessions(token_hash,player_id,issued_at,expires_at) VALUES (?,?,?,?)').bind(hash, id, REPLAY_TIME, REPLAY_TIME + 604800000),
        ]);
        return { id, tokenHash: hash, token, csrf, state,
          async request(path, { body, method = 'POST', mode, headers = {} } = {}) {
            const response = await mf.dispatchFetch(REPLAY_ORIGIN + path, { method,
              headers: { Origin: REPLAY_ORIGIN, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json',
                Cookie: '__Host-tvz_session=' + token, 'X-CSRF-Token': csrf, 'X-Player-ID': id,
                ...(mode ? { 'X-Test-Mode': mode } : {}), ...headers },
              ...(method === 'GET' ? {} : { body: JSON.stringify(body || {}) }) });
            const text = await response.text(); let value; try { value = JSON.parse(text); } catch { /* deliberate response loss */ }
            return { response, status: response.status, value, text };
          },
          async action(action, body, options = {}) { return this.request('/__test/battle/' + action, { body, ...options }); },
          async record() { const row = await db.prepare('SELECT * FROM player_state WHERE player_id=?').bind(id).first(); return { ...row, state: JSON.parse(row.state_json) }; },
          async battle() { const row = await db.prepare('SELECT * FROM battle_sessions WHERE player_id=? ORDER BY created_at DESC LIMIT 1').bind(id).first(); return row ? { ...row, session: JSON.parse(row.snapshot_json) } : null; },
        };
      },
    };
    return env;
  } catch (error) { await close(); throw error; }
}
