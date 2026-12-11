// Broad release check kept separate from the fast npm test gate.
// node --experimental-vm-modules devtools/survival_ceiling_check.mjs
import fs from "node:fs";
import { createProductionLab } from "./survival_lab.mjs";
const fixture = JSON.parse(fs.readFileSync(new URL("./survival_ceiling_teams.json", import.meta.url)));
const lab = await createProductionLab();
const out = { name: "production_S2_survival_ceiling", sourceResearchRef: fixture.sourceRef,
  seeds: [501, 502, 503], waves: [200, 300], maxTime: 600, dt: 1 / 60,
  conditions: "Actual production combatStep and current data, presentation/reward stubs only. Fresh full-health max-level fixed ten-slot boards, all four simultaneous stat bonuses damage20/speed10/HP20/range10. Base77 forms plus distinct bossFirst specialist variants; no manual focus or midwave changes. Censored is unresolved, not defeat. Sampled acceptance evidence, not a global optimality proof.",
  baseTeams: Object.keys(fixture.base).length, bossFirstVariants: Object.keys(fixture.variants).length, rows: [], totals: {} };
for (const [set, teams] of Object.entries({ base: fixture.base, bossFirst: fixture.variants })) {
  for (const [name, team] of Object.entries(teams)) for (const wave of out.waves) {
    const runs = out.seeds.map(seed => lab.simulate(team, wave, { seed: wave * 10000 + seed, envelope: true, maxTime: out.maxTime }));
    const row = { set, name, wave, runs: runs.length,
      clear: runs.filter(r => r.status === "clear").length,
      allDown: runs.filter(r => r.status === "all_down").length,
      censored: runs.filter(r => r.status === "censored").length,
      minSeconds: Math.min(...runs.map(r => r.time)), maxSeconds: Math.max(...runs.map(r => r.time)),
      meanDeaths: runs.reduce((sum, r) => sum + r.deaths, 0) / runs.length,
      minActive: Math.min(...runs.map(r => r.minActive)),
      exceptions: runs.filter(r => r.status !== "all_down").map(r => ({ seed: r.seed, status: r.status, time: r.time, remaining: r.remaining, remainingHp: r.remainingHp })),
    };
    out.rows.push(row);
    const key = `${set}_wave${wave}`;
    const sum = out.totals[key] ??= { runs: 0, clear: 0, allDown: 0, censored: 0 };
    for (const field of ["runs", "clear", "allDown", "censored"]) sum[field] += row[field];
  }
  fs.writeFileSync(new URL("./survival_ceiling_results.json", import.meta.url), JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ completed: set, totals: out.totals }));
}
console.log(JSON.stringify({ complete: true, totals: out.totals }));
