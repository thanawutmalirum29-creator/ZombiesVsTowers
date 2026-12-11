import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { androidRoot } from './lib/config.mjs';

const version = '1.18.3';
// Digest from the asset metadata on the official google/bundletool release.
const sha256 = 'a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29';

export function bundletoolPath() {
  const directory = join(androidRoot, 'build', 'tools');
  const target = join(directory, `bundletool-all-${version}.jar`);
  mkdirSync(directory, { recursive: true });
  if (!existsSync(target)) {
    const result = spawnSync('curl', ['--fail', '--silent', '--show-error', '--location', '--max-time', '180',
      `https://github.com/google/bundletool/releases/download/${version}/bundletool-all-${version}.jar`, '--output', target], { stdio: 'inherit' });
    if (result.error || result.status !== 0) {
      rmSync(target, { force: true });
      throw new Error('Could not download the pinned official bundletool release.');
    }
  }
  if (createHash('sha256').update(readFileSync(target)).digest('hex') !== sha256) {
    rmSync(target, { force: true });
    throw new Error('bundletool checksum mismatch; refusing to execute it.');
  }
  return target;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(bundletoolPath()); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

