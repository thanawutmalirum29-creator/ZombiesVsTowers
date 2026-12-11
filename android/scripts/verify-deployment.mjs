import { loadConfig, fingerprint } from './lib/config.mjs';

try {
  const config = loadConfig();
  const response = await fetch(`${config.webOrigin}/.well-known/assetlinks.json`, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (response.status !== 200 || !response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    throw new Error('Digital Asset Links must return HTTP 200 and application/json without a redirect or sign-in.');
  }
  const statements = await response.json();
  if (!Array.isArray(statements) || !statements.some(statement =>
    statement?.relation?.includes('delegate_permission/common.handle_all_urls')
    && statement?.target?.namespace === 'android_app'
    && statement.target.package_name === config.applicationId
    && statement.target.sha256_cert_fingerprints?.some(value => fingerprint(value) === fingerprint(config.appSigningCertificateSha256)))) {
    throw new Error('The deployed Digital Asset Links do not bind this origin to the permanent app-signing certificate.');
  }
  console.log(`Verified public Digital Asset Links for ${config.applicationId} at ${config.webOrigin}.`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
