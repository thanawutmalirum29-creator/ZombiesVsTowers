// Reproducible local CPU measurement. Never a Cloudflare CPU certification.
import { verificationStart, VERIFICATION_SCENARIOS } from '../server/battleVerification.js';
import { advanceVerifiedBattle } from '../server/battle.js';
import { writeFile } from 'node:fs/promises';
const quantile = (values, p) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)] || 0;
const stats = values => ({ count: values.length, p50: quantile(values, .5), p95: quantile(values, .95), p99: quantile(values, .99), max: Math.max(0, ...values) });
const rows = [], now = 1800000000000;
for (const ticks of [30, 60, 120]) for (const scenario of Object.keys(VERIFICATION_SCENARIOS)) {
  const samples = [], sizes = [], steps = [];
  for (let round = 0; round < 3; round++) {
    let prepared = await verificationStart(scenario, 'benchmark-player-01', 'benchmark-session-01', now), count = 0;
    while (prepared.session.status === 'active' && count < 72000 / ticks) {
      const session = JSON.parse(JSON.stringify(prepared.session)), account = JSON.parse(JSON.stringify(prepared.nextState));
      const cpu = process.cpuUsage();
      prepared = await advanceVerifiedBattle(session, { battleId: session.battleId, rulesetVersion: session.rulesetVersion,
        ownershipEpoch: session.ownershipEpoch, sequence: session.checkpoint.sequence + 1,
        fromTick: session.checkpoint.tick, toTick: session.checkpoint.tick + ticks, commands: [] },
      { playerId: session.playerId, ownerSessionId: session.ownerSessionId, account, now: now + (++count) * 2000 });
      const saved = JSON.stringify(prepared);
      const cost = process.cpuUsage(cpu);
      if (round) { samples.push((cost.user + cost.system) / 1000); sizes.push(Buffer.byteLength(saved)); }
    }
    steps.push({ count, outcome: prepared.session.summary.outcome, ticks: prepared.session.summary.tick });
  }
  rows.push({ scenario, ticksPerCheckpoint: ticks, replayEconomySerializationCpuMs: stats(samples), persistedBytes: stats(sizes), steps });
}
const report = { scope: 'Local Node process CPU, replay + exact economy + snapshot serialization; excludes D1, HTTP, authentication and Cloudflare accounting',
  node: process.version, releaseAvailable: false, rows };
if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
