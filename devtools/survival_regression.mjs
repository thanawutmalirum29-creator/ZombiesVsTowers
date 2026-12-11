// Fast acceptance gates for the approved survival candidate, not an exhaustive
// search or a mathematical ceiling over every possible team and player action.
import assert from "node:assert/strict";
import { createProductionLab } from "./survival_lab.mjs";

const P = "pomegranate_storm", H = "healer", D = "diamond_cannon_evo1";
const teams = {
  p10: Array(10).fill(P),
  p8h2: [P, P, P, P, P, P, H, P, H, P],
  cannon8h2: [D, D, D, D, D, D, H, D, H, D],
  mixed_h1: [D, P, "sentinel", P, P, P, { type: "executioner", mode: "maxHpHigh" }, H, P,
    { type: "sharpshooter2_evo1", mode: "maxHpHigh" }],
};
const lab = await createProductionLab();
const rows = [];
for (const [name, team] of Object.entries(teams)) {
  for (const wave of [140, 300, 1010]) {
    for (const seed of [401, 402]) {
      const result = lab.simulate(team, wave, { seed: wave * 10000 + seed, envelope: true, maxTime: 600 });
      assert.equal(result.status, "clear", `${name} wave${wave} seed${seed}`);
      assert.ok(result.towers.every(t => t.assistUsed <= .5 + 1e-12), "per-collapse assistance budget");
      rows.push({ name, wave, seed, status: result.status, time: result.time, deaths: result.deaths, minActive: result.minActive });
    }
  }
}
const one = lab.simulate(teams.cannon8h2, 160, { seed: 1600401, envelope: true, speed: 1 });
const two = lab.simulate(teams.cannon8h2, 160, { seed: 1600401, envelope: true, speed: 2 });
assert.deepEqual(two, one, "1x and 2x display grouping must preserve every fixed combat tick");
assert.equal(one.status, "clear");
console.log(JSON.stringify({ test: "production_survival_acceptance", combatRuns: rows.length + 2,
  rules: "No timer; actual all-down defeat; max-level ten-slot boards plus all four stat bonuses; 600s censoring only",
  rows, speedParity: { wave: 160, time: one.time, deaths: one.deaths } }, null, 2));
