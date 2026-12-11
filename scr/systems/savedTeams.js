// The active roster lives in placed_towers for compatibility with campaign saves.
// Only inactive teams have a parked roster. Switching transfers array ownership.
export const TEAM_PRICES = [0, 0, 0, 40, 100];

export function migrateTeams(row) {
  if (row.saved_teams != null) {
    if (row.saved_teams.version !== 1) throw Error("ไม่รองรับเวอร์ชันเซฟทีมนี้");
    return false;
  }
  row.saved_teams = { version: 1, active: 1, generation: 0, teams: TEAM_PRICES.map((price, i) => ({
    id: i + 1, name: `ทีม ${i + 1}`, unlocked: !price, ...(i ? { towers: [] } : {}),
  })) };
  for (const tower of row.placed_towers) tower.id = `legacy-1-${tower.slotIndex}`;
  return true;
}

export function teamById(row, id) {
  const team = row.saved_teams?.teams.find(item => item.id === id);
  if (!team) throw Error("ไม่พบทีม");
  return team;
}

export function roster(row, id = row.saved_teams?.active) {
  if (id === row.saved_teams?.active) return row.placed_towers;
  const team = teamById(row, id);
  if (!team.unlocked) throw Error("ทีมนี้ยังล็อกอยู่");
  return team.towers;
}

export function allMembers(row) {
  return [...row.placed_towers, ...(row.saved_teams?.teams.flatMap(t => t.towers || []) || [])];
}

// Transfers may change stock and assignments, but never the owned count of a type.
export function holdings(row) {
  const towers = { ...row.tower_inventory };
  const modules = { ...row.modules.stock };
  for (const tower of allMembers(row)) {
    towers[tower.type] = (towers[tower.type] || 0) + 1;
    for (const id of Object.values(tower.modules || {})) if (id) modules[id] = (modules[id] || 0) + 1;
  }
  return { towers, modules };
}

export function assertTransfer(before, row) {
  const after = holdings(row);
  for (const group of ["towers", "modules"]) {
    for (const id of new Set([...Object.keys(before[group]), ...Object.keys(after[group])])) {
      if ((before[group][id] ?? 0) !== (after[group][id] ?? 0)) throw Error("ยอดคลังหลังจัดทีมไม่ตรงกัน");
    }
  }
}

export function validateTeams(row) {
  const book = row.saved_teams;
  const seen = new Set();
  for (const stock of [row.tower_inventory, row.modules.stock]) {
    if (Object.values(stock).some(n => !Number.isSafeInteger(n) || n < 0)) throw Error("จำนวนในคลังไม่ถูกต้อง");
  }
  if (book?.teams.length !== 5 || !teamById(row, book.active).unlocked) throw Error("ข้อมูลทีมไม่สมบูรณ์");
  book.teams.forEach((team, i) => {
    const active = team.id === book.active;
    if (team.id !== i + 1 || (i < 3 && !team.unlocked) || (i && team.unlocked && !book.teams[i-1].unlocked) ||
        (active && team.towers !== undefined)) throw Error("สถานะทีมไม่ถูกต้อง");
    const towers = active ? row.placed_towers : team.towers;
    const slots = new Set();
    if (!Array.isArray(towers) || (!team.unlocked && towers.length)) throw Error("ข้อมูลป้อมในทีมไม่ถูกต้อง");
    for (const tower of towers) {
      if (!tower.id || seen.has(tower.id) || !Number.isInteger(tower.slotIndex) ||
          tower.slotIndex < 0 || tower.slotIndex >= 10 || slots.has(tower.slotIndex)) throw Error("ข้อมูลช่องป้อมซ้ำหรือไม่ถูกต้อง");
      seen.add(tower.id);
      slots.add(tower.slotIndex);
    }
  });
}

export function unlockTeam(row, id) {
  const team = teamById(row, id);
  if (team.unlocked) return;
  if (!teamById(row, id - 1).unlocked) throw Error("ปลดล็อกทีมก่อนหน้าก่อน");
  if (!Number.isSafeInteger(row.diamonds) || row.diamonds < TEAM_PRICES[id-1]) throw Error("เพชรไม่พอ");
  row.diamonds -= TEAM_PRICES[id-1];
  team.unlocked = true;
}

export function activateTeam(row, id, generation, conditions = {}) {
  const book = row.saved_teams;
  const next = teamById(row, id);
  if (!next.unlocked) throw Error("ทีมนี้ยังล็อกอยู่");
  if (id === book.active) return;
  if (generation != null && generation !== book.generation) throw Error("ทีมที่ใช้งานเปลี่ยนแล้ว");
  for (const tower of row.placed_towers) {
    if (Object.hasOwn(conditions, tower.id)) tower.condition = conditions[tower.id];
  }
  teamById(row, book.active).towers = row.placed_towers;
  row.placed_towers = next.towers;
  delete next.towers;
  book.active = id;
  book.generation++;
}

// Validate what was displayed before mutating a newly read transaction row.
export function editRoster(row, context, slotIndex) {
  if (!context) return row.placed_towers;
  if (context.generation != null && context.generation !== row.saved_teams?.generation) throw Error("ทีมที่ใช้งานเปลี่ยนแล้ว");
  const board = roster(row, context.team);
  const member = board.find(t => t.slotIndex === slotIndex);
  if (context.memberVersion != null && JSON.stringify(member) !== context.memberVersion)
    throw Error("รายละเอียดป้อมเปลี่ยนแล้ว กรุณาตรวจสอบอีกครั้ง");
  if (context.expected !== undefined && (member?.id ?? null) !== context.expected)
    throw Error("ป้อมในช่องนี้เปลี่ยนแล้ว");
  return board;
}

export function fieldContext(state, slotIndex) {
  const book = state.savedTeams;
  if (!book || state.challengeSession) return;
  return { team: book.active, generation: book.generation,
    expected: state.buildSlots[slotIndex]?.towerRef?.id ?? null };
}

const conditionFields = ["cooldown", "dead", "destroying", "destroyAnim", "waitingRespawn", "respawnDelay",
  "respawnProgress", "rebuildAssistUsed", "barrier", "poison", "spawnAnim"];

export function captureConditions(towers) {
  return Object.fromEntries(towers.filter(t => t.id).map(tower => [tower.id, {
    health: tower.hp / tower.maxHp,
    ...Object.fromEntries(conditionFields.filter(k => tower[k] !== undefined).map(k => [k, structuredClone(tower[k])])),
  }]));
}

export function restoreCondition(tower, condition) {
  if (!condition) return;
  tower.hp = tower.maxHp * condition.health;
  for (const key of conditionFields) if (key in condition) tower[key] = structuredClone(condition[key]);
}

export function ownedFieldTowers(state) {
  return [...state.towers, ...(state.savedTeams?.teams.flatMap(team => team.towers || []) || [])];
}
