// node devtools/balance_trials.js > trials.csv
// Isolated, full-health waves. The ceiling scenario gives every tower all four bonuses.
import { BONUS_CAP } from "../scr/data/modules.js";
import { setVFXEnabled } from "../scr/systems/vfxSystem.js";
import { resetState, placeTowers, simulateField } from "./balance_sim.js";

const teams = {
  ruby: Array(10).fill("pomegranate_storm"),
  mixed: ["diamond_cannon_evo1", "pomegranate_storm", "diamond_cannon_evo1", "pomegranate_storm", "pomegranate_storm",
    "breacher", "sharpshooter2_evo1", "pomegranate_storm", "sharpshooter2_evo1", "breacher"],
  guns: ["crusher", "storm", "vanguard", "storm", "crusher", "breacher", "executioner", "sharpshooter2_evo1", "executioner", "breacher"],
};

function seeded(seed) {
  let n = seed;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 2 ** 32;
  };
}

setVFXEnabled(false);
const random = Math.random;
try {
  console.log("team,bonuses,wave,seed,outcome,elapsed_seconds,clear_seconds,deaths,enemies_at_60,boss_fraction_at_60,deaths_at_60");
  for (const wave of [120, 130, 135, 140, 150, 300]) {
    for (const [name, team] of Object.entries(teams)) {
      for (const ceiling of [false, true]) {
        for (let seed = 1; seed <= 8; seed++) {
          Math.random = seeded(seed);
          resetState();
          const towers = placeTowers(team);
          for (const tower of towers) {
            if (tower.executeBonus) tower.targetMode = "bossFirst";
            if (ceiling) {
              tower.damage *= 1 + BONUS_CAP.damage;
              tower.cooldownMax /= 1 + BONUS_CAP.speed;
              tower.maxHp *= 1 + BONUS_CAP.hp;
              tower.hp = tower.maxHp;
              tower.range *= 1 + BONUS_CAP.range;
              tower.aimRange = tower.range * 1.25;
            }
          }
          const result = simulateField(wave, { maxTime: 75 });
          const d = result.atDeadline;
          console.log([name, ceiling ? "ceiling" : "none", wave, seed, result.status, result.elapsed.toFixed(2), result.clearTime?.toFixed(2),
            result.towerDeaths, d?.enemies || 0, d?.bossFraction?.toFixed(4), d?.towerDeaths ?? result.towerDeaths].join(","));
        }
      }
    }
  }
} finally {
  Math.random = random;
}
