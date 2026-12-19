import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
const token = randomUUID(),
  base = 'http://127.0.0.1:13100/api/v1/checkout',
  root = '/incidents';
const benchmark = process.argv[2] === 'benchmark';
async function api(path = '', body, retries = 2) {
  const r = await fetch(base + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    ...(body
      ? {
          method: 'POST',
          body: JSON.stringify({ ...body, token }),
          headers: { 'content-type': 'application/json' },
        }
      : {}),
  });
  const v = await r.json();
  if (r.status === 429 && retries > 0) {
    await wait(61000);
    return api(path, body, retries - 1);
  }
  if (!r.ok) throw Error(path + ' ' + r.status + ' ' + v.message);
  return v;
}
async function clean() {
  const env = await api();
  assert(env.healthy && env.connections.every((x) => !x.active.length));
}
async function poll(path, state) {
  for (let i = 0; i < 155; i++) {
    await wait(650);
    const d = await api(path);
    if (d.status !== state) return d;
  }
  throw Error('Deadline');
}
async function checkout(scenario) {
  const { id } = await api(
    '',
    scenario === 'payment-delay'
      ? {
          scenario: 'baseline',
          mode: 'basic',
          faults: [{ connection: 'order-to-payment', type: 'latency', ms: 480 }],
        }
      : { scenario, mode: 'basic' },
  );
  const job = await poll('/' + id, 'running');
  assert.equal(job.status, 'completed');
  if (scenario === 'baseline') assert.equal(job.trials[0].requests[0].status, 201, 'Unhealthy control');
  assert(job.trials.every((t) => t.cleanup));
}
async function record(scenario) {
  const recorder = root + '/recorder';
  await checkout('baseline');
  await api(recorder, { action: 'start', phase: 'baseline' });
  let stopped = false;
  try {
    await checkout('baseline');
    await api(recorder, { action: 'mark' });
    await checkout(scenario);
    await api(recorder, { action: 'mark', phase: 'recovery' });
    await checkout('baseline');
    assert((await api(recorder)).events > 0);
    const d = await api(recorder, { action: 'stop' });
    stopped = true;
    const b = await api(root + '/' + d.id + '/export');
    assert(!/faults|scenario|authorization|cookie|payload|upstream|downstream/i.test(b.content));
    return b;
  } finally {
    if (!stopped) await api(recorder, { action: 'discard' });
  }
}
const report = [];
async function evaluate(scenario, bundle, mode) {
  const { id } = await api(root, { format: 'bundle', raw: JSON.stringify(bundle) });
  const path = root + '/' + id;
  const d = await api(path);
  assert(d.analysis.points.length && d.analysis.hypotheses.length && d.analysis.mappings.length);
  const options = {
    approved: ['order-to-payment', 'order-to-inventory'],
    maxTrials: 9,
    maxRequests: 36,
    seconds: 75,
    // Give the demonstration headroom for slow local Docker hosts. Benchmarks use recorded offsets.
    scale: benchmark ? 1 : 2,
    static: mode === 'static',
  };
  const plans = await api(path + '/generate', { options });
  assert(plans[0].faults.length);
  if (!benchmark) {
    await api(path + '/replay', { options });
    await api(path + '/cancel', {});
    const stopped = await poll(path, 'REPLAYING');
    assert.equal(stopped.studies.at(-1).stop, 'cancelled');
    await clean();
  }
  await api(path + '/' + (options.static ? 'replay' : 'study'), { options });
  const result = await poll(path, 'REPLAYING');
  const s = result.studies.at(-1);
  assert(s.reserved <= options.maxRequests && s.trials.length <= options.maxTrials);
  await clean();
  const trials = s.trials.map((t) => ({
    purpose: t.purpose,
    ms: t.durationMs,
    result: t.result,
    score: t.comparison?.score,
    coverage: t.comparison?.coverage,
    fingerprint: t.comparison?.fingerprintMatch,
    cleanup: t.cleanup,
    faults: t.plan.faults,
    windows: t.plan.windows,
    requestsReserved: t.reserved,
    driftMs: t.timing?.map((e) => e.drift).filter(Number.isFinite),
  }));
  const row = {
    scenario,
    mode,
    scale: options.scale,
    cancellation: benchmark ? undefined : result.studies[0].stop,
    id,
    events: d.analysis.points.length,
    baseline: d.analysis.baseline,
    observed: d.analysis.symptoms,
    hypotheses: d.analysis.hypotheses.map((x) => x.type),
    status: result.status,
    stop: s.stop,
    ms: s.durationMs,
    best: s.best,
    confirmed: s.confirmed,
    minimum: s.minimum,
    trials,
  };
  console.log(JSON.stringify(row));
  report.push(row);
  assert(trials.every((t) => t.cleanup && t.score != null));
  if (!options.static) assert(trials.every((t) => t.driftMs.length >= 3));
  if (!benchmark) {
    assert.equal(result.status, 'REPRODUCED');
    assert(s.minimum !== undefined && trials[s.minimum].fingerprint);
    assert(trials.some((t) => t.purpose === 'calibration'));
    assert.equal((await api(path + '/promote', {})).incident, id);
    assert((await api(path)).regression);
    const denied = await fetch(base + path + '/archive', {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: randomUUID() }),
    });
    assert.equal(denied.status, 403);
    await api(path + '/regress', { options: { ...options, maxTrials: 2 } });
    const regression = await poll(path, 'REPLAYING');
    assert.equal(regression.status, 'REPRODUCED', 'Regression did not detect the known incident');
    assert(regression.studies.at(-1).trials.every((t) => t.cleanup));
    row.regression = regression.status;
    row.unauthorizedArchive = denied.status;
  }
}
await clean();
const check = await api(root, {
  format: 'json',
  raw: JSON.stringify([
    {
      timestamp: 1,
      unit: 'ms',
      source: 'order',
      authorization: 'PRIVATE_SENTINEL',
      body: 'PRIVATE_SENTINEL',
    },
  ]),
});
assert.equal(check.dropped, 2);
assert(!JSON.stringify(await api(root + '/' + check.id + '/export')).includes('PRIVATE_SENTINEL'));
await api(root + '/' + check.id + '/archive', {});
for (const scenario of benchmark ? ['payment-delay', 'inventory', 'compound'] : ['payment-delay']) {
  if (report.length) await wait(61000);
  const b = await record(scenario);
  if (benchmark) await evaluate(scenario, b, 'static');
  await evaluate(scenario, b, 'temporal');
}
await clean();
mkdirSync('reports', { recursive: true });
writeFileSync(
  'reports/incident-' + (benchmark ? 'benchmark' : 'verification') + '.json',
  JSON.stringify(report, null, 2),
);
console.log('Verified clean checkout links');
