// The authoritative ledger pre-rolls rewards for enemies that have not died.
// Those rolls belong only in D1/backups. Player responses retain earned drops,
// totals and encounter progress, without allowing future drops to be inspected.
function encounterCopy(encounter) {
  if (!encounter || typeof encounter !== 'object') return encounter;
  const copy = { ...encounter };
  if (Array.isArray(encounter.enemies)) copy.enemies = encounter.enemies.map(group => {
    if (!group || typeof group !== 'object' || !Object.hasOwn(group, 'loot')) return group;
    return { ...group, loot: Array.isArray(group.loot)
      ? group.loot.map(drop => drop?.claimed === true ? { ...drop } : { claimed: false }) : [] };
  });
  return copy;
}

function interruptedCopy(waves) {
  if (!waves || typeof waves !== 'object') return waves;
  return Object.fromEntries(Object.entries(waves).map(([key, encounter]) => [key, encounterCopy(encounter)]));
}

export function accountExportState(state) {
  const copy = structuredClone(state);
  for (const name of ['campaign', 'challenge']) {
    const row = copy?.[name];
    if (!row) continue;
    if (Object.hasOwn(row, 'active_wave')) row.active_wave = encounterCopy(row.active_wave);
    if (Object.hasOwn(row, 'interrupted_waves')) row.interrupted_waves = interruptedCopy(row.interrupted_waves);
  }
  return copy;
}

export function publicClientState(state) {
  const copy = { ...state };
  delete copy.activeWave;
  if (state?.playerData && Object.hasOwn(state.playerData, 'interruptedWaves'))
    copy.playerData = { ...state.playerData, interruptedWaves: interruptedCopy(state.playerData.interruptedWaves) };
  return copy;
}
