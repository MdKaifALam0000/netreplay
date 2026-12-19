import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { normalize, bundle, stamp } from '../src/incidents/evidence.js';
import { analyze, compare, timeline } from '../src/incidents/analysis.js';
import { settings, generate, variants, classify, execute, Study } from '../src/incidents/replay.js';
import { Schedule } from '../src/services/checkout/schedule.js';
const fixture = (name: string) =>
  analyze(
    normalize(
      'native',
      readFileSync(
        new URL('../../../fixtures/incidents/synthetic-' + name + '.json', import.meta.url),
        'utf8',
      ),
    ).events,
  );
const o = settings.parse({ approved: ['order-to-payment', 'order-to-inventory'] });
const row = { timestamp: 12, unit: 'ms', source: 'order', traceId: 'PRIVATE', requestId: 'PRIVATE' };
const json = (...rows: any[]) => normalize('json', JSON.stringify(rows));
it('discards nested payloads and credentials and scopes identifiers', () => {
  const x = {
    ...row,
    authorization: 'PRIVATE',
    cookie: 'PRIVATE',
    apiKey: 'PRIVATE',
    url: '/?secret=PRIVATE',
    body: { phone: 'PRIVATE' },
    op: 'PRIVATE',
    transactionId: 'PRIVATE',
  };
  const a = json(x, { ...row, timestamp: 13 });
  expect(JSON.stringify(a)).not.toContain('PRIVATE');
  expect(a.events[0]!.traceId).toBe(a.events[1]!.traceId);
  expect(a.events[0]!.traceId).not.toBe(json(x).events[0]!.traceId);
  expect(normalize('json', JSON.stringify([x]), []).events[0]!.traceId).toBeUndefined();
});
it('validates version, checksum and strict bundle members', () => {
  const a = json(row),
    b = bundle(randomUUID(), a.meta, a.events);
  expect(normalize('bundle', JSON.stringify(b)).events).toHaveLength(1);
  for (const tampered of [
    { ...b, content: b.content.replace('12', '13') },
    { ...b, '../file': 1 },
    { ...b, manifest: { ...b.manifest, schema: 2 } },
  ])
    expect(() => normalize('bundle', JSON.stringify(tampered))).toThrow();
});
it.each([
  'PK\\x03',
  '[{}]',
  '[]',
  '[{"timestamp":42}]',
  ' '.repeat(196609),
  JSON.stringify(Array(257).fill(row)),
])('rejects malformed or unbounded evidence', (raw) => expect(() => normalize('json', raw)).toThrow());
it('rejects unknown connections, conflicting mapping, mixed clocks and invalid native versions', () => {
  expect(() => json({ ...row, connection: 'http://localhost' })).toThrow();
  expect(() => json({ ...row, connection: 'gateway-to-order' })).toThrow();
  expect(() => json(row, { ...row, unit: 'relativeMs' })).toThrow();
  expect(() => normalize('native', '{"schema":2,"events":[]}')).toThrow();
});
it('orders JSON Lines with duplicates, estimates, ambiguity and direct links', () => {
  const d = normalize(
    'jsonl',
    [row, row, { ...row, timestamp: 1, offsetMs: 1 }].map((x) => JSON.stringify(x)).join('\n'),
  );
  expect(d.duplicates).toBe(1);
  expect(timeline(d.events)[1]).toMatchObject({ atMs: 10, correlation: 'direct', uncertain: true });
  expect(stamp(json({ timestamp: '1970-01-01T00:00:01Z' }).events[0]!)).toBe(1000);
  expect(stamp(json({ ...row, unit: 's' }).events[0]!)).toBe(12000);
});
it('reads supported OTLP timestamps without floating point subtraction', () => {
  const span = {
    startTimeUnixNano: '1711111111111000000',
    endTimeUnixNano: '1711111111112500000',
    name: 'charge',
  };
  const d = normalize('otlp', JSON.stringify({ resourceSpans: [{ scopeSpans: [{ spans: [span] }] }] }));
  expect(d.events[0]!.durationMs).toBe(1.5);
});
it('describes loss and variable RTT without translating them into resets', () => {
  const a = analyze(
    normalize(
      'csv',
      'timestamp,unit,connection,rttMs,lossPct\n' +
        [1, 2, 3, 4].map((n) => n + ',ms,order-to-payment,' + n + ',1').join('\n'),
    ).events,
  );
  expect(a.hypotheses.some((h) => h.type === 'variable RTT')).toBe(true);
  expect(generate(a, o)).toEqual([]);
});
it('keeps application observations separate from hypotheses', () => {
  expect(fixture('ambiguous').assessment).toBe('INSUFFICIENT_EVIDENCE');
  expect(fixture('temporary-latency').hypotheses[0]).toMatchObject({
    type: 'latency',
    strength: 'PLAUSIBLE',
  });
  expect(fixture('reset').hypotheses[0]!.alternatives.length).toBeGreaterThan(1);
  expect(fixture('transaction').symptoms.invariants).toContain('unmatched-charge');
  expect(fixture('recovery').symptoms.recovery).toBe(0.5);
});
it('generates distinct supported bounded plans, subsets and nearby candidates', () => {
  const p = generate(fixture('compound'), o)[0]!;
  expect(p.faults.length).toBe(2);
  expect(variants(p, true).some((t) => t.faults.length === 1)).toBe(true);
  const v = variants(p, false);
  expect(new Set(v.map((x) => JSON.stringify(x))).size).toEqual(v.length);
  expect(() => settings.parse({ ...o, maxTrials: 13 })).toThrow();
});
it('measures drift and rejects unordered, conflicting or cancelled changes', async () => {
  const c = new AbortController(),
    w = { connection: 'order-to-payment', at: 2, until: 10 };
  let time = 100;
  const s = new Schedule([w], c.signal, () => time);
  time += 5;
  await s.due(2);
  s.mark('apply', w.connection, 2);
  expect(s.log[0]!.drift).toBe(3);
  expect(() => new Schedule([w, w], c.signal)).toThrow();
  expect(() => new Schedule([w, { ...w, connection: 'other', at: 1 }], c.signal)).toThrow();
  c.abort();
  await expect(s.due(10)).rejects.toThrow();
});
it('distinguishes missing evidence, different fingerprints and reordered failures', () => {
  const a = fixture('transaction').symptoms,
    b = fixture('reset').symptoms;
  expect(compare(a, a).score).toBe(1);
  expect(compare(a, b).fingerprintMatch).toBe(false);
  expect(
    compare(a, { ...a, sequence: [...a.sequence].reverse() }).sequence.reordered.length,
  ).toBeGreaterThan(0);
  expect(compare(a, { ...a, p95: null }).coverage).toBeLessThan(1);
  expect(classify(['match'])).not.toBe('REPRODUCED');
  expect(classify(['match', 'match'])).toBe('REPRODUCED');
  expect(classify(['match', 'different'])).toBe('INTERMITTENTLY_REPRODUCED');
});
it('does not dispatch work after cancellation or insufficient budget', async () => {
  const a = fixture('transaction');
  for (const aborted of [true, false]) {
    const s: Study = { options: { ...o, maxRequests: 1 }, began: Date.now(), reserved: 0, trials: [] };
    await execute(
      s,
      'study',
      generate(a, o)[0]!,
      a.symptoms,
      aborted ? AbortSignal.abort() : new AbortController().signal,
      () => {},
    );
    expect(s.stop).toBe(aborted ? 'cancelled' : 'budget');
    expect(s.reserved).toBe(0);
  }
});
