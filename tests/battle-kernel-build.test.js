import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildBattleKernel, auditKernelMath, validateBattleMathCatalog } from '../scripts/build-battle-kernel.mjs';
import { BATTLE_MATH_LIMITS, BATTLE_RULESET_VERSION as BUILD_RULESET, BATTLE_MATH_VERSION as BUILD_MATH,
  KERNEL_SNAPSHOT_VERSION as BUILD_SNAPSHOT } from '../scripts/battle-math.mjs';
import { createBattleKernel, isCurrentKernelSnapshot, KERNEL_SOURCE_HASH, BATTLE_RULESET_VERSION,
  BATTLE_MATH_VERSION, KERNEL_SNAPSHOT_VERSION } from '../scr/shared/battleKernel.generated.js';
import { RULESET_VERSION } from '../assets/content-loader/trust.js';
import { TOWER_TYPES, MAX_TOWER_LEVEL } from '../scr/data/towerTypes.js';
import { fixtures } from './helpers/battle-parity-fixtures.mjs';

test('kernel generation is reproducible and committed bytes match the versioned build', async () => {
  const a=await buildBattleKernel({write:false}),b=await buildBattleKernel({write:false});
  const committed=await readFile(new URL('../scr/shared/battleKernel.generated.js',import.meta.url),'utf8');
  assert.equal(a.code,b.code);assert.equal(a.hash,b.hash);
  assert.equal(a.code,committed,'regenerate and review the committed kernel when any hashed source changes');
  assert.equal(a.hash,KERNEL_SOURCE_HASH);
  assert.equal(BATTLE_RULESET_VERSION,BUILD_RULESET);assert.equal(BATTLE_RULESET_VERSION,RULESET_VERSION);
  assert.equal(BATTLE_MATH_VERSION,BUILD_MATH);assert.equal(KERNEL_SNAPSHOT_VERSION,BUILD_SNAPSHOT);
  assert.notEqual(BATTLE_RULESET_VERSION,'survival-s2-online-alpha-1');
});

test('unreviewed Math members, host escape paths and exponent expressions fail the build audit', () => {
  for(const source of ['Math.log(2);','Math.pow(2,0.5);',"Math['sin'](1);",'globalThis.Math.sin(1);',
    'const host=Math;host.cos(1);','const {sin}=Math;sin(1);','Math?.cos(1);'])
    assert.throws(()=>auditKernelMath(source),/Unreviewed kernel Math/);
  assert.throws(()=>auditKernelMath('const value = 2 ** 0.5;'),/Unreviewed kernel exponent/);
  assert.throws(()=>auditKernelMath('const value = 2 ** 2;',{lowered:true}),/survived/);
});

test('integer exponent limit matches the authoritative catalog and refuses an unreviewed cap increase', async () => {
  const cap=Math.max(...Object.values(TOWER_TYPES).map(row=>row.maxLevel||MAX_TOWER_LEVEL));
  assert.equal(validateBattleMathCatalog(),cap);assert.equal(BATTLE_MATH_LIMITS.maxIntegerExponent,cap-1);
  assert.throws(()=>validateBattleMathCatalog({...TOWER_TYPES,normal:{...TOWER_TYPES.normal,maxLevel:cap+1}}),/reviewed battle math domain/);
  assert.throws(()=>validateBattleMathCatalog({only:{maxLevel:cap-1}}),/match the server tower catalog/);
  const fixture=fixtures()[0],kernel=await createBattleKernel(fixture.seed);kernel.start(fixture.spec);
  const before=kernel.snapshot();
  for(const level of [0,1.5,MAX_TOWER_LEVEL+1]){
    const bad=structuredClone(fixture.spec);bad.team[0].level=level;
    assert.throws(()=>kernel.start(bad),/authoritative battle catalog/);
    assert.deepEqual(kernel.snapshot(),before,'invalid tower level cannot partially reset a live kernel');
  }
});

test('old or mixed-version JSON checkpoints are rejected before changing kernel state', async () => {
  const fixture=fixtures()[0],kernel=await createBattleKernel(fixture.seed);kernel.start(fixture.spec);kernel.step(120);
  const snapshot=kernel.snapshot();assert(isCurrentKernelSnapshot(snapshot));
  const rejected=[
    {randomState:snapshot.randomState,graph:snapshot.graph},
    {...snapshot,schemaVersion:1}, {...snapshot,rulesetVersion:'survival-s2-online-alpha-1'},
    {...snapshot,mathVersion:'native'}, {...snapshot,kernelHash:'0'.repeat(64)},
    {...snapshot,randomState:-1}, {...snapshot,extraVersion:'unreviewed'},
  ];
  for(const value of rejected){
    assert.equal(isCurrentKernelSnapshot(value),false);
    assert.throws(()=>kernel.restore(value),error=>error.code==='BATTLE_KERNEL_VERSION_MISMATCH');
    assert.deepEqual(kernel.snapshot(),snapshot);
  }
  const resumed=await createBattleKernel(fixture.seed);resumed.start(fixture.spec);
  resumed.restore(JSON.parse(JSON.stringify(snapshot)));kernel.step(120);resumed.step(120);
  assert.deepEqual(resumed.snapshot(),kernel.snapshot(),'valid JSON restore must preserve subsequent combat');
});

test('signed-zero graph scalars survive JSON exactly and malformed/mixed tokens cannot become refs', async () => {
  const fixture=fixtures()[0],a=await createBattleKernel(fixture.seed);a.start(fixture.spec);
  // Angle is an existing serialized authoritative field. The cross-engine
  // fixture separately exercises -0 from an actual vertical ZombieBullet.
  a.view().towers[0].angle=-0;const before=a.snapshot();
  const index=before.graph.nodes.findIndex(node=>node.type==='Tower');
  assert.deepEqual(before.graph.nodes[index].values.angle,{number:'-0'});
  const b=await createBattleKernel(fixture.seed);b.start(fixture.spec);b.restore(JSON.parse(JSON.stringify(before)));
  assert(Object.is(b.view().towers[0].angle,-0));assert.deepEqual(b.snapshot(),before);
  for(const token of [{number:'NaN'},{number:'-0',ref:0},{number:'-0',extra:1},{number:-0},
    {ref:-1},{ref:before.graph.nodes.length},{ref:0,extra:1},{},[],-0,NaN]){
    const bad=structuredClone(before);bad.graph.nodes[index].values.angle=token;
    assert.throws(()=>a.restore(bad),/Invalid kernel/);assert.deepEqual(a.snapshot(),before);
  }
  const rootMarker=structuredClone(before);rootMarker.graph.root={number:'-0'};
  assert.throws(()=>a.restore(rootMarker),/Invalid kernel graph root/);assert.deepEqual(a.snapshot(),before);
  a.step(120);b.step(120);assert.deepEqual(a.snapshot(),b.snapshot(),'signed zero preserves future combat too');
});
