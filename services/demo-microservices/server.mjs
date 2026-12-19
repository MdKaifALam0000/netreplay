import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';
import { transition, update, admit, finish, backoff } from './domain.mjs';

const role = process.env.ROLE;
const db = new DatabaseSync('/data/demo.db');
db.exec(`PRAGMA busy_timeout=3000;
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS ledger(ns TEXT, role TEXT, data TEXT, PRIMARY KEY(ns,role));
CREATE TABLE IF NOT EXISTS spans(ns TEXT,data TEXT);`);
const read = (ns, r = role) =>
  JSON.parse(db.prepare('SELECT data FROM ledger WHERE ns=? AND role=?').get(ns, r)?.data ?? '{}');
function save(ns, data) {
  db.prepare('INSERT OR REPLACE INTO ledger VALUES(?,?,?)').run(ns, role, JSON.stringify(data));
}
function span(ns, data) {
  const end = Date.now();
  db.prepare('INSERT INTO spans VALUES(?,?)').run(
    ns,
    JSON.stringify({ ...data, end, ms: end - data.start }),
  );
}
const ports = { order: 8701, payment: 8702, inventory: 8703, notification: 8704 };
const breakers = new Map();
async function call(input, destination, op, compensating = false) {
  const { ns, id, traceId, mode } = input;
  const policy = mode === 'resilient' && role === 'order' && !compensating;
  const key = ns + destination;
  if (!breakers.has(key)) {
    if (breakers.size >= 256) breakers.delete(breakers.keys().next().value);
    breakers.set(key, { state: 'CLOSED', failures: 0 });
  }
  const b = breakers.get(key);
  for (let attempt = 0; attempt < (policy ? 3 : 1); attempt++) {
    const delay = attempt ? backoff(attempt - 1, Number(id.slice(1))) : 0;
    if (delay) await wait(delay);
    const requestId = randomUUID();
    const s = {
      traceId,
      id,
      requestId,
      parent: input.requestId,
      source: role,
      destination,
      op,
      attempt,
      delay,
      start: Date.now(),
      before: policy ? b.state : null,
      status: 0,
    };
    if (policy && !admit(b, s.start)) {
      if (!attempt) input.skipped = destination;
      span(ns, { ...s, error: 'OPEN', state: b.state, failures: b.failures });
      return false;
    }
    if (policy) s.probe = b.state === 'HALF_OPEN';
    try {
      const res = await fetch('http://links:' + ports[destination] + '/' + op, {
        method: 'POST',
        body: JSON.stringify({ ...input, requestId }),
        redirect: 'error',
        headers: { connection: 'close' },
        signal: AbortSignal.timeout(destination === 'order' ? 4200 : 260),
      });
      s.status = res.status;
      await res.text();
      if (!res.ok) s.error = 'HTTP';
    } catch (e) {
      s.error = e.name === 'TimeoutError' ? 'TIMEOUT' : 'CONNECTION';
    }
    if (policy) finish(b, !s.error || s.status === 409, Date.now());
    span(ns, { ...s, state: policy ? b.state : null, failures: policy ? b.failures : null });
    if (!s.error || s.status === 409) return !s.error;
  }
  return false;
}

async function checkout(input) {
  const { id, ns, mode } = input;
  const existing = read(ns)[id];
  if (existing) return existing.state === 'CONFIRMED';
  const order = { id, state: 'PENDING', history: [{ state: 'PENDING', at: Date.now() }] };
  function commit(next) {
    if (next) transition(order, next);
    save(ns, { ...read(ns), [id]: order });
  }
  commit();
  const reserved = await call(input, 'inventory', 'reserve');
  if (reserved) {
    commit('INVENTORY_RESERVED');
    commit('PAYMENT_PENDING');
    if (await call(input, 'payment', 'charge')) {
      commit('PAYMENT_COMPLETED');
      commit('CONFIRMED');
      order.notified = await call(input, 'notification', 'notify');
      commit();
      return mode === 'resilient' || order.notified;
    }
  }
  if (mode === 'basic') commit('FAILED');
  else {
    commit('COMPENSATION_PENDING');
    order.refund =
      !reserved || input.skipped === 'payment' || (await call(input, 'payment', 'refund', true));
    order.release = input.skipped === 'inventory' || (await call(input, 'inventory', 'release', true));
    commit(order.refund && order.release ? 'CANCELLED' : undefined);
  }
  return false;
}

const operations = {
  gateway: '/api/orders',
  order: '/checkout',
  inventory: '/reserve',
  payment: '/charge',
  notification: '/notify',
};
const uuid = /^[0-9a-f-]{36}$/;
const server = http.createServer(async (req, res) => {
  const send = (status, data) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
  try {
    if (req.url === '/health') return send(200, { role });
    if (role === 'gateway' && req.method === 'GET') {
      if (req.url === '/api/products') return send(200, [{ sku: 'book', units: 8, cents: 4200 }]);
      const [, ns, id] = req.url.match(/^\/api\/transactions\/([0-9a-f-]{36})(?:\/(o\d))?$/) ?? [];
      if (!ns) return send(404, {});
      if (id) return send(200, read(ns, 'order')[id] ?? null);
      const snapshot = Object.fromEntries(Object.keys(ports).map((r) => [r, read(ns, r)]));
      snapshot.spans = db
        .prepare('SELECT data FROM spans WHERE ns=? LIMIT 500')
        .all(ns)
        .map((r) => JSON.parse(r.data));
      return send(200, snapshot);
    }
    if (
      req.method !== 'POST' ||
      !(
        req.url === operations[role] ||
        (role === 'payment' && req.url === '/refund') ||
        (role === 'inventory' && req.url === '/release')
      )
    )
      return send(404, {});
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 1024) return send(413, {});
    }
    const input = JSON.parse(body);
    const { ns, id, mode, traceId, requestId, decline } = input;
    if (
      ![ns, traceId, requestId].every((x) => typeof x === 'string' && uuid.test(x)) ||
      typeof id !== 'string' ||
      !/^o[0-9]$/.test(id) ||
      !['basic', 'resilient'].includes(mode) ||
      typeof decline !== 'boolean'
    )
      return send(400, {});
    if (role === 'gateway') {
      const start = Date.now();
      const ok = await call(input, 'order', 'checkout');
      span(ns, {
        id,
        traceId,
        requestId,
        parent: null,
        source: 'workload',
        destination: 'gateway',
        op: 'place',
        start,
        status: ok ? 201 : 502,
        error: ok ? null : 'HTTP',
      });
      return send(ok ? 201 : 502, { ns, id, traceId });
    }
    if (role === 'order') return send((await checkout(input)) ? 201 : 409, { id });
    const ledger = read(ns);
    const ok = update(ledger, role, req.url.slice(1), input);
    save(ns, ledger);
    return send(ok ? 200 : 409, { id });
  } catch {
    return send(400, { error: 'Invalid request or unavailable ledger' });
  }
});
server.requestTimeout = 5000;
server.maxConnections = 32;
server.listen(3000);
