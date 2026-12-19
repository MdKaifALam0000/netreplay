import { z } from 'zod';

export const destinations = ['order', 'payment', 'inventory', 'notification'] as const;
export const dependency = z.enum([
  'gateway-to-order',
  'order-to-payment',
  'order-to-inventory',
  'order-to-notification',
]);
export const links = destinations.map((destination, i) => ({
  id: dependency.options[i]!,
  source: i ? 'order' : 'gateway',
  destination,
  proxyId: 'checkout-' + destination,
  listen: '0.0.0.0:' + (8701 + i),
  upstream: destination + ':3000',
  engineId: 'toxiproxy',
  supportedFaults: ['latency', 'timeout', 'reset'],
}));
const fault = z
  .object({
    connection: dependency,
    type: z.enum(['latency', 'timeout', 'reset']),
    ms: z.number().int().min(1).max(2000).optional(),
    stream: z.enum(['upstream', 'downstream']).default('downstream'),
  })
  .strict()
  .refine((f) => (f.type === 'reset' ? f.ms === undefined : f.ms !== undefined));
export type Fault = z.infer<typeof fault>;
const predicate = z.enum([
  'failed',
  'invariant',
  'duplicate',
  'retained',
  'slow',
  'amplification',
  'notification',
]);
const latency = (ms: number): Fault => ({
  connection: 'order-to-payment',
  type: 'latency',
  ms,
  stream: 'downstream',
});
const inventory: Fault = { connection: 'order-to-inventory', type: 'reset', stream: 'upstream' };
const notification: Fault = { connection: 'order-to-notification', type: 'reset', stream: 'upstream' };
const lost: Fault = { connection: 'order-to-payment', type: 'timeout', ms: 700, stream: 'downstream' };
function scenario(
  name: string,
  expected: string,
  faults: Fault[],
  test: z.infer<typeof predicate>,
  count = 1,
  concurrency = 1,
) {
  return {
    name,
    expected,
    faults,
    predicate: test,
    count,
    concurrency,
    version: 1,
    engine: 'toxiproxy',
    cleanup: 'remove owned toxics and verify',
    limits: { orders: 8, concurrency: 3, deadlineMs: 90000 },
    application: 'Synthetic retail checkout',
  };
}
export const catalog = {
  baseline: scenario('Checkout control', 'One reservation, charge and receipt', [], 'invariant'),
  'slow-payment': scenario(
    'Slow payment gateway',
    'Checkout latency grows before the payment deadline',
    [latency(180)],
    'slow',
  ),
  'response-loss': scenario(
    'Missing payment acknowledgement',
    'Compare server charges with timed out attempts',
    [lost],
    'failed',
  ),
  inventory: scenario('Warehouse unavailable', 'Stock cannot be reserved', [inventory], 'failed'),
  notification: scenario(
    'Receipt interruption',
    'Check order state despite a missing receipt',
    [notification],
    'notification',
  ),
  compound: scenario(
    'Checkout cascade',
    'Find links necessary for checkout failure',
    [
      latency(500),
      { connection: 'order-to-inventory', type: 'latency', ms: 80, stream: 'downstream' },
      notification,
    ],
    'failed',
  ),
  retries: scenario(
    'Payment retry pressure',
    'Concurrent requests can amplify traffic',
    [lost],
    'amplification',
    4,
    2,
  ),
  'payment-recovery': scenario(
    'Payment circuit recovery',
    'Observe payment half-open probe',
    [lost],
    'failed',
    4,
  ),
  recovery: scenario(
    'Warehouse recovery',
    'Observe open circuit and recovery probe',
    [inventory],
    'failed',
    4,
  ),
  concurrent: scenario(
    'Checkout queue',
    'Measure tail latency with concurrent checkouts',
    [latency(160)],
    'slow',
    6,
    3,
  ),
};
export const request = z
  .object({
    scenario: z.enum(Object.keys(catalog) as [keyof typeof catalog, ...(keyof typeof catalog)[]]),
    mode: z.enum(['basic', 'resilient']).default('resilient'),
    action: z.enum(['run', 'compare', 'minimize']).default('run'),
    count: z.number().int().min(1).max(8).optional(),
    concurrency: z.number().int().min(1).max(3).optional(),
    workload: z.enum(['checkout', 'duplicate', 'decline']).default('checkout'),
    predicate: predicate.optional(),
    threshold: z.number().min(0).max(5000).optional(),
    faults: z
      .array(fault)
      .max(4)
      .refine((a) => new Set(a.map((f) => f.connection)).size === a.length)
      .optional(),
  })
  .strict();
export function resolve(input: z.infer<typeof request>) {
  const spec = { ...catalog[input.scenario], ...input };
  return {
    ...spec,
    threshold:
      spec.threshold ?? (spec.predicate === 'slow' ? 120 : spec.predicate === 'amplification' ? 1 : 0),
  };
}
export type Spec = ReturnType<typeof resolve>;
