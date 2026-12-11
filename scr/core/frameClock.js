// Best-effort local pacing, not a trusted anti-cheat authority. Both clocks
// live on the client. Never punish or modify saves on a clock discrepancy.
// Wall-clock credit absorbs ordinary timer rounding without granting extra
// time per rendered frame. Discard large pauses; the loop has a 100ms cap.
export function createFrameClock() {
  let lastMono, lastWall, credit = 0;
  return {
    reset() { lastMono = lastWall = undefined; credit = 0; },
    sample(mono, wall) {
      if (!Number.isFinite(mono) || !Number.isFinite(wall)) {
        this.reset();
        return 0;
      }
      const monoDelta = mono - lastMono, wallDelta = wall - lastWall;
      lastMono = mono; lastWall = wall;
      if (!Number.isFinite(monoDelta) || !Number.isFinite(wallDelta) ||
          monoDelta < 0 || wallDelta < 0 || monoDelta > 1000 || wallDelta > 1000) {
        credit = 0;
        return 0;
      }
      credit = Math.min(100, credit + Math.min(100, wallDelta));
      const allowed = Math.min(100, monoDelta, credit);
      credit -= allowed;
      return allowed / 1000;
    },
  };
}
