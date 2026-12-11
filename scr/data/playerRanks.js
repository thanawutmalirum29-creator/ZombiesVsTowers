import { cumulativePlayerExp } from "../systems/waveScaling.js";

const ranks = [
  { starCount: 3, name: "พลทหาร", insignia: "private" },
  { starCount: 3, name: "สิบตรี", insignia: "lance-corporal" },
  { starCount: 3, name: "สิบโท", insignia: "corporal" },
  { starCount: 3, name: "สิบเอก", insignia: "sergeant" },
  { starCount: 3, name: "จ่าสิบเอก", insignia: "sergeant-major" },
  { starCount: 3, name: "ร้อยตรี", insignia: "second-lieutenant" },
  { starCount: 3, name: "ร้อยโท", insignia: "first-lieutenant" },
  { starCount: 3, name: "ร้อยเอก", insignia: "captain" },
  { starCount: 3, name: "พันตรี", insignia: "major" },
  { starCount: 3, name: "พันโท", insignia: "lieutenant-colonel" },
  { starCount: 3, name: "พันเอก", insignia: "colonel" },
  { starCount: 5, name: "ผู้บัญชาการฐาน", insignia: "commander" },
  { starCount: 5, name: "พลตรี", insignia: "major-general" },
  { starCount: 5, name: "พลโท", insignia: "lieutenant-general" },
  { starCount: 5, name: "พลเอก", insignia: "general" },
  { starCount: 5, name: "จอมพล", insignia: "field-marshal" },
];

// Each promotion costs more than the last, including the step into a new rank.
const stages = [];
let requiredExp = 0;
const marshal = ranks.at(-1);
const tiers = [
  ...ranks.map(rank => ({ ...rank, tier: "gold", starName: "ดาวทอง" })),
  { ...marshal, tier: "blue", starName: "ดาวฟ้า", insignia: "marshal-azure" },
  { ...marshal, tier: "purple", starName: "ดาวม่วง", insignia: "marshal-amethyst" },
  { ...marshal, tier: "rainbow", starName: "ดาวรุ้งติดปีก", insignia: "marshal-prism", starCount: 3 },
];
for (const rank of tiers) {
  for (let stars = 1; stars <= rank.starCount; stars++) {
    const step = stages.length;
    stages.push({ ...rank, stars, requiredExp, label: `${rank.name} ${stars} ${rank.starName}` });
    requiredExp += 100 + 60 * step + 16 * step ** 2;
  }
}

function rankPosition(data) {
  const totalExp = cumulativePlayerExp(data);
  const index = stages.findLastIndex(stage => stage.requiredExp <= totalExp);
  return { totalExp, index };
}

export function getPlayerRank(data) {
  const { totalExp, index } = rankPosition(data);
  const stage = stages[index];
  const next = stages[index + 1];
  return {
    ...stage, totalExp, nextName: next?.label,
    progress: next ? (totalExp - stage.requiredExp) / (next.requiredExp - stage.requiredExp) : 1,
  };
}

export function getPlayerRankCatalog(data) {
  const { totalExp, index } = rankPosition(data);
  return stages.map((stage, i) => ({
    ...stage,
    remainingExp: Math.max(0, stage.requiredExp - totalExp),
    status: i === index ? "current" : i < index ? "unlocked" : "locked",
    next: i === index + 1,
  }));
}
