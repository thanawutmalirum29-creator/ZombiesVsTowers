// Build exactly the same verified public game that Workers serves. The only
// Pages addition is API route selection, keeping all 397+ assets off Functions.
import './build.mjs';
import { cp, rm, writeFile } from 'node:fs/promises';

const output = new URL('../dist-pages/', import.meta.url);
await rm(output, { recursive: true, force: true });
await cp(new URL('../dist/', import.meta.url), output, { recursive: true });
await writeFile(new URL('_routes.json', output), JSON.stringify({
  version: 1, include: ['/api/*'], exclude: [],
}, null, 2) + '\n');
console.log('Prepared dist-pages/: static game assets + same-origin /api/* service binding');
