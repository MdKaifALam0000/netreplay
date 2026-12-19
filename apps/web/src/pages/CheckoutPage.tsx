import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { request } from '../api/client';

const base = '/api/v1/checkout';
const panel = 'rounded-xl border border-surface-border bg-surface-raised p-5 space-y-4';
const field =
  'block w-full mt-1 rounded-md border border-surface-border bg-zinc-950 px-3 py-2 text-zinc-100';
const button = 'bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-md px-4 py-2 text-white';
const format = (v: unknown) => (typeof v === 'number' ? Number(v.toFixed(3)) : JSON.stringify(v));
function Evidence({ trial: t }: { trial: any }) {
  return (
    <article className={panel}>
      <h3 className="font-semibold text-lg">
        {t.spec.mode} ·{' '}
        {t.spec.faults.map((f: any) => f.connection + ' ' + f.type).join(', ') || 'Control'}
      </h3>
      <p>
        Cleanup {t.cleanup ? 'verified' : 'pending or failed'} · Predicate {t.spec.predicate}{' '}
        {t.matched ? 'met' : 'not met'}
      </p>
      {t.events.map((e: any, i: number) => (
        <div key={i}>
          {new Date(e.at).toISOString()} · {e.link} · {e.event}
        </div>
      ))}
      {t.metrics && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {Object.entries(t.metrics).map(([key, value]) => (
              <div key={key} className="bg-black/20 rounded p-2 break-words">
                <div className="text-zinc-400">{key}</div>
                {format(value)}
              </div>
            ))}
          </div>
          <p>Small samples make tail percentiles unstable. Unresolved orders are tracked separately.</p>
          <div className="flex flex-wrap gap-3">
            {t.invariants.map((v: any) => (
              <span key={v.invariantId} className={v.passed ? 'text-emerald-400' : 'text-red-400'}>
                {v.invariantId} {v.passed ? 'pass' : v.affected.join(', ')}
              </span>
            ))}
          </div>
          <h4 className="font-semibold">Request timeline</h4>
          {t.requests.map((r: any) => (
            <details key={r.traceId} className="border-l-2 border-indigo-500 pl-3">
              <summary className="cursor-pointer">
                {r.id} · Gateway · HTTP {r.status} · {r.ms} ms · {r.traceId.slice(0, 8)}
              </summary>
              {t.data.spans
                .filter((s: any) => s.traceId === r.traceId)
                .sort((a: any, b: any) => a.start - b.start)
                .map((s: any) => (
                  <div key={s.requestId} className={s.source === 'order' ? 'ml-6 py-1' : 'py-1'}>
                    +{s.start - r.start} ms · {s.source} → {s.destination} · {s.op} · {s.ms} ms ·{' '}
                    {s.error || s.status}
                    {s.probe ? ' HALF_OPEN ' : ''} {s.state} · {s.parent?.slice(0, 6) ?? 'root'} →{' '}
                    {s.requestId.slice(0, 6)}
                  </div>
                ))}
            </details>
          ))}
          <details>
            <summary className="cursor-pointer">
              Diagnosis, breaker transitions and service ledger
            </summary>
            <pre className="overflow-auto max-h-96">{JSON.stringify(t, null, 2)}</pre>
          </details>
        </>
      )}
    </article>
  );
}

export function CheckoutPage() {
  const info = useQuery({
    queryKey: ['checkout'],
    queryFn: () => request<any>(base),
    retry: false,
    refetchInterval: 6000,
  });
  const [scenario, select] = useState('baseline');
  const [owner, setOwner] = useState({ id: '', token: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const job = useQuery({
    queryKey: ['checkout', owner.id],
    enabled: !!owner.id,
    queryFn: () => request<any>(base + '/' + owner.id),
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 1200 : false),
  });
  if (!info.data)
    return (
      <section className={panel}>
        <h2>Distributed checkout</h2>
        {info.error
          ? 'Demo unavailable. Run npm run demo:up. This page will reconnect automatically.'
          : 'Checking private service links…'}
      </section>
    );
  const { catalog, services, connections, recent } = info.data;
  const preset = catalog[scenario];
  const running = job.data?.status === 'running';
  async function send(path: string, body: object) {
    setBusy(true);
    setError('');
    try {
      const token = crypto.randomUUID();
      const data = await request<any>(base + path, {
        method: 'POST',
        body: JSON.stringify(path ? body : { ...body, token }),
      });
      if (!path) setOwner({ id: data.id, token });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="space-y-5 text-sm text-zinc-200">
      <h2 className="text-2xl font-bold">Distributed checkout</h2>
      <section className={panel}>
        <div className="flex flex-wrap gap-4">
          {services.map((s: any) => (
            <span key={s.name} className={s.healthy ? 'text-emerald-400' : 'text-red-400'}>
              {s.name} · {s.healthy ? 'ready' : 'offline'}
            </span>
          ))}
        </div>
        <div className="grid md:grid-cols-2 gap-3">
          {connections.map((l: any) => (
            <div key={l.id} className="rounded bg-black/20 p-3">
              {l.source} → {l.destination} · {l.proxyId} · {l.active.join(', ') || 'clean'}
            </div>
          ))}
        </div>
      </section>
      <form
        className={panel}
        onSubmit={(e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          const faults = f.link
            ? [
                {
                  connection: f.link,
                  type: f.type,
                  stream: f.stream,
                  ...(f.type === 'reset' ? {} : { ms: Number(f.ms) }),
                },
              ]
            : preset.faults;
          void send('', {
            scenario,
            action: f.action,
            mode: f.mode,
            workload: f.workload,
            predicate: f.predicate,
            count: Number(f.count),
            concurrency: Number(f.concurrency),
            faults,
            ...(f.threshold ? { threshold: Number(f.threshold) } : {}),
          });
        }}
      >
        <label>
          Scenario
          <select className={field} value={scenario} onChange={(e) => select(e.target.value)}>
            {Object.keys(catalog).map((k) => (
              <option key={k} value={k}>
                {catalog[k].name}
              </option>
            ))}
          </select>
        </label>
        <p>
          {preset.expected} ·{' '}
          {preset.faults.map((f: any) => f.connection + ' ' + f.type + ' ' + (f.ms ?? '')).join(', ') ||
            'No faults'}
        </p>
        <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3" key={scenario}>
          {Object.entries({
            action: ['run', 'compare', 'minimize'],
            mode: ['resilient', 'basic'],
            workload: ['checkout', 'duplicate', 'decline'],
            predicate: [
              'failed',
              'slow',
              'invariant',
              'retained',
              'duplicate',
              'notification',
              'amplification',
            ],
            link: ['', ...connections.map((l: any) => l.id)],
            type: ['latency', 'timeout', 'reset'],
            stream: ['downstream', 'upstream'],
          }).map(([k, values]) => (
            <label key={k}>
              {k === 'link' ? 'Replace preset links' : k}
              <select
                name={k}
                className={field}
                defaultValue={k === 'predicate' ? preset.predicate : values[0]}
              >
                {values.map((v) => (
                  <option key={v} value={v}>
                    {v || 'Keep scenario faults'}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {['count', 'concurrency', 'ms', 'threshold'].map((k) => (
            <label key={k}>
              {k === 'ms' ? 'Override delay (ms)' : k}
              <input
                className={field}
                name={k}
                type="number"
                min={k === 'threshold' ? 0 : 1}
                step={k === 'threshold' ? 'any' : 1}
                required={k !== 'threshold'}
                max={
                  ({ count: 8, concurrency: 3, ms: 2000, threshold: 5000 } as Record<string, number>)[k]
                }
                defaultValue={preset[k] ?? (k === 'ms' ? 180 : '')}
                placeholder="Scenario default"
              />
            </label>
          ))}
        </div>
        <button disabled={busy || running || !info.data.healthy} className={button}>
          Start experiment
        </button>
        {running && owner.token && (
          <button
            type="button"
            className={button}
            onClick={() => send('/' + owner.id + '/cancel', { token: owner.token })}
          >
            Cancel
          </button>
        )}
      </form>
      {(error || job.error || info.error) && (
        <p role="alert">{error || 'Evidence unavailable. Check the API connection.'}</p>
      )}
      <label>
        Recent experiments
        <select
          className={field}
          disabled={running}
          value={owner.id}
          onChange={(e) => setOwner({ id: e.target.value, token: '' })}
        >
          <option value="">Select a run</option>
          {[...new Set<string>([owner.id, ...recent])].filter(Boolean).map((id) => (
            <option key={id}>{id}</option>
          ))}
        </select>
      </label>
      {job.data && (
        <>
          <h3 aria-live="polite">
            {job.data.spec.scenario} · {job.data.status} · {job.data.durationMs} ms
          </h3>
          {job.data.minimum !== undefined && (
            <p>Reproducing subset {JSON.stringify(job.data.minimum)}</p>
          )}
          {!!job.data.comparison.length && (
            <div className={panel + ' overflow-auto'}>
              <table className="w-full text-left">
                <thead>
                  <tr>
                    {['Metric', 'Basic', 'Resilient', 'Difference', 'Relative'].map((k) => (
                      <th key={k}>{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {job.data.comparison.map((row: any) => (
                    <tr key={row.metric}>
                      {Object.values(row).map((v, i) => (
                        <td key={i}>{format(v)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {job.data.trials.map((t: any) => (
            <Evidence key={t.ns} trial={t} />
          ))}
        </>
      )}
    </main>
  );
}
