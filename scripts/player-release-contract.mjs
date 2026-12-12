// Source configuration contract only. This does not deploy, grant a session,
// mutate D1 or substitute for the matching live release evidence.
import assert from 'node:assert/strict';
import { BATTLE_VERIFICATION } from '../server/battleMetadata.js';
import { publicBattleReleaseId } from '../server/battleReleasePolicy.js';

export function assertPlayerReleaseContract(config) {
  const modes = {};
  for (const [name, target, origin, database] of [
    ['production', config, 'https://zombiesvstowers.thanawutmalirum29.workers.dev', 'zombiesvstowers-production'],
    ['staging', config.env.staging, 'https://zombiesvstowers-staging.thanawutmalirum29.workers.dev', 'zombiesvstowers-staging'],
    ['development', config.env.development, 'http://localhost:8787', 'zombiesvstowers-local'],
  ]) {
    const vars = target.vars;
    assert.equal(vars.ENVIRONMENT, name, name + ': exact environment');
    assert.equal(vars.APP_ORIGIN, origin, name + ': exact origin');
    assert.equal(vars.PAGES_ORIGIN ?? '', name === 'production' ? 'https://zvt-play-20261212.pages.dev' : '',
      name + ': only the reviewed production Pages alias');
    assert.equal(target.d1_databases.find(binding => binding.binding === 'DB')?.database_name, database, name + ': own database');
    assert.equal(vars.PLAYER_BATTLE_CANARY_ENABLED ?? 'false', 'false', name + ': no implicit canary authorization');
    for (const key of ['PLAYER_BATTLE_CANARY_IDENTITIES', 'PLAYER_BATTLE_CANARY_START_AT', 'PLAYER_BATTLE_CANARY_END_AT'])
      assert.equal(vars[key] ?? '', '', name + ': no embedded canary identity or window');
    assert.equal(vars.BETA_ONLY, name === 'production' ? 'false' : 'true', name + ': account admission policy');
    assert.equal(vars.REGISTRATION_OPEN, name === 'production' ? 'true' : 'false', name + ': registration policy');
    assert.ok(['true', 'false'].includes(vars.BATTLES_ENABLED), name + ': explicit battle flag');
    assert.ok(['true', 'false'].includes(vars.LEADERBOARD_ENABLED), name + ': explicit ranking flag');
    if (vars.BATTLES_ENABLED === 'true') {
      assert.notEqual(name, 'development', 'development cannot activate public replay');
      assert.equal(vars.PUBLIC_BATTLE_RELEASE, publicBattleReleaseId(BATTLE_VERIFICATION), name + ': reviewed kernel selector');
      assert.equal(vars.PLAYER_BATTLE_EXECUTION_MODE, 'durable-object', name + ': full-route service');
      assert.equal(vars.PLAYER_REPLAY_MODE, 'direct', name + ': replay inside service');
      assert.equal(vars.ONLINE_ENABLED, 'true', name + ': online authentication');
      assert.equal(vars.MAINTENANCE, 'false', name + ': release maintenance state');
      assert.ok(vars.GITHUB_CLIENT_ID || vars.GOOGLE_CLIENT_ID, name + ': provider configured');
      assert.ok(vars.TURNSTILE_SITE_KEY, name + ': Turnstile configured');
      assert.deepEqual(target.durable_objects?.bindings.find(binding => binding.name === 'PLAYER_BATTLE_SERVICE'),
        { name: 'PLAYER_BATTLE_SERVICE', class_name: 'PlayerBattleService' }, name + ': own private service');
      assert.ok(target.migrations?.some(migration => migration.tag === 'player-battle-service-v1'
        && migration.new_sqlite_classes?.includes('PlayerBattleService')), name + ': SQLite service migration');
      modes[name] = 'public';
    } else {
      assert.equal(vars.LEADERBOARD_ENABLED, 'false', name + ': closed battle has closed ranking');
      assert.equal(vars.PUBLIC_BATTLE_RELEASE ?? '', '', name + ': closed release selector');
      modes[name] = 'closed';
    }
    if (name === 'development') {
      assert.equal(vars.ONLINE_ENABLED, 'false');
      assert.equal(vars.PLAYER_BATTLE_EXECUTION_MODE ?? 'direct', 'direct');
      assert.equal(target.durable_objects, undefined);
    }
  }
  return modes;
}
