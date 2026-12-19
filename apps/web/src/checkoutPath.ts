export const checkoutPath = '/checkout';

// Only the local main dashboard uses the isolated lab API on its loopback port.
export function checkoutApiBase(path: string, origin: string, fallback: string): string {
  const main = origin === 'http://localhost:5173' || origin === 'http://127.0.0.1:5173';
  const checkout = path === '/api/v1/checkout' || path.startsWith('/api/v1/checkout/');
  return main && checkout ? 'http://127.0.0.1:13100' : fallback;
}
