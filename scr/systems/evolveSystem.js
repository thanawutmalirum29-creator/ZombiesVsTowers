import { fieldContext } from "./savedTeams.js";
import { state } from "../core/state.js";
// src/systems/evolveSystem.js
import { api } from "./api.js";
import { applyFullGameData, saveGame } from "./saveSystem.js";
import { playSFX } from "./soundSystem.js";

export async function evolveTower(type, slotIndex = null) {
  try {
    const result = await api.evolve(type, slotIndex, fieldContext(state, slotIndex));
    applyFullGameData(result.state);
    saveGame();
    playSFX("success");
    return { ok: true, next: result.next };
  } catch (err) {
    return { ok: false, message: err.message };
  }
}
