import { api } from "../systems/api.js";
import { state } from "./state.js";

export function recordPlayTime(seconds) {
  state.unrecordedPlayTime += seconds;
  state.totalPlayTime += seconds;
  if (state.unrecordedPlayTime >= 10) flushPlayTime();
}
export function pendingPlayTime() { return state.unrecordedPlayTime; }
export function flushPlayTime() {
  const field = state;
  const seconds = field.unrecordedPlayTime;
  if (seconds <= 0) return;
  field.unrecordedPlayTime = 0;
  // Queue the final delta with other writes, including wave settlement.
  api.heartbeat(seconds).catch(() => { field.unrecordedPlayTime += seconds; });
}
