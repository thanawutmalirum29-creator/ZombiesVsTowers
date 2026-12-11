import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const androidRoot = fileURLToPath(new URL('../../', import.meta.url));

export function fingerprint(value) {
  const normalized = String(value ?? '').trim().replaceAll(':', '').toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(normalized)) throw new Error('A pinned SHA-256 certificate fingerprint is required.');
  return normalized;
}

export function publicFingerprint(value) {
  return fingerprint(value).match(/.{2}/g).join(':');
}

export function loadConfig({ requireRelease = true } = {}) {
  const config = Object.fromEntries(readFileSync(new URL('../../app-config.properties', import.meta.url), 'utf8')
    .split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'))
    .map(line => {
      const equals = line.indexOf('=');
      if (equals < 1) throw new Error('Invalid app-config.properties entry.');
      return [line.slice(0, equals).trim(), line.slice(equals + 1).trim()];
    }));
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/.test(config.applicationId)) throw new Error('Invalid permanent applicationId.');
  if (!/^[1-9][0-9]{0,9}$/.test(config.versionCode) || Number(config.versionCode) > 2100000000) throw new Error('Invalid versionCode.');
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,49}$/.test(config.versionName)) throw new Error('Invalid versionName.');
  if (requireRelease) {
    if (!config.webOrigin) throw new Error('Set the final controlled HTTPS webOrigin in app-config.properties.');
    const uri = new URL(config.webOrigin);
    if (uri.protocol !== 'https:' || uri.username || uri.password || uri.search || uri.hash || uri.pathname !== '/'
      || (uri.port && uri.port !== '443') || uri.origin !== config.webOrigin
      || !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(uri.hostname)
      || uri.hostname.includes('..') || uri.hostname.split('.').some(label => label.startsWith('-') || label.endsWith('-'))
      || /(^|\.)(localhost|local|internal|invalid|test|example|example\.com|example\.net|example\.org)$/.test(uri.hostname)) {
      throw new Error('webOrigin must be a canonical public HTTPS origin without a trailing slash, port, path or credentials.');
    }
    fingerprint(config.appSigningCertificateSha256);
    if (config.uploadCertificateSha256) fingerprint(config.uploadCertificateSha256);
  }
  return { ...config, versionCode: Number(config.versionCode) };
}

