// One surface across Display and H5. Revocation invalidates late callbacks.
let active = null;
const listeners = new Set();
function notify() {
  for (const listener of [...listeners]) { try { listener(active?.ownerId || null); } catch { /* UI cannot interrupt a game. */ } }
}
export function acquireAdSurface(ownerId) {
  if (active || typeof ownerId !== 'string' || !ownerId) return null;
  const token = { ownerId, revoked: false, pinned: false };
  active = token;
  const lease = Object.freeze({
    isActive: () => active === token && !token.revoked,
    // Once an H5 ad is visible the API cannot cancel it. Revoking permission
    // blocks new work but retains exclusivity until its real closing callback.
    pinUntilRelease() {
      if (active !== token || token.revoked) return false;
      token.pinned = true; return true;
    },
    release() { if (active === token) { active = null; notify(); } },
  });
  notify();
  return lease;
}
export function subscribeAdSurface(listener) {
  if (typeof listener !== 'function') throw TypeError('Expected an ad-surface listener');
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function releaseAllAdSurfaces() {
  if (active?.pinned) active.revoked = true;
  else active = null;
  notify();
}
export function releaseBannerAdSurface() {
  if (active?.ownerId.startsWith('banner:')) releaseAllAdSurfaces();
}

