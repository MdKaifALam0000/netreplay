import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync, lstatSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { json, npm, run, script, version } from './tools.mjs';

script('lint');
script('build:cli');
const dir = resolve('packages/cli');
const tmp = mkdtempSync(join(tmpdir(), 'netreplay-pack-'));
const dest = resolve('release');
mkdirSync(dest, { recursive: true });
const base = 'netreplay-' + version;
const files = ['LICENSE','README.md','package.json','bin/netreplay.js'];
for (const src of readdirSync(join(dir,'src'),{recursive:true})) {
  if (src.endsWith('.ts')) for (const suffix of ['.js','.d.ts']) {
    files.push('dist/' + src.replaceAll('\\','/').slice(0,-3) + suffix);
  }
}
function inspect(dry) {
  const output = npm(['pack','--ignore-scripts','--json','--pack-destination',tmp,...(dry ? ['--dry-run'] : [])],{cwd:dir,capture:true});
  const [manifest] = JSON.parse(output);
  assert.deepEqual(manifest.files.map(f => f.path).sort(), [...files].sort(), 'Unexpected or missing archive entries');
  return join(tmp,manifest.filename);
}
inspect(true);
const tar = inspect(false);
npm(['install','--offline','--ignore-scripts','--no-audit','--no-fund','--prefix',tmp,tar],{cwd:tmp});
const installed = join(tmp,'node_modules','@netreplay','cli');
assert(!lstatSync(installed).isSymbolicLink());
for (const name of files) {
  const content = readFileSync(join(installed,name),'utf8');
  assert(!/-----BEGIN .*PRIVATE KEY|github_pat_|ghp_[\w]{30}|AKIA[A-Z0-9]{16}|[A-Z]:[\\/]Users[\\/]|\/Users\/[^/]+\/|https?:\/\/[^/\s]+:[^/\s]+@/i.test(content), 'Unexpected local path or credential in ' + name);
  if (name !== 'package.json') assert.equal(content,readFileSync(join(dir,name),'utf8'));
}
const cwd = join(tmp,'node_modules','.bin');
const cli = (args, expected=0) => process.platform === 'win32'
  ? run('cmd.exe',['/d','/c','netreplay.cmd',...args],{cwd,expected,capture:true})
  : run(join(cwd,'netreplay'),args,{cwd,expected,capture:true});
assert.match(cli(['--help']),/NetReplay/);
assert.equal(JSON.parse(cli(['--version','--json'])).version,version);
cli(['invalid-command'],2);
if (process.argv.includes('--live')) {
  for (const args of [['doctor'],['engines','list'],['scenarios','list']]) {
    assert.ok(cli(args).trim(), args.join(' '));
  }
} else console.log('[SKIP] Live CLI queries (run release:check for Docker validation)');
const archive = base + '-cli.tgz';
copyFileSync(tar, join(dest,archive));
const inventory = base + '-dependencies.json';
const packages = {};
for (const app of ['api','web']) {
  const lock = json('apps/' + app + '/package-lock.json');
  packages[app] = Object.entries(lock.packages).filter(([path]) => path).map(([path,p]) => ({
    path, version:p.version, integrity:p.integrity, dev:!!p.dev, optional:!!p.optional, license:p.license
  }));
}
packages.cli = json('packages/cli/package.json').dependencies || {};
writeFileSync(join(dest,inventory), JSON.stringify({version,packages},null,2) + '\n');
const notes = base + '-notes.md';
copyFileSync('docs/RELEASE-NOTES.md',join(dest,notes));
const sums = [archive,inventory,notes].map(name => createHash('sha256').update(readFileSync(join(dest,name))).digest('hex') + '  ' + name);
writeFileSync(join(dest,'SHA256SUMS.txt'),sums.join('\n') + '\n');
console.log('Verified isolated CLI install and',files.length,'package entries.', sums.join('\n'));
