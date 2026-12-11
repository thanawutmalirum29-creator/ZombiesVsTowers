import { playerData, savePlayerData } from "./playerData.js";
import { saveGame, applyFullGameData } from "./saveSystem.js";
import { api } from "./api.js";

export { ZOMBIE_TYPES, ZOMBIE_SKIN_AVAILABILITY } from "../render/zombieSkins/index.js";

export async function equipMapTheme(themeName) {
  if (!playerData.mapTheme.owned.includes(themeName)) return;

  const prevEquipped = playerData.mapTheme.equipped;
  playerData.mapTheme.equipped = themeName; // อัปเดตทันทีให้ UI ตอบสนองไว (optimistic)
  savePlayerData();

  try {
    const res = await api.equipMapTheme(themeName);
    applyFullGameData(res.state); // sync ให้ตรงกับของจริงบน server เสมอ
    saveGame();
  } catch (err) {
    playerData.mapTheme.equipped = prevEquipped; // ยิงไม่สำเร็จ ย้อนกลับค่าเดิม
    savePlayerData();
    console.error("[equipMapTheme] บันทึกธีมแมพไม่สำเร็จ:", err);
  }
}

export async function equipZombieSkin(type, name) {
  if (!playerData.zombieSkin.owned[type]?.includes(name)) return false;

  const prevEquipped = playerData.zombieSkin.equipped[type];
  playerData.zombieSkin.equipped[type] = name; // optimistic update
  saveGame();

  try {
    const res = await api.equipZombieSkin(type, name);
    applyFullGameData(res.state); // sync ให้ตรงกับของจริงบน server เสมอ
    saveGame();
    return true;
  } catch (err) {
    playerData.zombieSkin.equipped[type] = prevEquipped;
    saveGame();
    console.error("[equipZombieSkin] บันทึกสกินซอมบี้ไม่สำเร็จ:", err);
    return false;
  }
}
