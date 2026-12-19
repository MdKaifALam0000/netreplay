import { calculatePercentile } from '../benchmark-metrics.js';
import type { Spec } from './catalog.js';

interface Attempt {
  remaining?: number;
  op: string;
}
interface Entry {
  id: string;
  state?: string;
  reserved?: boolean;
  released?: boolean;
  firstReserve?: number;
  charges?: number;
  delivered?: boolean;
  status?: string;
  refund?: boolean;
  release?: boolean;
  attempts: Attempt[];
}
interface Span {
  id: string;
  traceId: string;
  destination: string;
  op: string;
  attempt: number;
  error?: string;
  probe?: boolean;
  start: number;
  state: string;
  before: string;
  ms: number;
  delay: number;
}
export interface Snapshot {
  order: Record<string, Entry>;
  inventory: Record<string, Entry>;
  payment: Record<string, Entry>;
  notification: Record<string, Entry>;
  spans: Span[];
}
export interface Sample {
  id: string;
  traceId: string;
  status: number;
  ms: number;
  start: number;
  requestId: string;
}
export function analyze(data: Snapshot, requests: Sample[], spec: Spec, elapsed: number) {
  const { order, inventory, payment, notification, spans } = data;
  const ids = [...new Set(requests.map((s) => s.id))];
  const state = (id: string) => order[id]?.state;
  const confirmed = (id: string) => state(id) === 'CONFIRMED';
  const pending = ids.filter(
    (id) => order[id] && !['FAILED', 'CANCELLED', 'CONFIRMED'].includes(state(id)!),
  );
  const retained = ids.filter((id) => !confirmed(id) && inventory[id]?.reserved);
  const check = (invariantId: string, bad: (id: string) => boolean) => {
    const immediate = ['stock', 'single-charge', 'one-order'].includes(invariantId);
    const affected = ids.filter((id) => (immediate || !pending.includes(id)) && bad(id));
    return {
      invariantId,
      passed: !affected.length,
      affected,
      evidence: affected.map((id) => ({
        id,
        order: order[id],
        payment: payment[id],
        inventory: inventory[id],
      })),
    };
  };
  const paid = (id: string) => payment[id]?.status === 'CHARGED';
  const invariants = [
    check('stock', (id) => !!inventory[id]?.attempts.some((a) => (a.remaining ?? 0) < 0)),
    check('single-charge', (id) => (payment[id]?.charges ?? 0) > 1),
    check('confirmed', (id) => confirmed(id) && (!paid(id) || !inventory[id]?.reserved)),
    check('release', (id) => retained.includes(id)),
    check('unmatched-charge', (id) => paid(id) && !confirmed(id)),
    check(
      'compensation',
      (id) => state(id) === 'CANCELLED' && !(order[id]?.refund && order[id]?.release),
    ),
    check(
      'receipt-isolation',
      (id) =>
        (!!notification[id]?.delivered || spans.some((s) => s.id === id && s.op === 'notify')) &&
        (!confirmed(id) || !paid(id) || !inventory[id]?.reserved),
    ),
    check('one-order', (id) => Object.values(order).filter((row) => row.id === id).length > 1),
  ];
  const times = requests.map((s) => s.ms).sort((a, b) => a - b);
  const attempts = spans.filter(
    (s) => ['charge', 'reserve', 'notify'].includes(s.op) && s.error !== 'OPEN',
  );
  const retry = attempts.filter((s) => s.attempt);
  const failures = spans.filter((s) => s.error).sort((a, b) => a.start + a.ms - b.start - b.ms);
  const successes = requests.filter((s) => s.status === 201).length;
  const statuses: Record<number, number> = {};
  for (const s of requests) statuses[s.status] = (statuses[s.status] ?? 0) + 1;
  const confirmedCount = ids.filter(confirmed).length;
  const metrics = {
    requests: requests.length,
    successes,
    failed: requests.length - successes,
    statuses,
    meanMs: times.length ? times.reduce((a, b) => a + b, 0) / times.length : null,
    medianMs: calculatePercentile(times, 50),
    p95Ms: calculatePercentile(times, 95),
    p99Ms: calculatePercentile(times, 99),
    throughput: elapsed ? (requests.length * 1000) / elapsed : null,
    timeouts: failures.filter((s) => s.error === 'TIMEOUT').length,
    timeoutRate: requests.length
      ? requests.filter((r) => failures.some((f) => f.traceId === r.traceId && f.error === 'TIMEOUT'))
          .length / requests.length
      : null,
    connections: failures.filter((s) => s.error === 'CONNECTION').length,
    created: Object.keys(order).length,
    confirmed: confirmedCount,
    orderSuccess: ids.length ? confirmedCount / ids.length : null,
    failedOrders: ids.filter((id) => state(id) === 'FAILED').length,
    cancelled: ids.filter((id) => state(id) === 'CANCELLED').length,
    unresolved: pending.length,
    absent: ids.filter((id) => !order[id]).length,
    paymentAttempts: Object.values(payment)
      .flatMap((p) => p.attempts)
      .filter((a) => a.op === 'charge').length,
    charges: Object.values(payment).reduce((n, p) => n + (p.charges ?? 0), 0),
    duplicates: Object.values(payment).reduce((n, p) => n + Math.max(0, (p.charges ?? 0) - 1), 0),
    reservations: ids.filter((id) => inventory[id]?.firstReserve).length,
    releases: ids.filter((id) => inventory[id]?.released).length,
    retained: retained.length,
    failedCompensations: pending.filter((id) => state(id) === 'COMPENSATION_PENDING').length,
    violations: invariants.filter((i) => !i.passed).length,
    initialAttempts: attempts.length - retry.length,
    retryFactor:
      attempts.length > retry.length ? attempts.length / (attempts.length - retry.length) : null,
    downstream: attempts.length,
    retries: retry.length,
    retryDelayMs: retry.reduce((n, s) => n + s.delay, 0),
    successfulRetries: retry.filter((s) => !s.error).length,
    failedRetries: retry.filter((s) => s.error).length,
    amplification: ids.length ? attempts.length / ids.length : null,
    rejections: failures.filter((s) => s.error === 'OPEN').length,
    probes: spans.filter((s) => s.probe).length,
    notificationRate: confirmedCount
      ? ids.filter((id) => confirmed(id) && notification[id]?.delivered).length / confirmedCount
      : null,
  };
  const matched = {
    failed: 1 - (metrics.orderSuccess ?? 1) > spec.threshold,
    invariant: metrics.violations > 0,
    duplicate: metrics.duplicates > 0,
    retained: metrics.retained > 0,
    slow: (metrics.p95Ms ?? 0) > spec.threshold,
    amplification: (metrics.amplification ?? 0) > spec.threshold,
    notification: metrics.notificationRate === 0,
  }[spec.predicate];
  const findings = spec.faults.map((f) => {
    const direct = failures.filter((s) => f.connection.endsWith('-to-' + s.destination));
    const traces = [...new Set(direct.map((s) => s.traceId))];
    return {
      injected: f,
      first: direct[0] ?? null,
      traces,
      affected: [...new Set(direct.map((s) => s.id))],
      services: [
        ...new Set(failures.filter((s) => traces.includes(s.traceId)).map((s) => s.destination)),
      ],
      failedCheckouts: requests.filter((r) => traces.includes(r.traceId) && r.status !== 201).length,
      inference: direct.length
        ? 'Link failure observed on checkout path. Causality remains unverified.'
        : 'No direct error observed',
      alternatives: ['Local scheduling delay', 'Application rejection', 'Concurrent dependency failure'],
    };
  });
  return {
    metrics,
    invariants,
    matched,
    pending,
    findings,
    transitions: spans.filter((s) => s.probe || s.before !== s.state),
  };
}
