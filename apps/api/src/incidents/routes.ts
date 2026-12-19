import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ApiError } from '../errors/api-error.js';
import { experimentRunner } from '../services/experiment-runner.js';
import { benchmarkRunner } from '../services/benchmark-runner.js';
import { minimizerEngine } from '../services/minimizer.js';
import { load, observations } from '../services/checkout/runner.js';
import { discovering } from '../discovery/routes.js';
import { hash } from '../discovery/space.js';
import { normalize, observe, Row, bundle, formats, retain } from './evidence.js';
import { analyze, compare } from './analysis.js';
import { settings, execute, generate, Plan, Study } from './replay.js';

type Evidence = ReturnType<typeof normalize>;
function stats(a: ReturnType<typeof analyze>) {
  return {
    durationMs: a.durationMs,
    coverage: compare(a.symptoms, a.symptoms).coverage,
    best: null as number | null,
  };
}
interface Entry extends Evidence {
  stats: ReturnType<typeof stats>;
  id: string;
  title: string;
  description: string;
  created: number;
  modified: number;
  status: string;
  plans: Plan[];
  studies: Study[];
  regression?: {
    incident: string;
    plan: Plan;
    study: number;
    failure: ReturnType<typeof analyze>['symptoms'];
    expectation: string;
    limitations: string;
  };
}
const bad = (message: string) => new ApiError(409, 'INCIDENT', message);
const token = z.string().uuid(),
  auth = z.object({ token }).strict(),
  params = z.object({ id: token });
const input = auth.extend({ format: formats, raw: z.string().min(1).max(196608), keep: retain.optional() });
const base = '/api/v1/checkout/incidents',
  tags = ['Incident replay'];
export const incidentRoutes: FastifyPluginAsyncZod = async (app) => {
  const db = new DatabaseSync('data/incidents.db');
  const version = Number(db.prepare('PRAGMA user_version').get()!.user_version);
  if (version > 1) throw Error('Unsupported incident schema');
  if (version === 0)
    db.exec(`BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS incident(id TEXT PRIMARY KEY, owner TEXT NOT NULL, status TEXT NOT NULL, modified INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS library ON incident(status,modified DESC);
CREATE INDEX IF NOT EXISTS updated ON incident(modified DESC);
PRAGMA user_version=1; COMMIT;`);
  function save(d: Entry) {
    d.modified = Date.now();
    db.prepare('UPDATE incident SET status=?,modified=?,body=? WHERE id=?').run(
      d.status,
      d.modified,
      JSON.stringify(d),
      d.id,
    );
  }
  for (const r of db.prepare("SELECT body FROM incident WHERE status='REPLAYING'").all()) {
    const d: Entry = JSON.parse(String(r.body));
    d.status = 'INCONCLUSIVE';
    d.studies.at(-1)!.stop = 'interrupted';
    d.studies.at(-1)!.outcome = 'INCONCLUSIVE';
    save(d);
  }
  function read(id: string, key?: string): Entry {
    const row = db.prepare('SELECT owner,body FROM incident WHERE id=?').get(id);
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Unknown incident');
    if (key !== undefined && hash(key) !== row.owner)
      throw new ApiError(403, 'OWNER', 'Use the original incident owner key');
    return JSON.parse(String(row.body));
  }
  function create(e: Evidence, key: string) {
    if (Number(db.prepare('SELECT COUNT(*) AS n FROM incident').get()!.n) >= 100)
      throw bad('Library full. Export and retire archived records offline.');
    const a = analyze(e.events);
    const id = randomUUID(),
      created = Date.now(),
      title =
        e.meta.application + ' · ' + (a.hypotheses[0]?.type ?? 'unclassified') + ' · ' + id.slice(0, 6);
    const d: Entry = {
      ...e,
      stats: stats(a),
      id,
      title,
      description: a.services.join(', '),
      created,
      modified: created,
      status: 'ANALYZED',
      plans: [],
      studies: [],
    };
    db.prepare('INSERT INTO incident VALUES (?,?,?,?,?,?)').run(
      id,
      hash(key),
      d.status,
      created,
      title,
      JSON.stringify(d),
    );
    return { id, title, dropped: d.dropped, duplicates: d.duplicates };
  }
  let active: { id: string; done: Promise<void> } | undefined;
  let recording:
    | {
        owner: string;
        expires: number;
        rows: Row[];
        phase: Row['phase'];
        timer: NodeJS.Timeout;
        full: boolean;
        start: number;
      }
    | undefined;
  function capture(t: any) {
    const r = recording;
    if (!r || r.full) return;
    if (Date.now() > r.expires || !t.requests.every((x: any) => x.start >= r.start)) {
      discard();
      return;
    }
    try {
      const rows = normalize('json', JSON.stringify(observe(t, r.phase))).events;
      if (r.rows.length + rows.length > 256) {
        r.full = true;
        return;
      }
      r.rows.push(...rows);
    } catch {
      r.full = true;
    }
  }
  observations.on('trial', capture);
  function discard() {
    if (recording) clearTimeout(recording.timer);
    recording = undefined;
  }
  app.addHook('onClose', async () => {
    discard();
    observations.off('trial', capture);
    if (active) {
      experimentRunner.cancel(active.id);
      await active.done;
    }
    db.close();
  });
  const status = () =>
    recording
      ? {
          active: true,
          expires: recording.expires,
          events: recording.rows.length,
          phase: recording.phase,
          full: recording.full,
        }
      : { active: false };
  app.get(base + '/recorder', { schema: { tags, summary: 'Passive checkout recorder status' } }, async () =>
    status(),
  );
  app.post(
    base + '/recorder',
    {
      schema: {
        tags,
        body: auth.extend({
          action: z.enum(['start', 'stop', 'mark', 'discard']),
          phase: z.enum(['baseline', 'incident', 'recovery']).default('incident'),
          seconds: z.number().int().min(5).max(300).default(120),
        }),
      },
    },
    async (req) => {
      const { action, phase, seconds, token: key } = req.body;
      if (action === 'start') {
        if (recording || active || experimentRunner.isBusy() || discovering())
          throw bad('Recorder or experiment active');
        recording = {
          phase,
          owner: hash(key),
          start: Date.now(),
          expires: Date.now() + seconds * 1000,
          rows: [],
          timer: setTimeout(discard, seconds * 1000),
          full: false,
        };
        return status();
      }
      if (recording && Date.now() > recording.expires) discard();
      if (!recording || recording.owner !== hash(key)) throw bad('Inactive or wrong recorder owner');
      if (action === 'discard') {
        discard();
        return status();
      }
      if (experimentRunner.isBusy()) throw bad('Wait for checkout completion');
      if (action === 'mark') {
        recording.phase = phase;
        return status();
      }
      if (!recording.rows.some((r) => r.phase === 'incident') || recording.full)
        throw bad('Empty or incomplete recording. Discard and repeat a shorter workload.');
      const result = create(
        normalize(
          'native',
          JSON.stringify({ schema: 1, meta: { environment: 'local' }, events: recording.rows }),
        ),
        key,
      );
      discard();
      return result;
    },
  );
  app.post(
    base,
    { schema: { tags, body: input, summary: 'Validate and store sanitized evidence' } },
    async (req) => {
      let e: Evidence;
      try {
        e = normalize(req.body.format, req.body.raw, req.body.keep);
      } catch {
        throw new ApiError(
          400,
          'INVALID_EVIDENCE',
          'Check format, timestamp units, schema, event limits and checksum',
        );
      }
      return create(e, req.body.token);
    },
  );
  app.get(
    base,
    {
      schema: {
        tags,
        querystring: z.object({
          q: z.string().max(48).default(''),
          status: z.string().max(40).optional(),
          page: z.coerce.number().int().min(1).max(100).default(1),
        }),
      },
    },
    async (req) => {
      const { q, status, page } = req.query;
      return db
        .prepare(
          "SELECT id,title,status,modified,json_extract(body,'$.meta.application') AS application,json_extract(body,'$.description') AS services,json_extract(body,'$.stats') AS stats FROM incident WHERE instr(lower(title||json_extract(body,'$.description')),lower(?))>0 AND (? IS NULL OR status=?) ORDER BY modified DESC LIMIT 10 OFFSET ?",
        )
        .all(q, status ?? null, status ?? null, (page - 1) * 10)
        .map((r) => ({ ...r, ...JSON.parse(String(r.stats)), stats: undefined }));
    },
  );
  app.get(base + '/:id', { schema: { tags, params } }, async (req) => {
    const d = read(req.params.id);
    return { ...d, events: undefined, analysis: analyze(d.events) };
  });
  for (const part of ['timeline', 'hypotheses', 'export', 'fidelity'] as const)
    app.get(base + '/:id/' + part, { schema: { tags, params } }, async (req) => {
      const d = read(req.params.id),
        a = analyze(d.events);
      return part === 'export'
        ? bundle(d.id, d.meta, d.events)
        : part === 'timeline'
          ? a.points
          : part === 'hypotheses'
            ? a.hypotheses
            : d.studies;
    });
  for (const action of [
    'archive',
    'promote',
    'cancel',
    'generate',
    'replay',
    'calibrate',
    'minimize',
    'study',
    'regress',
  ] as const) {
    app.post(
      base + '/:id/' + action,
      {
        schema: {
          tags,
          params,
          body: auth.extend({ options: settings.optional() }),
          summary: action + ' local incident',
        },
      },
      async (req, res) => {
        const d = read(req.params.id, req.body.token),
          a = analyze(d.events);
        if (action === 'cancel' && active?.id === d.id) return { accepted: experimentRunner.cancel(d.id) };
        if (d.status === 'ARCHIVED' || d.status === 'REPLAYING' || action === 'cancel')
          throw bad('Unavailable in current state');
        if (action === 'archive') {
          d.status = 'ARCHIVED';
          save(d);
          return { status: d.status };
        }
        if (action === 'promote') {
          const s = d.studies.at(-1);
          if (
            d.status !== 'REPRODUCED' ||
            !s ||
            s.outcome !== 'REPRODUCED' ||
            s.confirmed === undefined ||
            (s.stop && s.stop !== 'budget') ||
            s.trials.some((t) => !t.cleanup)
          )
            throw bad('Repeated clean matches required');
          const chosen = s.trials[s.minimum ?? s.confirmed]!;
          d.regression = {
            incident: d.id,
            plan: chosen.plan,
            study: d.studies.length - 1,
            failure: a.symptoms,
            expectation: 'Original failure signature absent and healthy checkout',
            limitations: 'Local synthetic checkout only. Similarity does not establish cause.',
          };
          save(d);
          return d.regression;
        }
        const o = req.body.options;
        if (!o) throw bad('Confirm approved local connections');
        if (action === 'generate') {
          d.plans = generate(a, o);
          if (!d.plans.length) throw bad('No supported hypothesis within approved links and timing limits');
          d.status = 'SCENARIO_GENERATED';
          save(d);
          return d.plans;
        }
        const plan = action === 'regress' ? d.regression?.plan : d.plans[o.candidate];
        if (!plan || !plan.faults.every((f) => o.approved.includes(f.connection)))
          throw bad('Generate and approve this candidate first');
        if (
          active ||
          recording ||
          discovering() ||
          experimentRunner.isBusy() ||
          benchmarkRunner.isBusy() ||
          minimizerEngine.isBusy() ||
          load('journal')
        )
          throw bad('Runner busy, recording or recovery pending');
        if (d.studies.length >= 8 || o.maxRequests < plan.count + 2) throw bad('Study or request limit');
        const s: Study = { options: o, trials: [], reserved: 0, began: Date.now() };
        d.studies.push(s);
        d.status = 'REPLAYING';
        save(d);
        const done = experimentRunner
          .withCheckout(d.id, (signal) => execute(s, action, plan, a.symptoms, signal, () => save(d)))
          .catch(() => {
            s.stop = 'infrastructure';
          })
          .finally(() => {
            if (s.best !== undefined)
              d.stats.best = Math.max(d.stats.best ?? 0, s.trials[s.best]!.comparison!.score!);
            d.status = s.outcome ?? 'INCONCLUSIVE';
            active = undefined;
            save(d);
          });
        active = { id: d.id, done };
        return res.status(202).send({ id: d.id, status: 'REPLAYING' });
      },
    );
  }
};
