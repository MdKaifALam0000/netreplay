import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';

export const json = path => JSON.parse(readFileSync(path, 'utf8'));
export const version = json('package.json').version;
export function run(command, args, options = {}) {
  const { capture = false, expected = 0, ...rest } = options;
  const result = spawnSync(command, args, {
    encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit', windowsHide: true, ...rest,
  });
  if (result.error) throw result.error;
  if (result.status !== expected) {
    if (capture) console.error(result.stderr || result.stdout);
    throw new Error(command + ' ' + args.join(' ') + ' exited ' + result.status);
  }
  return result.stdout;
}
export const npm = (args, options) => run(process.execPath, [process.env.npm_execpath, ...args], options);
export const script = name => npm(['run', name]);
export const docker = (...args) => run('docker', ['compose', ...args]);
export function checkNode() {
  if (Number(process.versions.node.split('.')[0]) < 20) throw new Error('Install Node.js 22 or newer. Minimum version is 20.');
}
export async function portAvailable(port) {
  return new Promise((resolve, reject) => {
    const socket = createServer();
    socket.on('error', () => reject(new Error('Loopback port ' + port + ' is unavailable. Stop the conflicting service or select a free port.')));
    socket.listen(port, '127.0.0.1', () => {
      const actual = socket.address().port;
      socket.close(() => resolve(actual));
    });
  });
}
export async function ready(url) {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'error' });
      if (res.ok) return res;
    } catch { /* Wait for the service listener. */ }
    await wait(500);
  }
  throw new Error('Service is not ready at ' + url + '. Check docker compose ps and docker compose logs.');
}
