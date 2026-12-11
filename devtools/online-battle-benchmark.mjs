// Local-only reproducible research: no production traffic, D1 or Cloudflare
// credentials. Output measures Node process CPU/wall time, NOT Workers CPU.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { buildProbe } from "./online-kernel-build.mjs";
import { getChallengeDefinition } from "../scr/data/challenges.js";

const upper = ["diamond_cannon_evo1", "pomegranate_storm", "sentinel", "pomegranate_storm",
  "pomegranate_storm", "pomegranate_storm", "executioner", "healer", "pomegranate_storm", "sharpshooter2_evo1"];
const fixtures = [
  { name: "starter-wave-1", wave: 1, team: Array.from({ length: 3 }, () => ({ type: "normal", level: 1 })) },
  { name: "mixed-wave-50", wave: 50, team: upper },
  { name: "mixed-wave-140", wave: 140, team: upper, envelope: true },
  { name: "mixed-wave-300", wave: 300, team: upper, envelope: true },
  { name: "mixed-wave-1010", wave: 1010, team: upper, envelope: true },
  { name: "elemental-wave-140", wave: 140, envelope: true,
    team: ["glacial_core", "chrono_rift", "inferno_wall", "barrier_relay", "pulse_relay", "healer",
      "diamond_cannon_evo1", "pomegranate_storm", "pomegranate_storm", "sharpshooter2_evo1"] },
  { name: "one-tower-roster-10", wave: 10, team: [{ type: "diamond_cannon_evo1", level: 1 }],
    challengeSession: getChallengeDefinition("one_tower", 10) },
  { name: "no-upgrade-roster-20", wave: 20, team: upper.map(type => ({ type, level: 1 })),
    challengeSession: getChallengeDefinition("no_upgrade", 20) },
  { name: "speedrun-roster-20", wave: 20, team: upper,
    challengeSession: getChallengeDefinition("speedrun", 20) },
];
const quantile = (list, p) => [...list].sort((a, b) => a - b)[Math.max(0, Math.ceil(list.length * p) - 1)] ?? null;
const stats = list => ({ samples: list.length,
  p50: quantile(list, .5), p95: quantile(list, .95), p99: quantile(list, .99), max: list.length ? Math.max(...list) : null });
const mark = () => ({ cpu: process.cpuUsage(), wall: performance.now() });
const elapsed = started => { const cpu = process.cpuUsage(started.cpu); return {
  cpuMs: (cpu.user + cpu.system) / 1000, wallMs: performance.now() - started.wall,
}; };
const horizon = 600 * 60; // Research censoring only, never a campaign deadline.
const chunk = Number(process.env.BATTLE_BENCH_TICKS || 120);
const coldFactory = process.env.BATTLE_BENCH_FACTORY !== "warm";
const repeats = Number(process.env.BATTLE_BENCH_REPEATS || 5);
if (!Number.isSafeInteger(repeats) || repeats < 1 || repeats > 20) throw new Error("BATTLE_BENCH_REPEATS must be 1..20");
if (![30, 60, 120].includes(chunk)) throw new Error("BATTLE_BENCH_TICKS must be 30, 60 or 120");

const built = await buildProbe();
try {
  const rows = [], segmentSamples = [], payloadSizes = [];
  const reusable = coldFactory ? null : await built.createProbe(0);
  let parityChecks = 0;
  for (const fixture of fixtures) {
    // Exclude one complete warmup per scenario from the recorded samples.
    const warm = await built.createProbe(fixture.wave * 10000);
    warm.start(fixture);
    while (warm.summary().outcome === "ongoing" && warm.summary().tick < horizon) warm.step(chunk);
    const full = [], segments = [], bytes = [], outcomes = [];
    for (let index = 0; index < repeats; index++) {
      const seed = fixture.wave * 10000 + 401 + index;
      const startTime = mark();
      const continuous = await built.createProbe(seed);
      continuous.start(fixture);
      while (continuous.summary().outcome === "ongoing" && continuous.summary().tick < horizon) continuous.step(chunk);
      full.push(elapsed(startTime));
      const expected = continuous.summary();
      assert.notEqual(expected.outcome, "ongoing", `600 s probe censored ${fixture.name}`);

      const initial = await built.createProbe(seed);
      initial.start(fixture);
      let payload = JSON.stringify(initial.snapshot());
      let last = initial.summary(), count = 0;
      while (last.outcome === "ongoing" && last.tick < horizon) {
        const measured = mark();
        // Cold mode loses the entire isolate each checkpoint. Warm mode still
        // restores from persisted JSON and runs synchronously in one reusable
        // factory; no account state is trusted just because it was in memory.
        const resumed = reusable || await built.createProbe(0);
        resumed.restore(JSON.parse(payload));
        resumed.step(chunk);
        payload = JSON.stringify(resumed.snapshot());
        const timing = elapsed(measured);
        segments.push(timing); segmentSamples.push(timing);
        bytes.push(Buffer.byteLength(payload)); payloadSizes.push(Buffer.byteLength(payload));
        last = resumed.summary(); count++;
        // Unrelated rendering/account randomness cannot perturb this factory.
        for (let j = 0; j < index + 1; j++) Math.random();
      }
      assert.deepEqual(last, expected, `JSON restart parity ${fixture.name} seed ${seed}`);
      parityChecks++;
      outcomes.push({ seed, outcome: expected.outcome, ticks: expected.tick, checkpoints: count });
    }
    rows.push({ fixture: fixture.name, wave: fixture.wave,
      fullReplayCpuMs: stats(full.map(item => item.cpuMs)), fullReplayWallMs: stats(full.map(item => item.wallMs)),
      restoreStepSnapshotCpuMs: stats(segments.map(item => item.cpuMs)),
      restoreStepSnapshotWallMs: stats(segments.map(item => item.wallMs)),
      snapshotBytes: stats(bytes), outcomes });
  }
  // Identical runs interleaved in one process must not share any field or RNG.
  const a = await built.createProbe(12345), b = await built.createProbe(12345);
  a.start(fixtures[2]); b.start(fixtures[2]);
  while (a.summary().outcome === "ongoing") {
    a.step(30);
    for (let i = 0; i < 17; i++) Math.random();
    b.step(30);
    assert.deepEqual(a.summary(), b.summary(), "independent factory state/RNG");
  }
  const report = {
    measuredAt: new Date().toISOString(), node: process.version, platform: process.platform,
    scope: "Local Node static-factory probe; NOT Cloudflare production CPU or latency",
    source: "Current production combat classes/formulas with presentation-only build adapters",
    productionVerifierAvailable: false, staticFactoryBytes: built.bytes,
    repetitionsPerFixture: repeats, ticksPerCheckpoint: chunk,
    factoryMode: coldFactory ? "new factory per checkpoint" : "reused factory; JSON restore per checkpoint",
    jsonRestartParityChecks: parityChecks,
    interleavedFactoryIsolation: "passed", rows,
    aggregate: { restoreStepSnapshotCpuMs: stats(segmentSamples.map(item => item.cpuMs)),
      restoreStepSnapshotWallMs: stats(segmentSamples.map(item => item.wallMs)), snapshotBytes: stats(payloadSizes) },
    excludes: [
      "Cloudflare CPU accounting, edge limits, network, D1 reads/writes/index costs and transaction commits",
      "Real browser rendering/visual RNG equivalence and atlas-dependent muzzle fallback geometry",
      "User input replay, signed/authenticated checkpoint persistence, anti-automation and wall-clock pacing",
      "Challenge real-time deadlines, reward settlement, every tower/module/skin/condition combination",
    ],
    conclusion: "Isolated chunking and JSON resume are feasible prototypes; current public battle/reward verifier MUST remain disabled pending browser parity, server integration, adversarial tests and actual staging CPU measurements.",
  };
  const output = process.argv[2];
  if (output) {
    const path = resolve(output);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(report, null, 2) + "\n");
  }
  console.log(JSON.stringify({ scope: report.scope, factoryBytes: built.bytes,
    parityChecks, isolation: report.interleavedFactoryIsolation, aggregate: report.aggregate,
    rows: rows.map(row => ({ fixture: row.fixture, fullCpuMs: row.fullReplayCpuMs,
      checkpointCpuMs: row.restoreStepSnapshotCpuMs, snapshotBytes: row.snapshotBytes })) }, null, 2));
} finally {
  await built.cleanup();
}
