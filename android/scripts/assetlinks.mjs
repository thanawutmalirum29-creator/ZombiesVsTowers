import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadConfig, publicFingerprint } from './lib/config.mjs';

export function assetLinks(config = loadConfig({ requireRelease: false })) {
  // Upload certificates are not installed app identities and must never be added here.
  return [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: config.applicationId,
      sha256_cert_fingerprints: [publicFingerprint(config.appSigningCertificateSha256)],
    },
  }];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const json = JSON.stringify(assetLinks(), null, 2) + '\n';
    if (process.argv[2]) writeFileSync(process.argv[2], json);
    else process.stdout.write(json);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

