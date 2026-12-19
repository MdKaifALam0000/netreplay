import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ApiError } from '../errors/api-error.js';
import { experimentRunner } from '../services/experiment-runner.js';
import { benchmarkRunner } from '../services/benchmark-runner.js';
import { minimizerEngine } from '../services/minimizer.js';
import { load } from '../services/checkout/runner.js';
import { config, hash, presets, space, spec, strategies } from './space.js';
import { Session, create, execute, summary } from './session.js';

let active: Session | undefined;
export const discovering = () => !!active;
export const discoveryRoutes: FastifyPluginAsyncZod = async (app) => {
  const db = new DatabaseSync('data/discovery.db');
  db.exec(`CREATE TABLE IF NOT EXISTS campaign(id TEXT PRIMARY KEY,created INTEGER NOT NULL,owner TEXT NOT NULL,body TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS by_creation ON campaign(created DESC);
 CREATE TABLE IF NOT EXISTS regression(id TEXT PRIMARY KEY,session TEXT NOT NULL REFERENCES campaign(id),body TEXT NOT NULL);
 PRAGMA user_version=1;`);
  const save = (s: Session) =>
    db.prepare('UPDATE campaign SET body=? WHERE id=?').run(JSON.stringify(s), s.id);
  for (const r of db
    .prepare(
      "SELECT body FROM campaign WHERE json_extract(body,'$.state') IN ('running','pausing','cancelling')",
    )
    .all()) {
    const s: Session = JSON.parse(String(r.body));
    if (s.current) {
      s.current.outcome = 'interrupted';
      s.rows.push(s.current);
      delete s.current;
    }
    s.state = 'interrupted';
    s.reason = 'Inspect checkout evidence before starting a new campaign';
    save(s);
  }
  let done: Promise<void> | undefined;
  app.addHook('onClose', async () => {
    if (active) {
      active.state = 'pausing';
      await done;
    }
    db.close();
  });
  const base = '/api/v1/checkout/discovery/sessions',
    tags = ['Failure discovery'];
  const params = z.object({ id: z.string().uuid() });
  const token = z.string().uuid();
  const fp = z.string().regex(/^[0-9a-f]{64}$/);
  const page = z.object({ offset: z.coerce.number().int().min(0).max(100000).default(0) });
  function get(id: string, key?: string): Session {
    const r = db.prepare('SELECT owner,body FROM campaign WHERE id=?').get(id);
    if (!r) throw new ApiError(404, 'NOT_FOUND', 'Unknown session');
    if (key && hash(key) !== r.owner) throw new ApiError(403, 'FORBIDDEN', 'Invalid session owner');
    return JSON.parse(String(r.body));
  }
  function estimate(c: z.infer<typeof config>) {
    try {
      return {
        size: space(c).size,
        budget: c.budget,
        controls: c.concurrency.length,
        limited: space(c).size + c.concurrency.length > c.budget || space(c).size > c.maxCandidates,
      };
    } catch {
      throw new ApiError(400, 'INVALID_SPACE', 'Reduce dimensions or select bounded exploration');
    }
  }
  app.get(base, { schema: { tags, querystring: page } }, async (req) => {
    const rows = db
      .prepare(
        "SELECT id,created,json_extract(body,'$.state') AS state,json_extract(body,'$.config.name') AS name FROM campaign ORDER BY created DESC LIMIT 20 OFFSET ?",
      )
      .all(req.query.offset);
    return { rows, presets, strategies };
  });
  app.post(base + '/estimate', { schema: { tags, body: config } }, async (req) => estimate(req.body));
  app.post(base, { schema: { tags, body: z.object({ config, token }).strict() } }, async (req) => {
    const c = req.body.config,
      info = estimate(c),
      s = create(c);
    db.prepare('INSERT INTO campaign VALUES(?,?,?,?)').run(
      s.id,
      s.created,
      hash(req.body.token),
      JSON.stringify(s),
    );
    return { id: s.id, ...info };
  });
  app.get(base + '/:id', { schema: { tags, params } }, async (req) => {
    const s = get(req.params.id);
    return {
      ...s,
      ...summary(s),
      limitations:
        'Synthetic checkout. Fingerprints group symptoms. Repeated observations are not guarantees.',
      reproduce: 'Use the original or promoted checkout specification on the same lab version.',
    };
  });
  app.get(base + '/library/list', { schema: { tags, querystring: page } }, async (req) => ({
    scenarios: db
      .prepare('SELECT body FROM regression ORDER BY rowid DESC LIMIT 20 OFFSET ?')
      .all(req.query.offset)
      .map((r) => JSON.parse(String(r.body))),
  }));
  app.post(
    base + '/library/:fingerprint/run',
    { schema: { tags, params: z.object({ fingerprint: fp }), body: z.object({ token }).strict() } },
    async (req) => {
      const r = db.prepare('SELECT body FROM regression WHERE id=?').get(req.params.fingerprint);
      if (!r) throw new ApiError(404, 'NOT_FOUND', 'Unknown regression');
      const entry = JSON.parse(String(r.body)),
        s = create(config.parse(entry.config));
      s.regression = entry.id;
      s.queue = [
        { phase: 'baseline', faults: [], concurrency: entry.scenario.concurrency },
        {
          phase: 'replay',
          target: entry.fingerprint,
          faults: entry.scenario.faults,
          concurrency: entry.scenario.concurrency,
        },
      ];
      db.prepare('INSERT INTO campaign VALUES(?,?,?,?)').run(
        s.id,
        s.created,
        hash(req.body.token),
        JSON.stringify(s),
      );
      return { id: s.id };
    },
  );
  app.post(
    base + '/:id/:action',
    {
      schema: {
        tags,
        params: params.extend({
          action: z.enum(['start', 'pause', 'resume', 'cancel', 'promote', 'reproduce', 'minimize']),
        }),
        body: z.object({ token, fingerprint: fp.optional() }).strict(),
      },
    },
    async (req) => {
      const { id, action } = req.params;
      const stored = get(id, req.body.token);
      const s = active?.id === id ? active : stored;
      const conflict = () =>
        new ApiError(409, 'CONFLICT', 'Invalid transition, occupied runner or unresolved checkout journal');
      if (action === 'pause' || action === 'cancel') {
        if (s.state === 'running' || (action === 'cancel' && s.state === 'pausing')) {
          s.state = action === 'pause' ? 'pausing' : 'cancelling';
          if (action === 'cancel' && s.current) experimentRunner.cancel(s.current.id);
        } else if (action === 'cancel' && ['created', 'paused'].includes(s.state)) {
          s.state = 'cancelled';
          s.ended = Date.now();
        } else throw conflict();
        save(s);
      } else if (action === 'promote') {
        const f = s.corpus[req.body.fingerprint ?? ''];
        if (!f?.verification.eligible || active === s) throw conflict();
        const entry = {
          id: hash([id, f.fingerprint]),
          source: id,
          fingerprint: f.fingerprint,
          version: s.version,
          engine: s.engine,
          expectation: 'No configured predicate match',
          config: s.config,
          verification: f.verification,
          scenario: spec(s.config, f.best ?? f.original),
        };
        db.exec('BEGIN');
        try {
          db.prepare('INSERT OR IGNORE INTO regression VALUES(?,?,?)').run(
            entry.id,
            id,
            JSON.stringify(entry),
          );
          f.promotion = entry.id;
          save(s);
          db.exec('COMMIT');
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
        return entry;
      } else {
        if (
          active ||
          experimentRunner.isBusy() ||
          benchmarkRunner.isBusy() ||
          minimizerEngine.isBusy() ||
          load('journal')
        )
          throw conflict();
        if (action === 'reproduce' || action === 'minimize') {
          const f = s.corpus[req.body.fingerprint ?? ''];
          if (!f || !['completed', 'exhausted'].includes(s.state) || s.rows.length >= s.config.budget)
            throw conflict();
          if (action === 'reproduce')
            s.queue.push({
              phase: 'replay',
              target: f.fingerprint,
              faults: f.original.faults,
              concurrency: f.original.concurrency,
            });
          else {
            if (
              !f.verification.eligible ||
              s.rows.filter((r) => r.phase === 'reduce').length + 2 > s.config.minimize
            )
              throw conflict();
            const a = f.best ?? f.original;
            const faults = a.faults.map((p) =>
              p.ms ? { ...p, ms: Math.max(1, Math.floor(p.ms / 2)) } : p,
            );
            if (hash(faults) === hash(a.faults)) throw conflict();
            for (let i = 0; i < 2; i++)
              s.queue.push({ phase: 'reduce', target: f.fingerprint, faults, concurrency: a.concurrency });
          }
        } else if (s.state !== (action === 'start' ? 'created' : 'paused')) throw conflict();
        s.started ??= Date.now();
        delete s.ended;
        delete s.reason;
        s.state = 'running';
        active = s;
        done = execute(s, () => save(s))
          .catch(() => app.log.error('Discovery persistence failed'))
          .finally(() => {
            active = undefined;
          });
      }
      return { id, state: s.state };
    },
  );
};
