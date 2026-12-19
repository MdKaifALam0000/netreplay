import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { writeFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const base = 'http://127.0.0.1:13100/api/v1/checkout';
async function api(path = '', body, status = body ? 202 : 200) {
  const r = await fetch(base + path, {
    signal: AbortSignal.timeout(8000),
    redirect: 'error',
    ...(body
      ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }
      : {}),
  });
  const value = await r.json();
  assert.equal(r.status, status, JSON.stringify(value).slice(0, 180));
  return value;
}
async function health() {
  const net = await api();
  assert.ok(net.healthy);
  assert.equal(net.services.length, 5);
  assert.equal(net.connections.length, 4);
  for (const link of net.connections) {
    assert.ok(link.enabled);
    assert.deepEqual(link.active, []);
  }
  return net;
}
const seen = new Set();
async function poll(id) {
  for (let i = 0; i < 155; i++) {
    await wait(700);
    const job = await api('/' + id);
    if (job.status !== 'running') return job;
  }
  throw Error('Checkout deadline exceeded ' + id);
}
async function run(scenario, extra = {}) {
  const { id } = await api('', { scenario, ...extra });
  const job = await poll(id);
  assert.equal(job.status, 'completed', id);
  for (const t of job.trials) {
    assert.ok(t.cleanup);
    assert.ok(!seen.has(t.ns));
    seen.add(t.ns);
    assert.ok(t.data.spans.length);
    assert.ok(t.invariants.length >= 7);
    assert.equal(t.events.filter((e) => e.event === 'removed').length, t.spec.faults.length);
  }
  await health();
  console.log('Verified', scenario, job.spec.action, id);
  return job;
}
async function check() {
  const baseline = (await run('baseline')).trials[0];
  assert.equal(baseline.metrics.confirmed, 1);
  assert.equal(baseline.metrics.violations, 0);
  assert.equal(new Set(baseline.data.spans.map((s) => s.destination)).size, 5);
  const slow = (await run('slow-payment')).trials[0];
  assert.ok(slow.data.spans.some((s) => s.op === 'charge' && s.ms >= 150));
  const dup = (await run('baseline', { workload: 'duplicate' })).trials[0];
  assert.equal(dup.metrics.successes, 2);
  assert.equal(dup.metrics.created, 1);
  assert.equal(dup.metrics.charges, 1);
  const declined = (await run('baseline', { workload: 'decline' })).trials[0];
  assert.equal(declined.metrics.cancelled, 1);
  assert.equal(declined.metrics.releases, 1);
  assert.equal(declined.metrics.charges, 0);
  const inv = (await run('inventory')).trials[0];
  assert.equal(inv.metrics.charges, 0);
  assert.equal(inv.metrics.confirmed, 0);
  assert.ok(inv.data.spans.some((s) => s.op === 'reserve' && s.error));
  const lost = (await run('response-loss')).trials[0];
  assert.equal(lost.metrics.charges, 1);
  assert.ok(lost.metrics.paymentAttempts >= 2);
  assert.equal(lost.metrics.duplicates, 0);
  assert.equal(lost.metrics.releases, 1);
  assert.ok(lost.data.spans.some((s) => s.op === 'charge' && s.error));
  const comparison = await run('notification', { action: 'compare' });
  assert.ok(comparison.comparison.length);
  const [basic, resilient] = comparison.trials;
  assert.equal(basic.metrics.successes, 0);
  assert.equal(resilient.metrics.successes, 1);
  assert.equal(resilient.metrics.notificationRate, 0);
  assert.equal(resilient.metrics.violations, 0);
  const pressure = (await run('retries')).trials[0];
  assert.ok(pressure.metrics.retries > 0 && pressure.metrics.retryFactor > 1);
  for (const scenario of ['recovery', 'payment-recovery']) {
    const t = (await run(scenario)).trials[0];
    assert.ok(t.metrics.rejections > 0);
    assert.equal(t.recovery.sample.status, 201);
    assert.ok(t.recovery.data.spans.some((s) => s.probe && s.state === 'CLOSED'));
  }
  const minimized = await run('compound', { action: 'minimize' });
  assert.equal(minimized.minimum.length, 1);
  assert.equal(minimized.minimum[0].connection, 'order-to-payment');
  assert.ok(minimized.trials[0].metrics.timeouts > 0);
  assert.equal(minimized.trials[0].events.filter((e) => e.event === 'applied').length, 3);
  const firstHop = (
    await run('baseline', { faults: [{ connection: 'gateway-to-order', type: 'latency', ms: 160 }] })
  ).trials[0];
  assert.ok(firstHop.data.spans.some((s) => s.destination === 'order' && s.ms >= 140));
  await api('', { scenario: 'baseline', target: 'external' }, 400);
  const token = randomUUID();
  const owner = await api('', { scenario: 'compound', count: 8, token });
  assert.equal(owner.token, undefined);
  await wait(350);
  const active = (await api()).connections;
  assert.equal(active.find((l) => l.id === 'gateway-to-order').active.length, 0);
  assert.ok(active.some((l) => l.active.length));
  await api('', { scenario: 'baseline' }, 409);
  await api('/' + owner.id + '/cancel', { token: randomUUID() }, 403);
  await api('/' + owner.id + '/cancel', { token }, 200);
  const cancelled = await poll(owner.id);
  assert.ok(!JSON.stringify(cancelled).includes(token));
  assert.equal(cancelled.status, 'cancelled');
  assert.ok(cancelled.trials[0].cleanup);
  await health();
  assert.equal((await run('baseline')).trials[0].metrics.confirmed, 1);
  console.log('Distributed verification passed');
}
async function benchmark() {
  const rows = [];
  for (let repeat = 1; repeat <= 3; repeat++) {
    for (const scenario of [
      'baseline',
      'slow-payment',
      'inventory',
      'notification',
      'response-loss',
      'concurrent',
      'recovery',
    ]) {
      const job = await run(scenario, { action: 'compare' });
      for (const t of job.trials)
        rows.push({
          repeat,
          scenario,
          id: job.id,
          mode: t.spec.mode,
          ...t.metrics,
          recoveryMs: t.recovery?.durationMs ?? null,
        });
    }
  }
  mkdirSync('release', { recursive: true });
  const path = 'release/checkout-' + Date.now() + '.json';
  writeFileSync(path, JSON.stringify(rows, null, 2));
  console.log(path);
}
const info = await health();
console.log('Healthy', info.engineVersion, info.services.map((s) => s.name).join(', '));
if (process.argv[2] === 'benchmark') await benchmark();
else if (process.argv[2] !== 'health') await check();
