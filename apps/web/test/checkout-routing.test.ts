import { expect, it } from 'vitest';
import { checkoutApiBase, checkoutPath } from '../src/checkoutPath';

it('keeps checkout navigation local and routes only lab requests to the demo', () => {
  expect(checkoutPath).toBe('/checkout');
  for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
    for (const path of ['/api/v1/checkout', '/api/v1/checkout/id', '/api/v1/checkout/id/cancel']) {
      expect(checkoutApiBase(path, origin, '')).toBe('http://127.0.0.1:13100');
    }
    for (const path of ['/api/v1/health', '/api/v1/runs', '/api/v1/checkout-other']) {
      expect(checkoutApiBase(path, origin, '')).toBe('');
    }
  }
  expect(checkoutApiBase('/api/v1/checkout', 'http://localhost:15173', '')).toBe('');
  expect(checkoutApiBase('/api/v1/checkout', 'https://example.invalid', '/local')).toBe('/local');
});
