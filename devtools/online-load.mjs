// LOCAL ONLY. Uses the actual API handler with a local workerd D1 binding.
// There is no URL flag, no remote binding, no provider network or real ads.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { createOnlineEnv } from "../tests/helpers/online-env.mjs";

const quantile = (values, p) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)] ?? null;
const stats = values => ({ samples: values.length, p50: quantile(values, .5), p95: quantile(values, .95),
  p99: quantile(values, .99), max: values.length ? Math.max(...values) : null });
const cpu = initial => { const result = process.cpuUsage(initial); return (result.user + result.system) / 1000; };
async function pool(items, fn, concurrency = 10) {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) { const i = cursor++; await fn(items[i], i); }
  }));
}
const resultOk = result => assert.equal(result.status, 200, result.text);

async function operations(client, measure = operation => operation()) {
  // A short account/economy visit: 3 reads + 4 mutations, with no combat.
  const calls = [
    () => client.request("/api/auth/session"),
    () => client.request("/api/state"),
    () => client.command("claimDailyLogin"),
    () => client.command("placeTower", ["normal", 0]),
    () => client.command("upgradeTower", [0]),
    () => client.command("renameTeam", [1, "ทีมป้องกัน"]),
    () => client.request("/api/state"),
  ];
  for (const operation of calls) resultOk(await measure(operation));
}

async function run(size) {
  const env = await createOnlineEnv();
  try {
    const accounts = Array(size);
    await pool(Array.from({ length: size }, (_, i) => i), async i => { accounts[i] = await env.seedAccount(); });
    // Fixture creation bypasses external identity providers and is excluded.
    console.log(JSON.stringify({ stage: "fixtures-ready", players: size }));
    env.metrics.length = 0;
    const started = performance.now(), initialCpu = process.cpuUsage();
    let completed = 0;
    await pool(accounts, async account => {
      await operations(account.client);
      if (++completed % 100 === 0) console.log(JSON.stringify({ stage: "progress", players: size, completed }));
    });
    const durationMs = performance.now() - started, nodeCpuMs = cpu(initialCpu);
    assert.equal(env.metrics.length, size * 7);
    assert.equal(env.metrics.filter(metric => metric.status !== 200).length, 0);
    const totals = env.metrics.reduce((all, row) => ({ rowsRead: all.rowsRead + row.rowsRead,
      rowsWritten: all.rowsWritten + row.rowsWritten }), { rowsRead: 0, rowsWritten: 0 });
    const stateSize = await env.db.prepare("SELECT AVG(length(CAST(state_json AS BLOB))) AS average,MAX(length(CAST(state_json AS BLOB))) AS maximum FROM player_state").first();
    // D1 intentionally denies SQLite page_count/page_size PRAGMAs. Use the
    // documented size_after metadata instead of trying to bypass that policy.
    const counted = await env.db.prepare("SELECT (SELECT COUNT(*) FROM players) AS players,(SELECT COUNT(*) FROM transactions) AS transactions").all();
    const counts = counted.results[0], databaseBytes = counted.meta.size_after ?? null;
    assert.equal(counts.players, size); assert.equal(counts.transactions, size * 4);
    const result = {
      simulatedPlayers: size, concurrency: 10, requests: env.metrics.length, errors: 0,
      durationMs, throughputRequestsPerSecond: env.metrics.length / durationMs * 1000,
      latencyMs: stats(env.metrics.map(metric => metric.latencyMs)),
      nodeProcessCpuMs: { total: nodeCpuMs, meanPerRequest: nodeCpuMs / env.metrics.length,
        scope: "Node API process only; excludes separate workerd/D1 process. Concurrent request CPU percentiles are unavailable." },
      cloudflareCpuMs: { p50: null, p95: null, p99: null },
      d1Emulator: { ...totals, perPlayer: { requests: 7, rowsRead: totals.rowsRead / size, rowsWritten: totals.rowsWritten / size },
        stateBytes: stateSize, databaseBytes,
        averageDatabaseBytesPerAccountIncludingHistoryAndIndexes: databaseBytes == null ? null : databaseBytes / size },
      accountIntegrity: "All accounts revision 4; one daily reward; one placed/upgraded tower; 4 receipts per account",
    };
    const invalid = await env.db.prepare(`SELECT COUNT(*) AS n FROM player_state WHERE revision!=4 OR
      json_extract(state_json,'$.campaign.login_streak')!=1 OR json_array_length(json_extract(state_json,'$.campaign.placed_towers'))!=1 OR
      json_extract(state_json,'$.campaign.placed_towers[0].level')!=2`).first();
    assert.equal(invalid.n, 0);
    console.log(JSON.stringify({ players: size, requests: result.requests, latencyP95: result.latencyMs.p95,
      rowsReadPerPlayer: result.d1Emulator.perPlayer.rowsRead, rowsWrittenPerPlayer: result.d1Emulator.perPlayer.rowsWritten }));
    return result;
  } finally { await env.close(); }
}

async function serialCpuCalibration() {
  const env = await createOnlineEnv();
  try {
    const warm = await env.seedAccount(); await operations(warm.client);
    const samples = [];
    for (let i = 0; i < 10; i++) {
      const account = await env.seedAccount();
      await operations(account.client, async operation => {
        const start = process.cpuUsage();
        const result = await operation();
        samples.push(cpu(start));
        return result;
      });
    }
    return {
      nodeProcessCpuMs: stats(samples), concurrency: 1,
      scope: "Local Node request intervals with no other API request in flight. Includes Node request/response work, excludes separate workerd/D1 CPU; NOT Workers CPU time.",
    };
  } finally { await env.close(); }
}

const output = resolve(process.argv[2] || "docs/validation/online-load.json");
await mkdir(dirname(output), { recursive: true });
const sourceFiles = ["server/index.js", "server/repository.js", "server/commands.js", "server/auth.js", "server/config.js",
  "server/security.js", "migrations/0001_online_foundation.sql", "tests/helpers/online-env.mjs", "devtools/online-load.mjs"];
const sourceSha256 = Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file,
  createHash("sha256").update(await readFile(new URL("../" + file, import.meta.url))).digest("hex")])));
const sizes = [10, 50, 100, 500, 1000], rows = [];
for (const size of sizes) {
  rows.push(await run(size));
  // Preserve completed local scenarios if a long run is interrupted. A partial
  // artifact never pretends to contain the required full set of measurements.
  await writeFile(output, JSON.stringify({ complete: false, measuredAt: new Date().toISOString(),
    scope: "Incomplete local measurement; not production capacity", sourceSha256, loads: rows }, null, 2) + "\n");
}
const serial = await serialCpuCalibration();
const maxReads = Math.max(...rows.map(row => row.d1Emulator.perPlayer.rowsRead));
const maxWrites = Math.max(...rows.map(row => row.d1Emulator.perPlayer.rowsWritten));
const report = {
  complete: true, measuredAt: new Date().toISOString(), node: process.version, sourceSha256,
  scope: "Local Node API handler + real local Miniflare/workerd D1; no production/provider requests",
  scenario: { sessionsPerAccountPerDay: 1, requestsPerAccount: 7, economyMutations: 4, battleRequests: 0,
    steps: ["existing authenticated session", "read state", "daily reward", "place tower", "upgrade tower", "rename team", "read state"],
    providerLogin: "Synthetic pre-created sessions. Google RSA login is separately integration-tested; provider CPU/latency and registration writes excluded.",
    timeModel: "Short visits are compressed into a local burst; does not simulate all-day arrivals or an entire gameplay session." },
  loads: rows, serialCpuCalibration: serial,
  quotaArithmeticOnly: {
    requestsCeiling: Math.floor(100000 / 7), readsCeiling: maxReads ? Math.floor(5000000 / maxReads) : null,
    writesCeiling: maxWrites ? Math.floor(100000 / maxWrites) : null,
    at60PercentBudget: Math.floor(Math.min(100000 / 7, 5000000 / maxReads, 100000 / maxWrites) * .6),
    statement: "Ceilings apply only to this 7-request account/economy scenario. Not an estimate or guarantee of complete-game DAU; battles, provider auth, cleanup, admin, analytics, abuse and actual edge CPU are excluded.",
  },
  productionCapacity: { supportedPlayers: null, reason: "Battle verification and actual Staging CPU measurements are required before estimating online gameplay DAU." },
  remainingRisks: ["No real Cloudflare CPU P50/P95/P99 or end-user network latency measurements",
    "No browser combat verifier; battle start/rewards remain disabled", "No production database or provider account has been configured by this test",
    "Daily quota exhaustion is tested by errors/policy injection, not by consuming service quota",
    "Cleanup and retained transaction history add writes/storage outside the measured short visit"],
};
await writeFile(output, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ serialCpu: serial.nodeProcessCpuMs, quotaArithmeticOnly: report.quotaArithmeticOnly, productionCapacity: report.productionCapacity }));
