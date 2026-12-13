import { describe, it, expect, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { runCli } from '../src/index.js';
import { EXIT_CODES } from '../src/exit-codes.js';
import { validateCiConfig, generateDefaultCiConfig } from '../src/ci/config.js';
import { generateMarkdownCiReport } from '../src/ci/report.js';
import type { CiExecutionReport } from '../src/ci/types.js';

describe('NetReplay CLI CI/CD Integration & Automated Failure Testing (Step 14)', () => {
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
  // 1. Help & Subcommand Routing (Offline)
  // --------------------------------------------------------------------------
  describe('CI Command Help & Scaffolding', () => {
    it('ci without subcommands prints help banner and exits 0', async () => {
      const code = await runCli(['ci']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('ci --help prints help banner and exits 0', async () => {
      const code = await runCli(['ci', '--help']);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    });

    it('ci rejects unknown subcommand with INVALID_ARGUMENTS (2)', async () => {
      const code = await runCli(['ci', 'unknown-subcommand']);
      expect(code).toBe(EXIT_CODES.INVALID_CONFIG);
    });

    it('ci init generates a valid starter netreplay-ci.json file', async () => {
      const outPath = path.resolve(process.cwd(), 'test_temp_ci_init.json');
      tempFiles.push(outPath);

      const code = await runCli(['ci', 'init', '--output', outPath]);
      expect(code).toBe(EXIT_CODES.SUCCESS);
      expect(fs.existsSync(outPath)).toBe(true);

      const parsed = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      expect(parsed.version).toBe('1.0');
      expect(parsed.scenarios.length).toBeGreaterThanOrEqual(1);

      const validation = validateCiConfig(parsed);
      expect(validation.valid).toBe(true);
    });
  });

  // --------------------------------------------------------------------------
  // 2. Configuration Validation & Security Policies (Anti-SSRF)
  // --------------------------------------------------------------------------
  describe('Configuration Schema & Anti-SSRF Validation', () => {
    it('validates a correct default configuration', () => {
      const def = generateDefaultCiConfig();
      const res = validateCiConfig(def);
      expect(res.valid).toBe(true);
      expect(res.errors).toHaveLength(0);
      expect(res.config?.version).toBe('1.0');
    });

    it('rejects non-object root configuration', () => {
      const res = validateCiConfig(null);
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toContain('must be a valid JSON object');
    });

    it('rejects missing or non-string version', () => {
      const res = validateCiConfig({ scenarios: [{ scenarioId: 'clean_baseline' }] });
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toContain("Missing or invalid 'version'");
    });

    it('rejects anti-SSRF violations in target path (remote schemes or metadata IP)', () => {
      const res1 = validateCiConfig({
        version: '1.0',
        target: { path: 'http://evil.internal/metadata' },
        scenarios: [{ scenarioId: 'clean_baseline' }],
      });
      expect(res1.valid).toBe(false);
      expect(res1.errors.some((e) => e.includes('anti-SSRF') || e.includes("starting with '/'"))).toBe(true);

      const res2 = validateCiConfig({
        version: '1.0',
        target: { path: '/proxy?next=http://169.254.169.254' },
        scenarios: [{ scenarioId: 'clean_baseline' }],
      });
      expect(res2.valid).toBe(false);
      expect(res2.errors.some((e) => e.includes('anti-SSRF'))).toBe(true);
    });

    it('rejects invalid numeric constraints (negative trials, zero runtime ceiling)', () => {
      const res = validateCiConfig({
        version: '1.0',
        execution: { maxTotalRuntimeSeconds: 0 },
        scenarios: [{ scenarioId: 'clean_baseline', trials: -5 }],
      });
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes('maxTotalRuntimeSeconds'))).toBe(true);
      expect(res.errors.some((e) => e.includes('trials'))).toBe(true);
    });

    it('rejects empty scenarios array', () => {
      const res = validateCiConfig({ version: '1.0', scenarios: [] });
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toContain('non-empty array');
    });

    it('ci validate command exits 0 on valid file and 2 on invalid file', async () => {
      const validPath = path.resolve(process.cwd(), 'test_valid_ci.json');
      const invalidPath = path.resolve(process.cwd(), 'test_invalid_ci.json');
      tempFiles.push(validPath, invalidPath);

      fs.writeFileSync(validPath, JSON.stringify(generateDefaultCiConfig()), 'utf8');
      fs.writeFileSync(invalidPath, JSON.stringify({ version: 123, scenarios: [] }), 'utf8');

      const codeValid = await runCli(['ci', 'validate', '--config', validPath]);
      expect(codeValid).toBe(EXIT_CODES.SUCCESS);

      const codeInvalid = await runCli(['ci', 'validate', '--config', invalidPath]);
      expect(codeInvalid).toBe(EXIT_CODES.INVALID_CONFIG);
    });
  });

  // --------------------------------------------------------------------------
  // 3. Infrastructure & Dependency Failure (Exit Code 3)
  // --------------------------------------------------------------------------
  describe('Dependency Availability & Exit Codes', () => {
    it('exits with DEPENDENCY_UNAVAILABLE (3) when backend API is unreachable', async () => {
      const configPath = path.resolve(process.cwd(), 'test_dep_ci.json');
      tempFiles.push(configPath);
      fs.writeFileSync(configPath, JSON.stringify(generateDefaultCiConfig()), 'utf8');

      // Point to an unused local port
      const code = await runCli([
        'ci',
        'run',
        '--config',
        configPath,
        '--api-url',
        'http://127.0.0.1:59999',
      ]);
      expect(code).toBe(EXIT_CODES.DEPENDENCY_UNAVAILABLE);
    });
  });

  // --------------------------------------------------------------------------
  // 4. Report Formatting & Causal Disclaimer
  // --------------------------------------------------------------------------
  describe('Report Generation & Scientific Rigor', () => {
    it('generates a comprehensive Markdown report with disclaimer and exit code', () => {
      const mockReport: CiExecutionReport = {
        version: '1.0',
        configName: 'Resilience Test Suite',
        startedAt: '2026-10-21T06:00:00.000Z',
        finishedAt: '2026-10-21T06:00:15.000Z',
        totalDurationSeconds: 15.2,
        overallDecision: 'PASSED',
        exitCode: EXIT_CODES.SUCCESS,
        gitCommit: 'abc123456789',
        gitBranch: 'feature/ci-step-14',
        engineVersion: '2.12.0',
        apiVersion: '1.0.0',
        totalScenarios: 2,
        passedScenarios: 2,
        failedScenarios: 0,
        skippedScenarios: 0,
        scenarios: [
          {
            scenarioId: 'clean_baseline',
            name: 'Clean Proxy Baseline',
            blocking: true,
            runId: 'run_clean_123',
            status: 'passed',
            isRegression: false,
            executionStatus: 'completed',
            durationMs: 4200,
            trials: 10,
            actualMetrics: {
              sampleCount: 10,
              successCount: 10,
              failureCount: 0,
              timeoutCount: 0,
              errorRate: 0,
              timeoutRate: 0,
              medianLatencyMs: 3.2,
            },
            violations: [],
            warnings: [],
            cleanupStatus: 'cleaned',
            attempts: [{ attempt: 1, runId: 'run_clean_123', durationMs: 4200 }],
          },
          {
            scenarioId: 'connection_reset',
            name: 'TCP RST Reproduction',
            blocking: true,
            runId: 'run_reset_456',
            status: 'passed',
            isRegression: false,
            executionStatus: 'completed',
            durationMs: 3800,
            trials: 8,
            actualMetrics: {
              sampleCount: 8,
              successCount: 0,
              failureCount: 8,
              timeoutCount: 0,
              errorRate: 1.0,
              timeoutRate: 0,
              reproductionRate: 1.0,
            },
            violations: [],
            warnings: [],
            cleanupStatus: 'cleaned',
            attempts: [{ attempt: 1, runId: 'run_reset_456', durationMs: 3800 }],
          },
        ],
        violations: [],
        warnings: [],
      };

      const md = generateMarkdownCiReport(mockReport);
      expect(md).toContain('# NetReplay CI Execution Report');
      expect(md).toContain('PASSED');
      expect(md).toContain('abc12345');
      expect(md).toContain('clean_baseline');
      expect(md).toContain('connection_reset');
      expect(md).toContain('Scientific Causal Analysis & Disclaimer');
      expect(md).toContain('Correlation vs Proven Causation');
    });

    it('distinguishes blocking regression failure from informational warnings in report', () => {
      const mockReport: CiExecutionReport = {
        version: '1.0',
        configName: 'Regression Suite',
        startedAt: '2026-10-21T06:00:00.000Z',
        finishedAt: '2026-10-21T06:00:15.000Z',
        totalDurationSeconds: 15.2,
        overallDecision: 'FAILED_REGRESSION',
        exitCode: EXIT_CODES.REGRESSION_DETECTED,
        totalScenarios: 2,
        passedScenarios: 1,
        failedScenarios: 1,
        skippedScenarios: 0,
        scenarios: [
          {
            scenarioId: 'added_latency',
            name: 'Added Latency',
            blocking: true,
            status: 'failed',
            isRegression: true,
            executionStatus: 'completed',
            durationMs: 5000,
            trials: 10,
            violations: ['Median latency 280ms exceeded ceiling 150ms'],
            warnings: [],
            cleanupStatus: 'cleaned',
            attempts: [],
          },
          {
            scenarioId: 'bounded_jitter',
            name: 'Bounded Jitter',
            blocking: false,
            status: 'failed',
            isRegression: true,
            executionStatus: 'completed',
            durationMs: 4000,
            trials: 10,
            violations: ['Jitter exceeded tolerance'],
            warnings: [],
            cleanupStatus: 'cleaned',
            attempts: [],
          },
        ],
        violations: [
          { scenarioId: 'added_latency', violation: 'Median latency 280ms exceeded ceiling 150ms', blocking: true },
          { scenarioId: 'bounded_jitter', violation: 'Jitter exceeded tolerance', blocking: false },
        ],
        warnings: [],
      };

      const md = generateMarkdownCiReport(mockReport);
      expect(md).toContain('REGRESSION DETECTED');
      expect(md).toContain('[BLOCKING REGRESSION]');
      expect(md).toContain('[NON-BLOCKING WARNING]');
    });
  });

  // --------------------------------------------------------------------------
  // 5. CI Execution Engine & Scenario Policies (Deterministic Mock Tests)
  // --------------------------------------------------------------------------
  describe('CI Execution Engine & Scenario Policies', () => {
    const mockOutput = {
      bold: (s: string) => s,
      cyan: (s: string) => s,
      dim: (s: string) => s,
      info: () => {},
      warn: () => {},
      error: () => {},
      success: () => {},
      json: () => {},
      debug: () => {},
    } as any;

    const dummyOptions = {
      apiUrl: 'http://127.0.0.1:3100',
      json: false,
      quiet: true,
      verbose: false,
      timeoutMs: 15000,
      noColor: true,
    };

    function createMockClient(overrides: Record<string, any> = {}) {
      return {
        getHealth: async () => ({ status: 'ok', version: '1.0.0' }),
        listScenarios: async () => [
          { id: 'clean_baseline', name: 'Clean Baseline' },
          { id: 'added_latency', name: 'Added Latency' },
          { id: 'connection_reset', name: 'Connection Reset' },
        ],
        getEngines: async () => ({ engines: [{ id: 'toxiproxy', version: '2.12.0' }] }),
        listRuns: async () => ({ items: [], total: 0 }),
        executeScenario: async () => ({ id: 'run_mock_001' }),
        getRun: async () => ({
          id: 'run_mock_001',
          status: 'completed',
          cleanupStatus: 'cleaned',
          summary: {
            totalRequests: 10,
            successCount: 10,
            failureCount: 0,
            timeoutCount: 0,
            medianLatencyMs: 15.0,
            meanLatencyMs: 15.5,
          },
        }),
        createComparison: async () => ({
          classification: 'unchanged',
          metrics: [{ metric: 'medianLatency', absoluteDiff: 0 }],
        }),
        cancelRun: async () => ({ status: 'cancelled' }),
        ...overrides,
      } as any;
    }

    it('passes and exits with 0 when all scenario assertions are met', async () => {
      const { runCiSuite } = await import('../src/ci/runner.js');
      const client = createMockClient();

      const config = {
        version: '1.0',
        name: 'Passing Test Suite',
        scenarios: [
          {
            scenarioId: 'clean_baseline',
            blocking: true,
            policy: { maxErrorRate: 0.0, maxMedianLatencyMs: 50 },
          },
        ],
      };

      const result = await runCiSuite(config as any, client, mockOutput, dummyOptions);
      expect(result.exitCode).toBe(EXIT_CODES.SUCCESS);
      expect(result.report.overallDecision).toBe('PASSED');
      expect(result.report.passedScenarios).toBe(1);
      expect(result.report.failedScenarios).toBe(0);
    });

    it('fails with REGRESSION_DETECTED (1) when median latency exceeds threshold', async () => {
      const { runCiSuite } = await import('../src/ci/runner.js');
      const client = createMockClient({
        getRun: async () => ({
          id: 'run_lat_fail',
          status: 'completed',
          cleanupStatus: 'cleaned',
          summary: {
            totalRequests: 10,
            successCount: 10,
            failureCount: 0,
            timeoutCount: 0,
            medianLatencyMs: 125.0, // Exceeds 50ms ceiling!
          },
        }),
      });

      const config = {
        version: '1.0',
        name: 'Failing Latency Suite',
        scenarios: [
          {
            scenarioId: 'added_latency',
            blocking: true,
            policy: { maxMedianLatencyMs: 50.0 },
          },
        ],
      };

      const result = await runCiSuite(config as any, client, mockOutput, dummyOptions);
      expect(result.exitCode).toBe(EXIT_CODES.REGRESSION_DETECTED);
      expect(result.report.overallDecision).toBe('FAILED_REGRESSION');
      expect(result.report.failedScenarios).toBe(1);
      expect(result.report.violations[0]?.violation).toContain('exceeded ceiling 50ms');
    });

    it('does not fail build when a non-blocking scenario regresses', async () => {
      const { runCiSuite } = await import('../src/ci/runner.js');
      const client = createMockClient({
        getRun: async () => ({
          id: 'run_nonblocking_regress',
          status: 'completed',
          cleanupStatus: 'cleaned',
          summary: {
            totalRequests: 10,
            successCount: 10,
            failureCount: 0,
            timeoutCount: 0,
            medianLatencyMs: 200.0,
          },
        }),
      });

      const config = {
        version: '1.0',
        name: 'Informational Regression Suite',
        scenarios: [
          {
            scenarioId: 'added_latency',
            blocking: false, // Non-blocking!
            policy: { maxMedianLatencyMs: 50.0 },
          },
        ],
      };

      const result = await runCiSuite(config as any, client, mockOutput, dummyOptions);
      expect(result.exitCode).toBe(EXIT_CODES.SUCCESS);
      expect(result.report.overallDecision).toBe('PASSED');
      expect(result.report.scenarios[0]?.status).toBe('failed');
      expect(result.report.violations[0]?.blocking).toBe(false);
    });

    it('asserts failure reproduction for expected-failure scenarios', async () => {
      const { runCiSuite } = await import('../src/ci/runner.js');

      // 1. When failure reproduces (100% failure rate) -> PASS
      const clientReproduced = createMockClient({
        getRun: async () => ({
          id: 'run_reset_repro',
          status: 'completed',
          cleanupStatus: 'cleaned',
          summary: {
            totalRequests: 10,
            successCount: 0,
            failureCount: 10,
            timeoutCount: 0,
            medianLatencyMs: 15.0,
          },
        }),
      });

      const configRepro = {
        version: '1.0',
        name: 'Expected Failure Suite',
        scenarios: [
          {
            scenarioId: 'connection_reset',
            expectedOutcome: 'failure_reproduced',
            policy: { minErrorRate: 0.8 },
          },
        ],
      };

      const resPass = await runCiSuite(configRepro as any, clientReproduced, mockOutput, dummyOptions);
      expect(resPass.exitCode).toBe(EXIT_CODES.SUCCESS);
      expect(resPass.report.overallDecision).toBe('PASSED');

      // 2. When failure fails to reproduce (0% failure rate) -> FAIL with REGRESSION_DETECTED
      const clientNotReproduced = createMockClient({
        getRun: async () => ({
          id: 'run_reset_fail_to_repro',
          status: 'completed',
          cleanupStatus: 'cleaned',
          summary: {
            totalRequests: 10,
            successCount: 10,
            failureCount: 0, // Unexpected success!
            timeoutCount: 0,
            medianLatencyMs: 15.0,
          },
        }),
      });

      const resFail = await runCiSuite(configRepro as any, clientNotReproduced, mockOutput, dummyOptions);
      expect(resFail.exitCode).toBe(EXIT_CODES.REGRESSION_DETECTED);
      expect(resFail.report.violations[0]?.violation).toContain('Expected failure was not reproduced');
    });

    it('fails build when cleanup fails on the engine (cleanup_failed)', async () => {
      const { runCiSuite } = await import('../src/ci/runner.js');
      const client = createMockClient({
        getRun: async () => ({
          id: 'run_dirty_cleanup',
          status: 'completed',
          cleanupStatus: 'cleanup_failed', // Engine toxic cleanup failed!
          summary: {
            totalRequests: 10,
            successCount: 10,
            failureCount: 0,
            timeoutCount: 0,
            medianLatencyMs: 15.0,
          },
        }),
      });

      const config = {
        version: '1.0',
        name: 'Dirty Cleanup Suite',
        scenarios: [
          {
            scenarioId: 'clean_baseline',
            policy: { requireCleanEnvironment: true },
          },
        ],
      };

      const result = await runCiSuite(config as any, client, mockOutput, dummyOptions);
      expect(result.exitCode).toBe(EXIT_CODES.REGRESSION_DETECTED);
      expect(result.report.violations.some((v) => v.violation.includes('Cleanup failed'))).toBe(true);
    });

    it('exports Markdown and JSON reports to disk with valid content', async () => {
      const { runCiSuite } = await import('../src/ci/runner.js');
      const mdPath = path.resolve(process.cwd(), 'test_ci_report_disk.md');
      const jsonPath = path.resolve(process.cwd(), 'test_ci_report_disk.json');
      tempFiles.push(mdPath, jsonPath);

      const client = createMockClient();
      const config = {
        version: '1.0',
        name: 'Report Export Suite',
        scenarios: [{ scenarioId: 'clean_baseline' }],
        reporting: { markdownPath: mdPath, jsonPath: jsonPath },
      };

      const result = await runCiSuite(config as any, client, mockOutput, dummyOptions);
      expect(result.exitCode).toBe(EXIT_CODES.SUCCESS);

      expect(fs.existsSync(mdPath)).toBe(true);
      expect(fs.existsSync(jsonPath)).toBe(true);

      const mdContent = fs.readFileSync(mdPath, 'utf8');
      expect(mdContent).toContain('NetReplay CI Execution Report');
      expect(mdContent).toContain('PASSED');

      const jsonContent = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      expect(jsonContent.version).toBe('1.0');
      expect(jsonContent.overallDecision).toBe('PASSED');
      expect(jsonContent.totalScenarios).toBe(1);
    });

    it('records attempt history for retried scenarios', async () => {
      const { runCiSuite } = await import('../src/ci/runner.js');
      let callCount = 0;

      const client = createMockClient({
        executeScenario: async () => {
          callCount++;
          if (callCount === 1) {
            throw new Error('Transient socket reset');
          }
          return { id: 'run_retry_success' };
        },
        getRun: async () => ({
          id: 'run_retry_success',
          status: 'completed',
          cleanupStatus: 'cleaned',
          summary: { totalRequests: 10, successCount: 10, failureCount: 0, timeoutCount: 0, medianLatencyMs: 15 },
        }),
      });

      const config = {
        version: '1.0',
        name: 'Retry Suite',
        execution: { retryCount: 1 },
        scenarios: [{ scenarioId: 'clean_baseline' }],
      };

      const result = await runCiSuite(config as any, client, mockOutput, dummyOptions);
      expect(result.exitCode).toBe(EXIT_CODES.SUCCESS);
      expect(result.report.scenarios[0]?.attempts).toHaveLength(2);
      expect(result.report.scenarios[0]?.attempts[0]?.error).toContain('Transient socket reset');
      expect(result.report.scenarios[0]?.attempts[1]?.runId).toBe('run_retry_success');
    });

    it('rejects unknown scenario ID in preflight with INVALID_CONFIG (2)', async () => {
      const { runCiSuite } = await import('../src/ci/runner.js');
      const client = createMockClient({
        listScenarios: async () => [{ id: 'clean_baseline' }],
      });

      const config = {
        version: '1.0',
        name: 'Unknown Scenario Suite',
        scenarios: [{ scenarioId: 'non_existent_chaos_scenario' }],
      };

      const result = await runCiSuite(config as any, client, mockOutput, dummyOptions);
      expect(result.exitCode).toBe(EXIT_CODES.INVALID_CONFIG);
      expect(result.report.violations[0]?.violation).toContain('Unknown scenario ID');
    });

    it('fails with DEPENDENCY_UNAVAILABLE (3) when required engine capability is absent', async () => {
      const { runCiSuite } = await import('../src/ci/runner.js');
      const client = createMockClient({
        getEngines: async () => ({
          engines: [
            {
              id: 'toxiproxy',
              status: 'healthy',
              supportedFaults: ['latency', 'timeout'],
            },
          ],
        }),
      });

      const config = {
        version: '1.0',
        name: 'Missing Capability Suite',
        scenarios: [
          {
            scenarioId: 'clean_baseline',
            requiredCapabilities: ['packet_loss', 'kernel_netem'], // Toxiproxy doesn't support packet_loss
          },
        ],
      };

      const result = await runCiSuite(config as any, client, mockOutput, dummyOptions);
      expect(result.exitCode).toBe(EXIT_CODES.DEPENDENCY_UNAVAILABLE);
      expect(result.report.overallDecision).toBe('FAILED_DEPENDENCY');
      expect(result.report.violations[0]?.violation).toContain('requires capability/engine');
    });

    it('fails with REGRESSION_DETECTED (1) when baseline is required under fail_if_missing but none exists', async () => {
      const { runCiSuite } = await import('../src/ci/runner.js');
      const client = createMockClient({
        listRuns: async () => ({ items: [], total: 0 }),
      });

      const config = {
        version: '1.0',
        name: 'Strict Baseline Suite',
        baseline: {
          scenarioId: 'historical_clean_baseline',
          policy: 'fail_if_missing',
        },
        scenarios: [{ scenarioId: 'clean_baseline' }],
      };

      const result = await runCiSuite(config as any, client, mockOutput, dummyOptions);
      expect(result.exitCode).toBe(EXIT_CODES.REGRESSION_DETECTED);
      expect(result.report.violations[0]?.violation).toContain("policy 'fail_if_missing'");
    });

    it('fails with REGRESSION_DETECTED (1) when sample count is less than minSampleSize', async () => {
      const { runCiSuite } = await import('../src/ci/runner.js');
      const client = createMockClient({
        getRun: async () => ({
          id: 'run_few_samples',
          status: 'completed',
          cleanupStatus: 'cleaned',
          summary: { totalRequests: 5, successCount: 5, failureCount: 0, timeoutCount: 0, medianLatencyMs: 10 },
        }),
      });

      const config = {
        version: '1.0',
        name: 'Min Sample Size Suite',
        scenarios: [
          {
            scenarioId: 'clean_baseline',
            policy: { minSampleSize: 20 }, // Ran 5 requests, but policy requires >= 20
          },
        ],
      };

      const result = await runCiSuite(config as any, client, mockOutput, dummyOptions);
      expect(result.exitCode).toBe(EXIT_CODES.REGRESSION_DETECTED);
      expect(result.report.violations[0]?.violation).toContain('below required minimum sample size');
    });

    it('fails with REGRESSION_DETECTED (1) when required medianLatencyMs measurement is missing', async () => {
      const { runCiSuite } = await import('../src/ci/runner.js');
      const client = createMockClient({
        getRun: async () => ({
          id: 'run_no_metrics',
          status: 'completed',
          cleanupStatus: 'cleaned',
          summary: { totalRequests: 10, successCount: 10, failureCount: 0, timeoutCount: 0 }, // No medianLatencyMs!
        }),
      });

      const config = {
        version: '1.0',
        name: 'Missing Measurement Suite',
        scenarios: [
          {
            scenarioId: 'clean_baseline',
            policy: { maxMedianLatencyMs: 50 },
          },
        ],
      };

      const result = await runCiSuite(config as any, client, mockOutput, dummyOptions);
      expect(result.exitCode).toBe(EXIT_CODES.REGRESSION_DETECTED);
      expect(result.report.violations[0]?.violation).toContain("Required measurement 'medianLatencyMs' is missing");
    });
  });

  // --------------------------------------------------------------------------
  // 6. Live Local Integration Journey
  // --------------------------------------------------------------------------
  describe('Live Local CI Journey', () => {
    it('executes live netreplay ci run against local environment with exit code 0', async () => {
      const configPath = path.resolve(process.cwd(), 'netreplay-ci.json');
      if (!fs.existsSync(configPath)) {
        return; // Skip if config file not found
      }

      const code = await runCli([
        'ci',
        'run',
        '--config',
        configPath,
        '--api-url',
        'http://127.0.0.1:3100',
        '--quiet',
      ]);
      expect(code).toBe(EXIT_CODES.SUCCESS);
    }, 30000);
  });
});

