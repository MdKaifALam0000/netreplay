import { it, expect } from 'vitest';
import {
  config,
  identity,
  space,
  next,
  coverage,
  strategies,
  Observation,
} from '../src/discovery/space.js';
import { assess, create, reserve, verification } from '../src/discovery/session.js';
const c = config.parse({
  connections: ['order-to-payment', 'order-to-inventory'],
  maxFaults: 2,
  values: { min: 100, max: 300, step: 100 },
  seed: 19,
});
it('excludes invalid and excessive spaces', () => {
  for (const bad of [
    { target: 'external' },
    { connections: ['host'] },
    { values: [0] },
    { types: ['packet_loss'] },
    { values: [10, 10] },
    { predicates: ['eval'] },
    { concurrency: [4] },
    { budget: 61 },
    { values: { min: 5, max: 4, step: 1 } },
  ])
    expect(config.safeParse(bad).success).toBe(false);
  expect(() => space({ ...c, strategy: 'exhaustive', exhaustiveLimit: 10 })).toThrow();
});
it('counts only active legal combinations and normalizes independent links', () => {
  const s = space(c);
  expect(s.size).toBe(15);
  const a = s.at(6);
  expect(identity(c, a)).toBe(identity(c, { ...a, faults: [...a.faults].reverse() }));
  expect(identity(c, a)).not.toBe(identity(c, s.at(7)));
});
for (const strategy of strategies)
  it(strategy + ' deterministically terminates without duplicates', () => {
    const cfg = { ...c, strategy };
    function generate() {
      const h: Observation[] = [];
      for (let i = 0; i < 17; i++) {
        const a = next(cfg, h);
        if (!a) break;
        h.push({ ...a, score: i % 3 });
      }
      expect(h.length).toBe(15);
      expect(new Set(h.map((a) => identity(cfg, a))).size).toBe(15);
      expect(coverage(cfg, h).missingPairs).toEqual([]);
      return h;
    }
    expect(generate()).toEqual(generate());
  });
it('adaptive feedback changes the selected neighbor', () => {
  const cfg = { ...c, strategy: 'adaptive' as const, maxFaults: 1 };
  const h = [
    { ...space(cfg).at(0), index: 0, score: 2 },
    { ...space(cfg).at(3), index: 3, score: 1 },
  ];
  const a = next(cfg, h);
  h[0]!.score = 0;
  expect(next(cfg, h)).not.toEqual(a);
});
it('charges controls and confirmation against the same budget', () => {
  const s = create({ ...c, maxRequests: 1 });
  expect(reserve(s, s.queue[0]!)).toBe(true);
  expect(reserve(s, { ...s.queue[0]!, phase: 'confirm' })).toBe(false);
});
it('separates confirmation outcomes', () => {
  const f = { outcome: 'failure', fingerprint: 'a' },
    p = { outcome: 'pass' };
  for (const [r, status] of [
    [[f, p], 'intermittent'],
    [[f, f], 'confirmed'],
    [[p, p], 'not reproduced'],
    [[f, { outcome: 'infrastructure' }], 'inconclusive'],
  ] as const)
    expect(verification([...r], 'a', c).status).toBe(status);
});
it('fingerprints ignore request ids and preserve invariant identity', () => {
  const evaluate = (id: string, name: string) =>
    assess(c, {
      metrics: { failed: 1, requests: 1, statuses: { 502: 1 } },
      invariants: [{ passed: false, invariantId: name }],
      data: { spans: [{ id, source: 'order', destination: 'payment', error: 'TIMEOUT' }] },
    }).fingerprint;
  expect(evaluate('1', 'stock')).toBe(evaluate('2', 'stock'));
  expect(evaluate('1', 'charge')).not.toBe(evaluate('1', 'stock'));
});
