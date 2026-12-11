import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { androidRoot, fingerprint, loadConfig } from './lib/config.mjs';
import { bundletoolPath } from './download-bundletool.mjs';

function capture(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Artifact verification failed in ${command.split(/[\\/]/).at(-1)}.\n${result.stdout || ''}${result.stderr || ''}`);
  return result.stdout.trim();
}

export function verifyRelease({ apk, aab, signingRole = 'upload', previousApk, config = loadConfig() }) {
  if (!['app', 'upload'].includes(signingRole)) throw new Error('Invalid AAB signing role.');
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdk) throw new Error('Set ANDROID_HOME to an SDK with Build Tools 36.0.0.');
  const buildTools = join(sdk, 'build-tools', '36.0.0');
  const apksigner = join(buildTools, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
  const aapt = join(buildTools, process.platform === 'win32' ? 'aapt.exe' : 'aapt');
  if (!existsSync(apksigner) || !existsSync(aapt)) throw new Error('Install Android SDK Build Tools 36.0.0.');

  function verifyApk(path, expectedCode) {
    const signature = capture(apksigner, ['verify', '--verbose', '--print-certs', path]);
    const signers = [...signature.matchAll(/^Signer #[0-9]+ certificate SHA-256 digest:\s*([0-9a-f:]+)$/gim)].map(match => fingerprint(match[1]));
    if (signers.length !== 1 || signers[0] !== fingerprint(config.appSigningCertificateSha256)) throw new Error('APK certificate differs from the permanent app-signing certificate.');
    const badging = capture(aapt, ['dump', 'badging', path]);
    const identity = badging.match(/^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'/m);
    if (!identity || identity[1] !== config.applicationId) throw new Error('APK applicationId differs from the permanent applicationId.');
    if (expectedCode !== undefined && (Number(identity[2]) !== expectedCode || identity[3] !== config.versionName)) throw new Error('APK version does not match app-config.properties.');
    if (/^application-debuggable/m.test(badging)) throw new Error('A release APK must not be debuggable.');
    if (expectedCode !== undefined && (!/^sdkVersion:'23'$/m.test(badging) || !/^targetSdkVersion:'36'$/m.test(badging))) throw new Error('Unexpected APK minimum or target SDK.');
    return Number(identity[2]);
  }

  verifyApk(apk, config.versionCode);
  if (previousApk && config.versionCode <= verifyApk(previousApk)) throw new Error('versionCode must be higher than the previous released APK.');

  const expectedBundleCertificate = signingRole === 'upload' ? config.uploadCertificateSha256 : config.appSigningCertificateSha256;
  fingerprint(expectedBundleCertificate);
  capture('java', [join(androidRoot, 'scripts', 'VerifySignedBundle.java'), aab, expectedBundleCertificate]);
  const tool = bundletoolPath();
  capture('java', ['-jar', tool, 'validate', `--bundle=${aab}`]);
  const manifestValue = xpath => capture('java', ['-jar', tool, 'dump', 'manifest', `--bundle=${aab}`, `--xpath=${xpath}`]);
  if (manifestValue('/manifest/@package') !== config.applicationId
    || manifestValue('/manifest/@android:versionCode') !== String(config.versionCode)
    || manifestValue('/manifest/@android:versionName') !== config.versionName
    || manifestValue('/manifest/uses-sdk/@android:minSdkVersion') !== '23'
    || manifestValue('/manifest/uses-sdk/@android:targetSdkVersion') !== '36') {
    throw new Error('AAB identity, version or target SDK differs from the reviewed release configuration.');
  }
  const manifest = capture('java', ['-jar', tool, 'dump', 'manifest', `--bundle=${aab}`]);
  if (/android:debuggable="true"/.test(manifest)) throw new Error('A release AAB must not be debuggable.');
  return { applicationId: config.applicationId, versionCode: config.versionCode,
    apkCertificateSha256: fingerprint(config.appSigningCertificateSha256),
    aabCertificateSha256: fingerprint(expectedBundleCertificate), aabSigningRole: signingRole };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [apk, aab, signingRole = 'upload', previousApk] = process.argv.slice(2);
    if (!apk || !aab) throw new Error('Usage: node android/scripts/verify-release.mjs APK AAB [upload|app] [previous-APK]');
    console.log(JSON.stringify(verifyRelease({ apk, aab, signingRole, previousApk }), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

