const movementNames = {
  ground: { slow: "เดินช้า", steady: "เดินปกติ", fast: "วิ่งเร็ว" },
  air: { slow: "บินช้า", steady: "บินปกติ", fast: "บินเร็ว" },
};
const attacks = {
  melee: { name: "ประชิด", icon: "damage" },
  ranged: { name: "ระยะไกล", icon: "ranged" },
  lightning: { name: "สายฟ้า", icon: "bolt" },
};
const strengthNames = { light: "เบา", medium: "ปานกลาง", heavy: "แรง" };

function movementIcon(type, pace) {
  return `<i class="ico i-${type}" data-pace="${pace}" aria-hidden="true"></i>`;
}

function attackIcon(attack, strength = "neutral") {
  return `<i class="ico i-${attack.icon}" data-strength="${strength}" aria-hidden="true"></i>`;
}

export function zombieTraits({ type, attackMode, baseSpeed, speedMax, baseDmg }) {
  // The midpoint represents the species across early and late waves.
  const typicalSpeed = (baseSpeed + speedMax) / 2;
  const pace = typicalSpeed < 120 ? "slow" : typicalSpeed < 200 ? "steady" : "fast";
  // Ordinary enemies average 9.5 damage per hit before wave scaling. Bosses share the same bands.
  const strength = baseDmg < 8 ? "light" : baseDmg < 12 ? "medium" : "heavy";
  const attack = attacks[attackMode];
  const label = `${movementNames[type][pace]} · ${attack.name} ดาเมจ${strengthNames[strength]}`;
  const html = `<span class="enemy-traits" role="img" aria-label="${label}" title="${label}">${movementIcon(type, pace)}${attackIcon(attack, strength)}</span>`;
  return { label, html };
}

export function zombieTraitGuide() {
  const movement = Object.entries(movementNames).flatMap(([type, paces]) =>
    Object.entries(paces).map(([pace, name]) => `<span>${movementIcon(type, pace)} ${name}</span>`)
  );
  const modes = Object.values(attacks).map(attack => `<span>${attackIcon(attack)} ${attack.name}</span>`);
  const strengths = Object.entries(strengthNames).map(([strength, name]) => `<span data-strength="${strength}">${name}</span>`);
  return `<div>${movement.join("")}</div><div>${modes.join("")}<span>ดาเมจ ${strengths.join(" / ")}</span></div>`;
}
