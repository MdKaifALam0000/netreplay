import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { request } from '../api/client';
const base = '/api/v1/checkout/incidents';
const panel = 'rounded-xl border border-surface-border bg-surface-raised p-5 space-y-4 min-w-0';
const field = 'bg-zinc-950 border border-surface-border rounded-lg px-3 py-2';
const button = 'rounded-lg bg-indigo-600 px-4 py-2 text-white hover:bg-indigo-500 disabled:opacity-40';
const line = 'flex flex-wrap gap-3 items-center';
const pct = (v: number | null) => (v == null ? '—' : (v * 100).toFixed(1) + '%');
const show = (v: unknown) => (
  <pre className="overflow-auto text-xs bg-black/20 p-3 rounded-lg max-h-72">
    {JSON.stringify(v, null, 2)}
  </pre>
);
const get = (path: string) => request<any>(base + path, { redirect: 'error' });
function owner() {
  const k = 'incident-owner';
  if (!sessionStorage.getItem(k)) sessionStorage.setItem(k, crypto.randomUUID());
  return sessionStorage.getItem(k);
}
const defaults = { count: 1, concurrency: 1, maxTrials: 8, maxRequests: 36, seconds: 60, scale: 1 };
const limits: Record<string, [number, number]> = {
  count: [1, 4], concurrency: [1, 3], maxTrials: [1, 12],
  maxRequests: [1, 72], seconds: [5, 85], scale: [0.001, 4],
};
export function IncidentsPage() {
  const [id, select] = useState(''),
    [q, search] = useState(''),
    [page, turn] = useState(1),
    [format, choose] = useState('native'),
    [file, upload] = useState<File>(),
    [busy, lock] = useState(false),
    [error, warn] = useState(''),
    [approved, approve] = useState<string[]>([]),
    [candidate, pick] = useState(0),
    [mode, setMode] = useState('basic'),
    [settings, edit] = useState(defaults),
    [tab, view] = useState('Evidence');
  const list = useQuery({
    queryKey: ['incidents', q, page],
    queryFn: () => get('?q=' + encodeURIComponent(q) + '&page=' + page),
    retry: false,
    refetchInterval: 15000,
  });
  const detail = useQuery({
    queryKey: ['incident', id],
    queryFn: () => get('/' + id),
    enabled: !!id,
    retry: false,
    refetchInterval: (x) => (x.state.data?.status === 'REPLAYING' ? 1500 : 12000),
  });
  const recorder = useQuery({
    queryKey: ['recorder'],
    queryFn: () => get('/recorder'),
    retry: false,
    refetchInterval: 6000,
  });
  const d = detail.data,
    a = d?.analysis,
    s = d?.studies.at(-1),
    running = d?.status === 'REPLAYING';
  const issues = Object.entries(settings).flatMap(([key, value]) => {
    const [min, max] = limits[key]!;
    const integer = key !== 'scale';
    return value < min || value > max || (integer && !Number.isInteger(value))
      ? [key + ' must be ' + (integer ? 'a whole number ' : '') + 'between ' + min + ' and ' + max + '.']
      : [];
  });
  if (settings.maxRequests < settings.count + 2)
    issues.push('Allow at least ' + (settings.count + 2) + ' requests for the workload, baseline and recovery.');
  const plan = d?.plans[candidate];
  const stale = plan && (mode !== plan.mode || settings.count !== plan.count ||
    settings.concurrency !== plan.concurrency || settings.scale !== plan.scale);
  const unapproved = plan?.faults.some((f: { connection: string }) => !approved.includes(f.connection));
  function open(value: string) {
    select(value);
    approve([]);
    pick(0);
    view('Evidence');
    warn('');
  }
  async function act(action: string, phase?: string) {
    lock(true);
    warn('');
    try {
      const token = owner();
      const post = (path: string, body: object) =>
        request<any>(base + path, {
          method: 'POST',
          redirect: 'error',
          body: JSON.stringify({ token, ...body }),
        });
      if (action === 'import') {
        if (!file || file.size > 196608) throw Error('Choose a file up to 192 KiB');
        open((await post('', { format, raw: await file.text() })).id);
      } else if (['start', 'stop', 'mark', 'discard'].includes(action)) {
        const r = await post('/recorder', { action, phase });
        if (r.id) open(r.id);
        await recorder.refetch();
      } else if (action === 'export') {
        const bundle = await get('/' + id + '/export');
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([JSON.stringify(bundle)], { type: 'application/json' }));
        link.download = id + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 2000);
      } else {
        await post(
          '/' + id + '/' + action,
          ['archive', 'promote', 'cancel'].includes(action)
            ? {}
            : { options: { approved, candidate, mode, ...settings } },
        );
        if (action === 'generate') pick(0);
        if (['study', 'replay', 'calibrate', 'minimize'].includes(action)) view('Results');
        await detail.refetch();
      }
      await list.refetch();
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const btn = (label: string, action: string, disabled = false, phase?: string) => (
    <button key={label} className={button} disabled={busy || disabled} onClick={() => act(action, phase)}>
      {label}
    </button>
  );
  return (
    <div className="space-y-5 text-sm text-zinc-200">
      <header>
        <h2 className="font-bold text-2xl">Incident replay</h2>
        <p className="mt-2 text-zinc-400">
          Local checkout lab · Synthetic orders only · Keep this tab open to manage your imports.
        </p>
      </header>
      {(error || list.error || detail.error) && (
        <p role="alert" className="text-red-300">
          {error || 'Start the checkout lab with npm run demo:up'}
        </p>
      )}
      <section className={panel}>
        <div className={line}>
          <strong>Import evidence</strong>
          <select
            aria-label="Format"
            className={field}
            value={format}
            onChange={(e) => choose(e.target.value)}
          >
            {['native', 'json', 'jsonl', 'csv', 'otlp', 'bundle'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <input type="file" aria-label="Evidence" onChange={(e) => upload(e.target.files?.[0])} />
          {btn('Validate and import', 'import', !file)}
        </div>
        <div className={line}>
          <strong>Passive recorder</strong>
          {recorder.data?.active ? (
            <>
              <span>
                {recorder.data.phase} · {recorder.data.events} events
              </span>
              {btn('Mark incident', 'mark', false, 'incident')}
              {btn('Mark recovery', 'mark', false, 'recovery')}
              {btn('Save recording', 'stop')}
              {btn('Discard', 'discard')}
            </>
          ) : (
            <>
              {btn('Start baseline', 'start', false, 'baseline')}
              <span className="text-zinc-400">
                Run checkout in another tab. Mark each phase before its workload. Expires after 2 minutes.
              </span>
            </>
          )}
        </div>
      </section>
      <div className="grid xl:grid-cols-[18rem_minmax(0,1fr)] items-start gap-5">
        <aside className={panel}>
          <h3 className="font-semibold">Incident library</h3>
          <input
            aria-label="Search incidents"
            placeholder="Title or service"
            className={field + ' w-full'}
            value={q}
            onChange={(e) => {
              search(e.target.value);
              turn(1);
            }}
          />
          {list.data?.map((r: any) => (
            <button
              key={r.id}
              onClick={() => open(r.id)}
              className={
                'block w-full text-left p-3 rounded-lg hover:bg-indigo-500/15 ' +
                (id === r.id ? 'bg-indigo-500/20' : 'bg-black/15')
              }
            >
              <strong>{r.title}</strong>
              <div className="text-xs text-zinc-400 my-2">
                {r.services} · {r.durationMs} ms
                <br />
                Coverage {pct(r.coverage)} · Best {pct(r.best)}
              </div>
              <span className="text-xs text-indigo-300">{r.status}</span>
            </button>
          ))}
          <div className={line}>
            <button disabled={page === 1} onClick={() => turn(page - 1)}>
              Previous
            </button>
            {page}
            <button disabled={list.data?.length !== 10} onClick={() => turn(page + 1)}>
              Next
            </button>
          </div>
        </aside>
        {d ? (
          <section className={panel}>
            <div className={line}>
              <h3 className="text-lg font-semibold">{d.title}</h3>
              <span className="text-indigo-300">{d.status}</span>
              {btn('Export', 'export')}
              {btn('Archive', 'archive', running || d.status === 'ARCHIVED')}
            </div>
            <div className={line}>
              {['Evidence', 'Replay', 'Results'].map((x) => (
                <button
                  className={
                    'border-b-2 pb-2 ' +
                    (tab === x ? 'border-indigo-400' : 'border-transparent text-zinc-400')
                  }
                  key={x}
                  onClick={() => view(x)}
                >
                  {x}
                </button>
              ))}
              {running && btn('Cancel', 'cancel')}
            </div>
            {tab === 'Evidence' && (
              <>
                <p>
                  {a.points.length} events · {d.dropped} fields omitted or masked · {d.duplicates}{' '}
                  duplicates · {a.baseline.limited ? 'Limited baseline' : 'Baseline observed'}
                </p>
                <div className="max-h-80 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr>
                        {['Ref', 'Time', 'Phase', 'Dependency', 'Observation', 'Duration'].map((x) => (
                          <th key={x}>{x}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {a.points.map((r: any) => (
                        <tr className="border-t border-surface-border" key={r.ref}>
                          <td>{r.ref}</td>
                          <td>
                            +{r.atMs}
                            {r.uncertain ? ' ?' : ''}
                          </td>
                          <td>{r.phase}</td>
                          <td>{r.connection || r.source}</td>
                          <td className={r.error || r.passed === false ? 'text-amber-300' : ''}>
                            {r.attempt > 1 ? 'Retry ' : ''}
                            {r.invariant || r.op || r.kind} {r.error || r.status || String(r.passed ?? '')}{' '}
                            {r.rttMs != null && r.rttMs + ' ms RTT'}
                          </td>
                          <td className="py-2">{r.durationMs ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-zinc-400">
                  Times in ms. A question mark indicates uncertain ordering.
                </p>
                <details>
                  <summary>Clocks, correlations and measurements</summary>
                  {show(a.points)}
                </details>
                <h4>{a.assessment}</h4>
                {a.hypotheses.map((h: any, i: number) => (
                  <div key={i} className="p-3 bg-black/20 rounded-lg">
                    <b>
                      {h.connection} · {h.type} {h.rangeMs?.join('–')} {h.rangeMs && 'ms'}
                    </b>
                    <p>
                      {h.strength} · Evidence {h.support.join(', ')}
                    </p>
                    <p>
                      {h.method} · {h.limitations}
                    </p>
                    <p className="text-zinc-400">Alternatives include {h.alternatives.join(', ')}</p>
                  </div>
                ))}
              </>
            )}
            {tab === 'Replay' && (
              <>
                <p>Approve local Toxiproxy links for this run</p>
                {a.mappings.map((m: any) => (
                  <label className="block" key={m.id}>
                    <input
                      type="checkbox"
                      checked={approved.includes(m.id)}
                      onChange={(e) =>
                        approve(e.target.checked ? [...approved, m.id] : approved.filter((l) => l !== m.id))
                      }
                    />{' '}
                    {m.source} → {m.destination} · {m.id}
                  </label>
                ))}
                <div className={line}>
                  {Object.entries(settings).map(([k, v]) => (
                    <label key={k}>
                      {k} <span className="text-xs text-zinc-400">({limits[k]![0]}–{limits[k]![1]})</span>
                      <input
                        type="number"
                        className={field + ' block w-24'}
                        min={limits[k]![0]}
                        max={limits[k]![1]}
                        step={k === 'scale' ? 'any' : 1}
                        value={v || ''}
                        onChange={(e) => edit({ ...settings, [k]: Number(e.target.value) })}
                      />
                    </label>
                  ))}
                  <select
                    aria-label="Checkout policy"
                    className={field}
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    <option>basic</option>
                    <option>resilient</option>
                  </select>
                </div>
                <button className={field} onClick={() => { edit(defaults); setMode('basic'); warn(''); }}>
                  Reset defaults
                </button>
                {!!issues.length && <div role="alert" className="text-amber-300">
                  {issues.map(message => <p key={message}>{message}</p>)}
                </div>}
                {btn('Generate candidates', 'generate', !approved.length || running || !!issues.length)}
                <p className="text-zinc-400">
                  Regenerate after changing workload or time scale. Execution uses the saved plan below.
                </p>
                {!!d.plans.length && (
                  <>
                    <select
                      aria-label="Plan"
                      className={field}
                      value={candidate}
                      onChange={(e) => pick(Number(e.target.value))}
                    >
                      {d.plans.map((p: any, i: number) => (
                        <option value={i} key={i}>
                          Candidate {i + 1} · {p.faults.map((f: any) => f.type).join(' + ')}
                        </option>
                      ))}
                    </select>
                    {stale && <p className="text-amber-300">Generate candidates again to apply the new settings.</p>}
                    {unapproved && <p className="text-amber-300">Approve the selected plan’s links above.</p>}
                    {show(d.plans[candidate])}
                    <div className={line}>
                      {['replay', 'calibrate', 'minimize', 'study'].map((x) =>
                        btn(x === 'replay' ? 'Run replay' : x, x, running || !!issues.length || stale || unapproved || !plan),
                      )}
                    </div>
                  </>
                )}
              </>
            )}
            {tab === 'Results' &&
              (!s ? (
                <p>No replay yet.</p>
              ) : (
                <>
                  <p>
                    {s.trials.length} trials · {s.reserved} requests reserved ·{' '}
                    {s.stop || s.outcome || 'Running'}
                  </p>
                  {s.trials.map((t: any, i: number) => (
                    <details key={i} open={s.best === i}>
                      <summary className="cursor-pointer">
                        {t.purpose} · {running && !t.comparison ? 'Running' : t.result} · Fidelity {pct(t.comparison?.score)} · Coverage{' '}
                        {pct(t.comparison?.coverage)} {t.cleanup && (!running || t.comparison) ? '· Clean' : ''}
                      </summary>
                      {t.comparison?.components.map((c: any) => (
                        <div key={c.dimension} className="grid grid-cols-4 gap-2 py-1 break-all text-xs">
                          <strong>{c.dimension}</strong>
                          <span>Recorded {JSON.stringify(c.recorded)}</span>
                          <span>Replay {JSON.stringify(c.replay)}</span>
                          {pct(c.score)}
                        </div>
                      ))}
                      {show({ timing: t.timing, alignment: t.comparison?.sequence })}
                    </details>
                  ))}
                  <h4>Original and minimized plans</h4>
                  {show({ original: s.trials[0]?.plan, minimum: s.trials[s.minimum]?.plan ?? null })}
                  {btn('Promote regression', 'promote', d.status !== 'REPRODUCED')}
                  {d.regression && show(d.regression)}
                </>
              ))}
          </section>
        ) : (
          <div className={panel}>
            Select an incident to inspect the timeline, approve local links or compare replay trials.
          </div>
        )}
      </div>
    </div>
  );
}
