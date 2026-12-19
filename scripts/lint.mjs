// Dependency-free release lint. TypeScript projects have their own strict checks.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { json, run, version } from './tools.mjs';
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
for (const dir of ['.', 'apps/api','apps/web','packages/cli','packages/toxiproxy','services/test-target']) {
  assert.equal(json(dir + '/package.json').version, version, dir);
  if (['.', 'apps/api','apps/web'].includes(dir)) {
    assert.equal(json(dir + '/package-lock.json').packages[''].version, version, dir);
  }
}
const compose = readFileSync('docker-compose.yml','utf8');
for (const service of ['api','web','test-target']) {
  assert.ok(compose.includes('image: netreplay-' + service + ':' + version + '\n') ||
            compose.includes('image: netreplay-' + service + ':' + version + '\r\n'), service);
}
for (const dir of ['scripts','packages/toxiproxy/src','packages/cli/bin','services/test-target','apps/api']) {
  for (const file of readdirSync(dir).filter(name => /\.m?js$/.test(name))) run(process.execPath, ['--check',dir + '/' + file]);
}
console.log('JavaScript syntax and release versions OK', version);
