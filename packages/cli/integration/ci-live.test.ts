import { expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/index.js';
import { EXIT_CODES } from '../src/exit-codes.js';

it('runs the checked-in CI suite against the selected live API', async () => {
  const reports = mkdtempSync(join(tmpdir(), 'netreplay-ci-'));
  const code = await runCli([
    'ci', 'run', '--config', 'netreplay-ci.json',
    '--api-url', process.env.NETREPLAY_API_URL || 'http://127.0.0.1:3100',
    '--report-json', join(reports, 'ci.json'),
    '--report-md', join(reports, 'ci.md'),
    '--quiet',
  ]);
  expect(code).toBe(EXIT_CODES.SUCCESS);
}, 60000);
