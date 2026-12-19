import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { checkNode, docker, npm, portAvailable, ready, script, version } from './tools.mjs';

const portable = process.argv.includes('--portable');
const temp = mkdtempSync(join(tmpdir(),'netreplay-check-'));
const project = 'nrcheck' + randomUUID().slice(0,8);
const url = port => 'http://127.0.0.1:' + port;
const env = process.env;
const pass = label => console.log('[PASS]', label);
const get = async (path, options) => {
  const res = await fetch(path,{signal:AbortSignal.timeout(10000),redirect:'error',...options});
  assert.ok(res.ok, path + ' HTTP ' + res.status + ' ' + (res.ok ? '' : await res.text()));
  return res.json();
};

async function checkServer() {
  const config = {...env,NODE_ENV:'production',API_PORT:String(await portAvailable(0)),API_HOST:'127.0.0.1'};
  for (const [key,value] of Object.entries({API_PORT:'3100oops',DATABASE_URL:'',LOG_LEVEL:'bad',TOXIPROXY_CONTROL_URL:'http://user:privateMarker@localhost'})) {
    const result = spawnSync(process.execPath,['dist/server.js'],{cwd:'apps/api',env:{...config,[key]:value},encoding:'utf8',timeout:8000});
    assert.equal(result.status,1);
    assert.ok(result.stderr.includes('Invalid ' + key));
    assert.ok(!(result.stderr+result.stdout).includes('privateMarker'));
  }
  pass('Invalid configuration rejected without credential disclosure');
  const child = fork('dist/server.js',[],{cwd:'apps/api',env:config,silent:true});
  let output = '';
  for (const stream of [child.stdout,child.stderr]) stream.on('data',chunk => {output += chunk;});
  const exit = once(child,'exit');
  try {
    const base = url(config.API_PORT);
    await ready(base+'/health');
    assert.equal((await get(base+'/health')).version,version);
    assert.equal((await get(base+'/api/v1/health')).database,'connected');
  } finally {
    if (child.connected) {
      if (process.platform === 'win32') child.send('shutdown');
      else child.kill('SIGTERM');
    }
    const timer = setTimeout(()=>child.kill('SIGKILL'),10000);
    const [code] = await exit;
    clearTimeout(timer);
    assert.equal(code,0,output.slice(-500));
    assert.match(output,/Shutdown complete/);
  }
  pass('Compiled production API, readiness and graceful shutdown');
}

async function liveRun(scenario, overrides) {
  const path = env.NETREPLAY_API_URL + '/api/v1';
  const created = await get(path+'/scenarios/'+scenario+'/runs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({overrides})});
  const link = path+'/runs/'+created.id;
  for (let i=0;i<100;i++) {
    await wait(300);
    const result = await get(link);
    if (['queued','preparing','running','collecting'].includes(result.status)) continue;
    assert.equal(result.status,'completed');
    assert.equal(result.summary.successCount,result.summary.totalRequests);
    assert.ok(result.summary.totalRequests>0);
    assert.equal((await get(env.CONTROL_URL+'/proxies/netreplay-demo')).toxics.length,0);
    return result;
  }
  throw new Error('Scenario timed out: '+scenario);
}
async function checkStack() {
  docker('up','-d','--no-build','--wait','--wait-timeout','150');
  const web = url(env.WEB_PORT);
  assert.match(await (await ready(web+'/experiments/new')).text(),/NetReplay/i);
  assert.equal((await get(web+'/api/v1/health')).engine,'connected');
  await ready(env.TARGET_URL+'/health');
  await ready(env.CONTROL_URL+'/version');
  pass('Compose readiness, SPA routing, same-origin API, test target and proxy');
  await checkServer();
  script('test:api'); pass('test:api');
  script('test:cli'); pass('test:cli including live CI');
  for (const name of ['test:integration','test:smoke','test:e2e']) { script(name); pass(name); }
  const baseline = await liveRun('clean_baseline',{});
  const delayed = await liveRun('added_latency',{latencyMs:500,jitterMs:0});
  const delta = delayed.summary.medianLatencyMs - baseline.summary.medianLatencyMs;
  assert.ok(delta >= 300,'Insufficient latency delta '+delta);
  pass('Baseline, 500 ms latency and cleanup. Median delta '+delta.toFixed(2)+' ms');
  docker('restart','--no-deps','api');
  await ready(env.NETREPLAY_API_URL+'/api/v1/health');
  const saved = await get(env.NETREPLAY_API_URL+'/api/v1/runs/'+delayed.id);
  assert.deepEqual(saved.summary, delayed.summary);
  pass('SQLite run retained across API restart');
}
async function main() {
  checkNode();
  console.log('NETREPLAY RELEASE VALIDATION', version);
  const db = join(temp,'test.db');
  writeFileSync(db,'',{flag:'wx'});
  Object.assign(env,{DATABASE_URL:'file:'+db.replaceAll('\\','/'),NODE_ENV:'development',NETREPLAY_ENABLE_TC_NETEM:'false'});
  npm(['ci','--no-audit']);
  npm(['run','setup','--','--portable']);
  pass('Locked installation, fresh database and migrations');
  for (const name of ['lint','typecheck','build','test:unit','test:web']) {
    script(name); pass(name);
  }
  if (portable) script('test:cli:portable');
  if (portable) console.log('[SKIP] Docker, live CLI, production server, API and integration suites (--portable)');
  else {
    const ports = new Set();
    while (ports.size < 5) ports.add(await portAvailable(0));
    const [api,web,target,control,proxy] = ports;
    Object.assign(env,{COMPOSE_PROJECT_NAME:project,NETREPLAY_NETWORK:project,NETREPLAY_VOLUME:project+'-data',
      API_PORT:api,WEB_PORT:web,TEST_TARGET_PORT:target,TOXIPROXY_CONTROL_PORT:control,TOXIPROXY_LISTEN_PORT:proxy,
      NETREPLAY_API_URL:url(api),TEST_TARGET_URL:url(target)+'/health',TEST_TARGET_DIRECT_URL:url(target),
      TARGET_URL:url(target),TOXIPROXY_CONTROL_URL:url(control),CONTROL_URL:url(control),TOXIPROXY_PROXY_NAME:'netreplay-demo',
      TEST_TARGET_PROXY_URL:url(proxy),PROXY_URL:url(proxy),LOG_LEVEL:'info'});
    docker('config','--quiet');
    docker('build');
    pass('Docker configuration and builds');
  }
  try {
    if (!portable) await checkStack();
    npm(['run','release:pack',...(portable ? [] : ['--','--live'])]);
    for (const line of readFileSync('release/SHA256SUMS.txt','utf8').trim().split(/\r?\n/)) {
      const [hash,file] = line.split('  ');
      assert.equal(createHash('sha256').update(readFileSync(join('release',file))).digest('hex'),hash);
    }
    pass('CLI archive, offline installation, commands and SHA-256 checksums');
  } finally {
    if (!portable) {
      docker('down');
      console.log('Retained validation volume',env.NETREPLAY_VOLUME);
    }
  }
  console.log(portable ? 'PORTABLE CHECKS PASSED' : 'RELEASE VALIDATION: PASSED');
}
main().catch(error=>{console.error('[FAIL]',error.message);process.exitCode=1;});
