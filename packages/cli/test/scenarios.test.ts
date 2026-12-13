import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { runCli } from '../src/index.js';
import { EXIT_CODES } from '../src/exit-codes.js';

describe('NetReplay CLI Scenarios Test Suite (Step 12)', () => {
  const tempFiles: string[] = [];

  afterAll(() => {
    for (const f of tempFiles) {
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {
          // ignore cleanup errors
        }
      }
    }
  });

  // --------------------------------------------------------------------------
  // 1. Argument Validation (Zero Backend Dependency Required)
  // --------------------------------------------------------------------------
  describe('Argument Validation', () => {
    it('scenarios get fails without scenario ID', async () => {
      const code = await runCli(['scenarios', 'get']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('scenarios validate fails without scenario ID', async () => {
      const code = await runCli(['scenarios', 'validate']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('scenarios validate fails when --file does not exist', async () => {
      const code = await runCli([
        'scenarios',
        'validate',
        'added_latency',
        '--file',
        'non_existent_file.json',
      ]);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('scenarios validate fails when --file contains invalid JSON', async () => {
      const badJsonPath = path.resolve(__dirname, 'fixtures', 'corrupt_overrides.json');
      fs.mkdirSync(path.dirname(badJsonPath), { recursive: true });
      fs.writeFileSync(badJsonPath, '{ "broken": ');
      tempFiles.push(badJsonPath);

      const code = await runCli([
        'scenarios',
        'validate',
        'added_latency',
        '--file',
        badJsonPath,
      ]);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('scenarios run fails without scenario ID', async () => {
      const code = await runCli(['scenarios', 'run']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('scenarios unknown subcommand returns EXIT_CODES.INVALID_ARGUMENTS', async () => {
      const code = await runCli(['scenarios', 'unknown_cmd']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });
  });

  // --------------------------------------------------------------------------
  // 2. Offline / Help Options
  // --------------------------------------------------------------------------
  describe('Scenario Help and Flags', () => {
    it('scenarios without subcommand prints help banner and exits 0', async () => {
      const code = await runCli(['scenarios']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('scenarios --help prints help and exits 0', async () => {
      const code = await runCli(['scenarios', '--help']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });
  });

  // --------------------------------------------------------------------------
  // 3. Dependency Handling
  // --------------------------------------------------------------------------
  describe('Dependency Availability Handling', () => {
    it('returns DEPENDENCY_UNAVAILABLE when backend is unreachable on custom port', async () => {
      const code = await runCli([
        '--api-url',
        'http://127.0.0.1:59999',
        'scenarios',
        'list',
      ]);
      expect(code).toBe(EXIT_CODES.DEPENDENCY_UNAVAILABLE);
    });
  });
});
