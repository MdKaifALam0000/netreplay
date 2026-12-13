import type { ExitCode } from '../exit-codes.js';

export interface CiTargetConfig {
  url?: string;
  path?: string;
  allowedPaths?: string[];
}

export interface CiExecutionOptions {
  maxTotalRuntimeSeconds?: number;
  defaultTimeoutMs?: number;
  stopOnFirstFailure?: boolean;
  retryCount?: number;
}

export type BaselinePolicy = 'record_only' | 'fail_if_missing' | 'require_baseline';

export interface CiBaselineConfig {
  runId?: string;
  scenarioId?: string;
  policy?: BaselinePolicy;
  latencyRegressionThresholdMs?: number;
  latencyRegressionThresholdPercent?: number;
  errorRateRegressionThreshold?: number;
}

export type ScenarioExpectedOutcome = 'success' | 'failure_reproduced' | 'any';

export interface CiScenarioPolicy {
  maxErrorRate?: number;
  minErrorRate?: number;
  maxMedianLatencyMs?: number;
  latencyIncreaseLimitMs?: number;
  maxTimeoutRate?: number;
  minReproductionRate?: number;
  requireCleanEnvironment?: boolean;
  minSampleSize?: number;
}

export interface CiScenarioSpec {
  scenarioId: string;
  name?: string;
  blocking?: boolean;
  trials?: number;
  timeoutMs?: number;
  expectedOutcome?: ScenarioExpectedOutcome;
  overrides?: Record<string, any>;
  requiredCapabilities?: string[];
  policy?: CiScenarioPolicy;
}

export interface CiReportingConfig {
  markdownPath?: string;
  jsonPath?: string;
  summaryTable?: boolean;
}

export interface NetReplayCiConfig {
  version: string;
  name?: string;
  target?: CiTargetConfig;
  execution?: CiExecutionOptions;
  baseline?: CiBaselineConfig;
  scenarios: CiScenarioSpec[];
  reporting?: CiReportingConfig;
}

export interface CiScenarioMetrics {
  sampleCount: number;
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  errorRate: number;
  timeoutRate: number;
  medianLatencyMs?: number;
  meanLatencyMs?: number;
  p90LatencyMs?: number;
  p95LatencyMs?: number;
  maxLatencyMs?: number;
  reproductionRate?: number;
}

export interface CiBaselineDiff {
  baselineRunId: string;
  latencyDeltaMs?: number;
  latencyDeltaPercent?: number;
  errorRateDelta?: number;
  classification?: string;
}

export interface CiAttemptRecord {
  attempt: number;
  runId?: string;
  error?: string;
  durationMs: number;
}

export interface CiScenarioResult {
  scenarioId: string;
  name: string;
  blocking: boolean;
  runId?: string;
  status: 'passed' | 'failed' | 'skipped' | 'error';
  isRegression: boolean;
  executionStatus: string;
  durationMs: number;
  trials: number;
  actualMetrics?: CiScenarioMetrics;
  baselineDiff?: CiBaselineDiff;
  violations: string[];
  warnings: string[];
  cleanupStatus: 'cleaned' | 'cleanup_failed' | 'unknown';
  attempts: CiAttemptRecord[];
}

export interface CiExecutionReport {
  version: string;
  configName: string;
  startedAt: string;
  finishedAt: string;
  totalDurationSeconds: number;
  overallDecision: 'PASSED' | 'FAILED_REGRESSION' | 'FAILED_INFRASTRUCTURE' | 'FAILED_DEPENDENCY' | 'TIMEOUT' | 'CANCELLED';
  exitCode: ExitCode;
  gitCommit?: string;
  gitBranch?: string;
  engineVersion?: string;
  apiVersion?: string;
  totalScenarios: number;
  passedScenarios: number;
  failedScenarios: number;
  skippedScenarios: number;
  scenarios: CiScenarioResult[];
  baselineRunId?: string;
  violations: Array<{ scenarioId: string; violation: string; blocking: boolean }>;
  warnings: string[];
}
