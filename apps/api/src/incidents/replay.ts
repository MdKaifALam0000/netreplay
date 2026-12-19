import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { dependency, Fault, request, resolve } from '../services/checkout/catalog.js';
import { run, load } from '../services/checkout/runner.js';
import { Window } from '../services/checkout/schedule.js';
import { minimizerEngine } from '../services/minimizer.js';
import { config, hash, space } from '../discovery/space.js';
import { normalize, observe, Row } from './evidence.js';
import { analyze, compare, summary } from './analysis.js';

const int = (max: number, min = 1) => z.number().int().min(min).max(max);
export const settings = z
  .object({
    approved: z.array(dependency).min(1).max(4),
    candidate: int(12, 0).default(0),
    scale: z.number().min(0.001).max(4).default(1),
    mode: z.enum(['basic', 'resilient']).default('basic'),
    count: int(4).optional(),
    concurrency: int(3).default(1),
    static: z.boolean().default(false),
    maxTrials: int(12).default(8),
    seconds: int(85, 5).default(65),
    maxRequests: int(72).default(48),
    threshold: z.number().min(0.5).max(1).default(0.72),
    coverage: z.number().min(0.4).max(1).default(0.55),
    objective: z.enum(['failure', 'fidelity']).default('fidelity'),
    weights: z
      .record(
        z.enum([
          'median',
          'p95',
          'failureRate',
          'timeoutRate',
          'errors',
          'dependencies',
          'sequence',
          'fingerprint',
          'invariants',
          'retries',
          'recovery',
        ]),
        z.number().min(0.1).max(5),
      )
      .default({}),
  })
  .strict();
type Options = z.infer<typeof settings>;
type Analysis = ReturnType<typeof analyze>;
export type Plan = {
  version: 1;
  engine: 'toxiproxy';
  faults: Fault[];
  windows: Window[];
  count: number;
  mode: Options['mode'];
  concurrency: number;
  scale: number;
  static: boolean;
  support: number[];
};
export function generate(a: Analysis, o: Options) {
  const h = a.hypotheses
    .filter((x) => x.fault && o.approved.includes(x.fault.connection))
    .sort((x, y) => x.start - y.start);
  const group = h.filter((x, i) => h.findIndex((y) => y.connection === x.connection) === i);
  const origin = a.points.find((e) => e.phase === 'incident')?.atMs ?? 0;
  return [...(group.length > 1 ? [group] : []), ...h.map((x) => [x])]
    .map((set): Plan => {
      const windows = set.map((x) => {
        const at = Math.round((x.start - origin) * o.scale);
        return {
          connection: x.connection,
          at,
          until: Math.max(at + 450, Math.round((x.end - origin) * o.scale) + 200),
        };
      });
      const faults = set.map((x) => x.fault!);
      request.parse({ scenario: 'baseline', faults });
      return {
        version: 1,
        engine: 'toxiproxy',
        faults,
        windows,
        count: o.count ?? Math.min(4, a.symptoms.samples || 1),
        mode: o.mode,
        concurrency: o.concurrency,
        scale: o.scale,
        static: o.static,
        support: set.flatMap((x) => x.support),
      };
    })
    .filter((p) => p.static || p.windows.every((w) => w.until <= 8000 && w.until > p.windows.at(-1)!.at));
}
export function variants(p: Plan, minimize: boolean) {
  const plans: Plan[] = [];
  if (minimize) {
    for (const faults of minimizerEngine.connectionSubsets(p.faults))
      if (faults.length)
        plans.push({
          ...p,
          faults,
          windows: p.windows.filter((w) => faults.some((f) => f.connection === w.connection)),
        });
    if (p.count > 1) plans.push({ ...p, count: 1, concurrency: 1 });
    if (!p.static)
      plans.push({
        ...p,
        windows: p.windows.map((w) => ({ ...w, until: Math.max(p.windows.at(-1)!.at + 1, w.until - 100) })),
      });
  }
  for (const f of p.faults) {
    if (!f.ms) continue;
    const values = [
      ...new Set([0.85, 0.6, 1.25].map((k) => Math.min(2000, Math.max(1, Math.round(f.ms! * k))))),
    ];
    const grid = space(config.parse({ connections: [f.connection], types: [f.type], values }));
    for (let i = 0; i < grid.size; i++) {
      const alt = grid.at(i).faults[0]!;
      if (!minimize || alt.ms! < f.ms)
        plans.push({ ...p, faults: p.faults.map((x) => (x === f ? alt : x)) });
    }
  }
  const seen = new Set([hash(p)]);
  return plans.filter((x) => !seen.has(hash(x)) && seen.add(hash(x)));
}
export type Trial = {
  purpose: string;
  plan: Plan;
  ids: string[];
  result: string;
  comparison?: ReturnType<typeof compare>;
  cleanup: boolean;
  timing?: unknown;
  durationMs: number;
  reserved: number;
};
export interface Study {
  options: Options;
  trials: Trial[];
  began: number;
  reserved: number;
  best?: number;
  confirmed?: number;
  minimum?: number;
  stop?: string;
  durationMs?: number;
  outcome?: string;
}
export function classify(results: string[]) {
  const n = results.filter((r) => r === 'match').length;
  if (results.includes('infrastructure') || !results.length) return 'INCONCLUSIVE';
  if (n >= 2 && n === results.length) return 'REPRODUCED';
  if (n) return results.length === 1 ? 'PARTIALLY_REPRODUCED' : 'INTERMITTENTLY_REPRODUCED';
  return results.includes('partial')
    ? 'PARTIALLY_REPRODUCED'
    : results.includes('inconclusive')
      ? 'INCONCLUSIVE'
      : 'NOT_REPRODUCED';
}
export const cost = (p: Plan) =>
  [
    p.faults.length,
    p.count,
    p.windows.reduce((s, w) => s + w.until - w.at, 0),
    p.faults.reduce((s, f) => s + (f.ms ?? 0), 0),
  ].reduce((s, v) => s * 100000 + v, 0);
export async function execute(
  study: Study,
  action: string,
  initial: Plan,
  target: Analysis['symptoms'],
  parent: AbortSignal,
  save: () => void,
) {
  const o = study.options,
    start = performance.now(),
    signal = AbortSignal.any([parent, AbortSignal.timeout(o.seconds * 1000)]);
  async function test(plan: Plan, purpose: string) {
    signal.throwIfAborted();
    const reserved = plan.count + 2;
    if (study.trials.length >= o.maxTrials || study.reserved + reserved > o.maxRequests) {
      study.stop = 'budget';
      return;
    }
    study.reserved += reserved;
    const trial: Trial = {
      purpose,
      plan,
      ids: [],
      reserved,
      result: 'infrastructure',
      cleanup: false,
      durationMs: 0,
    };
    const index = study.trials.push(trial) - 1,
      begin = performance.now();
    const rows: Row[] = [];
    try {
      for (const phase of ['baseline', 'incident', 'recovery'] as const) {
        signal.throwIfAborted();
        const active = phase === 'incident',
          id = Date.now() + '-' + randomUUID();
        const spec = resolve(
          request.parse({
            scenario: 'baseline',
            count: active ? plan.count : 1,
            concurrency: active ? plan.concurrency : 1,
            mode: plan.mode,
            faults: active ? plan.faults : [],
          }),
        );
        trial.ids.push(id);
        trial.cleanup = false;
        save();
        await run(id, spec, signal, active && !plan.static ? plan.windows : undefined);
        const job = load(id + '.json'),
          t = job.trials[0];
        trial.cleanup = !!t?.cleanup && !load('journal');
        if (active) trial.timing = t?.timing ?? t?.events;
        if (job.status !== 'completed' || !trial.cleanup || (!active && t.requests[0].status !== 201))
          throw Error('Unsafe phase');
        if (!active && t.invariants.some((i: { passed: boolean }) => !i.passed))
          throw Error('Unhealthy control');
        signal.throwIfAborted();
        rows.push(...observe(t, phase));
      }
      const observed = summary(normalize('json', JSON.stringify(rows)).events);
      const c = (trial.comparison = compare(target, observed, o.weights));
      trial.result =
        c.coverage < o.coverage ||
        !target.fingerprint.length ||
        target.failureRate === null ||
        observed.failureRate === null
          ? 'inconclusive'
          : c.fingerprintMatch &&
              observed.failureRate !== null &&
              target.failureRate !== null &&
              Math.abs(target.failureRate - observed.failureRate) <= 0.2 &&
              c.sequence.missing.length === 0
            ? c.score! >= o.threshold
              ? 'match'
              : 'partial'
            : observed.fingerprint.length
              ? 'different'
              : 'passing';
      if (
        c.score !== null &&
        (study.best === undefined || c.score > study.trials[study.best]!.comparison!.score!)
      )
        study.best = index;
      return index;
    } finally {
      trial.durationMs = Math.round(performance.now() - begin);
      save();
    }
  }
  try {
    const first = await test(initial, 'initial');
    if (first === undefined) return;
    let pick = first;
    if (action === 'calibrate' || action === 'study') {
      for (const alt of variants(initial, false)) {
        if (study.trials.length >= Math.min(4, o.maxTrials - 1)) break;
        const i = await test(alt, 'calibration');
        if (i === undefined) break;
        const t = study.trials[i]!,
          b = study.trials[pick]!;
        if (t.result === 'match' && (b.result !== 'match' || t.comparison!.score! > b.comparison!.score!))
          pick = i;
      }
    }
    const winner = study.trials[pick]!;
    const repeat = await test(winner.plan, 'confirmation');
    study.outcome = classify([
      winner.result,
      ...(repeat === undefined ? [] : [study.trials[repeat]!.result]),
    ]);
    if (study.outcome !== 'REPRODUCED') return;
    study.confirmed = pick;
    if (action === 'minimize' || action === 'study') {
      const preserves = (i: number) =>
        study.trials[i]!.result === 'match' ||
        (o.objective === 'failure' && study.trials[i]!.result === 'partial');
      for (const alt of variants(winner.plan, true).sort((a, b) => cost(a) - cost(b))) {
        const i = await test(alt, 'minimization');
        if (i === undefined) break;
        if (!preserves(i)) continue;
        const j = await test(alt, 'minimum confirmation');
        if (j === undefined) break;
        if (preserves(j)) {
          study.minimum = i;
          break;
        }
      }
    }
  } catch {
    study.stop = parent.aborted ? 'cancelled' : signal.aborted ? 'deadline' : 'infrastructure';
    study.outcome = 'INCONCLUSIVE';
  } finally {
    study.durationMs = Math.round(performance.now() - start);
    study.outcome ??= 'INCONCLUSIVE';
    save();
  }
}
