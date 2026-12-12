// Build exactly the same verified public game that Workers serves. The only
// Pages addition is API route selection, keeping all 397+ assets off Functions.
import './build.mjs';
import { cp, rm, writeFile } from 'node:fs/promises';

// Cloudflare treats pages/ as the repository root for this project and rejects
// output paths that escape it, even though the full checkout is available.
const output = new URL('../pages/dist-pages/', import.meta.url);
await rm(output, { recursive: true, force: true });
await cp(new URL('../dist/', import.meta.url), output, { recursive: true });
await writeFile(new URL('_routes.json', output), JSON.stringify({
  version: 1, include: ['/api/*'], exclude: [],
}, null, 2) + '\n');
console.log('Prepared pages/dist-pages/: static game assets + same-origin /api/* service binding');
