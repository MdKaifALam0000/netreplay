// Mutations are synchronous and committed before the HTTP response is written.
const edges = {
  PENDING: ['INVENTORY_RESERVED', 'FAILED', 'COMPENSATION_PENDING'],
  INVENTORY_RESERVED: ['PAYMENT_PENDING'],
  PAYMENT_PENDING: ['PAYMENT_COMPLETED', 'FAILED', 'COMPENSATION_PENDING'],
  PAYMENT_COMPLETED: ['CONFIRMED'],
  COMPENSATION_PENDING: ['CANCELLED'],
};
export function transition(order, state) {
  if (!edges[order.state]?.includes(state)) throw Error('Invalid transition');
  order.state = state;
  order.history.push({ state, at: Date.now() });
}

export function update(ledger, service, op, { id, requestId, traceId, decline }) {
  const item = (ledger[id] ??= { id, attempts: [] });
  const at = Date.now();
  const attempt = { at, requestId, traceId, op };
  item.attempts.push(attempt);
  if (service === 'inventory') {
    const stock = () => 8 - Object.values(ledger).filter((row) => row.reserved).length;
    if (op === 'release') {
      item.released = !!(item.released || item.reserved);
      item.closed = true;
      item.reserved = false;
    } else if (!item.reserved && !item.closed && stock() > 0) {
      item.reserved = true;
      item.firstReserve = at;
    }
    attempt.remaining = stock();
    attempt.ok = op === 'release' || item.reserved === true;
  } else if (service === 'payment') {
    item.paymentId = 'pay-' + id;
    item.amount = 4200;
    item.charges ??= 0;
    if (op === 'refund') item.status = item.charges ? 'REFUNDED' : 'VOID';
    else if (!item.status) {
      item.status = decline ? 'DECLINED' : 'CHARGED';
      if (!decline) item.charges++;
    }
    attempt.status = item.status;
    attempt.ok = op === 'refund' || item.status === 'CHARGED';
  } else {
    item.duplicates = (item.duplicates ?? 0) + Number(!!item.delivered);
    item.delivered = true;
    attempt.ok = true;
  }
  return attempt.ok;
}

export function admit(b, now) {
  if (b.state === 'OPEN' && now >= b.until) b.state = 'HALF_OPEN';
  if (b.state === 'OPEN' || (b.state === 'HALF_OPEN' && b.probing)) return false;
  if (b.state === 'HALF_OPEN') b.probing = true;
  return true;
}
export function finish(b, ok, now) {
  if (b.state === 'OPEN') return;
  b.probing = false;
  b.failures = ok ? 0 : b.failures + 1;
  if (ok) b.state = 'CLOSED';
  else if (b.failures >= 4 || b.state === 'HALF_OPEN') {
    b.state = 'OPEN';
    b.until = now + 450;
  }
}
export const backoff = (attempt, seed) => 20 * 2 ** attempt + (seed % 13);
