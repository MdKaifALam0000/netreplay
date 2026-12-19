import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admit, finish, transition, update, backoff } from './domain.mjs';

test('terminal states cannot be skipped or reopened', () => {
  const order = { state: 'PENDING', history: [] };
  assert.throws(() => transition(order, 'CONFIRMED'));
  for (const state of ['INVENTORY_RESERVED', 'PAYMENT_PENDING', 'PAYMENT_COMPLETED', 'CONFIRMED'])
    transition(order, state);
  assert.throws(() => transition(order, 'FAILED'));
});
test('eight units, repeated reserves and releases', () => {
  const data = {};
  for (let i = 0; i < 9; i++) assert.equal(update(data, 'inventory', 'reserve', { id: 'o' + i }), i < 8);
  assert.ok(update(data, 'inventory', 'reserve', { id: 'o0' }));
  for (let i = 0; i < 2; i++) assert.ok(update(data, 'inventory', 'release', { id: 'o0' }));
  assert.ok(update(data, 'inventory', 'reserve', { id: 'o8' }));
  assert.equal(data.o8.attempts.at(-1).remaining, 0);
  assert.equal(update(data, 'inventory', 'reserve', { id: 'o0' }), false);
});
test('charge and refund are idempotent', () => {
  const data = {};
  for (const op of ['charge', 'charge', 'refund', 'refund'])
    assert.ok(update(data, 'payment', op, { id: 'o0' }));
  assert.equal(data.o0.charges, 1);
  assert.equal(data.o0.status, 'REFUNDED');
  assert.equal(update(data, 'payment', 'charge', { id: 'o0' }), false);
});
test('duplicate receipt delivery recorded', () => {
  const data = {};
  for (let i = 0; i < 2; i++) update(data, 'notification', 'notify', { id: 'o0' });
  assert.equal(data.o0.duplicates, 1);
});
test('bounded retry delay and a single probe after cooldown', () => {
  const b = { state: 'CLOSED', failures: 0 };
  assert.equal(backoff(1, 3), 43);
  assert.ok(backoff(0, 3) < backoff(1, 3));
  for (let i = 0; i < 3; i++) finish(b, false, i);
  finish(b, false, 10);
  assert.equal(admit(b, 450), false);
  assert.equal(admit(b, 460), true);
  assert.equal(b.state, 'HALF_OPEN');
  assert.equal(admit(b, 461), false);
  finish(b, true, 480);
  assert.equal(b.state, 'CLOSED');
});
