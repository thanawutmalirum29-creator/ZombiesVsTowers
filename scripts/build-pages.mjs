// Use the same verified game as Workers. Serve static assets outside Functions.
import './build.mjs';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { CANONICAL_ORIGIN } from '../assets/content-loader/trust.js';

// Cloudflare treats pages/ as the repository root for this project and rejects
// output paths that escape it, even though the full checkout is available.
const output = new URL('../pages/dist-pages/', import.meta.url);
await rm(output, { recursive: true, force: true });
await cp(new URL('../dist/', import.meta.url), output, { recursive: true });
// Shared Pages links must stay on the origin where the player signed in.
const { vars } = JSON.parse(await readFile(new URL('../pages/wrangler.jsonc', import.meta.url), 'utf8'));
const index = new URL('index.html', output);
const html = await readFile(index, 'utf8');
await writeFile(index, html.replaceAll(`content="${CANONICAL_ORIGIN}/`, `content="${vars.PAGES_ORIGIN}/`));
await writeFile(new URL('_routes.json', output), JSON.stringify({
  version: 1, include: ['/', '/startup.json', '/api/*'], exclude: [],
}, null, 2) + '\n');
console.log('Prepared pages/dist-pages/ with seasonal HTML, static assets and the game API');
