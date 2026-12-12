const instances = new WeakMap();
const SDK_URL = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js';
const PUBLISHER = /^ca-pub-\d{16}$/;

/** Shared Display/H5 loader. Mock tests never enter this function. No Auto Ads
 * configuration or preload is queued here. Once loaded a third-party script
 * cannot be undone; all callers must recheck permission before each request. */
export async function loadGoogleAdSdk({ document: doc = globalThis.document, window: browser = globalThis.window,
  environment = 'production', mode = 'OFF', publisherId = '', approved = false, privacyReady = false,
  origin = browser?.location?.origin, approvedOrigins = [], canLoad = () => false, loadTimeoutMs = 10000 } = {}) {
  const permitted = () => mode === 'LIVE' && ['production', 'staging', 'development'].includes(environment) &&
    approved === true && privacyReady === true && PUBLISHER.test(publisherId) &&
    typeof origin === 'string' && origin.startsWith('https://') && browser?.location?.origin === origin &&
    Array.isArray(approvedOrigins) && approvedOrigins.includes(origin) && canLoad() === true;
  if (!doc?.head || !browser || !permitted()) throw Error('Advertisement SDK is not permitted');
  const key = environment + ':' + mode + ':' + publisherId;
  const existing = instances.get(doc);
  if (existing) {
    if (existing.key !== key) throw Error('Advertisement SDK configuration changed; reload required');
    await existing.promise;
    if (!permitted()) throw Error('Advertisement SDK permission was revoked');
    return;
  }
  // An unknown installation may have Auto Ads or another account configured.
  if (doc.querySelector('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]'))
    throw Error('An unmanaged advertisement SDK is already present');
  const record = { key, promise: null, loaded: false };
  record.promise = new Promise((resolve, reject) => {
    const script = doc.createElement('script');
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.dataset.zvtAdProvider = 'google-shared';
    script.src = SDK_URL + '?client=' + encodeURIComponent(publisherId);
    let settled = false;
    const finish = error => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      script.onload = null; script.onerror = null;
      if (error) { script.remove(); reject(error); }
      else { record.loaded = true; resolve(); }
    };
    const timer = setTimeout(() => finish(Error('Advertisement SDK timed out')), Math.max(100, Math.min(30000, loadTimeoutMs)));
    script.onload = () => finish();
    script.onerror = () => finish(Error('Advertisement SDK is unavailable'));
    browser.adsbygoogle = browser.adsbygoogle || [];
    if (typeof browser.adsbygoogle.push !== 'function' || !permitted()) { finish(Error('Advertisement SDK permission changed')); return; }
    doc.head.appendChild(script);
  });
  instances.set(doc, record);
  try { await record.promise; }
  catch (error) { if (!record.loaded && instances.get(doc) === record) instances.delete(doc); throw error; }
  if (!permitted()) throw Error('Advertisement SDK permission was revoked');
}

