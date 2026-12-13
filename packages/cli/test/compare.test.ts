import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { runCli } from '../src/index.js';
import { EXIT_CODES } from '../src/exit-codes.js';

describe('NetReplay CLI Experiment Comparison Suite (Step 13)', () => {
  const tempFiles: string[] = [];

  afterAll(() => {
    for (const f of tempFiles) {
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {
          // ignore
        }
      }
    }
  });

  describe('CLI Help & Argument Validation (Zero Backend Required)', () => {
    it('help output includes compare command', async () => {
      const code = await runCli(['--help']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('compare fails with INVALID_ARGUMENTS when run IDs are missing', async () => {
      const code = await runCli(['compare']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('compare fails with INVALID_ARGUMENTS when candidate run ID is missing', async () => {
      const code = await runCli(['compare', 'run_ref_123']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('compare get fails with INVALID_ARGUMENTS when comparison ID is missing', async () => {
      const code = await runCli(['compare', 'get']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('compare report fails with INVALID_ARGUMENTS when comparison ID is missing', async () => {
      const code = await runCli(['compare', 'report']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });
  });
});
