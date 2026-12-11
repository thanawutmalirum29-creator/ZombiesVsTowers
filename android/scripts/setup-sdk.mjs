import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { androidRoot } from './lib/config.mjs';

// Official Google command-line tools, verified against the Android download page.
const toolsFile = 'commandlinetools-linux-15859902_latest.zip';
const toolsSha256 = '4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error || result.status !== 0) {
    const detail = [result.stdout, result.stderr].filter(Boolean).join('\n').slice(-2000);
    throw new Error(`Android SDK setup failed in ${command.split(/[\\/]/).at(-1)}.${detail ? `\n${detail}` : ''}`);
  }
}

try {
  if (process.platform !== 'linux') throw new Error('This CI SDK installer supports Linux. On other platforms use Android Studio SDK Manager.');
  const sdk = resolve(process.env.ZVT_ANDROID_SDK_ROOT || process.env.ANDROID_HOME
    || process.env.ANDROID_SDK_ROOT || join(androidRoot, 'build', 'sdk'));
  if (/[\r\n]/.test(sdk)) throw new Error('The SDK directory must not contain a newline.');
  const commandLineRoot = join(sdk, 'cmdline-tools');
  const manager = join(commandLineRoot, 'latest', 'bin', 'sdkmanager');
  mkdirSync(commandLineRoot, { recursive: true });
  if (!existsSync(manager)) {
    // Extract on the same filesystem so the final directory move is atomic.
    const temporary = mkdtempSync(join(commandLineRoot, '.zvt-sdk-tools-'));
    try {
      const archive = join(temporary, toolsFile);
      run('curl', ['--fail', '--silent', '--show-error', '--location', '--max-time', '180',
        `https://dl.google.com/android/repository/${toolsFile}`, '--output', archive]);
      if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== toolsSha256) {
        throw new Error('Official Android command-line tools checksum mismatch.');
      }
      run('unzip', ['-q', archive, '-d', temporary]);
      renameSync(join(temporary, 'cmdline-tools'), join(commandLineRoot, 'latest'));
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }
  const env = { ...process.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk };
  // A finite input avoids `yes | sdkmanager` failing under bash's pipefail on SIGPIPE.
  run(manager, [`--sdk_root=${sdk}`, '--licenses'], {
    env, input: 'y\n'.repeat(100), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024,
  });
  run(manager, [`--sdk_root=${sdk}`, 'platforms;android-36', 'build-tools;36.0.0'], { env });
  if (!existsSync(join(sdk, 'platforms', 'android-36', 'android.jar'))
    || !existsSync(join(sdk, 'build-tools', '36.0.0', 'apksigner'))) {
    throw new Error('SDK manager completed without the required Android 36 platform and Build Tools 36.0.0.');
  }
  if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `ANDROID_HOME=${sdk}\nANDROID_SDK_ROOT=${sdk}\n`);
  if (process.env.GITHUB_PATH) appendFileSync(process.env.GITHUB_PATH, `${join(commandLineRoot, 'latest', 'bin')}\n`);
  console.log('Android SDK 36 and Build Tools 36.0.0 are ready.');
} catch (error) { console.error(error.message); process.exitCode = 1; }

