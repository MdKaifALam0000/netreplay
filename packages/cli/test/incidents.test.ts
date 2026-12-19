import { it, expect, vi, afterEach } from 'vitest';
import { runCli } from '../src/index.js';
import { CliApiClient } from '../src/client.js';
import { regressionPassed, describeIncident } from '../src/commands/incidents.js';
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
it('declines nonlocal incident destinations without fetching', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch');
  expect(await runCli(['--api-url', 'https://example.invalid', 'incidents', 'list'])).not.toBe(0);
  expect(fetch).not.toHaveBeenCalled();
});
it('sends only selected evidence and owner to the incident route', async () => {
  const token = '22222222-2222-4222-8222-222222222222';
  vi.stubEnv('NETREPLAY_INCIDENT_TOKEN', token);
  const send = vi.spyOn(CliApiClient.prototype, 'incidents').mockResolvedValue({ id: 'saved' });
  expect(
    await runCli(['incidents', 'import', 'fixtures/incidents/synthetic-ambiguous.json', 'native']),
  ).toBe(0);
  expect(send).toHaveBeenCalledWith('', {
    format: 'native',
    token,
    raw: expect.stringContaining('TIMEOUT'),
  });
});
it('requires repeated clean passes for CI and describes the evidence', () => {
  const trial = {
    purpose: 'confirmation',
    cleanup: true,
    result: 'passing',
    comparison: { components: [{ dimension: 'failureRate', replay: 0 }], score: 0.5, coverage: 0.8 },
  };
  expect(regressionPassed({ trials: [trial] })).toBe(false);
  expect(regressionPassed({ trials: [trial, trial] })).toBe(true);
  expect(regressionPassed({ trials: [trial, { ...trial, cleanup: false }] })).toBe(false);
  expect(
    describeIncident('study', { id: 'i', status: 'NOT_REPRODUCED', study: { trials: [trial] } }),
  ).toContain('80.0%');
});
