import { copyFileSync, constants, existsSync, openSync, closeSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkNode, docker, npm, portAvailable, ready, run, script } from './tools.mjs';

checkNode();
const portable = process.argv.includes('--portable');
if (!portable) {
  try { run('docker', ['info'], {capture:true}); docker('version'); }
  catch { throw new Error('Install Docker with Compose and start the daemon. Check docker info.'); }
}
for (const app of ['api','web']) {
  const file = 'apps/' + app + '/.env';
  if (!existsSync(file)) {
    copyFileSync(file + '.example', file, constants.COPYFILE_EXCL);
    console.log('Initialized ' + file);
  }
  npm(['ci','--prefix','apps/' + app, '--no-audit']);
}
const { parse } = await import('../apps/api/node_modules/dotenv/lib/main.js');
const env = { ...parse(readFileSync('apps/api/.env')), ...process.env };
const url = env.DATABASE_URL;
if (!url?.startsWith('file:') || !url.slice(5).trim()) throw new Error('Set DATABASE_URL to a SQLite file in apps/api/.env');
const db = resolve('apps/api/prisma', url.slice(5).split('?')[0]);
if (!existsSync(db)) closeSync(openSync(db, 'ax'));
script('prisma:generate');
npm(['--prefix','apps/api','run','prisma:deploy']);
script('build:cli');
if (portable) {
  console.log('[SKIP] Docker infrastructure and service checks (--portable)');
} else {
  const active = run('docker',['compose','ps','--services','--status','running'],{capture:true}).split(/\s+/);
  const ports = [Number(env.API_PORT ?? 3100),Number(env.WEB_PORT ?? 5173)];
  const services = JSON.parse(run('docker',['compose','config','--format','json'],{capture:true})).services;
  for (const name of ['test-target','toxiproxy']) {
    if (!active.includes(name)) ports.push(...services[name].ports.map(entry => Number(entry.published)));
  }
  if (ports.some(p => !Number.isInteger(p) || p < 1 || p > 65535)) throw new Error('Invalid port in environment. Use 1 to 65535.');
  if (new Set(ports).size !== ports.length) throw new Error('Duplicate host ports. Check apps/api/.env.');
  for (const port of ports) await portAvailable(port);
  docker('up','-d','--build','--wait','test-target','toxiproxy');
  await ready((env.TEST_TARGET_DIRECT_URL || 'http://127.0.0.1:3000') + '/health');
  await ready((env.TOXIPROXY_CONTROL_URL || 'http://127.0.0.1:8474') + '/version');
  console.log('Database and test infrastructure ready. Run npm run dev:api and npm run dev:web separately.');
}
