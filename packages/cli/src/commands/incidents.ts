import { lstatSync, readFileSync } from 'node:fs';
import type { CliApiClient } from '../client.js';
function file(path?: string) {
  if (!path || path.startsWith('\\\\') || path.startsWith('//'))
    throw Error('Provide a local evidence or options file');
  const s = lstatSync(path);
  if (!s.isFile() || s.size > 196608) throw Error('Use a regular file up to 192 KiB');
  return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
}
export async function incident(client: CliApiClient, args: string[]) {
  const [action = 'list', id, arg] = args;
  const token = process.env.NETREPLAY_INCIDENT_TOKEN;
  const post = (path: string, body: object = {}) => {
    if (!token) throw Error('Set NETREPLAY_INCIDENT_TOKEN to a private UUID first');
    return client.incidents(path, { ...body, token });
  };
  if (action === 'list') return client.incidents('?page=' + Number(id ?? 1));
  if (action === 'import') return post('', { raw: file(id), format: arg ?? 'native' });
  if (action === 'status') return client.incidents('/recorder');
  if (['start', 'mark', 'stop', 'discard'].includes(action))
    return post('/recorder', { action, phase: id });
  if (!id || !/^[a-f0-9-]{36}$/.test(id)) throw Error('Provide an incident UUID');
  const path = '/' + id;
  if (action === 'show' || action === 'analyze') return client.incidents(path);
  if (['export', 'timeline', 'hypotheses', 'fidelity'].includes(action))
    return client.incidents(path + '/' + action);
  if (['archive', 'cancel', 'promote'].includes(action)) return post(path + '/' + action);
  if (!['generate', 'replay', 'study', 'calibrate', 'minimize', 'regress'].includes(action))
    throw Error('Unknown incident command');
  const raw = file(arg);
  let options: unknown;
  try {
    options = JSON.parse(raw);
  } catch {
    throw Error('Expected a JSON options object');
  }
  const result = await post(path + '/' + action, { options });
  if (action === 'generate') return result;
  const cancel = () => {
    void post(path + '/cancel').catch(() => {});
  };
  process.once('SIGINT', cancel);
  try {
    const deadline = Date.now() + 110000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1250));
      const d = await client.incidents(path);
      if (d.status !== 'REPLAYING') return { id, status: d.status, study: d.studies.at(-1) };
    }
    throw Error('Polling deadline. Check incidents show ' + id);
  } finally {
    process.off('SIGINT', cancel);
  }
}

interface Result {
  purpose: string;
  cleanup: boolean;
  result: string;
  comparison?: {
    score: number | null;
    coverage: number;
    components: { dimension: string; replay: unknown }[];
  };
}
export function regressionPassed(study: { trials: Result[]; stop?: string }) {
  return (
    !study.stop &&
    study.trials.length >= 2 &&
    study.trials.every(
      (t) =>
        t.cleanup &&
        t.result === 'passing' &&
        t.comparison?.components.some((c) => c.dimension === 'failureRate' && c.replay === 0),
    )
  );
}
const percent = (x?: number | null) => (x == null ? 'unknown' : (100 * x).toFixed(1) + '%');
export function describeIncident(action: string, data: any) {
  if (action === 'list')
    return (
      data
        .map((r: any) =>
          [r.id, r.status, r.title, 'coverage ' + percent(r.coverage), 'best ' + percent(r.best)].join(
            '  ',
          ),
        )
        .join('\n') || 'No incidents on this page'
    );
  if (action === 'timeline')
    return data
      .map((r: any) =>
        [
          '#' + r.ref,
          '+' + r.atMs + 'ms' + (r.uncertain ? '?' : ''),
          r.phase,
          r.connection ?? r.source,
          r.op ?? r.invariant ?? r.kind,
          r.error ?? r.status ?? '',
        ].join('  '),
      )
      .join('\n');
  if (data.study)
    return [
      data.id + '  ' + data.status,
      ...data.study.trials.map((t: Result) =>
        [
          t.purpose,
          t.result,
          'fidelity ' + percent(t.comparison?.score),
          'coverage ' + percent(t.comparison?.coverage),
          t.cleanup ? 'clean' : 'cleanup unverified',
        ].join('  '),
      ),
    ].join('\n');
  return JSON.stringify(data, null, 2);
}
