import { z } from 'zod';

export const ComparisonModeEnum = z.enum([
  'baseline_vs_faulted',
  'before_vs_after',
  'original_vs_replay',
  'minimization',
  'benchmark_regression',
]);

export type ComparisonMode = z.infer<typeof ComparisonModeEnum>;

export const ComparisonClassificationEnum = z.enum([
  'improved',
  'regressed',
  'unchanged',
  'inconclusive',
]);

export type ComparisonClassification = z.infer<typeof ComparisonClassificationEnum>;

export const ComparisonMetricTypeEnum = z.enum([
  'medianLatency',
  'meanLatency',
  'p90Latency',
  'p95Latency',
  'maxLatency',
  'errorRate',
  'timeoutRate',
  'reproductionRate',
]);

export type ComparisonMetricType = z.infer<typeof ComparisonMetricTypeEnum>;

export const ComparisonThresholdsSchema = z.object({
  latencyThresholdMs: z.number().nonnegative().default(50),
  latencyThresholdPercent: z.number().nonnegative().default(20),
  errorRateThreshold: z.number().min(0).max(1).default(0.05),
  timeoutRateThreshold: z.number().min(0).max(1).default(0.05),
  reproductionTolerance: z.number().min(0).max(1).default(0.10),
  minSampleSize: z.number().int().min(1).default(3),
  bestEffort: z.boolean().default(false),
  significanceAlpha: z.number().min(0.001).max(0.5).default(0.05),
});

export type ComparisonThresholds = z.infer<typeof ComparisonThresholdsSchema>;

export const MetricComparisonResultSchema = z.object({
  metric: ComparisonMetricTypeEnum,
  label: z.string(),
  unit: z.string(),
  referenceValue: z.number().nullable(),
  candidateValue: z.number().nullable(),
  absoluteDiff: z.number().nullable(),
  relativeDiffPercent: z.number().nullable(),
  status: ComparisonClassificationEnum,
  meaningful: z.boolean(),
  warning: z.string().optional(),
});

export type MetricComparisonResult = z.infer<typeof MetricComparisonResultSchema>;

export const StatisticalTestResultSchema = z.object({
  testName: z.string(),
  metric: z.string(),
  statistic: z.number(),
  pValue: z.number(),
  alpha: z.number(),
  statisticallySignificant: z.boolean(),
  assumptions: z.array(z.string()),
  interpretation: z.string(),
  warning: z.string().optional(),
});

export type StatisticalTestResult = z.infer<typeof StatisticalTestResultSchema>;

export const RegressionFindingSchema = z.object({
  id: z.string(),
  rule: z.string(),
  severity: z.enum(['critical', 'warning', 'info']),
  metric: z.string(),
  title: z.string(),
  description: z.string(),
  referenceValue: z.number().nullable(),
  candidateValue: z.number().nullable(),
  diffText: z.string(),
  thresholdText: z.string(),
  isRegression: z.boolean(),
});

export type RegressionFinding = z.infer<typeof RegressionFindingSchema>;

export const RunSummarySnapshotSchema = z.object({
  id: z.string(),
  profileName: z.string().optional(),
  status: z.string(),
  target: z.object({
    path: z.string().optional(),
    method: z.string().optional(),
  }).optional(),
  faults: z.array(z.any()).default([]),
  sampleCount: z.number().int(),
  successCount: z.number().int(),
  failureCount: z.number().int(),
  timeoutCount: z.number().int(),
  medianLatencyMs: z.number().optional(),
  meanLatencyMs: z.number().optional(),
  p90LatencyMs: z.number().optional(),
  p95LatencyMs: z.number().optional(),
  maxLatencyMs: z.number().optional(),
  errorRate: z.number(),
  timeoutRate: z.number(),
  createdAt: z.string(),
});

export type RunSummarySnapshot = z.infer<typeof RunSummarySnapshotSchema>;

export const CreateComparisonBodySchema = z.object({
  referenceRunId: z.string().min(1),
  candidateRunId: z.string().min(1),
  mode: ComparisonModeEnum.default('baseline_vs_faulted'),
  thresholds: ComparisonThresholdsSchema.partial().optional(),
  bestEffort: z.boolean().optional(),
});

export type CreateComparisonBody = z.infer<typeof CreateComparisonBodySchema>;

export const ComparisonResponseSchema = z.object({
  id: z.string(),
  referenceRunId: z.string(),
  candidateRunId: z.string(),
  referenceRun: RunSummarySnapshotSchema,
  candidateRun: RunSummarySnapshotSchema,
  mode: ComparisonModeEnum,
  classification: ComparisonClassificationEnum,
  summary: z.string(),
  isCompatible: z.boolean(),
  incompatibilityReason: z.string().nullable().optional(),
  compatibilityWarnings: z.array(z.string()).default([]),
  thresholds: ComparisonThresholdsSchema,
  metrics: z.array(MetricComparisonResultSchema),
  findings: z.array(RegressionFindingSchema),
  statisticalTests: z.array(StatisticalTestResultSchema).default([]),
  algorithmVersion: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ComparisonResponse = z.infer<typeof ComparisonResponseSchema>;

export const ListComparisonsQuerySchema = z.object({
  runId: z.string().optional(),
  mode: ComparisonModeEnum.optional(),
  classification: ComparisonClassificationEnum.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  page: z.coerce.number().int().min(1).default(1),
});

export type ListComparisonsQuery = z.infer<typeof ListComparisonsQuerySchema>;

export const ComparisonReportQuerySchema = z.object({
  format: z.enum(['markdown', 'json']).default('markdown'),
});

export type ComparisonReportQuery = z.infer<typeof ComparisonReportQuerySchema>;
