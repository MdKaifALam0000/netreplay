import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync } from 'node:fs';
import { Spec, links } from './catalog.js';
import { analyze, Sample, Snapshot } from './analysis.js';
import { gateway, Link, normalized, topology } from './network.js';
import { minimizerEngine } from '../minimizer.js';

import { Schedule, Window } from './schedule.js';
import { EventEmitter } from 'node:events';
export const observations = new EventEmitter();
const directory = 'data/checkout';
function save(key: string, value: unknown) {
  const path = directory + '/' + key;
  writeFileSync(path + '.tmp', JSON.stringify(value));
  renameSync(path + '.tmp', path);
}
export function load(key: string) {
  const path = directory + '/' + key;
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}
export function recent() {
  return readdirSync(directory)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse()
    .slice(0, 20)
    .map((f) => f.slice(0, -5));
}

type Journal = { id: string; names: Record<string, string[]> };
export async function initialize() {
  mkdirSync(directory, { recursive: true });
  const pending: Journal | null = load('journal');
  await topology();
  if (!pending) return;
  for (const link of links) await new Link(link).recover(pending.names[link.id] ?? []);
  const key = pending.id + '.json';
  const job = load(key);
  if (job) {
    if (job.status === 'running') job.status = 'interrupted';
    job.recovered = true;
    save(key, job);
  }
  save('journal', null);
}

async function inspect(ns: string): Promise<Snapshot> {
  const r = await fetch(gateway + '/api/transactions/' + ns, {
    signal: AbortSignal.timeout(2500),
    redirect: 'error',
  });
  if (!r.ok) throw Error('Observation unavailable');
  return (await r.json()) as Snapshot;
}
async function submit(ns: string, id: string, spec: Spec): Promise<Sample> {
  const traceId = randomUUID(),
    requestId = randomUUID(),
    start = Date.now();
  const r = await fetch(gateway + '/api/orders', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({
      ns,
      id,
      traceId,
      requestId,
      mode: spec.mode,
      decline: spec.workload === 'decline',
    }),
  });
  await r.text();
  return { traceId, requestId, id, status: r.status, start, ms: Date.now() - start };
}
async function workload(ns: string, spec: Spec, signal: AbortSignal) {
  const requests: Sample[] = [];
  const start = Date.now();
  let index = 0;
  async function worker() {
    while (index < spec.count) {
      signal.throwIfAborted();
      const id = 'o' + index++;
      requests.push(await submit(ns, id, spec));
      if (spec.workload === 'duplicate' && !signal.aborted) requests.push(await submit(ns, id, spec));
    }
  }
  const workers = await Promise.allSettled(Array.from({ length: spec.concurrency }, worker));
  if (workers.some((w) => w.status === 'rejected')) throw Error('Workload interrupted');
  const elapsed = Date.now() - start;
  // A gateway interruption can leave a checkout running after the client returns.
  if (
    spec.faults.some((f) => f.connection === 'gateway-to-order') &&
    requests.some((r) => r.status !== 201)
  )
    await wait(4200);
  const data = await inspect(ns);
  return { requests, data, elapsed, ...analyze(data, requests, spec, elapsed) };
}
type Evidence = Awaited<ReturnType<typeof workload>>;
interface Trial extends Partial<Evidence> {
  ns: string;
  spec: Spec;
  timing?: Schedule['log'];
  cleanup: boolean;
  events: { at: number; link: string; event: string }[];
  recovery?: { sample: Sample; durationMs: number; data: Snapshot };
  observation?: Snapshot;
}
function compare(a: Trial, b: Trial) {
  const rows = Object.entries(a.metrics!).flatMap(([metric, basic]) => {
    const resilient = b.metrics![metric as keyof Evidence['metrics']];
    if (typeof basic !== 'number' || typeof resilient !== 'number') return [];
    return [
      {
        metric,
        basic,
        resilient,
        delta: resilient - basic,
        relative: basic ? (resilient - basic) / basic : null,
      },
    ];
  });
  if (a.recovery && b.recovery) {
    const basic = a.recovery.durationMs,
      resilient = b.recovery.durationMs;
    rows.push({
      metric: 'recoveryMs',
      basic,
      resilient,
      delta: resilient - basic,
      relative: basic ? (resilient - basic) / basic : null,
    });
  }
  return rows;
}

export async function run(id: string, spec: Spec, signal: AbortSignal, windows?: Window[]) {
  const key = id + '.json';
  const trials: Trial[] = [];
  const job = {
    id,
    spec,
    trials,
    status: 'running',
    start: Date.now(),
    durationMs: 0,
    environment: process.platform + ' ' + process.version,
    engineVersion: '',
    comparison: [] as ReturnType<typeof compare>,
    minimum: undefined as Spec['faults'] | null | undefined,
  };
  const journal: Journal = { id, names: {} };
  const persist = () => save(key, job);
  persist();
  try {
    if (load('journal')) throw Error('Recovery required');
    const network = await topology();
    if (!network.healthy || network.connections.some((c) => c.active.length))
      throw Error('Unclean environment');
    job.engineVersion = network.engineVersion;
    save('journal', journal);
    async function trial(config: Spec) {
      signal.throwIfAborted();
      const ns = randomUUID();
      const t: Trial = { ns, spec: config, events: [], cleanup: false };
      trials.push(t);
      const event = (link: string, event: string) => {
        t.events.push({ at: Date.now(), link, event });
        persist();
      };
      persist();
      const rules = config.faults.map((f) => ({
        link: links.find((l) => l.id === f.connection)!,
        rule: normalized(f),
      }));
      const engines: Link[] = [];
      const timer = windows ? new Schedule(windows, signal) : undefined;
      if (timer) t.timing = timer.log;
      let pending: Promise<void> | undefined;
      let failure: unknown;
      let scheduled = false;
      try {
        for (const { link, rule } of rules) {
          signal.throwIfAborted();
          const slot = windows?.[engines.length];
          if (timer) {
            if (slot?.connection !== link.id) throw Error('Unmapped schedule');
            await timer.due(slot.at);
          }
          const engine = new Link(link, (name) => {
            (journal.names[link.id] ??= []).push(name);
            save('journal', journal);
          });
          engines.push(engine);
          try {
            await engine.applyFault(rule);
            timer?.mark('apply', link.id, slot!.at);
            event(link.id, 'applied');
          } catch (e) {
            event(link.id, 'apply failed');
            throw e;
          }
        }
        if (timer) {
          timer.mark('workload', 'checkout', windows!.at(-1)!.at);
          pending = workload(ns, config, signal).then(
            (x) => {
              Object.assign(t, x);
            },
            (err) => {
              failure = err;
            },
          );
          scheduled = true;
        } else Object.assign(t, await workload(ns, config, signal));
      } finally {
        const outcomes = await Promise.allSettled(
          engines.map(async (e) => {
            const slot = windows?.find((w) => w.connection === e.link.id);
            if (scheduled) await timer!.due(slot!.until).catch(() => {});
            await e.clearAllFaults();
            timer?.mark('remove', e.link.id, slot!.until);
            event(e.link.id, 'removed');
          }),
        );
        t.cleanup = outcomes.every((r) => r.status === 'fulfilled');
        persist();
        await pending;
        if (!t.cleanup) throw Error('Cleanup failed');
        if (failure) throw failure;
      }
      if (config.scenario.endsWith('recovery') && !signal.aborted) {
        const start = Date.now();
        await wait(500);
        signal.throwIfAborted();
        const sample = await submit(ns, 'o9', config);
        t.recovery = { sample, durationMs: Date.now() - start, data: await inspect(ns) };
      }
      if (t.pending?.length) {
        await wait(200);
        t.observation = await inspect(ns);
      }
      persist();
      observations.emit('trial', t);
      return t;
    }
    if (spec.action === 'minimize') {
      job.minimum = await minimizerEngine.minimizeConnections(spec.faults, async (faults) => {
        const a = await trial({ ...spec, faults });
        const b = await trial({ ...spec, faults });
        return !!a.matched && !!b.matched;
      });
    } else if (spec.action === 'compare') {
      const a = await trial({ ...spec, mode: 'basic' }),
        b = await trial({ ...spec, mode: 'resilient' });
      job.comparison = compare(a, b);
    } else await trial(spec);
    signal.throwIfAborted();
    job.status = 'completed';
  } catch {
    job.status = signal.aborted ? 'cancelled' : 'failed';
    const last = trials.at(-1);
    if (last) last.observation = await inspect(last.ns).catch(() => undefined);
  } finally {
    job.durationMs = Date.now() - job.start;
    persist();
    // Cancellation can arrive between the preflight check and trial creation.
    // Never clear another run's journal, including after a preflight conflict.
    if (load('journal')?.id === id && trials.every((t) => t.cleanup)) save('journal', null);
  }
}
