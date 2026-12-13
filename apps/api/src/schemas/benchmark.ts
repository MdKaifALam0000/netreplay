import { z } from 'zod';
import { FaultSchema } from './profile.js';
import { FailurePredicateSchema } from './minimization.js';
import { validateTargetPath } from '../services/target-validator.js';

export const BENCHMARK_SCENARIO_IDS = [
  'clean_proxy_baseline',
  'fixed_latency',
  'deadline_exceeded',
  'connection_reset',
  'bandwidth_throttle',
  'minimization_quality',
] as const;

export type BenchmarkScenarioId = (typeof BENCHMARK_SCENARIO_IDS)[number];

export const BenchmarkScenarioIdSchema = z.enum(BENCHMARK_SCENARIO_IDS);

export const BenchmarkTargetConfigSchema = z.object({
  path: z.string(),
  method: z.enum(['GET', 'HEAD']).default('GET'),
}).superRefine((val, ctx) => {
  const result = validateTargetPath(val.path);
  if (!result.valid) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: result.error || 'Invalid benchmark target path',
      path: ['path'],
    });
  }
});

export const BenchmarkScenarioDefinitionSchema = z.object({
  id: BenchmarkScenarioIdSchema,
  name: z.string().min(1).max(100),
  description: z.string().max(500),
  category: z.enum(['correctness', 'reproducibility', 'minimization', 'overhead']),
  target: BenchmarkTargetConfigSchema,
  faults: z.array(FaultSchema),
  expectedPredicate: FailurePredicateSchema.optional(),
  defaultWarmupTrials: z.number().int().min(0).max(20).default(3),
  defaultMeasuredTrials: z.number().int().min(1).max(100).default(10),
  defaultTimeoutMs: z.number().int().min(100).max(30000).default(5000),
  minReproductionRateThreshold: z.number().min(0).max(1).optional(),
  expectedLatencyIncreaseMs: z.number().min(0).optional(),
  acceptableTimingToleranceMs: z.number().min(0).optional(),
  includesMinimization: z.boolean().default(false),
  engine: z.string().default('toxiproxy'),
  requiredCapabilities: z.array(z.string()).default([]),
});

export type BenchmarkScenarioDefinition = z.infer<typeof BenchmarkScenarioDefinitionSchema>;

export const StartBenchmarkInputSchema = z.object({
  scenarioId: BenchmarkScenarioIdSchema,
  warmupTrials: z.number().int().min(0).max(20).default(3),
  measuredTrials: z.number().int().min(1).max(100).default(10),
  requestTimeoutMs: z.number().int().min(100).max(30000).optional(),
  deadlineSeconds: z.number().int().min(10).max(300).default(60),
});

export type StartBenchmarkInput = z.infer<typeof StartBenchmarkInputSchema>;

export const LatencyMetricsSchema = z.object({
  sampleCount: z.number(),
  min: z.number().nullable(),
  max: z.number().nullable(),
  mean: z.number().nullable(),
  median: z.number().nullable(),
  p90: z.number().nullable(),
  p95: z.number().nullable(),
  stdDev: z.number().nullable(),
});

export type LatencyMetrics = z.infer<typeof LatencyMetricsSchema>;

export const PhaseSummarySchema = z.object({
  phase: z.string(),
  totalRequests: z.number(),
  successCount: z.number(),
  failureCount: z.number(),
  timeoutCount: z.number(),
  unexpectedErrorCount: z.number(),
  latency: LatencyMetricsSchema,
});

export type PhaseSummary = z.infer<typeof PhaseSummarySchema>;

export const OverheadMetricsSchema = z.object({
  directMedianMs: z.number().nullable(),
  cleanMedianMs: z.number().nullable(),
  faultedMedianMs: z.number().nullable(),
  proxyOverheadMs: z.number().nullable(),
  proxyOverheadPercent: z.number().nullable(),
  faultLatencyIncreaseMs: z.number().nullable(),
});

export type OverheadMetrics = z.infer<typeof OverheadMetricsSchema>;

export const MinimizationBenchmarkMetricsSchema = z.object({
  originalComponentCount: z.number(),
  minimizedComponentCount: z.number(),
  componentReductionPercent: z.number(),
  originalParameters: z.record(z.unknown()),
  minimizedParameters: z.record(z.unknown()),
  attemptsUsed: z.number(),
  durationMs: z.number(),
  reproductionVerified: z.boolean(),
  budgetExhausted: z.boolean(),
  isEmpiricalLocalMinimum: z.boolean(),
});

export type MinimizationBenchmarkMetrics = z.infer<typeof MinimizationBenchmarkMetricsSchema>;

export const BenchmarkSummarySchema = z.object({
  scenarioId: z.string(),
  scenarioName: z.string(),
  category: z.string(),
  warmupTrials: z.number(),
  measuredTrials: z.number(),
  reproductionRate: z.number().nullable(),
  expectedFailureMatched: z.boolean().nullable(),
  direct: PhaseSummarySchema.nullable(),
  clean: PhaseSummarySchema.nullable(),
  faulted: PhaseSummarySchema.nullable(),
  overhead: OverheadMetricsSchema.nullable(),
  minimization: MinimizationBenchmarkMetricsSchema.nullable(),
  evaluationOutcome: z.enum(['pass', 'fail', 'inconclusive']),
  outcomeReason: z.string(),
});

export type BenchmarkSummary = z.infer<typeof BenchmarkSummarySchema>;

export const BenchmarkTrialResponseSchema = z.object({
  id: z.string(),
  benchmarkRunId: z.string(),
  phase: z.string(),
  trialIndex: z.number(),
  isWarmup: z.boolean(),
  outcome: z.string(),
  statusCode: z.number().nullable(),
  latencyMs: z.number(),
  errorCategory: z.string().nullable(),
  expectedFailure: z.boolean(),
  infraError: z.boolean(),
  details: z.record(z.unknown()).nullable(),
  timestamp: z.string(),
});

export type BenchmarkTrialResponse = z.infer<typeof BenchmarkTrialResponseSchema>;

export const BenchmarkRunResponseSchema = z.object({
  id: z.string(),
  scenarioId: z.string(),
  scenarioName: z.string(),
  status: z.enum(['queued', 'running', 'completed', 'failed', 'cancelled']),
  configSnapshot: z.record(z.unknown()),
  environmentInfo: z.record(z.unknown()).nullable(),
  warmupTrials: z.number(),
  measuredTrials: z.number(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  durationMs: z.number().nullable(),
  summary: BenchmarkSummarySchema.nullable(),
  cleanupStatus: z.string(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type BenchmarkRunResponse = z.infer<typeof BenchmarkRunResponseSchema>;

export const ListBenchmarkRunsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  scenarioId: z.string().optional(),
  status: z.string().optional(),
});

export type ListBenchmarkRunsQuery = z.infer<typeof ListBenchmarkRunsQuerySchema>;
