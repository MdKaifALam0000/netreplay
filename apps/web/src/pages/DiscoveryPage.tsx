import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { request } from '../api/client';
const base = '/api/v1/checkout/discovery/sessions';
const panel = 'rounded-xl border border-surface-border bg-surface-raised p-5 space-y-4';
const button = 'rounded-lg bg-indigo-600 px-4 py-2 text-white hover:bg-indigo-500 disabled:opacity-40';
const field = 'rounded border border-surface-border bg-zinc-950 p-2 w-full';
const post = (path: string, body: object) =>
  request<any>(base + path, { method: 'POST', body: JSON.stringify(body) });
const pretty = (v: any) => JSON.stringify(v, null, 2);
export function DiscoveryPage() {
  const [id, select] = useState(''),
    [draft, edit] = useState(
      pretty({
        name: 'Payment response loss',
        strategy: 'exhaustive',
        connections: ['order-to-payment'],
        types: ['timeout'],
        values: [600, 700],
        mode: 'basic',
        count: 1,
        concurrency: [1],
        predicates: ['invariant'],
        budget: 10,
        confirmations: 2,
        minimize: 4,
        seed: 19,
      }),
    );
  const [error, warn] = useState(''),
    [preview, estimate] = useState<any>(),
    [busy, setBusy] = useState(false),
    [filter, setFilter] = useState(''),
    [page, setPage] = useState(0);
  const info = useQuery({
    queryKey: ['discovery'],
    queryFn: () => request<any>(base),
    retry: false,
    refetchInterval: 15000,
  });
  const job = useQuery({
    queryKey: ['discovery', id],
    enabled: !!id,
    queryFn: () => request<any>(base + '/' + id),
    refetchInterval: (q) =>
      ['running', 'pausing', 'cancelling'].includes(q.state.data?.state) ? 1500 : false,
  });
  const s = job.data;
  function change(text: string) {
    edit(text);
    estimate(null);
    warn('');
  }
  async function act(action: string, fingerprint?: string) {
    setBusy(true);
    warn('');
    try {
      if (action === 'estimate') {
        estimate(await post('/estimate', JSON.parse(draft)));
        return;
      }
      if (action === 'create') {
        const token = crypto.randomUUID();
        const result = await post('', { config: JSON.parse(draft), token });
        sessionStorage.setItem('owner-' + result.id, token);
        select(result.id);
        await info.refetch();
      } else {
        const token = sessionStorage.getItem('owner-' + id);
        if (!token) throw Error('Manage this campaign from its original tab or CLI.');
        await post('/' + id + '/' + action, { token, fingerprint });
        await job.refetch();
      }
    } catch (e) {
      warn((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const failures: any[] = Object.values(s?.corpus ?? {}).filter((f: any) =>
    (f.title + ' ' + f.severity + ' ' + f.verification.status).includes(filter),
  );
  return (
    <div className="space-y-5 text-sm text-zinc-200">
      <header>
        <h2 className="text-2xl font-bold">Failure discovery</h2>
        <p className="mt-2 text-zinc-400">Synthetic checkout · Toxiproxy · one experiment at a time</p>
      </header>
      {(error || info.error || job.error) && (
        <p role="alert" className="text-red-300">
          {error || 'Start the checkout API with npm run demo:up.'}
        </p>
      )}
      <section className={panel}>
        <div className="flex flex-wrap gap-2">
          {Object.entries(info.data?.presets ?? {}).map(([k, p]) => (
            <button
              key={k}
              className={button}
              onClick={() =>
                change(
                  pretty({
                    name: k,
                    strategy: 'boundary',
                    budget: 12,
                    seed: 19,
                    confirmations: 2,
                    minimize: 4,
                    ...(p as object),
                  }),
                )
              }
            >
              {k}
            </button>
          ))}
        </div>
        <label>
          Search configuration · {info.data?.strategies.join(' / ')}
          <textarea
            className={field + ' mt-2 font-mono text-xs'}
            rows={10}
            value={draft}
            onChange={(e) => change(e.target.value)}
          />
        </label>
        <div className="flex gap-3 items-center flex-wrap">
          <button disabled={busy} className={button} onClick={() => act('estimate')}>
            Estimate space
          </button>
          {preview && (
            <>
              <span>
                {preview.size} configurations · {preview.controls} controls · {preview.budget} total trials.{' '}
                {preview.limited
                  ? 'Partial coverage expected.'
                  : 'Confirmation and reduction consume budget.'}
              </span>
              <button className={button} disabled={busy} onClick={() => act('create')}>
                Create session
              </button>
            </>
          )}
        </div>
      </section>
      <label>
        Recent sessions
        <select
          className={field}
          value={id}
          onChange={(e) => {
            select(e.target.value);
            setPage(0);
            warn('');
          }}
        >
          <option value="">Select a session</option>
          {info.data?.rows.map((r: any) => (
            <option key={r.id} value={r.id}>
              {r.name} · {r.id}
            </option>
          ))}
        </select>
      </label>
      {s && (
        <>
          <section className={panel}>
            <h3 className="text-lg font-semibold" aria-live="polite">
              {s.config.name} · {s.state} · {s.config.strategy}
            </h3>
            <div>
              {s.executed} executed · {s.remaining} remaining · {s.unique} unique · {s.confirmed} confirmed
              · {s.elapsed} ms · cleanup {s.cleanup ? 'clear' : 'unverified'} {s.reason}
            </div>
            <progress className="w-full" max={s.coverage.size} value={s.coverage.completed} />
            <p>
              {s.coverage.completed} / {s.coverage.size} configurations · {s.coverage.pairs} /{' '}
              {s.coverage.totalPairs} pairs. Untested regions remain unknown.
            </p>
            {s.current && (
              <p className="break-all">
                {s.current.phase} {JSON.stringify(s.current.faults)}
              </p>
            )}
            <div className="flex gap-3 flex-wrap">
              {(
                {
                  created: ['start', 'cancel'],
                  running: ['pause', 'cancel'],
                  paused: ['resume', 'cancel'],
                } as Record<string, string[]>
              )[s.state]?.map((a) => (
                <button className={button} disabled={busy} key={a} onClick={() => act(a)}>
                  {a}
                </button>
              ))}
              <a
                className={button}
                href={'data:application/json;charset=utf-8,' + encodeURIComponent(pretty(s))}
                download={id + '.json'}
              >
                Export JSON
              </a>
            </div>
            <div className="flex flex-wrap gap-1">
              {s.rows.map((r: any, i: number) => (
                <span
                  key={r.id}
                  title={JSON.stringify(r.faults)}
                  className={
                    'p-2 rounded ' +
                    (r.outcome === 'pass'
                      ? 'bg-emerald-950'
                      : r.outcome === 'failure'
                        ? 'bg-red-950'
                        : 'bg-zinc-700')
                  }
                >
                  {i + 1} · {r.phase} · {r.outcome}
                </span>
              ))}
            </div>
          </section>
          <section className={panel}>
            <h3 className="text-lg">Failure corpus</h3>
            <input
              className={field}
              value={filter}
              placeholder="Filter by symptom, severity or confirmation"
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(0);
              }}
            />
            {failures.slice(page, page + 5).map((f) => (
              <details key={f.fingerprint}>
                <summary className="cursor-pointer">
                  {f.title} · {f.severity} · {f.verification.status} · {f.verification.same}/
                  {f.verification.same +
                    f.verification.pass +
                    f.verification.other +
                    f.verification.inconclusive}{' '}
                  reproduced · {f.state}
                </summary>
                <p className="break-all">
                  {f.fingerprint} · first observed {new Date(f.original.at).toLocaleString()}
                </p>
                <pre className="max-h-64 overflow-auto">{pretty(f)}</pre>
                {f.occurrences.map((key: string) => (
                  <Evidence key={key} id={key} />
                ))}
                {f.verification.eligible && !f.promotion && (
                  <button className={button} disabled={busy} onClick={() => act('promote', f.fingerprint)}>
                    Promote regression
                  </button>
                )}
              </details>
            ))}
            <button disabled={!page} onClick={() => setPage(page - 5)}>
              Previous
            </button>{' '}
            ·{' '}
            <button disabled={page + 5 >= failures.length} onClick={() => setPage(page + 5)}>
              Next
            </button>
          </section>
        </>
      )}
    </div>
  );
}
function Evidence({ id }: { id: string }) {
  const [open, set] = useState(false);
  const q = useQuery({
    queryKey: ['checkout', id],
    enabled: open,
    queryFn: () => request<any>('/api/v1/checkout/' + id),
  });
  return (
    <details onToggle={(e) => set(e.currentTarget.open)}>
      <summary>Trace and diagnosis · {id}</summary>
      <pre className="max-h-64 overflow-auto">{pretty(q.data)}</pre>
    </details>
  );
}
