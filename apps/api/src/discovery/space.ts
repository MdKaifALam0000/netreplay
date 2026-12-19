import { createHash, randomInt } from 'node:crypto';
import { z } from 'zod';
import { dependency, Fault, request, resolve } from '../services/checkout/catalog.js';

const int = (max: number, min = 1) => z.number().int().min(min).max(max);
const ms = int(2000);
const list = <T extends z.ZodTypeAny>(v: T, n: number) =>
  z
    .array(v)
    .min(1)
    .max(n)
    .refine((a) => new Set(a).size === a.length);
const predicates = z.enum([
  'failed',
  'timeout',
  'slow',
  'invariant',
  'duplicate',
  'retained',
  'pending',
  'retry',
  'notification',
  'recovery',
]);
export const strategies = ['exhaustive', 'random', 'boundary', 'pairwise', 'adaptive'] as const;
export const config = z
  .object({
    name: z
      .string()
      .regex(/^[a-zA-Z0-9 _-]{1,48}$/)
      .default('Checkout discovery'),
    strategy: z.enum(strategies).default('boundary'),
    seed: int(2147483647, 0).default(() => randomInt(2147483647)),
    connections: list(dependency, 4).default(['order-to-payment']),
    types: list(z.enum(['latency', 'timeout', 'reset']), 3).default(['latency']),
    values: z
      .union([
        list(ms, 20),
        z
          .object({ min: ms, max: ms, step: ms })
          .strict()
          .refine((r) => r.max >= r.min && (r.max - r.min) / r.step < 20),
      ])
      .default([100, 220, 260, 320, 500]),
    concurrency: list(int(3), 3).default([1]),
    count: int(4).default(1),
    mode: z.enum(['basic', 'resilient']).default('basic'),
    recovery: z.boolean().default(false),
    predicates: list(predicates, 9).default(['failed', 'invariant']),
    logic: z.enum(['any', 'all']).default('any'),
    threshold: z.number().min(0).max(10000).default(0),
    slowMs: int(5000).default(500),
    retryFactor: z.number().min(1).max(3).default(1),
    maxFaults: int(2).default(1),
    budget: int(60).default(12),
    maxRequests: int(240).default(60),
    seconds: int(600, 5).default(120),
    trialSeconds: int(30, 5).default(15),
    maxCandidates: int(60).default(30),
    confirmations: int(4, 0).default(2),
    requiredRate: z.number().min(0.5).max(1).default(1),
    minimize: int(12, 0).default(4),
    exhaustiveLimit: int(256).default(128),
    failureWeight: int(10).default(4),
    highRate: z.number().min(0).max(1).default(0.5),
  })
  .strict()
  .refine(
    (c) => c.concurrency.every((n) => n <= c.count) && (!c.predicates.includes('recovery') || c.recovery),
    'Check concurrency and recovery predicate',
  );
export type Config = z.infer<typeof config>;
export type Candidate = { faults: Fault[]; concurrency: number };
export const presets = {
  timeout: { strategy: 'boundary', values: [120, 240, 259, 260, 261, 300, 500] },
  compound: {
    connections: ['order-to-payment', 'order-to-inventory'],
    types: ['latency', 'reset'],
    maxFaults: 2,
    strategy: 'pairwise',
  },
  transaction: {
    connections: ['order-to-payment', 'order-to-inventory'],
    types: ['timeout', 'reset'],
    values: [600],
    predicates: ['invariant'],
  },
  retry: {
    mode: 'resilient',
    count: 2,
    concurrency: [1, 2],
    types: ['timeout', 'reset'],
    values: [600],
    predicates: ['retry'],
  },
  recovery: { recovery: true, mode: 'resilient', count: 4, types: ['reset'], predicates: ['recovery'] },
  ci: { strategy: 'exhaustive', types: ['timeout'], values: [700], budget: 5, seed: 19 },
};
export function hash(value: unknown) {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest('hex');
}
export function spec(c: Config, a: Candidate) {
  return resolve(
    request.parse({
      scenario: c.recovery ? 'recovery' : 'baseline',
      mode: c.mode,
      count: c.count,
      concurrency: a.concurrency,
      faults: [...a.faults].sort((x, y) => x.connection.localeCompare(y.connection)),
    }),
  );
}
export const identity = (c: Config, a: Candidate) =>
  hash({ schema: 1, engine: 'toxiproxy', spec: spec(c, a) });
export function space(c: Config) {
  const r = c.values;
  const values = Array.isArray(r)
    ? [...r]
    : Array.from({ length: Math.floor((r.max - r.min) / r.step) + 1 }, (_, i) => r.min + i * r.step);
  values.sort((a, b) => a - b);
  const options = c.types.flatMap((type): Omit<Fault, 'connection'>[] =>
    type === 'reset'
      ? [{ type, stream: 'upstream' }]
      : values.map((ms) => ({ type, stream: 'downstream', ms })),
  );
  const links = c.connections,
    n = options.length,
    w = c.concurrency.length;
  const pairs = links.flatMap((x, i) => links.slice(i + 1).map((y) => [x, y] as const));
  const size = w * (links.length * n + (c.maxFaults === 2 ? pairs.length * n * n : 0));
  if (size > 4096 || (c.strategy === 'exhaustive' && size > c.exhaustiveLimit))
    throw new RangeError('Space too large. Reduce dimensions or use bounded random exploration.');
  function at(index: number): Candidate {
    const concurrency = c.concurrency[index % w]!;
    const row = Math.floor(index / w),
      second = row - links.length * n;
    const f = (connection: Config['connections'][number], i: number) => ({
      connection,
      ...options[i % n]!,
    });
    if (second < 0) return { concurrency, faults: [f(links[Math.floor(row / n)]!, row)] };
    const [a, b] = pairs[Math.floor(second / (n * n))]!;
    return { concurrency, faults: [f(a, Math.floor(second / n)), f(b, second)] };
  }
  return { size, values, at };
}
export function features(a: Candidate) {
  const labels = [
    'workers=' + a.concurrency,
    ...a.faults.map((f) => f.connection + '=' + f.type + (f.ms ?? '')),
  ].sort();
  return labels.flatMap((x, i) => labels.slice(i + 1).map((y) => x + '|' + y));
}
export interface Observation extends Candidate {
  index: number;
  score: number;
}
function random(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(1664525, x) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}
export function next(c: Config, history: Observation[]) {
  const { size, at, values } = space(c);
  const used = new Set(history.map((h) => h.index)),
    covered = new Set(history.flatMap(features));
  const rng = random(c.seed + history.length * 7919);
  const parent = history.filter((h) => Number.isFinite(h.score)).sort((a, b) => b.score - a.score)[0];
  const scorers: Record<Config['strategy'], (a: Candidate, i: number) => number> = {
    exhaustive: (_, i) => -i,
    random: () => rng(),
    boundary: (a) =>
      Math.max(
        ...a.faults.map((f) =>
          f.ms === undefined
            ? 0
            : f.ms === values[0] || f.ms === values.at(-1)
              ? 2
              : 1 / (1 + Math.abs(f.ms - 260)),
        ),
      ),
    pairwise: (a) => features(a).filter((p) => !covered.has(p)).length,
    adaptive: (a) => {
      const novelty = features(a).filter((p) => !covered.has(p)).length;
      if (!parent || history.length % 3 === 0) return rng() + novelty;
      const changes = parent.faults.filter(
        (p) => !a.faults.some((f) => f.connection === p.connection && f.type === p.type && f.ms === p.ms),
      ).length;
      const nearby = a.faults.some((f) =>
        parent.faults.some(
          (p) =>
            p.connection === f.connection &&
            p.type === f.type &&
            Math.abs(values.indexOf(f.ms!) - values.indexOf(p.ms!)) === 1,
        ),
      );
      return novelty + rng() * 0.1 + (changes <= 1 ? 1 : 0) + (nearby ? 2 : 0);
    },
  };
  let best = -Infinity,
    index = -1;
  for (let i = 0; i < size; i++)
    if (!used.has(i)) {
      const score = scorers[c.strategy](at(i), i);
      if (score > best) {
        index = i;
        best = score;
      }
      if (c.strategy === 'exhaustive') break;
    }
  return index < 0 ? null : { ...at(index), index };
}
export function coverage(c: Config, history: Observation[]) {
  const { size, at } = space(c),
    all = new Set<string>(),
    seen = new Set(history.flatMap(features));
  for (let i = 0; i < size; i++) for (const p of features(at(i))) all.add(p);
  const faults = history.flatMap((h) => h.faults);
  return {
    size,
    completed: history.length,
    fraction: history.length / size,
    pairs: seen.size,
    totalPairs: all.size,
    missingPairs: [...all].filter((p) => !seen.has(p)).slice(0, 100),
    connections: [...new Set(faults.map((f) => f.connection))],
    types: [...new Set(faults.map((f) => f.type))],
    values: [...new Set(faults.map((f) => f.ms).filter(Boolean))],
    workers: [...new Set(history.map((h) => h.concurrency))],
  };
}
