import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const stagingId = '11111111-1111-4111-8111-111111111111';
const productionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const base = {
  ONLINE_ENVIRONMENT: 'staging', D1_DATABASE_ID: stagingId, D1_DATABASE_NAME: 'zvt-staging',
  PRODUCTION_DATABASE_ID: productionId, PRODUCTION_DATABASE_NAME: 'zvt-production',
  APP_ORIGIN: 'https://staging.example',
};

// The CLI runs against a temporary copy, never the real deployment config.
// Environment contains only synthetic public identifiers; no network is used.
async function fixture(t, { clearRemoteOrigins = false, multipleRemoteBindings = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'zvt-config-guard-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'scripts'));
  await copyFile(new URL('../scripts/configure-online.mjs', import.meta.url), join(root, 'scripts/configure-online.mjs'));
  await copyFile(new URL('../wrangler.jsonc', import.meta.url), join(root, 'wrangler.jsonc'));
  if (clearRemoteOrigins || multipleRemoteBindings) {
    const config = JSON.parse(await readFile(join(root, 'wrangler.jsonc'), 'utf8'));
    if (clearRemoteOrigins) {
      // Reproduce a new, unconfigured account even after production is deployed.
      config.vars.APP_ORIGIN = '';
      config.env.staging.vars.APP_ORIGIN = '';
    }
    if (multipleRemoteBindings) {
      const binding = (database_id, database_name) => [{ binding: 'DB', database_id, database_name, migrations_dir: 'migrations' }];
      config.d1_databases = binding(productionId, 'zvt-production');
      config.env.staging.d1_databases = binding('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'previous-staging');
      config.env.development.d1_databases = binding('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'previous-development');
      config.env.another = { vars: { ENVIRONMENT: 'another' },
        d1_databases: binding('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'unrelated-database') };
    }
    await writeFile(join(root, 'wrangler.jsonc'), JSON.stringify(config));
  }
  return {
    async run(changes = {}) {
      const env = Object.fromEntries(Object.entries({ ...base, ...changes }).filter(([, value]) => value !== undefined));
      const result = spawnSync(process.execPath, [join(root, 'scripts/configure-online.mjs')], { cwd: root, env, encoding: 'utf8', timeout: 10000 });
      if (result.error) throw result.error;
      let config;
      try { config = JSON.parse(await readFile(join(root, 'wrangler.online.json'), 'utf8')); } catch { /* Rejection must precede output. */ }
      await rm(join(root, 'wrangler.online.json'), { force: true });
      return { ...result, config };
    },
  };
}

test('remote staging and development config requires explicit valid production guards', async t => {
  const cli = await fixture(t);
  for (const environment of ['staging', 'development']) {
    for (const changes of [
      { PRODUCTION_DATABASE_ID: undefined }, { PRODUCTION_DATABASE_NAME: undefined },
      { PRODUCTION_DATABASE_ID: '00000000-0000-0000-0000-000000000000' },
      { PRODUCTION_DATABASE_ID: 'not-a-uuid' }, { PRODUCTION_DATABASE_NAME: '../production' },
    ]) {
      const result = await cli.run({ ONLINE_ENVIRONMENT: environment, ...changes });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /PRODUCTION_DATABASE_ID and PRODUCTION_DATABASE_NAME/);
      assert.equal(result.config, undefined);
    }
  }
});

test('a test database alias cannot disguise the production UUID or name', async t => {
  const cli = await fixture(t);
  for (const changes of [
    { D1_DATABASE_ID: productionId.toUpperCase() },
    { ONLINE_ENVIRONMENT: 'development', D1_DATABASE_NAME: 'ZVT-PRODUCTION' },
  ]) {
    const result = await cli.run(changes);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Refusing production database/);
    assert.equal(result.config, undefined);
  }
});

test('production config requires an exact confirmed target and retains closed feature flags', async t => {
  const cli = await fixture(t);
  for (const changes of [
    { D1_DATABASE_ID: stagingId, D1_DATABASE_NAME: 'zvt-production' },
    { D1_DATABASE_ID: productionId, D1_DATABASE_NAME: 'zvt-staging' },
  ]) {
    const result = await cli.run({ ONLINE_ENVIRONMENT: 'production', ...changes });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Production target must match/);
    assert.equal(result.config, undefined);
  }
  const result = await cli.run({ ONLINE_ENVIRONMENT: 'production', D1_DATABASE_ID: productionId, D1_DATABASE_NAME: 'zvt-production', APP_ORIGIN: 'https://game.example' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.config.d1_databases[0].database_id, productionId);
  assert.equal(result.config.vars.ONLINE_ENABLED, 'false');
  assert.equal(result.config.vars.ADS_MODE, 'OFF');
});

test('generated origins reject credentials, paths, queries, fragments and noncanonical or insecure hosts', async t => {
  const cli = await fixture(t);
  for (const origin of [
    'https://owner:secret@staging.example', 'https://staging.example/', 'https://staging.example/game',
    'https://staging.example?mode=1', 'https://staging.example#hash', 'https://STAGING.example',
    'https://staging.example:443', 'http://staging.example', '//staging.example', 'not a URL',
  ]) {
    const result = await cli.run({ APP_ORIGIN: origin });
    assert.notEqual(result.status, 0, origin);
    assert.match(result.stderr, /APP_ORIGIN/);
    assert.equal(result.config, undefined);
    assert.equal((result.stderr + result.stdout).includes('owner:secret@'), false);
  }
  for (const origin of ['http://example.com:8787', 'http://localhost:8787/game', 'http://127.0.0.1:8787?x=1']) {
    const result = await cli.run({ ONLINE_ENVIRONMENT: 'development', APP_ORIGIN: origin });
    assert.notEqual(result.status, 0, origin);
    assert.equal(result.config, undefined);
  }
});

test('a new account must supply its actual remote origin before generating online configuration', async t => {
  const cli = await fixture(t, { clearRemoteOrigins: true });
  for (const environment of ['staging', 'production']) {
    const result = await cli.run({
      ONLINE_ENVIRONMENT: environment,
      APP_ORIGIN: undefined,
      ...(environment === 'production' ? { D1_DATABASE_ID: productionId, D1_DATABASE_NAME: 'zvt-production' } : {}),
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /APP_ORIGIN/);
    assert.equal(result.config, undefined);
  }
});

test('distinct staging and exact loopback development origins generate only their target binding', async t => {
  const cli = await fixture(t);
  const staged = await cli.run();
  assert.equal(staged.status, 0, staged.stderr);
  assert.equal(staged.config.d1_databases, undefined);
  assert.equal(staged.config.env.staging.d1_databases[0].database_id, stagingId);
  assert.equal(staged.config.env.staging.vars.APP_ORIGIN, 'https://staging.example');
  for (const origin of ['http://localhost:8787', 'http://127.0.0.1:8787', 'http://[::1]:8787']) {
    const result = await cli.run({ ONLINE_ENVIRONMENT: 'development', APP_ORIGIN: origin });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.config.env.development.vars.APP_ORIGIN, origin);
    assert.equal(result.config.env.development.d1_databases[0].database_id, stagingId);
    assert.equal(result.config.vars.ONLINE_ENABLED, 'false');
  }
});

test('preconfigured production and sibling environments cannot survive in another target operations config', async t => {
  const cli = await fixture(t, { multipleRemoteBindings: true });
  for (const environment of ['staging', 'development', 'production']) {
    const production = environment === 'production';
    const result = await cli.run({ ONLINE_ENVIRONMENT: environment,
      ...(production ? { D1_DATABASE_ID: productionId, D1_DATABASE_NAME: 'zvt-production', APP_ORIGIN: 'https://game.example' } : {}),
    });
    assert.equal(result.status, 0, result.stderr);
    const config = result.config;
    if (production) assert.equal(config.env, undefined, 'production output cannot select any test environment');
    else {
      assert.equal(config.d1_databases, undefined, 'omitting --env cannot select the production binding');
      assert.deepEqual(Object.keys(config.env), [environment], 'no sibling environment remains selectable');
    }
    const bindings = [...(config.d1_databases || []), ...Object.values(config.env || {}).flatMap(value => value.d1_databases || [])];
    assert.deepEqual(bindings, [{ binding: 'DB', database_name: production ? 'zvt-production' : 'zvt-staging',
      database_id: production ? productionId : stagingId, migrations_dir: 'migrations' }]);
    assert.equal(config.vars.ONLINE_ENABLED, 'false');
    assert.equal(config.observability.redact_query_string, true, 'target isolation preserves safe logging configuration');
  }
});
