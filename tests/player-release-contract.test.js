import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assertPlayerReleaseContract } from '../scripts/player-release-contract.mjs';
import { battleAvailability } from '../server/battleMetadata.js';
import { getConfig } from '../server/config.js';

const source = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));

test('authorized source release retains public production, restricted public staging and closed development', () => {
  assert.deepEqual(assertPlayerReleaseContract(source), { production: 'public', staging: 'public', development: 'closed' });
  for (const vars of [source.vars, source.env.staging.vars]) assert.equal(vars.LEADERBOARD_ENABLED, 'true');
});

test('source contract rejects capacity, origin, admission and release-scope misconfiguration', () => {
  const mutations = [
    config => { config.vars.PUBLIC_BATTLE_RELEASE += '-other-kernel'; },
    config => { config.vars.PLAYER_BATTLE_EXECUTION_MODE = 'direct'; },
    config => { config.env.staging.vars.PLAYER_REPLAY_MODE = 'durable-object'; },
    config => { config.durable_objects.bindings = []; },
    config => { config.durable_objects.bindings[0].script_name = 'other-worker'; },
    config => { config.migrations = []; },
    config => { config.vars.APP_ORIGIN = 'https://other.example'; },
    config => { config.vars.PAGES_ORIGIN = 'https://other.pages.dev'; },
    config => { config.env.staging.vars.PAGES_ORIGIN = 'https://zvt-play-20261212.pages.dev'; },
    config => { config.env.staging.d1_databases[0].database_name = 'zombiesvstowers-production'; },
    config => { config.vars.ONLINE_ENABLED = 'false'; },
    config => { config.vars.MAINTENANCE = 'true'; },
    config => { config.vars.GITHUB_CLIENT_ID = ''; config.vars.GOOGLE_CLIENT_ID = ''; },
    config => { config.vars.TURNSTILE_SITE_KEY = ''; },
    config => { config.env.staging.vars.PLAYER_BATTLE_CANARY_ENABLED = 'true'; },
    config => { config.env.staging.vars.PLAYER_BATTLE_CANARY_IDENTITIES = 'github:900000001'; },
    config => { config.env.staging.vars.BETA_ONLY = 'false'; },
    config => { config.env.staging.vars.REGISTRATION_OPEN = 'true'; },
    config => { config.vars.BETA_ONLY = 'true'; },
    config => { config.env.development.vars.BATTLES_ENABLED = 'true'; },
    config => { config.env.development.vars.LEADERBOARD_ENABLED = 'true'; },
  ];
  for (const [index, mutate] of mutations.entries()) {
    const changed = structuredClone(source); mutate(changed);
    assert.throws(() => assertPlayerReleaseContract(changed), { name: 'AssertionError' }, 'misconfiguration ' + index);
  }
});

test('public source still needs authenticated runtime capacity and independent D1 stop switches', () => {
  const settings = { battlesEnabled: true, leaderboardEnabled: true, maintenance: false, budgetLevel: 'normal' };
  for (const vars of [source.vars, source.env.staging.vars]) {
    const runtime = { ...vars, DB: {}, GITHUB_CLIENT_SECRET: 'fixture-only-secret', TURNSTILE_SECRET_KEY: 'fixture-only-secret',
      PLAYER_BATTLE_SERVICE: { idFromName() {}, get() {} } };
    assert.equal(battleAvailability(getConfig(runtime), settings).available, true);
    assert.equal(battleAvailability(getConfig(runtime), { ...settings, battlesEnabled: false }).available, false);
    assert.equal(battleAvailability(getConfig(runtime), { ...settings, maintenance: true }).available, false);
    assert.equal(battleAvailability(getConfig(runtime), { ...settings, budgetLevel: 'reserve' }).available, false);
    assert.equal(battleAvailability(getConfig(runtime), { ...settings, leaderboardEnabled: false }).leaderboard, false);
    assert.equal(battleAvailability(getConfig({ ...runtime, PLAYER_BATTLE_SERVICE: undefined }), settings).available, false);
    assert.equal(battleAvailability(getConfig({ ...runtime, TURNSTILE_SECRET_KEY: '' }), settings).available, false);
  }
});
