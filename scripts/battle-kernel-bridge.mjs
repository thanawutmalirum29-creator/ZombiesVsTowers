// Build-only adapter. The authoritative engine records the exact kill order
// emitted by production zombieRuntime; it never calls the browser economy.
export const kills = [];
export function recordKill(group, ordinal) { kills.push([group, ordinal]); }
const events = [];
export function emitPresentation(name, ...args) { if (events.length < 512) events.push({ name, args }); }
export function drainPresentation() { return events.splice(0); }
