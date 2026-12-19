import { createHash, createHmac, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { dependency, links } from '../services/checkout/catalog.js';

export const formats = z.enum(['native', 'json', 'jsonl', 'csv', 'otlp', 'bundle']);
export const metadata = z
  .object({
    application: z.enum(['checkout', 'other']).default('checkout'),
    version: z
      .string()
      .regex(/^\d{1,4}(\.\d{1,4}){0,3}$/)
      .optional(),
    environment: z.enum(['local', 'test', 'production', 'unknown']).default('unknown'),
  })
  .strict();
const num = z.number().finite().min(0).max(1e12);
const service = z.enum(['gateway', 'order', 'inventory', 'payment', 'notification', 'workload', 'unknown']);
const fields = z.object({
  timestamp: z.union([z.string().max(40), num.or(z.number().int().safe().nonnegative())]),
  unit: z.enum(['iso', 's', 'ms', 'us', 'ns', 'relativeMs']),
  offsetMs: z.number().int().min(-86400000).max(86400000).optional(),
  uncertaintyMs: num.optional(),
  source: service,
  destination: service.optional(),
  connection: dependency.optional(),
  kind: z.enum(['request', 'span', 'network', 'invariant', 'marker']),
  phase: z.enum(['baseline', 'incident', 'recovery']),
  op: z
    .enum(['checkout', 'place', 'reserve', 'charge', 'notify', 'refund', 'release', 'unknown'])
    .optional(),
  durationMs: num.optional(),
  status: z.number().int().min(100).max(599).optional(),
  attempt: num.int().max(100).optional(),
  error: z.enum(['TIMEOUT', 'CONNECTION', 'RESET', 'HTTP', 'OPEN', 'OTHER']).optional(),
  invariant: z
    .enum([
      'stock',
      'single-charge',
      'one-order',
      'confirmed',
      'release',
      'unmatched-charge',
      'compensation',
      'receipt-isolation',
    ])
    .optional(),
  passed: z.boolean().optional(),
  rttMs: num.optional(),
  bytes: num.optional(),
  throughputKbps: num.optional(),
  lossPct: num.max(100).optional(),
  retransmits: num.int().optional(),
  traceId: z.string().optional(),
  requestId: z.string().optional(),
  spanId: z.string().optional(),
  parent: z.string().optional(),
  transactionId: z.string().optional(),
});
export type Row = z.infer<typeof fields>;
export const retain = z
  .array(z.enum(['traceId', 'requestId', 'spanId', 'parent', 'transactionId', 'op']))
  .max(6);
export function stamp(r: Row) {
  const s = String(r.timestamp);
  if (r.unit === 'iso') {
    if (
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(Z|[+-]\d\d:\d\d)$/.test(s) ||
      !z.string().datetime({ offset: true }).safeParse(s).success
    )
      throw Error();
    return Date.parse(s);
  }
  if (!/^\d{1,20}$/.test(s)) throw Error();
  const value =
    Number(BigInt(s) / BigInt(r.unit === 'ns' ? 1000000 : r.unit === 'us' ? 1000 : 1)) *
    (r.unit === 's' ? 1000 : 1);
  if (value > 8640000000000000) throw Error();
  return value;
}
function csv(raw: string) {
  const [head, ...lines] = raw.trim().split(/\r?\n/);
  const keys = head!.split(',');
  if (raw.includes('"') || new Set(keys).size !== keys.length || !keys.includes('unit')) throw Error();
  return lines.map((line) => {
    const cells = line.split(',');
    if (cells.length !== keys.length) throw Error();
    return Object.fromEntries(
      keys.flatMap((k, i) =>
        !cells[i]
          ? []
          : [
              [
                k,
                /^(durationMs|rttMs|bytes|throughputKbps|lossPct|retransmits|offsetMs|uncertaintyMs|status|attempt)$/.test(
                  k,
                )
                  ? Number(cells[i])
                  : cells[i],
              ],
            ],
      ),
    );
  });
}
function attr(a: any[], key: string) {
  return a?.find((x) => x.key === key)?.value?.stringValue;
}
function otlp(doc: any) {
  return doc.resourceSpans.flatMap((rs: any) =>
    rs.scopeSpans.flatMap((ss: any) =>
      ss.spans.map((s: any) => {
        if (!/^\d{1,20}$/.test(s.endTimeUnixNano) || !/^\d{1,20}$/.test(s.startTimeUnixNano)) throw Error();
        return {
          kind: 'span',
          source: attr(rs.resource?.attributes, 'service.name'),
          destination: attr(s.attributes, 'peer.service'),
          timestamp: s.startTimeUnixNano,
          unit: 'ns',
          durationMs: Number(BigInt(s.endTimeUnixNano) - BigInt(s.startTimeUnixNano)) / 1e6,
          op: s.name,
          spanId: s.spanId,
          parent: s.parentSpanId,
          traceId: s.traceId,
          error: s.status?.code === 2 ? (attr(s.attributes, 'error.type') ?? 'OTHER') : undefined,
        };
      }),
    ),
  );
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export function bundle(id: string, meta: z.infer<typeof metadata>, events: Row[]) {
  const content = JSON.stringify({ meta, events });
  return {
    manifest: {
      schema: 1,
      policy: 1,
      id,
      created: new Date().toISOString(),
      version: meta.version,
      types: [...new Set(events.map((e) => e.kind))],
      bytes: Buffer.byteLength(content),
      sha256: sha(content),
    },
    content,
  };
}
function unpack(doc: any) {
  const { manifest: m, content } = z
    .object({
      manifest: z
        .object({
          schema: z.literal(1),
          policy: z.literal(1),
          id: z.string().uuid(),
          created: z.string().datetime(),
          version: z.string().optional(),
          types: z.array(fields.shape.kind),
          bytes: num,
          sha256: z.string(),
        })
        .strict(),
      content: z.string(),
    })
    .strict()
    .parse(doc);
  if (Buffer.byteLength(content) !== m.bytes || sha(content) !== m.sha256) throw Error();
  const v = z
    .object({ meta: metadata, events: z.array(fields.strict()).max(256) })
    .strict()
    .parse(JSON.parse(content));
  if (
    m.version !== v.meta.version ||
    JSON.stringify(m.types) !== JSON.stringify([...new Set(v.events.map((e) => e.kind))])
  )
    throw Error();
  return v;
}
const adapters = {
  json: (raw: string) => ({ events: JSON.parse(raw) }),
  jsonl: (raw: string) => ({
    events: raw
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l)),
  }),
  csv: (raw: string) => ({ events: csv(raw) }),
  otlp: (raw: string) => ({ events: otlp(JSON.parse(raw)) }),
  native: (raw: string) =>
    z
      .object({ schema: z.literal(1), meta: metadata.optional(), events: z.array(z.unknown()).max(256) })
      .strict()
      .parse(JSON.parse(raw)),
  bundle: (raw: string) => unpack(JSON.parse(raw)),
};
export function normalize(
  format: z.infer<typeof formats>,
  raw: string,
  keep: z.infer<typeof retain> = retain.element.options,
) {
  if (Buffer.byteLength(raw) > 196608) throw Error();
  const doc = adapters[format](raw);
  if (!Array.isArray(doc.events) || !doc.events.length || doc.events.length > 256) throw Error();
  const salt = randomUUID(),
    seen = new Set<string>(),
    events: Row[] = [];
  let dropped = 0,
    duplicates = 0;
  for (const input of doc.events) {
    const a = z.record(z.unknown()).parse(input) as Record<string, any>;
    dropped += Object.keys(a).filter((k) => !Object.hasOwn(fields.shape, k)).length;
    const r: any = {
      ...a,
      phase: a.phase ?? 'incident',
      kind: a.kind ?? (format === 'csv' ? 'network' : 'request'),
      unit: a.unit ?? 'iso',
    };
    for (const k of ['source', 'destination', 'op']) {
      if (k === 'op' && !keep.includes('op')) delete r[k];
      else if (
        (k === 'source' || r[k] !== undefined) &&
        !(k === 'op' ? fields.shape.op : service).safeParse(r[k]).success
      ) {
        r[k] = 'unknown';
        if (a[k] !== undefined) dropped++;
      }
    }
    if (!r.connection)
      r.connection = links.find((l) => l.source === r.source && l.destination === r.destination)?.id;
    if (r.connection) {
      const l = links.find((l) => l.id === r.connection);
      if (
        !l ||
        (a.source !== undefined && r.source !== l.source) ||
        (r.destination && r.destination !== l.destination)
      )
        throw Error();
      r.source = l.source;
      r.destination = l.destination;
    }
    for (const k of retain.element.options)
      if (k !== 'op' && r[k] !== undefined) {
        if (!keep.includes(k)) {
          delete r[k];
          continue;
        }
        r[k] = createHmac('sha256', salt)
          .update(z.string().min(1).max(256).parse(r[k]))
          .digest('hex')
          .slice(0, 20);
      }
    if (r.error)
      r.error = ['ECONNRESET', 'EPIPE'].includes(r.error)
        ? 'RESET'
        : r.error === 'ETIMEDOUT'
          ? 'TIMEOUT'
          : fields.shape.error.safeParse(r.error).success
            ? r.error
            : 'OTHER';
    const row = fields.parse(r);
    stamp(row);
    if (row.kind !== 'invariant' && (row.invariant !== undefined || row.passed !== undefined))
      throw Error();
    if (row.kind === 'invariant' && (!row.invariant || row.passed === undefined)) throw Error();
    const key = JSON.stringify(row);
    if (seen.has(key) && (row.spanId || row.requestId)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    events.push(row);
  }
  if (new Set(events.map((e) => e.unit === 'relativeMs')).size > 1) throw Error();
  // Reserve enough space for escaping the JSON payload in its portable envelope.
  if (Buffer.byteLength(JSON.stringify(JSON.stringify(events))) > 194000) throw Error();
  return {
    schema: 1,
    events,
    meta: metadata.parse('meta' in doc ? (doc.meta ?? {}) : {}),
    dropped,
    duplicates,
  };
}

// Read only checkout observations. Never forward the job's fault specification or journal.
export function observe(t: any, phase: Row['phase']) {
  const rows: any[] = [];
  for (const q of t.requests)
    rows.push({
      phase,
      kind: 'request',
      source: 'workload',
      op: 'place',
      timestamp: q.start,
      unit: 'ms',
      status: q.status,
      durationMs: q.ms,
      traceId: q.traceId,
      requestId: q.requestId,
    });
  for (const s of t.data.spans)
    if (s.source !== 'workload')
      rows.push({
        phase,
        kind: 'span',
        source: s.source,
        destination: s.destination,
        op: s.op,
        timestamp: s.start,
        unit: 'ms',
        durationMs: s.ms,
        traceId: s.traceId,
        spanId: s.id,
        parent: s.parent ?? undefined,
        attempt: s.attempt + 1,
        status: s.status || undefined,
        error: s.error || undefined,
      });
  for (const i of t.invariants)
    if (fields.shape.invariant.safeParse(i.invariantId).success)
      rows.push({
        phase,
        kind: 'invariant',
        timestamp: Math.max(...t.requests.map((q: any) => q.start + q.ms)),
        unit: 'ms',
        source: 'order',
        invariant: i.invariantId,
        passed: i.passed,
      });
  return rows;
}
