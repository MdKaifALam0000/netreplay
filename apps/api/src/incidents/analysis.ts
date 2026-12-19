import { Row, stamp } from './evidence.js';
import { links, Fault } from '../services/checkout/catalog.js';
import { calculatePercentile } from '../services/benchmark-metrics.js';
export function timeline(rows: Row[]) {
  const dates = rows.map((r) => stamp(r) + (r.offsetMs ?? 0)),
    start = Math.min(...dates);
  const sorted = rows
    .map((r, i) => ({
      ...r,
      ref: i + 1,
      clock: r.source,
      precisionMs:
        r.unit === 's' ? 1000 : r.unit === 'iso' && !String(r.timestamp).includes('.') ? 1000 : 1,
      clockOffsetKnown: r.offsetMs !== undefined,
      timeMs: dates[i]!,
      atMs: dates[i]! - start,
      missing: r.durationMs === undefined && r.kind === 'span',
    }))
    .sort((a, b) => a.timeMs - b.timeMs);
  return sorted.map((r, i) => {
    const before = sorted.slice(0, i),
      prev = before.at(-1);
    const direct = before.filter(
      (e) =>
        (e.traceId && e.traceId === r.traceId) ||
        (e.spanId && e.spanId === r.parent) ||
        (e.requestId && e.requestId === r.requestId) ||
        (e.transactionId && e.transactionId === r.transactionId),
    );
    const nearby = before.filter(
      (e) =>
        r.connection &&
        e.connection === r.connection &&
        e.op === r.op &&
        r.atMs - e.atMs <= 250 &&
        !(r.traceId && e.traceId && e.traceId !== r.traceId),
    );
    const uncertain =
      !!prev && r.timeMs - prev.timeMs <= (r.uncertaintyMs ?? Infinity) + (prev.uncertaintyMs ?? Infinity);
    return {
      ...r,
      uncertain,
      correlation: direct.length
        ? 'direct'
        : nearby.length > 1 || (nearby.length && uncertain)
          ? 'ambiguous'
          : nearby.length
            ? 'probable'
            : 'unrelated',
      related: (direct.length ? direct : nearby).slice(-8).map((e) => e.ref),
    };
  });
}
type Point = ReturnType<typeof timeline>[number];
const nums = (a: Row[], key: 'durationMs' | 'rttMs' | 'throughputKbps') =>
  a.flatMap((r) => (r[key] === undefined ? [] : [r[key]!])).sort((x, y) => x - y);
const pct = (a: number[], p = 50) => (a.length ? calculatePercentile(a, p) : null);
const failed = (e: Row) => !!e.error || (!!e.status && e.status >= 400) || e.passed === false;
const unique = (a: string[]) => [...new Set(a)].sort();
function metrics(rows: Row[]) {
  const q = rows.filter((r) => r.kind === 'request' && (r.status || r.error)),
    d = nums(
      rows.filter((r) => r.kind === 'request'),
      'durationMs',
    );
  const spans = rows.filter((e) => e.kind === 'span' && (e.status || e.error));
  return {
    samples: q.length,
    median: pct(d),
    p95: pct(d, 95),
    failureRate: q.length ? q.filter(failed).length / q.length : null,
    timeoutRate: spans.length ? spans.filter((e) => e.error === 'TIMEOUT').length / spans.length : null,
    retries:
      spans.length && spans.every((e) => e.attempt !== undefined) && q.length
        ? spans.filter((e) => e.attempt! > 1).length / q.length
        : null,
  };
}
function infer(a: Point[], base: Point[], connection: Fault['connection']) {
  const faults = a.filter((e) => ['TIMEOUT', 'RESET', 'CONNECTION', 'OPEN'].includes(e.error ?? ''));
  const result: {
    type: string;
    connection: string;
    strength: string;
    method: string;
    support: number[];
    contradictions: number[];
    limitations: string;
    alternatives: string[];
    rangeMs?: number[];
    fault?: Fault;
    start: number;
    end: number;
  }[] = [];
  function add(type: string, rows: Point[], method: string, fault?: Fault, rangeMs?: number[]) {
    const start = Math.min(...rows.map((e) => e.atMs));
    result.push({
      type,
      connection,
      start,
      end: Math.max(...rows.map((e) => e.atMs + (e.durationMs ?? 0))),
      support: rows.map((e) => e.ref),
      contradictions: a.filter((e) => !rows.includes(e) && e.status && e.status < 400).map((e) => e.ref),
      strength:
        type === 'reset' && rows.some((e) => e.error === 'RESET')
          ? 'STRONGLY_SUPPORTED'
          : type === 'loss'
            ? 'DIRECTLY_OBSERVED'
            : base.length
              ? 'PLAUSIBLE'
              : 'WEAKLY_SUPPORTED',
      method,
      fault,
      rangeMs,
      limitations:
        (fault ? 'Synthetic approximation' : 'Unsupported checkout capability') +
        (nums(a, 'rttMs').length ? ' • no causal attribution' : ' • independent RTT missing'),
      alternatives: ['server termination', 'queueing', 'database delay', 'CPU or pool exhaustion'],
    });
  }
  const reset = faults.filter((e) => ['RESET', 'CONNECTION'].includes(e.error!));
  if (reset.length)
    add('reset', reset, 'Stream interruption', { connection, type: 'reset', stream: 'upstream' });
  const timeout = faults.filter((e) => e.error === 'TIMEOUT');
  const network = nums(a, 'rttMs'),
    key = network.length && nums(base, 'rttMs').length ? 'rttMs' : 'durationMs';
  const normal = pct(nums(base, key)),
    slow = pct(nums(a, key)),
    delta = normal !== null && slow !== null ? slow - normal : null;
  if (timeout.length || (delta !== null && delta > 25)) {
    const ms = Math.max(timeout.length ? 320 : 1, Math.round(delta ?? 0));
    add(
      'latency',
      timeout.length ? timeout : a.filter((e) => e[key] !== undefined),
      delta === null
        ? 'Deadline probe only'
        : key + ' median difference ' + delta + ' ms. Timeouts may censor durations',
      ms <= 2000 ? { type: 'latency', ms, connection, stream: 'downstream' } : undefined,
      [Math.max(1, Math.floor(ms * 0.7)), Math.ceil(ms * 1.5)],
    );
    if (timeout.length)
      add('timeout', timeout, 'Missing acknowledgement probe', {
        type: 'timeout',
        ms: 700,
        connection,
        stream: 'downstream',
      });
  }
  if (network.length >= 4 && pct(network, 75)! > pct(network, 25)!)
    add(
      'variable RTT',
      a.filter((e) => e.rttMs !== undefined),
      'Observed RTT IQR ' + (pct(network, 75)! - pct(network, 25)!) + ' ms',
    );
  for (const e of a) {
    if (e.lossPct) add('loss', [e], 'Reported loss ' + e.lossPct + '%');
    else if (e.retransmits) add('retransmissions', [e], 'Retransmission does not establish packet loss');
    if (
      e.bytes &&
      e.throughputKbps !== undefined &&
      base.some((b) => b.bytes === e.bytes && b.throughputKbps! > e.throughputKbps!)
    )
      add('bandwidth', [e], 'Lower throughput for same transfer size');
  }
  return result;
}
export function analyze(rows: Row[]) {
  const points = timeline(rows),
    incident = points.filter((r) => r.phase === 'incident'),
    baseline = points.filter((r) => r.phase === 'baseline');
  const mappings = links
    .filter((l) => incident.some((e) => e.connection === l.id))
    .map(({ id, source, destination }) => ({
      id,
      source,
      destination,
      engine: 'toxiproxy',
      target: 'checkout',
      confidence: 'exact catalog pair',
      provenance: 'allowlist',
    }));
  const hypotheses = mappings.flatMap((l) =>
    infer(
      incident.filter((e) => e.connection === l.id),
      baseline.filter((e) => e.connection === l.id),
      l.id,
    ),
  );
  const start = points[0]!.timeMs,
    end = Math.max(...points.map((e) => e.timeMs + (e.durationMs ?? 0)));
  return {
    points,
    start,
    end,
    durationMs: end - start,
    services: unique(points.flatMap((e) => [e.source, ...(e.destination ? [e.destination] : [])])),
    baseline: {
      ...metrics(baseline),
      window: baseline.length ? [baseline[0]!.timeMs, baseline.at(-1)!.timeMs] : null,
      limited: !baseline.some((e) => e.kind === 'request' && !failed(e) && !!e.status),
    },
    mappings,
    hypotheses,
    assessment: hypotheses.length ? 'Hypotheses only' : 'INSUFFICIENT_EVIDENCE',
    symptoms: summary(rows),
  };
}
export function summary(rows: Row[]) {
  const a = timeline(rows).filter((e) => e.phase === 'incident'),
    recovery = metrics(rows.filter((e) => e.phase === 'recovery'));
  const errors = a.filter((e) => e.error),
    bad = a.filter((e) => e.connection && failed(e) && e.error !== 'HTTP');
  const violations = a
    .filter((e) => e.kind === 'invariant' && e.invariant && e.passed === false)
    .map((e) => e.invariant!);
  return {
    ...metrics(a),
    errors: a.some((e) => e.status || e.error) ? errors.map((e) => e.error!) : null,
    dependencies: a.some((e) => e.connection && (e.status || e.error))
      ? unique(bad.map((e) => e.connection!))
      : null,
    invariants: a.some((e) => e.invariant) ? unique(violations) : null,
    fingerprint: unique([
      ...bad.map((e) => [e.connection, e.op ?? 'unknown', e.error ?? e.status].join('/')),
      ...violations,
    ]),
    sequence: a
      .filter((e) => failed(e) || e.attempt! > 1)
      .slice(0, 64)
      .map((e) => ({
        name: [
          e.connection ?? e.source,
          e.op,
          e.error ?? e.invariant ?? e.status,
          e.attempt! > 1 ? 'retry' : '',
        ].join('/'),
        at: e.atMs - a[0]!.atMs,
      })),
    recovery: recovery.failureRate,
  };
}
type Seq = ReturnType<typeof summary>['sequence'];
function align(a: Seq, b: Seq) {
  const d = Array.from({ length: a.length + 1 }, () => new Uint8Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      d[i]![j] = a[i]!.name === b[j]!.name ? 1 + d[i + 1]![j + 1]! : Math.max(d[i + 1]![j]!, d[i]![j + 1]!);
  const matched = [],
    missing: Seq = [],
    extra: Seq = [];
  let i = 0,
    j = 0;
  while (i < a.length || j < b.length) {
    if (a[i] && a[i]!.name === b[j]?.name) {
      matched.push({ name: a[i]!.name, i, j, deltaMs: b[j]!.at - a[i]!.at });
      i++;
      j++;
    } else if (!b[j] || (a[i] && d[i + 1]![j]! >= d[i]![j + 1]!)) missing.push(a[i++]!);
    else extra.push(b[j++]!);
  }
  return {
    matched,
    missing,
    extra,
    reordered: missing.filter((e) => extra.some((x) => x.name === e.name)),
  };
}
export function compare(a: ReturnType<typeof summary>, b: typeof a, weights: Record<string, number> = {}) {
  const sequence = align(a.sequence, b.sequence);
  let total = 0,
    used = 0,
    sum = 0;
  const components = (Object.keys(a) as (keyof typeof a)[])
    .filter((k) => k !== 'samples')
    .map((key) => {
      const recorded = a[key],
        replay = b[key],
        weight = weights[key] ?? 1;
      total += weight;
      let score: number | null = null,
        absolute: number | null = null,
        relative: number | null = null;
      if (typeof recorded === 'number' && typeof replay === 'number') {
        absolute = Math.abs(recorded - replay);
        relative = recorded ? absolute / recorded : null;
        score = 1 - absolute / Math.max(1, recorded, replay);
      } else if (Array.isArray(recorded) && Array.isArray(replay)) {
        if (key === 'sequence' || key === 'fingerprint') {
          if (recorded.length)
            score =
              key === 'sequence'
                ? (2 * sequence.matched.length) / (recorded.length + replay.length)
                : Number(JSON.stringify(recorded) === JSON.stringify(replay));
        } else {
          const pool = [...replay] as unknown[];
          let common = 0;
          for (const x of recorded) {
            const index = pool.indexOf(x);
            if (index >= 0) {
              pool.splice(index, 1);
              common++;
            }
          }
          score = recorded.length + replay.length ? (2 * common) / (recorded.length + replay.length) : 1;
        }
      }
      if (score !== null) {
        used += weight;
        sum += score * weight;
      }
      return { dimension: key, recorded, replay, weight, score, absolute, relative };
    });
  return {
    version: 1,
    components,
    sequence,
    score: used ? sum / used : null,
    coverage: used / total,
    fingerprintMatch:
      components.find((c) => c.dimension === 'fingerprint')!.score === 1 &&
      (!a.invariants || components.find((c) => c.dimension === 'invariants')!.score === 1),
  };
}
