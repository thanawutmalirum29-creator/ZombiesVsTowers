export const MODULES = {
  payload: { slot: "attack", name: "หัวกระสุนหนัก", effect: "ดาเมจ +12%", damage: .12 },
  loader: { slot: "attack", name: "ชุดยิงเร็ว", effect: "ความเร็วโจมตี +8%", speed: .08 },
  hunter: { slot: "attack", name: "ชุดล่าบอส", effect: "ดาเมจบอส +20% · ศัตรูทั่วไป −5%", damage: -.05, bossDamage: .20 },
  plating: { slot: "utility", name: "แผ่นเกราะ", effect: "HP +20%", hp: .20 },
  optics: { slot: "utility", name: "กล้องเล็ง", effect: "ระยะ +10%", range: .10 },
};

export const MODULE_COST = { craft: 10, salvage: 2, firstBoss: 3, repeatBoss: 2 };
export const BONUS_CAP = { damage: .20, speed: .10, hp: .20, range: .10 };

export function moduleFits(type, slot, id) {
  return Object.hasOwn(MODULES, id) && MODULES[id].slot === slot &&
    (!["healer", "barrier_relay"].includes(type) || !["payload", "hunter"].includes(id));
}

export function moduleBonuses(equipped = {}) {
  const attack = MODULES[equipped.attack] || {};
  const utility = MODULES[equipped.utility] || {};
  return {
    damage: 1 + Math.min(BONUS_CAP.damage, attack.damage ?? 0),
    bossDamage: 1 + Math.min(BONUS_CAP.damage, attack.bossDamage ?? attack.damage ?? 0),
    speed: 1 + Math.min(BONUS_CAP.speed, attack.speed ?? 0),
    hp: 1 + Math.min(BONUS_CAP.hp, utility.hp ?? 0),
    range: 1 + Math.min(BONUS_CAP.range, utility.range ?? 0),
    // Revival's 50% assistance budget assumes the natural ten-second bar.
    rebuild: 1,
  };
}

export function rollModuleOffer(random = Math.random) {
  const pool = Object.keys(MODULES);
  const choices = [];
  while (choices.length < 3) {
    choices.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
  }
  return choices;
}

export function hasSpareModule(stock, towers, id) {
  const available = stock[id] || 0;
  return available > 0 && (available > 1 || towers.some(t => t.modules?.[MODULES[id].slot] === id));
}
