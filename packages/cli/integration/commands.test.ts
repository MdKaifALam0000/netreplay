import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { runCli } from '../src/index.js';
import { EXIT_CODES } from '../src/exit-codes.js';

describe('NetReplay CLI live operations', () => {
  const tempFiles: string[] = [];

  afterAll(() => {
    for (const f of tempFiles) {
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {
          // cleanup
        }
      }
    }
  });

  // --------------------------------------------------------------------------
  // 4. Doctor Diagnostics & Dependency Failure
  // --------------------------------------------------------------------------
  describe('Doctor Command', () => {
    it('executes doctor against active backend and returns success', async () => {
      const code = await runCli(['doctor']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('outputs valid uncontaminated JSON on doctor --json', async () => {
      let stdoutContent = '';
      const originalWrite = process.stdout.write;
      process.stdout.write = (chunk: any) => {
        stdoutContent += chunk.toString();
        return true;
      };

      try {
        const code = await runCli(['doctor', '--json']);
        expect(code).toBe(EXIT_CODES.SUCCESS);
        const data = JSON.parse(stdoutContent);
        expect(data.status).toBe('READY');
        expect(Array.isArray(data.checks)).toBe(true);
        expect(data.checks.length).toBeGreaterThanOrEqual(4);
      } finally {
        process.stdout.write = originalWrite;
      }
    });

    it('returns DEPENDENCY_UNAVAILABLE (code 3) when API is unreachable', async () => {
      const code = await runCli(['doctor', '--api-url', 'http://127.0.0.1:59999']);
      expect(code).toBe(EXIT_CODES.DEPENDENCY_UNAVAILABLE);
    });
  });

  // --------------------------------------------------------------------------
  // 5. Engines Commands
  // --------------------------------------------------------------------------
  describe('Engines Commands', () => {
    it('engines list outputs registered engines', async () => {
      const code = await runCli(['engines', 'list']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('engines status returns status for toxiproxy', async () => {
      const code = await runCli(['engines', 'status', 'toxiproxy']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });
  });

  let createdProfileId: string;

  // --------------------------------------------------------------------------
  // 6. Profiles Commands (CRUD & Validation)
  // --------------------------------------------------------------------------
  describe('Profiles Commands', () => {
    it('profiles list lists existing profiles', async () => {
      const code = await runCli(['profiles', 'list']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('profiles create creates a profile from a valid JSON file', async () => {
      const fixturePath = path.resolve(__dirname, '../test/fixtures/sample-profile.json');
      let stdoutContent = '';
      const originalWrite = process.stdout.write;
      process.stdout.write = (chunk: any) => {
        stdoutContent += chunk.toString();
        return true;
      };

      try {
        const code = await runCli(['profiles', 'create', '--file', fixturePath, '--json']);
        expect(code).toBe(EXIT_CODES.SUCCESS);
        const created = JSON.parse(stdoutContent);
        expect(created.id).toBeDefined();
        expect(created.name).toBe('CLI Created Test Profile');
        createdProfileId = created.id;
      } finally {
        process.stdout.write = originalWrite;
      }
    });

    it('profiles get displays the created profile', async () => {
      expect(createdProfileId).toBeDefined();
      const code = await runCli(['profiles', 'get', createdProfileId]);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });
  });

  // --------------------------------------------------------------------------
  // 7. Experiment Runs & Live Following
  // --------------------------------------------------------------------------
  describe('Experiment Run Commands', () => {
    let executedRunId: string;

    it('run --profile submits an experiment and follows to completion', async () => {
      expect(createdProfileId).toBeDefined();
      let stdoutContent = '';
      const originalWrite = process.stdout.write;
      process.stdout.write = (chunk: any) => {
        stdoutContent += chunk.toString();
        return true;
      };

      try {
        // Run and follow to completion
        const code = await runCli([
          'run',
          '--profile',
          createdProfileId,
          '--json',
        ]);
        expect(code).toBe(EXIT_CODES.SUCCESS);
        const data = JSON.parse(stdoutContent);
        expect(data.id).toBeDefined();
        expect(data.status).toBe('completed');
        executedRunId = data.id;
      } finally {
        process.stdout.write = originalWrite;
      }
    });

    it('runs list lists historical runs', async () => {
      const code = await runCli(['runs', 'list', '--limit', '5']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('runs get inspects a run by ID', async () => {
      expect(executedRunId).toBeDefined();
      const code = await runCli(['runs', 'get', executedRunId]);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('runs report exports markdown and protects against accidental overwrite', async () => {
      expect(executedRunId).toBeDefined();
      const exportPath = path.resolve(__dirname, 'test_export_report.md');
      tempFiles.push(exportPath);

      // First export succeeds
      const code1 = await runCli([
        'runs',
        'report',
        executedRunId,
        '--format',
        'markdown',
        '--output',
        exportPath,
      ]);
      expect(code1).toBe(EXIT_CODES.SUCCESS);
      expect(fs.existsSync(exportPath)).toBe(true);

      // Second export without overwrite flag is rejected
      const code2 = await runCli([
        'runs',
        'report',
        executedRunId,
        '--format',
        'markdown',
        '--output',
        exportPath,
      ]);
      expect(code2).toBe(EXIT_CODES.INVALID_ARGUMENTS);

      // Third export with --overwrite succeeds
      const code3 = await runCli([
        'runs',
        'report',
        executedRunId,
        '--format',
        'markdown',
        '--output',
        exportPath,
        '--overwrite',
      ]);
      expect(code3).toBe(EXIT_CODES.SUCCESS);
    });

    it('profiles delete deletes the created profile with --yes', async () => {
      expect(createdProfileId).toBeDefined();
      const code = await runCli(['profiles', 'delete', createdProfileId, '--yes']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });
  });

  // --------------------------------------------------------------------------
  // 8. Benchmarks Commands
  // --------------------------------------------------------------------------
  describe('Benchmarks Commands', () => {
    it('benchmarks list lists available scenarios', async () => {
      const code = await runCli(['benchmarks', 'list']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('benchmarks run executes a benchmark scenario to completion', async () => {
      let stdoutContent = '';
      const originalWrite = process.stdout.write;
      process.stdout.write = (chunk: any) => {
        stdoutContent += chunk.toString();
        return true;
      };

      try {
        const code = await runCli([
          'benchmarks',
          'run',
          'clean_proxy_baseline',
          '--measured',
          '3',
          '--warmup',
          '1',
          '--json',
        ]);
        expect(code).toBe(EXIT_CODES.SUCCESS);
        const data = JSON.parse(stdoutContent);
        expect(data.id).toBeDefined();
        expect(data.scenarioId).toBe('clean_proxy_baseline');
        expect(data.status).toBe('completed');
      } finally {
        process.stdout.write = originalWrite;
      }
    });
  });
});
