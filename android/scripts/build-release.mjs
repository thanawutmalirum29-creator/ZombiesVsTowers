import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { androidRoot, loadConfig, publicFingerprint } from './lib/config.mjs';
import { verifyRelease } from './verify-release.mjs';
import { assetLinks } from './assetlinks.mjs';

function main() {
  const withUploadKey = process.argv.includes('--with-upload-key');
  const previousFlag = process.argv.indexOf('--previous-apk');
  const previousApk = previousFlag >= 0 ? process.argv[previousFlag + 1] : undefined;
  const accepted = new Set(['--with-upload-key', '--previous-apk', previousApk]);
  if (process.argv.slice(2).some(arg => !accepted.has(arg)) || (previousFlag >= 0 && !previousApk)) {
    throw new Error('Usage: node android/scripts/build-release.mjs [--with-upload-key] [--previous-apk PATH]');
  }
  const config = loadConfig();
  if (withUploadKey && !config.uploadCertificateSha256) throw new Error('Pin the separate upload certificate before using --with-upload-key.');
  const gradle = process.env.ZVT_GRADLE_EXECUTABLE || join(androidRoot, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  const appEnv = { ...process.env, ZVT_ANDROID_SIGNING_ROLE: 'app' };
  const uploadEnv = { ...process.env, ZVT_ANDROID_SIGNING_ROLE: 'upload' };
  const required = ['KEYSTORE_PATH', 'KEY_ALIAS', 'KEYSTORE_PASSWORD', 'KEY_PASSWORD'];
  for (const name of required) {
    const primary = `ZVT_ANDROID_${name}`;
    if (!appEnv[primary] && !(name.endsWith('_PASSWORD') && appEnv[`${primary}_FILE`])) throw new Error(`Missing ${primary} (or its password-file environment variable).`);
    if (withUploadKey) {
      const separate = `ZVT_ANDROID_UPLOAD_${name}`;
      delete uploadEnv[primary];
      delete uploadEnv[`${primary}_FILE`];
      if (process.env[separate]) uploadEnv[primary] = process.env[separate];
      if (process.env[`${separate}_FILE`]) uploadEnv[`${primary}_FILE`] = process.env[`${separate}_FILE`];
      if (!uploadEnv[primary] && !(name.endsWith('_PASSWORD') && uploadEnv[`${primary}_FILE`])) throw new Error(`Missing ${separate} (or its password-file environment variable).`);
    }
  }
  const runGradle = (tasks, env) => {
    const result = spawnSync(gradle, ['--no-daemon', '--console=plain', '--no-configuration-cache', ...tasks], { cwd: androidRoot, env, stdio: 'inherit' });
    if (result.error || result.status !== 0) throw new Error('Android release build failed. No release artifact set was approved.');
  };
  const distribution = join(androidRoot, 'build', 'distributions');
  mkdirSync(distribution, { recursive: true });
  const stem = `zombies-vs-towers-${config.versionName}-${config.versionCode}`;
  const apk = join(distribution, `${stem}.apk`);
  const aab = join(distribution, `${stem}.aab`);
  const report = join(distribution, 'release-manifest.json');
  rmSync(report, { force: true });

  runGradle([':app:assembleRelease'], appEnv);
  copyFileSync(join(androidRoot, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'), apk);
  runGradle([':app:bundleRelease'], withUploadKey ? uploadEnv : appEnv);
  copyFileSync(join(androidRoot, 'app', 'build', 'outputs', 'bundle', 'release', 'app-release.aab'), aab);
  const verification = verifyRelease({ apk, aab, signingRole: withUploadKey ? 'upload' : 'app', previousApk, config });
  const hashFile = path => createHash('sha256').update(readFileSync(path)).digest('hex');
  const source = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: androidRoot, encoding: 'utf8' });
  const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: androidRoot, encoding: 'utf8' });
  const artifacts = [{ filename: basename(apk), sha256: hashFile(apk) }, { filename: basename(aab), sha256: hashFile(aab) }];
  writeFileSync(join(distribution, 'assetlinks.json'), JSON.stringify(assetLinks(config), null, 2) + '\n');
  writeFileSync(join(distribution, 'SHA256SUMS.txt'), artifacts.map(file => `${file.sha256}  ${file.filename}`).join('\n') + '\n');
  writeFileSync(report, JSON.stringify({
    ...verification, versionName: config.versionName, minSdk: 23, targetSdk: 36,
    webOrigin: config.webOrigin, appSigningCertificateSha256: publicFingerprint(config.appSigningCertificateSha256),
    uploadCertificateSha256: config.uploadCertificateSha256 ? publicFingerprint(config.uploadCertificateSha256) : null,
    sourceCommit: source.status === 0 ? source.stdout.trim() : null,
    sourceHasUncommittedChanges: dirty.status !== 0 || dirty.stdout.length !== 0,
    verifiedAt: new Date().toISOString(), previousApkChecked: Boolean(previousApk), artifacts,
    notes: ['APK is signed with the permanent app key.',
      withUploadKey ? 'AAB is signed with the separate upload key; Google Play must be enrolled with the original app key.' : 'AAB is signed with the permanent app key.',
      'Device installation, browser authentication and Play delivery certificates require separate verification.'],
  }, null, 2) + '\n');
  if (!existsSync(report)) throw new Error('Release report was not written.');
  console.log(`Verified APK, AAB, checksums and Digital Asset Links are in ${distribution}`);
}

try { main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }

