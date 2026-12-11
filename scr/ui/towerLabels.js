import { icon } from "./gameIcons.js";
import { specialStats } from "../data/specialTowers.js";

const TOWER_NAME = {
  normal: "ป้อมพื้นฐาน", rapid: "ป้อมยิงเร็ว", soldier: "ทหาร", gunner: "มือปืน",
  sharpshooter1: "มือซุ่มยิง I", sharpshooter2: "มือซุ่มยิง II", lightning: "สายฟ้า", crusher: "ทำลายเกราะ",
  storm: "พายุ", executioner: "เพชฌฆาต", vanguard: "แนวหน้า", diamond_cannon: "ปืนใหญ่เพชร",
  healer: "ผู้เยียวยา", pomegranate_storm: "พายุทับทิม", sentinel: "Sentinel", coil: "Coil",
  flak: "Flak", cryo: "Cryo", artillery: "ปืนใหญ่", seismic: "Seismic", breacher: "Breacher",
  prism_cannon: "Prism Cannon", pulse_relay: "Pulse Relay", barrier_relay: "Barrier Relay",
  glacial_core: "Glacial Core", chrono_rift: "Chrono Rift", inferno_wall: "Inferno Wall",
};

export function towerName(type) {
  const [base, evolution] = type.split("_evo");
  const name = TOWER_NAME[base] || base.replaceAll("_", " ");
  return evolution ? name + " Evo " + evolution : name;
}

export const targetLabel = { ground: "พื้นดิน", air: "อากาศ", both: "พื้นดินและอากาศ", tower: "ป้อมร่วมทีม" };

export function targetCoverage(type) {
  const symbols = type === "both" ? ["ground", "air"] : [type === "tower" ? "turret" : type];
  return `<span class="target-coverage" role="img" aria-label="${targetLabel[type]}" title="${targetLabel[type]}">${symbols.map(icon).join("")}</span>`;
}

const TOWER_ROLE = {
  normal: ['ป้อมพื้นฐาน', 'ใช้งานได้ทั่วไป'], rapid: ['ยิงเร็ว', 'ฝูงตัวบาง / ศัตรูเคลื่อนที่เร็ว'],
  soldier: ['เจาะเกราะ', 'ศัตรูพื้นดินตัวถึก'], gunner: ['โจมตีหนัก', 'ศัตรูพื้นดิน'],
  sharpshooter1: ['ต่อต้านอากาศ', 'ศัตรูบิน'], sharpshooter2: ['ต่อต้านอากาศหนัก', 'ศัตรูบินตัวถึก'],
  lightning: ['สายฟ้าลูกโซ่', 'ศัตรูหลายตัว'], storm: ['กวาดฝูง', 'ศัตรูหลายตัวจำนวนมาก'],
  executioner: ['ปิดงาน', 'ศัตรูเลือดใกล้หมด'], vanguard: ['ยิงเร็วรอบด้าน', 'สถานการณ์ทั่วไป'],
  healer: ['ซัพพอร์ต', 'รักษา HP / ช่วยเติมหลอดฟื้น'], diamond_cannon: ['ปืนใหญ่เพชร', 'ยิงพื้นและอากาศ / ยืนแนวหน้า'],
  pulse_relay: ['ควบคุมฝูง', 'พัลส์ดาเมจต่ำ ชะลอการเดินเป็นช่วง'],
  barrier_relay: ['ป้องกัน', 'ให้โล่ชั่วคราวแก่ป้อมพร้อมรบ'],
  pomegranate_storm: ['กวาดฝูง', 'สายฟ้าต่อเนื่องสูงสุด 4 เป้า'], sentinel: ['แทงค์', 'รับความเสียหาย'],
  coil: ['สายฟ้าประหยัด', 'ศัตรูหลายตัวช่วงต้นเกม'], flak: ['ยิงอากาศเร็ว', 'ฝูงศัตรูบิน'],
  glacial_core: ['เยือกแข็ง', 'หยุดศัตรูแล้วชะลอหลังละลาย'],
  chrono_rift: ['ย้อนเวลา', 'สุ่มย้อนตำแหน่งโดยไม่คืน HP'],
  inferno_wall: ['กำแพงเพลิง', 'เผาศัตรูที่ผ่านกลางสนาม'],
  cryo: ['สโลว์', 'ชะลอศัตรู'], artillery: ['ปืนใหญ่ระยะไกล', 'ศัตรูพื้นดินระยะไกล'],
  seismic: ['โจมตีหนักมาก', 'ศัตรูตัวถึก'], breacher: ['ปิดงานภาคพื้น', 'บอส / ศัตรูเลือดต่ำ'],
  prism_cannon: ['เจาะเกราะ', 'ศัตรูเกราะหนา']
};

export function roleInfo(type) {
  const base = type.replace(/_evo\d+$/, '');
  return TOWER_ROLE[base] || ['ป้อมเฉพาะทาง', 'ดูค่าสถานะก่อนวาง'];
}

export function towerPowerStat(cfg, stats = cfg) {
  if(cfg.special==="freeze") return {symbol:"timer",label:"แช่แข็ง",value:specialStats("glacial_core",stats.level??1).freeze.toFixed(1)+" วิ"};
  if(cfg.special==="rewind") return {symbol:"target",label:"ย้อน",value:specialStats("chrono_rift",stats.level??1).count+" ตัว"};
  if(cfg.special==="wall") return {symbol:"damage",label:"ไฟ/วิ",value:Number(stats.damage.toFixed(1))};
  if (cfg.shield) return { symbol: "shield", label: "เพดานโล่", value: stats.shieldCap ?? cfg.shield.cap };
  if (cfg.healPercent) return { symbol: "heal", label: "ฮีล", value: (stats.healPercent * 100).toFixed(1) + "%" };
  return { symbol: "damage", label: "ดาเมจ", value: Number(stats.damage.toFixed(1)) };
}
