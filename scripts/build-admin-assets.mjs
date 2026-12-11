import { readFile, writeFile } from 'node:fs/promises';

export async function buildAdminAssets() {
  const files = {};
  for (const [name, type] of [['index.html', 'text/html'], ['admin.js', 'text/javascript'], ['admin.css', 'text/css']]) {
    files['/admin/' + name] = { type: type + '; charset=utf-8', body: await readFile(new URL('../admin/' + name, import.meta.url), 'utf8') };
  }
  const source = '// Generated from admin/ by scripts/build-admin-assets.mjs. Served only after server authorization.\nexport const adminAssets = ' + JSON.stringify(files) + ';\n';
  await writeFile(new URL('../server/adminAssets.generated.js', import.meta.url), source);
}
