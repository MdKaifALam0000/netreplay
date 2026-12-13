import { z } from 'zod';

export const DiagnosisStatusEnum = z.enum([
  'completed',
  'partial',
  'insufficient_evidence',
]);

export type DiagnosisStatus = z.infer<typeof DiagnosisStatusEnum>;

export const DiagnosisConfidenceEnum = z.enum([
  'high',
  'medium',
  'low',
  'insufficient',
]);

export type DiagnosisConfidence = z.infer<typeof DiagnosisConfidenceEnum>;

export const DiagnosisFindingCategoryEnum = z.enum([
  'latency_deadline',
  'connection_reset',
  'timeout',
  'http_5xx',
  'bandwidth_slowdown',
  'instability',
  'cleanup_failure',
  'baseline_anomaly',
  'general',
]);

export type DiagnosisFindingCategory = z.infer<typeof DiagnosisFindingCategoryEnum>;

export const DiagnosisFindingSchema = z.object({
  id: z.string(),
  category: DiagnosisFindingCategoryEnum,
  title: z.string(),
  description: z.string(),
  evidence: z.array(z.string()),
  confirmed: z.boolean().default(true),
});

export type DiagnosisFinding = z.infer<typeof DiagnosisFindingSchema>;

export const DiagnosisLikelyCauseSchema = z.object({
  id: z.string(),
  rank: z.number().int(),
  ruleId: z.string(),
  hypothesis: z.string(),
  explanation: z.string(),
  supportingEvidence: z.array(z.string()),
  counterEvidence: z.array(z.string()).optional(),
  confidence: DiagnosisConfidenceEnum,
  isHypothesis: z.literal(true).default(true),
});

export type DiagnosisLikelyCause = z.infer<typeof DiagnosisLikelyCauseSchema>;

export const DiagnosisLimitationSchema = z.object({
  missingEvidence: z.string(),
  impact: z.string(),
});

export type DiagnosisLimitation = z.infer<typeof DiagnosisLimitationSchema>;

export const RecommendedCheckSchema = z.object({
  check: z.string(),
  action: z.string(),
  rationale: z.string(),
});

export type RecommendedCheck = z.infer<typeof RecommendedCheckSchema>;

export const EngineContextSchema = z.object({
  engineId: z.string(),
  engineVersion: z.string().optional(),
  activeFaults: z.array(
    z.object({
      type: z.string(),
      direction: z.string().optional(),
      params: z.record(z.any()),
    })
  ),
});

export type EngineContext = z.infer<typeof EngineContextSchema>;

export const DiagnosisEvidenceSchema = z.object({
  requestSummary: z
    .object({
      total: z.number(),
      success: z.number(),
      failed: z.number(),
      timeout: z.number(),
      medianLatencyMs: z.number().optional(),
      maxLatencyMs: z.number().optional(),
      errorCategories: z.record(z.number()),
      statusCodes: z.record(z.number()),
    })
    .optional(),
  temporalCorrelation: z
    .object({
      faultAppliedAt: z.string().optional(),
      faultRemovedAt: z.string().optional(),
      allFailuresDuringFaultWindow: z.boolean(),
      errorsWithinWindowCount: z.number(),
      errorsOutsideWindowCount: z.number(),
      temporalOrderingCertain: z.boolean(),
    })
    .optional(),
  baselineComparison: z
    .object({
      baselineRunId: z.string().optional(),
      baselineMedianLatencyMs: z.number().optional(),
      faultedMedianLatencyMs: z.number().optional(),
      observedDeltaMs: z.number().optional(),
      compatible: z.boolean(),
      incompatibilityReason: z.string().optional(),
    })
    .optional(),
  replayComparison: z
    .object({
      replayedFromRunId: z.string().optional(),
      originalMedianLatencyMs: z.number().optional(),
      replayMedianLatencyMs: z.number().optional(),
      varianceMs: z.number().optional(),
      reproduced: z.boolean(),
      compatible: z.boolean(),
      incompatibilityReason: z.string().optional(),
    })
    .optional(),
  cleanupStatus: z
    .object({
      cleaned: z.boolean(),
      errorCode: z.string().nullable().optional(),
      errorMessage: z.string().nullable().optional(),
    })
    .optional(),
});

export type DiagnosisEvidence = z.infer<typeof DiagnosisEvidenceSchema>;

export const DiagnosisResponseSchema = z.object({
  id: z.string(),
  runId: z.string(),
  version: z.number(),
  status: DiagnosisStatusEnum,
  confidence: DiagnosisConfidenceEnum,
  confidenceRationale: z.string(),
  summary: z.string(),
  findings: z.array(DiagnosisFindingSchema),
  likelyCauses: z.array(DiagnosisLikelyCauseSchema),
  evidence: DiagnosisEvidenceSchema,
  limitations: z.array(DiagnosisLimitationSchema),
  recommendedChecks: z.array(RecommendedCheckSchema),
  engineContext: EngineContextSchema,
  ruleEngineVersion: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type DiagnosisResponse = z.infer<typeof DiagnosisResponseSchema>;

export const DiagnoseRunBodySchema = z.object({
  forceRegenerate: z.boolean().optional(),
  baselineRunId: z.string().optional(),
});

export type DiagnoseRunBody = z.infer<typeof DiagnoseRunBodySchema>;
