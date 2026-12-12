import { online } from './onlineTransport.js';
import { releaseAllAdSurfaces } from './adSurface.js';
import { resetAdConsent } from './adConsent.js';

let inFlight;
/** Called only before a locally eligible LIVE operation. No timer, polling or
 * OFF request. Session object identity fences logout/relogin and late results. */
export async function refreshAdConfiguration() {
  if (online.config?.ads?.mode !== 'LIVE') return online.config?.ads;
  if (inFlight) return inFlight;
  const session = online.session;
  const previous = online.config;
  if (online.mode !== 'online' || !session?.player?.id) throw Error('Advertisement account is unavailable');
  inFlight = (async () => {
    const fresh = await online.request('/api/config', { authenticated: false });
    if (online.mode !== 'online' || online.session !== session || online.config !== previous ||
        fresh.environment !== previous.environment || !fresh.ads) throw Error('Advertisement policy context changed');
    const changed = JSON.stringify(fresh.ads) !== JSON.stringify(previous.ads);
    online.config = { ...previous, ads: fresh.ads };
    if (changed) {
      releaseAllAdSurfaces();
      if (fresh.ads.mode === 'OFF') resetAdConsent();
      globalThis.window?.dispatchEvent(new Event('zvt:ad-policy'));
    }
    return fresh.ads;
  })();
  try { return await inFlight; }
  finally { inFlight = null; }
}
