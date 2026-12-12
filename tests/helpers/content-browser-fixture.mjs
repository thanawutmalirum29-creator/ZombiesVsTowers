// Isolated browser fixture: real bootstrap/SW/IDB code, a tiny synthetic game,
// and an ephemeral trust key. It never edits or signs production content.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium, webkit, devices } from '@playwright/test';
import { CONTENT_PUBLIC_JWK, BOOTSTRAP_PATHS } from '../../assets/content-loader/trust.js';
import { testIdentity, testRelease, statusFor } from './content-fixture.mjs';

export async function browserFixture(t, { browserName = process.env.CONTENT_BROWSER || 'chromium' } = {}) {
  if (!['chromium', 'webkit'].includes(browserName)) throw new Error('Unsupported content test browser: ' + browserName);
  const identity = testIdentity(), source = new Map(), requests = [];
  for (const path of [...BOOTSTRAP_PATHS.filter(path => path !== '/index.html'), '/sw.js']) {
    const binary = path.endsWith('.webp');
    let text = await readFile(new URL('../..' + path, import.meta.url), binary ? null : 'utf8');
    if (path.endsWith('/trust.js')) for (const name of ['x', 'y', 'kid']) text = text.replaceAll(CONTENT_PUBLIC_JWK[name], identity.publicJwk[name]);
    source.set(path, text);
  }
  const productionIndex = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  const gate = productionIndex.slice(productionIndex.indexOf('<div id="contentGate"'),
    productionIndex.indexOf('<script type="module" src="/assets/content-loader/bootstrap.js">'));
  source.set('/index.html', `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="/assets/content-loader/style.css"><link rel="stylesheet" data-content-href="/assets/game.css"></head>
    <body><div id="appShell" data-content-await inert><button id="deployBtn" disabled>Play</button><button id="contentAlphaEntry">Online Alpha</button></div>
    ${gate}<script type="module" src="/assets/content-loader/bootstrap.js"></script></body></html>`);
  let fixture, online = true, badPath = null, interruptPath = null, interrupted = false, heldPath = null;
  const heldResponses = [];
  const baseNativePolicy = { schema: 1, applicationId: 'com.zombiesvstowers.game', nativeMinVersionCode: 1, nativeMinProtocolVersion: 0, latestVersionCode: 1, downloads: { direct: null, play: null } };
  async function setContent(sequence, { failBoot = false, large = false, waitForInit = false, nativePolicy = baseNativePolicy } = {}) {
    const main = `export async function init() { ${waitForInit ? "await window.fixtureInit;" : ""} ${failBoot ? 'throw new Error("Synthetic signed runtime failure");' : `document.documentElement.dataset.gameReady = '${sequence}'; document.getElementById('deployBtn').disabled = false; document.getElementById('appShell').inert = false;`} }`
      + (large ? '/*' + 'x'.repeat(650000) + '*/' : '');
    // Reproduce the real game's later-loaded base dialog rule. The trusted gate
    // must remain visible after game styles arrive, including on reconnect.
    fixture = await testRelease(identity, { sequence, values: { '/scr/main.js': main,
      '/assets/native-compatibility.json': JSON.stringify(nativePolicy),
      '/assets/game.css': `.overlay { display: none; position: fixed; z-index: 50; } body { background: #${sequence}01010; }` } });
  }
  await setContent(1);
  const server = createServer((req, res) => {
    const address = new URL(req.url, 'http://localhost'), path = address.pathname === '/' ? '/index.html' : address.pathname;
    requests.push({ path, rawPath: address.pathname, query: address.search, range: req.headers.range || null, cookie: req.headers.cookie || null });
    // Match the actual Workers Static Assets canonical HTML redirect. The SW
    // must request the public root without following arbitrary redirects.
    if (address.pathname === '/index.html') { res.writeHead(307, { Location: '/' }); return res.end(); }
    if (path.startsWith('/api/') || path.startsWith('/auth/')) {
      const value = path === '/api/status' ? statusFor(fixture.release, { onlineEnabled: online, configured: online }) : { private: 'synthetic-account-data' };
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(value));
    }
    let body = path === '/content/manifest.json' ? JSON.stringify(fixture.release.envelope) : source.get(path) ?? fixture.bodies.get(path);
    if (body === undefined) { res.writeHead(404); return res.end('Missing fixture file.'); }
    body = Buffer.from(body);
    if (badPath === path) body = Buffer.alloc(body.length, 120);
    const total = body.length, etag = '"' + path + '-' + total + '"';
    const headers = { 'Content-Type': path.endsWith('.html') ? 'text/html' : path.endsWith('.css') ? 'text/css' : path.endsWith('.json') ? 'application/json' : path.endsWith('.webp') ? 'image/webp' : 'text/javascript',
      'Cache-Control': 'public, max-age=0, must-revalidate', 'Accept-Ranges': 'bytes', ETag: etag, 'Content-Length': total };
    if (heldPath === path) {
      res.writeHead(200, headers); res.write(body.subarray(0, 550000));
      heldResponses.push(() => res.end(body.subarray(550000))); return;
    }
    if (interruptPath === path && !interrupted) {
      interrupted = true; res.writeHead(200, headers); res.write(body.subarray(0, 550000));
      setTimeout(() => res.destroy(), 30); return;
    }
    const match = /^bytes=(\d+)-$/.exec(req.headers.range || '');
    if (match && Number(match[1]) < total) {
      const start = Number(match[1]); headers['Content-Range'] = `bytes ${start}-${total - 1}/${total}`; body = body.subarray(start); headers['Content-Length'] = body.length;
      res.writeHead(206, headers);
    } else res.writeHead(200, headers);
    res.end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = browserName === 'webkit'
    ? await webkit.launch({ executablePath: process.env.WEBKIT_PATH || undefined, headless: true })
    : await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext(browserName === 'webkit' ? devices['iPad Pro 11 landscape'] : { viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  t.after(async () => { for (const release of heldResponses.splice(0)) release(); await browser.close(); await new Promise(resolve => server.close(resolve)); });
  async function open() {
    await page.goto(origin + '/#alpha');
    await page.waitForFunction(() => !document.getElementById('contentDownload').hidden || !document.getElementById('contentRetry').hidden);
  }
  async function install() {
    await page.locator('#contentDownload').click();
    await page.waitForFunction(() => document.documentElement.dataset.gameReady || !document.getElementById('contentRetry').hidden);
  }
  async function state() { return page.evaluate(async () => { const { ContentStore } = await import('/assets/content-loader/store.js'); return new ContentStore().state(); }); }
  return { browser, context, page, origin, requests, identity, setContent, open, install, state,
    get release() { return fixture.release; }, setOnline: value => { online = value; }, setBadPath: path => { badPath = path; },
    interruptOnce: path => { interruptPath = path; interrupted = false; },
    holdDownload: path => { heldPath = path; },
    releaseDownloads: () => { heldPath = null; for (const release of heldResponses.splice(0)) release(); } };
}
