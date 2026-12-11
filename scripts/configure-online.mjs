// Only public identifiers belong in Wrangler config. Provider secrets stay in
// Cloudflare Secrets. This script never creates a service or changes a plan.
import { readFile, writeFile } from 'node:fs/promises';

const env = process.env.ONLINE_ENVIRONMENT || 'staging';
if (!['development', 'staging', 'production'].includes(env)) throw Error('ONLINE_ENVIRONMENT must be development, staging or production');
const id = process.env.D1_DATABASE_ID, name = process.env.D1_DATABASE_NAME;
const productionId = process.env.PRODUCTION_DATABASE_ID, productionName = process.env.PRODUCTION_DATABASE_NAME;
const validId = value => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value || '') && !/^0{8}-/.test(value);
const validName = value => /^[A-Za-z0-9_-]{1,64}$/.test(value || '');
if (!validId(id)) throw Error('Set the actual D1_DATABASE_ID copied from Cloudflare');
if (!validName(name)) throw Error('Set D1_DATABASE_NAME');
// A staging-looking alias cannot establish which remote UUID it points to.
// Require the owner to identify production explicitly in every Environment.
if (!validId(productionId) || !validName(productionName)) throw Error('Set valid PRODUCTION_DATABASE_ID and PRODUCTION_DATABASE_NAME guards before generating any remote config');
if (env === 'production') {
  if (id.toLowerCase() !== productionId.toLowerCase() || name !== productionName) throw Error('Production target must match PRODUCTION_DATABASE_ID and PRODUCTION_DATABASE_NAME');
} else if (id.toLowerCase() === productionId.toLowerCase() || name.toLowerCase() === productionName.toLowerCase()) {
  throw Error('Refusing production database in a test environment');
}
if (env === 'staging' && !name.includes('staging')) throw Error('Use an explicitly named staging database');
const file = new URL('../wrangler.jsonc', import.meta.url);
const config = JSON.parse(await readFile(file, 'utf8'));
const target = env === 'production' ? config : config.env?.[env];
if (!target?.vars) throw Error('The selected environment is missing its Wrangler configuration');
// The checked-in config can contain deployed bindings for several Workers.
// A generated operations config must expose only the independently validated
// target: omitting or selecting another --env must not select a second DB.
delete config.d1_databases;
if (env === 'production') delete config.env;
else config.env = { [env]: target };
target.d1_databases = [{ binding: 'DB', database_name: name, database_id: id, migrations_dir: 'migrations' }];
target.triggers = { crons: ['*/15 * * * *'] };
for (const key of ['APP_ORIGIN', 'GOOGLE_CLIENT_ID', 'GITHUB_CLIENT_ID', 'TURNSTILE_SITE_KEY']) if (process.env[key]) target.vars[key] = process.env[key];
let origin;
try { origin = new URL(target.vars.APP_ORIGIN); } catch { throw Error('APP_ORIGIN must be a valid absolute origin'); }
const localHttp = env === 'development' && origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
if (target.vars.APP_ORIGIN !== origin.origin || (origin.protocol !== 'https:' && !localHttp)) {
  throw Error('APP_ORIGIN must be an exact canonical HTTPS origin without credentials, path, query or fragment; HTTP is only allowed on loopback development');
}
const output = new URL('../wrangler.online.json', import.meta.url);
await writeFile(output, JSON.stringify(config, null, 2) + '\n');
console.log(`Prepared wrangler.online.json for ${env}; online, ads and purchases remain closed. No deployment performed.`);
