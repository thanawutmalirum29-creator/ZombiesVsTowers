// Deterministic local measurement of the actual signed production kernel.
// Node CPU is NOT Cloudflare CPU accounting. Full HTTP/D1 is tested separately.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { createBattleKernel, KERNEL_SOURCE_HASH } from '../scr/shared/battleKernel.generated.js';
import { fixtures } from '../tests/helpers/battle-parity-fixtures.mjs';

const repeats = Number(process.env.BATTLE_RESOURCE_REPEATS || 3);
if (!Number.isSafeInteger(repeats) || repeats < 1 || repeats > 10) throw Error('Repeats must be 1..10');
const cases = fixtures(false).filter(fixture => fixture.name !== 'starter-210');
const quantile = (values, fraction) => [...values].sort((a,b) => a-b)[Math.max(0, Math.ceil(values.length*fraction)-1)] || 0;
const summarize = values => ({ samples: values.length, p50: quantile(values,.5), p95: quantile(values,.95), max: Math.max(0,...values), total: values.reduce((a,b) => a+b,0) });
const rows = [];
for (const fixture of cases) {
  let expected;
  for (const batch of [120,600]) {
    const times = [], sizes = [], runs = [];
    const kernel = await createBattleKernel(fixture.seed);
    for (let repeat = 0; repeat <= repeats; repeat++) {
      kernel.reset(fixture.seed, fixture.spec);
      let wire = JSON.stringify(kernel.snapshot()), count = 0;
      while (kernel.summary().outcome === 'ongoing' && kernel.summary().tick < 36000) {
        const before = process.cpuUsage();
        kernel.reset(fixture.seed, fixture.spec); kernel.restore(JSON.parse(wire));
        for (let left = batch; left > 0 && kernel.summary().outcome === 'ongoing'; left -= Math.min(120,left)) {
          const ticks = Math.min(120,left), from = kernel.summary().tick;
          kernel.step(ticks, (fixture.commands || []).filter(command => command.tick > from && command.tick <= from+ticks));
        }
        wire = JSON.stringify(kernel.snapshot());
        const cpu = process.cpuUsage(before); count++;
        if (repeat) { times.push((cpu.user+cpu.system)/1000); sizes.push(Buffer.byteLength(wire)); }
      }
      assert.notEqual(kernel.summary().outcome,'ongoing',fixture.name+' exceeded test horizon');
      const result = { summary: kernel.summary(), kernel: JSON.parse(wire), kills: kernel.killLedger() };
      if (!expected) expected = result;
      else assert.deepEqual(result,expected,fixture.name+' batching/restart parity');
      if (repeat) runs.push({ batch, checkpoints:count, ticks:kernel.summary().tick, outcome:kernel.summary().outcome });
    }
    rows.push({ name: fixture.name, batchTicks:batch, cpuMilliseconds:summarize(times), snapshotBytes:summarize(sizes), runs });
  }
}
const report = { measuredAt:new Date().toISOString(), scope:'Local Node production kernel restore/replay/serialize; excludes HTTP, D1, Cloudflare CPU accounting',
  node:process.version, kernelHash:KERNEL_SOURCE_HASH, repeats, parity:'exact final snapshot + summary + kill ledger', rows };
if (process.argv[2]) await writeFile(process.argv[2],JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
