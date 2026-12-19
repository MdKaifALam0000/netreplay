import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const base = 'http://127.0.0.1:13100/api/v1/checkout',
  token = randomUUID();
async function api(path = '', body, status = 200) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(base + '/discovery/sessions' + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    if (r.status === 429) {
      await wait(Math.min(61, Number(r.headers.get('retry-after') || 60) + 1) * 1000);
      continue;
    }
    const v = await r.json();
    assert.equal(r.status, status, JSON.stringify(v).slice(0, 180));
    return v;
  }
  throw Error('Rate limit');
}
async function clean() {
  const net = await (await fetch(base, { signal: AbortSignal.timeout(5000) })).json();
  assert.ok(net.healthy && net.connections.length === 4 && net.connections.every((l) => !l.active.length));
}
async function poll(id) {
  for (let i = 0; i < 200; i++) {
    await wait(700);
    const job = await api('/' + id);
    if (!['running', 'pausing', 'cancelling'].includes(job.state)) return job;
  }
  throw Error('Watch deadline');
}
async function session(config) {
  const { id } = await api('', { config, token });
  await api('/' + id + '/start', { token });
  const j = await poll(id);
  assert.ok(
    ['completed', 'exhausted'].includes(j.state) || j.rows[0]?.outcome === 'baseline failure',
    JSON.stringify([j.state, j.reason, id]),
  );
  assert.ok(j.cleanup && j.rows.every((r) => r.cleanup) && j.executed <= config.budget);
  await clean();
  console.log(j.config.strategy, id, j.executed, j.unique, j.confirmed, j.coverage.fraction);
  return j;
}
mkdirSync('release', { recursive: true });
await clean();
if (process.argv[2] === 'benchmark') {
  const results = [];
  for (const seed of [19, 73])
    for (const strategy of ['exhaustive', 'random', 'boundary', 'pairwise', 'adaptive']) {
      const j = await session({
        strategy,
        seed,
        connections: ['order-to-payment', 'order-to-inventory'],
        values: [40, 420],
        maxFaults: 2,
        budget: 7,
        confirmations: 1,
        minimize: 0,
        mode: 'basic',
        predicates: ['failed', 'invariant'],
      });
      results.push({
        strategy,
        seed,
        id: j.id,
        executed: j.executed,
        unique: j.unique,
        confirmed: j.confirmed,
        duplicates: j.duplicates,
        firstMs: j.firstFailureMs,
        confirmedMs: j.firstConfirmedMs,
        elapsed: j.elapsed,
        coverage: j.coverage.fraction,
        pairs: j.coverage.pairs,
        total: j.coverage.totalPairs,
        fingerprints: Object.keys(j.corpus),
        rates: Object.values(j.corpus).map((f) => f.verification.rate),
        outcomes: j.rows.map((r) => r.outcome),
      });
      writeFileSync('release/discovery-benchmark.json', JSON.stringify(results, null, 2));
    }
} else {
  const c = JSON.parse(readFileSync('examples/discovery.json', 'utf8'));
  await api('', { config: { ...c, url: 'external' }, token }, 400);
  const { id } = await api('', { config: c, token });
  await api('/' + id + '/resume', { token }, 409);
  await api('/' + id + '/start', { token });
  await api('/' + id + '/pause', { token: randomUUID() }, 403);
  await api('/' + id + '/pause', { token });
  const paused = await poll(id);
  assert.equal(paused.state, 'paused');
  await api('/' + id + '/resume', { token });
  await api('/' + id + '/cancel', { token });
  const cancelled = await poll(id);
  assert.equal(cancelled.state, 'cancelled');
  assert.ok(cancelled.cleanup);
  await clean();
  const baseline = await session({ ...c, predicates: ['slow'], slowMs: 1, budget: 1 });
  assert.equal(baseline.rows[0].outcome, 'baseline failure');
  const j = await session(c);
  const f = Object.values(j.corpus)[0];
  assert.ok(f.verification.eligible && f.best && f.occurrences.length >= 4);
  assert.equal(j.coverage.fraction, 1);
  const entry = await api('/' + j.id + '/promote', { token, fingerprint: f.fingerprint });
  assert.ok((await api('/library/list')).scenarios.some((s) => s.id === entry.id));
  const replay = await api('/library/' + entry.id + '/run', { token });
  await api('/' + replay.id + '/start', { token });
  const regression = await poll(replay.id);
  assert.equal(regression.rows[1].fingerprint, f.fingerprint);
  assert.ok(regression.cleanup);
  await clean();
  assert.ok(!JSON.stringify(j).includes(token));
  writeFileSync('release/discovery-report.json', JSON.stringify(j, null, 2));
  console.log('Verified', entry.id);
}
