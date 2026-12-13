import { afterEach, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '../src/api/client';
import { useRunEvents, useRunRequests } from '../src/api/hooks';

afterEach(() => { vi.restoreAllMocks(); });

it('fetches final measurements and catches a delayed audit entry after polling stops', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const base = { runId: 'run', timestamp: new Date().toISOString() };
  const rows = Array.from({ length: 10 }, (_, i) => ({
    ...base, id: String(i), requestIndex: i + 1, outcome: 'success' as const, latencyMs: 300,
  }));
  const cleanup = { ...base, id: 'a', eventType: 'fault_removed', details: { status: 'cleaned' } };
  const done = { ...base, id: 'b', eventType: 'state_change', details: { to: 'completed' } };
  const requests = vi.spyOn(apiClient, 'getRunRequests')
    .mockResolvedValueOnce(rows.slice(0, 8)).mockResolvedValue(rows);
  const events = vi.spyOn(apiClient, 'getRunEvents')
    .mockResolvedValueOnce([]).mockResolvedValueOnce([cleanup]).mockResolvedValue([cleanup, done]);
  const hook = renderHook((active: boolean) => ({
    rows: useRunRequests('run', active).data,
    events: useRunEvents('run', active).data,
  }), {
    initialProps: true,
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(hook.result.current.rows).toHaveLength(8));
  hook.rerender(false);
  await waitFor(() => expect(hook.result.current.events).toEqual([cleanup, done]));
  expect(hook.result.current.rows).toEqual(rows);
  expect(requests).toHaveBeenCalledTimes(2);
  expect(events).toHaveBeenCalledTimes(3);
  hook.unmount();
  client.clear();
});
