import { randomUUID } from 'node:crypto';
import { Config, Candidate, Observation, space, next, coverage, identity, hash, spec } from './space.js';
import { minimizerEngine } from '../services/minimizer.js';
import { experimentRunner } from '../services/experiment-runner.js';
import { run, load } from '../services/checkout/runner.js';
import { topology } from '../services/checkout/network.js';

type Phase = 'baseline' | 'explore' | 'confirm' | 'reduce' | 'replay';
interface Task extends Candidate {
  phase: Phase;
  index?: number;
  target?: string;
}
interface RecordRow extends Task {
  id: string;
  at: number;
  hash: string;
  outcome: string;
  cleanup: boolean;
  elapsed: number;
  fingerprint?: string;
  triggers?: string[];
  metrics?: any;
  violations?: string[];
  score?: number;
}
interface Failure {
  fingerprint: string;
  title: string;
  severity: string;
  reason: string;
  first: number;
  latest: number;
  original: RecordRow;
  occurrences: string[];
  state: string;
  verification: ReturnType<typeof verification>;
  best?: Candidate;
  promotion?: string;
}
export interface Session {
  id: string;
  config: Config;
  regression?: string;
  version: string;
  created: number;
  started?: number;
  ended?: number;
  state: string;
  reason?: string;
  elapsed: number;
  reserved: number;
  cleanup: boolean;
  engine?: string;
  history: Observation[];
  queue: Task[];
  rows: RecordRow[];
  corpus: Record<string, Failure>;
  current?: RecordRow;
}
export function create(config: Config): Session {
  space(config);
  return {
    id: randomUUID(),
    config,
    created: Date.now(),
    version: 'checkout-v1/lcg-v1/sha256-v1',
    state: 'created',
    elapsed: 0,
    reserved: 0,
    cleanup: true,
    history: [],
    queue: config.concurrency.map((concurrency) => ({ phase: 'baseline', concurrency, faults: [] })),
    rows: [],
    corpus: {},
  };
}
export function verification(
  rows: Pick<RecordRow, 'fingerprint' | 'outcome'>[],
  target: string,
  c: Config,
) {
  const same = rows.filter((r) => r.fingerprint === target).length;
  const pass = rows.filter((r) => r.outcome === 'pass').length,
    other = rows.filter((r) => r.fingerprint && r.fingerprint !== target).length;
  const inconclusive = rows.length - same - pass - other;
  const rate = rows.length ? same / rows.length : null;
  const status = !rows.length
    ? 'candidate'
    : inconclusive || rows.length < c.confirmations
      ? 'inconclusive'
      : !same
        ? 'not reproduced'
        : same === rows.length
          ? 'confirmed'
          : 'intermittent';
  return {
    same,
    pass,
    other,
    inconclusive,
    rate,
    status,
    eligible: !!same && !inconclusive && rows.length >= c.confirmations && rate! >= c.requiredRate,
  };
}
export function assess(c: Config, t: any) {
  const m = t.metrics;
  const violations: string[] = t.invariants
    .filter((i: { passed: boolean }) => !i.passed)
    .map((i: { invariantId: string }) => i.invariantId)
    .sort();
  const tests = {
    failed: m.failed / m.requests > c.threshold,
    timeout: m.timeoutRate > c.threshold,
    slow: m.p95Ms > c.slowMs,
    invariant: violations.length > 0,
    duplicate: m.duplicates > 0,
    retained: m.retained > 0,
    pending: m.unresolved > 0,
    retry: m.retryFactor > c.retryFactor,
    notification: m.notificationRate === 0,
    recovery: t.recovery?.sample.status !== 201,
  };
  const triggers = c.predicates.filter((k) => tests[k]).sort();
  const failed = triggers.length > 0 && (c.logic === 'any' || triggers.length === c.predicates.length);
  const symptoms = [
    ...new Set<string>(
      t.data.spans
        .filter((s: any) => s.error && s.source === 'order')
        .map((s: any) => s.destination + ':' + s.error),
    ),
  ].sort();
  const fingerprint = failed
    ? hash({ v: 1, mode: c.mode, triggers, violations, symptoms, statuses: Object.keys(m.statuses).sort() })
    : undefined;
  return { metrics: m, violations, triggers, fingerprint, outcome: failed ? 'failure' : 'pass' };
}
export function summary(s: Session) {
  const r = s.rows,
    failures = Object.values(s.corpus),
    c = s.config;
  const confirmed = failures.filter((f) => f.verification.status === 'confirmed');
  const reductions = r.filter((x) => x.phase === 'reduce');
  const points = r.filter(
    (x) =>
      x.phase === 'explore' &&
      x.faults.length === 1 &&
      x.faults[0]?.type === 'latency' &&
      ['pass', 'failure'].includes(x.outcome),
  );
  const intervals = points.flatMap((a) => {
    const b = points
      .filter(
        (p) =>
          p.concurrency === a.concurrency &&
          p.faults[0]!.connection === a.faults[0]!.connection &&
          p.faults[0]!.ms! > a.faults[0]!.ms!,
      )
      .sort((x, y) => x.faults[0]!.ms! - y.faults[0]!.ms!)[0];
    return b && a.outcome !== b.outcome
      ? [
          {
            connection: a.faults[0]!.connection,
            workers: a.concurrency,
            from: a.faults[0]!.ms,
            to: b.faults[0]!.ms,
            observed: [a.outcome, b.outcome],
          },
        ]
      : [];
  });
  return {
    coverage: coverage(c, s.history),
    intervals,
    executed: r.length,
    remaining: c.budget - r.length - Number(!!s.current),
    generated: r.filter((x) => x.phase === 'explore').length,
    unique: failures.length,
    confirmed: confirmed.length,
    intermittent: failures.filter((f) => f.verification.status === 'intermittent').length,
    duplicates: failures.reduce((n, f) => n + f.occurrences.length - 1, 0),
    reductions: reductions.length,
    minimized: failures.filter((f) => f.best).length,
    firstFailureMs: failures[0]?.first ?? null,
    firstConfirmedMs:
      r.find(
        (x) =>
          x.phase === 'confirm' &&
          confirmed.some(
            (f) =>
              f.fingerprint === x.target &&
              r.filter((y) => y.phase === 'confirm' && y.target === x.target && y.at <= x.at).length ===
                c.confirmations,
          ),
      )?.elapsed ?? null,
    infrastructure: r.filter((x) => x.outcome === 'infrastructure').length,
    cleanupFailures: r.filter((x) => !x.cleanup).length,
    triggered: [...new Set(r.flatMap((x) => x.triggers ?? []))],
    requests: r.reduce((n, x) => n + (x.metrics?.requests ?? 0) + Number(c.recovery && !!x.metrics), 0),
  };
}
function schedule(s: Session, row: RecordRow) {
  const c = s.config,
    key = row.fingerprint;
  if (s.regression && row.phase === 'replay') return;
  if (row.phase === 'baseline') {
    if (key || row.metrics.failed) {
      row.outcome = 'baseline failure';
      s.state = 'failed';
      s.reason = 'Unhealthy control or baseline predicate already met';
    }
    return;
  }
  if (row.phase === 'explore') {
    const score =
      c.failureWeight * Number(!!key) +
      Number(!!key && !s.corpus[key]) +
      Math.min(1, row.metrics.p95Ms / c.slowMs) +
      row.metrics.timeoutRate;
    row.score = score;
    s.history.push({ index: row.index!, score, concurrency: row.concurrency, faults: row.faults });
  }
  if (key) {
    if (!s.corpus[key] && row.phase === 'explore') {
      const critical = row.metrics.duplicates || row.violations?.length;
      const high = row.metrics.unresolved || row.metrics.failed / row.metrics.requests >= c.highRate;
      s.corpus[key] = {
        fingerprint: key,
        title: row.triggers!.join(' + '),
        severity: critical ? 'critical' : high ? 'high' : 'medium',
        reason: critical
          ? 'Transaction invariant violated'
          : high
            ? 'Unresolved or failure rate threshold reached'
            : 'Performance or resilience predicate',
        first: s.elapsed,
        latest: s.elapsed,
        original: row,
        occurrences: [],
        verification: verification([], key, c),
        state: 'open',
      };
      for (let i = 0; i < c.confirmations; i++)
        s.queue.push({ phase: 'confirm', target: key, faults: row.faults, concurrency: row.concurrency });
    }
    const f = s.corpus[key];
    if (f) {
      f.occurrences.push(row.id);
      f.latest = s.elapsed;
    }
  }
  if (!row.target) return;
  const f = s.corpus[row.target]!;
  if (row.phase === 'confirm') {
    f.verification = verification(
      s.rows.filter((x) => x.phase === 'confirm' && x.target === row.target),
      row.target,
      c,
    );
    if (f.verification.eligible && c.minimize) {
      const faults = f.original.faults;
      const subsets = minimizerEngine.connectionSubsets(faults).filter((a) => a.length);
      const smaller = faults.flatMap((p, i) =>
        p.ms && p.ms > 1 ? [faults.map((q, j) => (i === j ? { ...q, ms: Math.floor(p.ms! / 2) } : q))] : [],
      );
      const remaining = c.minimize - s.rows.filter((x) => x.phase === 'reduce').length;
      for (const candidate of [...subsets, ...smaller].slice(0, Math.floor(remaining / 2))) {
        for (let i = 0; i < 2; i++)
          s.queue.push({
            phase: 'reduce',
            target: row.target,
            faults: candidate,
            concurrency: row.concurrency,
          });
      }
    }
  }
  if (
    row.phase === 'reduce' &&
    key === row.target &&
    s.rows.filter(
      (r) => r.phase === 'reduce' && r.target === key && r.hash === row.hash && r.fingerprint === key,
    ).length >= 2
  ) {
    const cost = (a: Candidate) => a.faults.length * 10000 + a.faults.reduce((n, x) => n + (x.ms ?? 0), 0);
    if (cost(row) < cost(f.best ?? f.original))
      f.best = { faults: row.faults, concurrency: row.concurrency };
  }
}
export function reserve(s: Session, task: Task) {
  const c = s.config,
    n = c.count + Number(c.recovery);
  if (s.rows.length >= c.budget || s.reserved + n > c.maxRequests || s.elapsed >= c.seconds * 1000)
    return false;
  s.reserved += n;
  s.current = {
    ...task,
    id: Date.now() + '-' + randomUUID(),
    hash: identity(c, task),
    at: Date.now(),
    outcome: 'running',
    cleanup: false,
    elapsed: s.elapsed,
  };
  return true;
}
export async function execute(s: Session, save: () => void) {
  const c = s.config,
    start = Date.now(),
    prior = s.elapsed;
  const tick = () => {
    s.elapsed = prior + Date.now() - start;
  };
  try {
    while (s.state === 'running') {
      tick();
      let task = s.queue[0];
      if (!task) {
        if (s.regression) {
          s.state = 'completed';
          break;
        }
        if (s.history.length >= space(c).size) {
          s.state = 'completed';
          break;
        }
        if (s.history.length >= c.maxCandidates) {
          s.state = 'exhausted';
          s.reason = 'Candidate budget';
          break;
        }
        const a = next(c, s.history);
        if (!a) throw Error();
        task = { ...a, phase: 'explore' };
      }
      if (
        task.phase === 'explore' &&
        s.rows.some((r) => r.phase === 'explore' && r.hash === identity(c, task))
      )
        throw Error('Duplicate candidate');
      if (!reserve(s, task)) {
        s.state = 'exhausted';
        s.reason = 'Experiment, duration or request limit';
        break;
      }
      s.queue.shift();
      const row = s.current!;
      s.cleanup = false;
      save();
      const limit = AbortSignal.timeout(
        Math.max(1, Math.min(c.trialSeconds * 1000, c.seconds * 1000 - s.elapsed)),
      );
      await experimentRunner.withCheckout(row.id, async (signal) => {
        await run(row.id, spec(c, row), AbortSignal.any([signal, limit]));
      });
      const job = load(row.id + '.json'),
        t = job?.trials[0];
      s.engine = job?.engineVersion;
      const net = await topology();
      s.cleanup =
        (!!t?.cleanup || (!job?.trials.length && job?.status === 'cancelled')) &&
        !load('journal') &&
        net.healthy &&
        net.connections.every((l) => !l.active.length);
      tick();
      row.elapsed = s.elapsed;
      row.cleanup = s.cleanup;
      s.rows.push(row);
      delete s.current;
      if (!s.cleanup || job.status !== 'completed' || limit.aborted) {
        row.outcome =
          String(s.state) === 'cancelling'
            ? 'cancelled'
            : limit.aborted
              ? 'inconclusive'
              : 'infrastructure';
        if (!s.cleanup || row.outcome !== 'cancelled') {
          s.state = s.cleanup && s.elapsed >= c.seconds * 1000 ? 'exhausted' : 'failed';
          s.reason = row.outcome + ' or cleanup unverified';
        }
        if (row.phase === 'confirm') schedule(s, row);
        break;
      }
      Object.assign(row, assess(c, t));
      schedule(s, row);
      save();
    }
  } catch {
    if (s.current) {
      s.current.outcome = 'infrastructure';
      s.rows.push(s.current);
      delete s.current;
    }
    s.state = 'failed';
    s.reason = 'Infrastructure or persistence failure. Check the lab and ownership journal.';
  } finally {
    tick();
    if (s.state === 'pausing') s.state = 'paused';
    if (s.state === 'cancelling') s.state = 'cancelled';
    if (s.state !== 'paused') s.ended = Date.now();
    save();
  }
}
