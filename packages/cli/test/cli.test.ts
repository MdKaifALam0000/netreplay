import { describe, it, expect } from 'vitest';
import { runCli, parseGlobalOptions, CLI_VERSION } from '../src/index.js';
import { EXIT_CODES } from '../src/exit-codes.js';

describe('NetReplay CLI Test Suite (Step 11)', () => {
  // --------------------------------------------------------------------------
  // 1. Help & Version Output (Offline, Zero Backend Required)
  // --------------------------------------------------------------------------
  describe('Help & Version Commands', () => {
    it('prints help and exits with code 0 on --help', async () => {
      const code = await runCli(['--help']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('prints help and exits with code 0 on -h', async () => {
      const code = await runCli(['-h']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('prints help when invoked with no arguments', async () => {
      const code = await runCli([]);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('prints version and exits with code 0 on --version', async () => {
      const code = await runCli(['--version']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('outputs valid JSON on --version --json', async () => {
      let stdoutContent = '';
      const originalWrite = process.stdout.write;
      process.stdout.write = (chunk: any) => {
        stdoutContent += chunk.toString();
        return true;
      };

      try {
        const code = await runCli(['--version', '--json']);
        expect(code).toBe(EXIT_CODES.SUCCESS);
        const parsed = JSON.parse(stdoutContent);
        expect(parsed.name).toBe('netreplay');
        expect(parsed.version).toBe(CLI_VERSION);
      } finally {
        process.stdout.write = originalWrite;
      }
    });
  });

  // --------------------------------------------------------------------------
  // 2. Global Option Parsing & Validation
  // --------------------------------------------------------------------------
  describe('Global Options Parsing', () => {
    it('correctly parses custom --api-url, --timeout, --quiet, and --json', () => {
      const { options, remainingArgs } = parseGlobalOptions([
        '--api-url',
        'http://test-host:8080',
        '--timeout',
        '5000',
        '--json',
        '--quiet',
        'runs',
        'list',
      ]);

      expect(options.apiUrl).toBe('http://test-host:8080');
      expect(options.timeoutMs).toBe(5000);
      expect(options.json).toBe(true);
      expect(options.quiet).toBe(true);
      expect(remainingArgs).toEqual(['runs', 'list']);
    });

    it('rejects unknown commands with EXIT_CODES.INVALID_ARGUMENTS', async () => {
      const code = await runCli(['non-existent-subcommand']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });
  });

  // --------------------------------------------------------------------------
  // 3. Argument Validation & Required Fields
  // --------------------------------------------------------------------------
  describe('Argument Validation', () => {
    it('profiles get fails without profile ID', async () => {
      const code = await runCli(['profiles', 'get']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('profiles create fails without --file flag', async () => {
      const code = await runCli(['profiles', 'create']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('profiles create fails when file does not exist', async () => {
      const code = await runCli(['profiles', 'create', '--file', 'non_existent_profile.json']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('run fails without --profile flag', async () => {
      const code = await runCli(['run']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('runs get fails without run ID', async () => {
      const code = await runCli(['runs', 'get']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('runs report fails without run ID', async () => {
      const code = await runCli(['runs', 'report']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });

    it('benchmarks run fails without scenario ID', async () => {
      const code = await runCli(['benchmarks', 'run']);
      expect(code).toBe(EXIT_CODES.INVALID_ARGUMENTS);
    });
  });
});
