import { it, expect } from 'vitest';
import { request, resolve } from '../src/services/checkout/catalog.js';
import { analyze } from '../src/services/checkout/analysis.js';
const spec = resolve(request.parse({ scenario: 'baseline' }));
it('refuses arbitrary targets, duplicate links and excess work', () => {
  const f = { connection: 'order-to-payment', type: 'reset' };
  for (const bad of [
    { url: 'http://invalid' },
    { count: 9 },
    { concurrency: 4 },
    { faults: [f, f] },
    { faults: [{ ...f, type: 'packet_loss' }] },
    { faults: [{ ...f, connection: 'unknown' }] },
  ]) {
    expect(request.safeParse({ scenario: 'baseline', ...bad }).success).toBe(false);
  }
});
it('does not turn empty samples into a latency estimate', () => {
  const empty = { order: {}, inventory: {}, notification: {}, payment: {}, spans: [] };
  expect(analyze(empty, [], spec, 0).metrics.p95Ms).toBeNull();
});
it('detects duplicate charges, negative inventory and terminal inconsistencies independent of HTTP', () => {
  const item = { id: 'o0', attempts: [], state: 'FAILED' };
  const snapshot = {
    order: { o0: item },
    inventory: { o0: { ...item, reserved: true, attempts: [{ remaining: -1, op: 'reserve' }] } },
    notification: {},
    payment: { o0: { ...item, status: 'CHARGED', charges: 2 } },
    spans: [],
  };
  const requests = [{ id: 'o0', traceId: 'a', requestId: 'b', status: 201, start: 0, ms: 10 }];
  const result = analyze(snapshot, requests, spec, 12);
  expect(result.metrics).toMatchObject({ violations: 4, successes: 1, p95Ms: 10, duplicates: 1 });
  item.state = 'COMPENSATION_PENDING';
  expect(analyze(snapshot, requests, spec, 12).pending).toEqual(['o0']);
});
