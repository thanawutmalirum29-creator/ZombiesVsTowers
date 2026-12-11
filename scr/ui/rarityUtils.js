import { BLUEPRINTS } from "../data/blueprints.js";

const colors = ["#a4b4c0", "#79ce9e", "#60cae0", "#bb96ed", "#e3b968", "#f199ac"];
export function getRarityTier(type) {
  const base = type.split("_evo")[0];
  const tier = Math.min(5, BLUEPRINTS[base].tier + Number(type !== base));
  return { stars: tier + 1, color: colors[tier] };
}

export function rarityStars(n) {
  const stars = Array.from({ length: 6 }, (_, i) => `<i class="ico i-star${i < n ? "" : " star-empty"}"></i>`);
  return `<span class="rarity-stars" role="img" aria-label="${n} ดาว">${stars.join("")}</span>`;
}
