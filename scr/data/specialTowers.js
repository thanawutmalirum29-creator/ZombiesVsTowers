// Shared, level-based ability stats. Existing economic/stat scaling remains intact.
export const SPECIAL_TYPES = Object.freeze(["glacial_core", "chrono_rift", "inferno_wall"]);
export const isSpecialTower = type => SPECIAL_TYPES.includes(type);
export const FIELD_FIRE_WIDTH = 48;
export function specialStats(type, level = 1) {
  const l = Math.max(1, Math.min(type === "inferno_wall" ? 15 : 5, Math.floor(level)));
  const n = l - 1;
  if (type === "glacial_core") return {
    count: [2,2,3,3,4][n], freeze: 1.2 + .2*n, slow: .4 + .05*n,
    thawDuration: 1.5, cooldown: 6 - .25*n, immunity: 3, bossImmunity: 6, bossFactor: .5
  };
  if (type === "chrono_rift") return { count: [1,1,2,2,3][n], cooldown: [12,11.5,11,10,9][n], immunity: 18, minTravel: 180 };
  if (type === "inferno_wall") return { damage: 30+20*n/14, duration: 4+2*n/14, burnDuration: 3+2*n/14, burnRatio: .4, cooldown: 9-2*n/14 };
  return null;
}
export function specialRangeLabel(type, range) {
  return type === "chrono_rift" ? "ทั้งสนาม" : type === "inferno_wall" ? "กลางสนาม" : Math.round(range);
}
export function specialDescription(type, level=1, damage) {
  const a = specialStats(type,level);
  if (!a) return "";
  if (type === "glacial_core") return `แช่แข็ง ${a.count} ตัว ${a.freeze.toFixed(1)} วิ · บอสครึ่งเวลา · หลังละลาย Slow ${Math.round(a.slow*100)}% นาน ${a.thawDuration} วิ · ภูมิคุ้มกัน ${a.immunity}/${a.bossImmunity} วิ`;
  if (type === "chrono_rift") return `สุ่มย้อน ${a.count} ตัวกลับจุดเกิด · HP และสถานะเดิม · ย้อนซ้ำได้หลัง ${a.immunity} วิ · บอสครั้งเดียวต่อด่าน`;
  return `กำแพงไฟกลางสนาม ${a.duration.toFixed(1)} วิ · ${(damage ?? a.damage).toFixed(1)} ดาเมจ/วิ · เผาไหม้ ${((damage ?? a.damage)*a.burnRatio).toFixed(1)}/วิ นาน ${a.burnDuration.toFixed(1)} วิ · ไม่ซ้อนดาเมจชนิดเดียวกัน`;
}

