// Local-only build graph gate. No deployment, remote binding or service call.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url).pathname;
const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
for (const vars of [config.vars, config.env.staging.vars, config.env.development.vars]) {
  assert.equal(vars.BATTLES_ENABLED, 'false'); assert.equal(vars.LEADERBOARD_ENABLED, 'false');
  assert.equal(vars.PUBLIC_BATTLE_RELEASE ?? '', '', 'public release remains an explicit post-evidence operation');
  assert.equal(vars.PLAYER_BATTLE_CANARY_ENABLED ?? 'false', 'false', 'canary is configured explicitly after acceptance, not enabled by this source change');
  for (const key of ['PLAYER_BATTLE_CANARY_IDENTITIES', 'PLAYER_BATTLE_CANARY_START_AT', 'PLAYER_BATTLE_CANARY_END_AT'])
    assert.equal(vars[key] ?? '', '', 'no tester identity or live window is embedded in the release defaults');
}
for (const [environment, entry] of [['production', config.main], ['staging', config.env.staging.main], ['development', config.env.development.main || config.main]]) {
  const result = await build({ absWorkingDir: root, entryPoints: [entry], bundle: true, format: 'esm', platform: 'neutral',
    target: 'es2022', external: ['cloudflare:workers'], write: false, metafile: true });
  const output = Object.values(result.metafile.outputs).find(output => output.entryPoint === entry);
  assert.deepEqual(output.exports.sort(), environment === 'staging' ? ['PlayerBattleService', 'PlayerReplayHelper', 'default']
    : environment === 'production' ? ['PlayerBattleService', 'default'] : ['createApp', 'default']);
  if (environment !== 'staging') {
    assert.equal(Object.hasOwn(result.metafile.inputs, 'worker/player-replay.mjs'), false);
    assert.equal(Object.hasOwn(result.metafile.inputs, 'server/playerReplayHelper.js'), false);
  }
  if (environment === 'development') {
    assert.equal(Object.hasOwn(result.metafile.inputs, 'worker/player-battle.mjs'), false);
    assert.equal(Object.hasOwn(result.metafile.inputs, 'server/playerBattleService.js'), false);
  }
  const eager = new Set();
  function visit(path) {
    if (eager.has(path)) return; eager.add(path);
    for (const edge of result.metafile.inputs[path]?.imports || []) if (!edge.external && edge.kind !== 'dynamic-import') visit(edge.path);
  }
  visit('server/index.js');
  for (const path of ['server/battle.js', 'scr/shared/battleKernel.generated.js', 'server/playerReplayHelper.js', 'server/playerBattleService.js'])
    assert.equal(eager.has(path), false, environment + ': eager front initialization ' + path);
  assert.equal([...eager].some(path => /(^|\/)(admin|console|control)(\/|\.)/.test(path)), false);
  console.log(environment + ': private exports and lazy front graph verified; ' + result.outputFiles[0].contents.length + ' bundle bytes');
}
