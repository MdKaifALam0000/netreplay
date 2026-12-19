/**
 * NetReplay API TypeScript Contracts
 * Mirrors Fastify /api/v1 Zod schemas and JSON responses.
 */

export interface HealthResponse {
  status: 'ok' | 'unhealthy';
  service: string;
  uptimeSeconds: number;
  timestamp: string;
}

export interface V1HealthResponse {
  uptimeSeconds: number;
  status: 'ok' | 'unhealthy';
  database: 'connected' | 'disconnected';
  timestamp: string;
}

export interface EngineCapabilities {
  supportedFaultTypes: string[];
  supportedStreams: string[];
  parameterLimits: {
    minLatencyMs?: number;
    maxLatencyMs?: number;
    minJitterMs?: number;
    maxJitterMs?: number;
    minTimeoutMs?: number;
    maxTimeoutMs?: number;
    minBandwidthKbps?: number;
    maxBandwidthKbps?: number;
    maxPacketLossPercentage?: number;
  };
  supportsStateCapture: boolean;
  supportsStateRestore: boolean;
  supportsTrafficShaping: boolean;
  requiresPrivilegedAccess: boolean;
  executionBoundary: 'user_space_proxy' | 'kernel_namespace';
}

export interface EngineInfo {
  id: string;
  name: string;
  version?: string;
  type?: 'proxy' | 'kernel_netem' | 'mock';
  configured: boolean;
  healthy: boolean;
  description: string;
  interfaceVersion?: string;
  capabilities?: EngineCapabilities;
  healthMessage?: string;
}

export interface EnginesResponse {
  engines: EngineInfo[];
}

export interface ToxiproxyEngineInfo {
  engine?: 'toxiproxy';
  id?: string;
  name?: string;
  configured?: boolean;
  healthy: boolean;
  version?: string;
  proxyName?: string;
  trafficUrl?: string;
  error?: string;
}

// Fault Types
export type FaultType = 'latency' | 'timeout' | 'bandwidth' | 'reset' | 'reset_peer' | 'packet_loss';

export interface BaseFault {
  type: FaultType;
  name?: string;
  stream?: 'upstream' | 'downstream' | 'both';
  toxicity?: number;
}

export interface LatencyFault extends BaseFault {
  type: 'latency';
  latencyMs: number;
  jitterMs?: number;
}

export interface TimeoutFault extends BaseFault {
  type: 'timeout';
  timeoutMs: number;
}

export interface BandwidthFault extends BaseFault {
  type: 'bandwidth';
  rateKbps: number;
}

export interface ResetFault extends BaseFault {
  type: 'reset' | 'reset_peer';
}

export interface PacketLossFault extends BaseFault {
  type: 'packet_loss';
  lossPercentage: number;
}

export type Fault = LatencyFault | TimeoutFault | BandwidthFault | ResetFault | PacketLossFault;

export interface TargetConfig {
  type: 'http';
  path: string;
  method: 'GET' | 'HEAD';
}

export interface SuccessCriteria {
  maxMedianLatencyMs?: number;
  minSuccessRate?: number;
  maxFailureCount?: number;
}

// Profile
export interface Profile {
  id: string;
  name: string;
  description?: string | null;
  engine: string;
  target: TargetConfig;
  faults: Fault[];
  requestCount: number;
  requestTimeoutMs: number;
  successCriteria?: SuccessCriteria;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateProfileInput {
  name: string;
  description?: string;
  engine?: string;
  target?: TargetConfig | 'local-test-target';
  faults: Fault[];
  requestCount?: number;
  requestTimeoutMs?: number;
  successCriteria?: SuccessCriteria;
  tags?: string[];
}

export interface UpdateProfileInput {
  name?: string;
  description?: string;
  target?: TargetConfig | 'local-test-target';
  faults?: Fault[];
  requestCount?: number;
  requestTimeoutMs?: number;
  successCriteria?: SuccessCriteria;
  tags?: string[];
}

export interface ListProfilesResponse {
  items: Profile[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Runs
export type RunStatus =
  | 'queued'
  | 'preparing'
  | 'running'
  | 'collecting'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ConfigSnapshot {
  profileName: string;
  engine: string;
  target: TargetConfig;
  faults: Fault[];
  requestCount: number;
  requestTimeoutMs: number;
  successCriteria?: SuccessCriteria;
  tags?: string[];
  engineVersion?: string;
}

export interface RunSummary {
  totalRequests: number;
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  minLatencyMs: number;
  maxLatencyMs: number;
  medianLatencyMs: number;
  meanLatencyMs: number;
  p90LatencyMs?: number;
  p95LatencyMs?: number;
  errorRate?: number;
  timeoutRate?: number;
  successCriteriaMet?: boolean;
}

export interface Run {
  id: string;
  profileId?: string | null;
  replayedFromId?: string | null;
  status: RunStatus;
  configSnapshot: ConfigSnapshot;
  startedAt?: string | null;
  finishedAt?: string | null;
  summary?: RunSummary | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  cleanupStatus?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ListRunsResponse {
  items: Run[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Request Measurements
export interface RequestResult {
  id: string;
  runId: string;
  requestIndex: number;
  outcome: 'success' | 'failure' | 'timeout';
  statusCode?: number | null;
  latencyMs: number;
  errorCategory?: string | null;
  timestamp: string;
}

// Lifecycle Events
export interface RunEvent {
  id: string;
  runId: string;
  eventType: string;
  timestamp: string;
  details?: Record<string, any>;
}

// Reports
export interface JsonReport {
  runId: string;
  profileId: string | null;
  replayedFromId: string | null;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  configSnapshot: ConfigSnapshot;
  summary: RunSummary | null;
  requests: RequestResult[];
  events: RunEvent[];
  error?: {
    code: string | null;
    message: string | null;
  };
}

export interface ApiErrorResponse {
  statusCode: number;
  error: string;
  message: string;
  details?: any;
}

// ============================================================================
// Automatic Failure Minimization Types
// ============================================================================

export type FailurePredicateType =
  | 'status_5xx'
  | 'deadline_exceeded'
  | 'connection_reset'
  | 'network_error'
  | 'response_missing'
  | 'status_code';

export interface Status5xxPredicate {
  type: 'status_5xx';
  statusCode?: number;
}

export interface DeadlineExceededPredicate {
  type: 'deadline_exceeded';
  deadlineMs: number;
}

export interface ConnectionResetPredicate {
  type: 'connection_reset';
}

export interface NetworkErrorPredicate {
  type: 'network_error';
  errorCategory?: string;
}

export interface ResponseMissingPredicate {
  type: 'response_missing';
}

export interface StatusCodePredicate {
  type: 'status_code';
  statusCode: number;
}

export type FailurePredicate =
  | Status5xxPredicate
  | DeadlineExceededPredicate
  | ConnectionResetPredicate
  | NetworkErrorPredicate
  | ResponseMissingPredicate
  | StatusCodePredicate;

export type MinimizationStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'budget_exhausted'
  | 'baseline_not_reproducible';

export interface StartMinimizationInput {
  predicate: FailurePredicate;
  minReproductionRate?: number;
  strategy?: 'staged_delta_debugging';
  maxAttempts?: number;
  deadlineSeconds?: number;
  trialsPerCandidate?: number;
  finalTrials?: number;
}

export interface MinimizationAttempt {
  id: string;
  minimizationId: string;
  attemptNumber: number;
  stage: string;
  changeDesc: string;
  candidateConfig: Fault[];
  triggered: boolean;
  trialCount: number;
  failedTrials: number;
  reproductionRate: number;
  durationMs: number;
  outcome: string;
  reason?: string | null;
  details?: Record<string, any> | null;
  timestamp: string;
}

export interface ConfigDifference {
  removedFaults: Fault[];
  modifiedFaults: Array<{
    faultType: string;
    original: Record<string, any>;
    minimized: Record<string, any>;
    reductionSummary: string;
  }>;
  retainedFaults: Fault[];
}

export interface Minimization {
  id: string;
  sourceRunId: string;
  status: MinimizationStatus;
  originalConfigSnapshot: Record<string, any>;
  minimizedConfig?: Fault[] | null;
  predicate: FailurePredicate;
  minReproductionRate: number;
  strategy: string;
  maxAttempts: number;
  attemptsUsed: number;
  trialsPerCandidate: number;
  finalTrials: number;
  finalObservedRate?: number | null;
  cleanupStatus: string;
  differences?: ConfigDifference | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  durationMs?: number | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MinimizationAttemptsResponse {
  items: MinimizationAttempt[];
  total: number;
}

// ============================================================================
// Benchmark Types
// ============================================================================

export type BenchmarkScenarioId =
  | 'clean_proxy_baseline'
  | 'fixed_latency'
  | 'deadline_exceeded'
  | 'connection_reset'
  | 'bandwidth_throttle'
  | 'minimization_quality';

export interface BenchmarkScenarioDefinition {
  id: BenchmarkScenarioId;
  name: string;
  description: string;
  category: 'correctness' | 'reproducibility' | 'minimization' | 'overhead';
  target: { path: string; method: 'GET' | 'HEAD' };
  faults: Fault[];
  expectedPredicate?: FailurePredicate;
  defaultWarmupTrials: number;
  defaultMeasuredTrials: number;
  defaultTimeoutMs: number;
  minReproductionRateThreshold?: number;
  expectedLatencyIncreaseMs?: number;
  acceptableTimingToleranceMs?: number;
  includesMinimization: boolean;
}

export interface LatencyMetrics {
  sampleCount: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  median: number | null;
  p90: number | null;
  p95: number | null;
  stdDev: number | null;
}

export interface PhaseSummary {
  phase: string;
  totalRequests: number;
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  unexpectedErrorCount: number;
  latency: LatencyMetrics;
}

export interface OverheadMetrics {
  directMedianMs: number | null;
  cleanMedianMs: number | null;
  faultedMedianMs: number | null;
  proxyOverheadMs: number | null;
  proxyOverheadPercent: number | null;
  faultLatencyIncreaseMs: number | null;
}

export interface MinimizationBenchmarkMetrics {
  originalComponentCount: number;
  minimizedComponentCount: number;
  componentReductionPercent: number;
  originalParameters: Record<string, any>;
  minimizedParameters: Record<string, any>;
  attemptsUsed: number;
  durationMs: number;
  reproductionVerified: boolean;
  budgetExhausted: boolean;
  isEmpiricalLocalMinimum: boolean;
}

export interface BenchmarkSummary {
  scenarioId: string;
  scenarioName: string;
  category: string;
  warmupTrials: number;
  measuredTrials: number;
  reproductionRate: number | null;
  expectedFailureMatched: boolean | null;
  direct: PhaseSummary | null;
  clean: PhaseSummary | null;
  faulted: PhaseSummary | null;
  overhead: OverheadMetrics | null;
  minimization: MinimizationBenchmarkMetrics | null;
  evaluationOutcome: 'pass' | 'fail' | 'inconclusive';
  outcomeReason: string;
}

export interface BenchmarkRun {
  id: string;
  scenarioId: string;
  scenarioName: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  configSnapshot: Record<string, any>;
  environmentInfo?: Record<string, any> | null;
  warmupTrials: number;
  measuredTrials: number;
  startedAt?: string | null;
  finishedAt?: string | null;
  durationMs?: number | null;
  summary?: BenchmarkSummary | null;
  cleanupStatus: string;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BenchmarkTrial {
  id: string;
  benchmarkRunId: string;
  phase: string;
  trialIndex: number;
  isWarmup: boolean;
  outcome: string;
  statusCode?: number | null;
  latencyMs: number;
  errorCategory?: string | null;
  expectedFailure: boolean;
  infraError: boolean;
  details?: Record<string, any> | null;
  timestamp: string;
}

export interface StartBenchmarkInput {
  scenarioId: BenchmarkScenarioId;
  warmupTrials?: number;
  measuredTrials?: number;
  requestTimeoutMs?: number;
  deadlineSeconds?: number;
}

// ----------------------------------------------------------------------------
// Failure Diagnosis & Root-Cause Analysis Types
// ----------------------------------------------------------------------------
export type DiagnosisStatus = 'completed' | 'partial' | 'insufficient_evidence';
export type DiagnosisConfidence = 'high' | 'medium' | 'low' | 'insufficient';
export type DiagnosisFindingCategory =
  | 'latency_deadline'
  | 'connection_reset'
  | 'timeout'
  | 'http_5xx'
  | 'bandwidth_slowdown'
  | 'instability'
  | 'cleanup_failure'
  | 'baseline_anomaly'
  | 'general';

export interface DiagnosisFinding {
  id: string;
  category: DiagnosisFindingCategory;
  title: string;
  description: string;
  evidence: string[];
  confirmed: boolean;
}

export interface DiagnosisLikelyCause {
  id: string;
  rank: number;
  ruleId: string;
  hypothesis: string;
  explanation: string;
  supportingEvidence: string[];
  counterEvidence?: string[];
  confidence: DiagnosisConfidence;
  isHypothesis: boolean;
}

export interface DiagnosisLimitation {
  missingEvidence: string;
  impact: string;
}

export interface RecommendedCheck {
  check: string;
  action: string;
  rationale: string;
}

export interface DiagnosisEvidence {
  requestSummary?: {
    total: number;
    success: number;
    failed: number;
    timeout: number;
    medianLatencyMs?: number;
    maxLatencyMs?: number;
    errorCategories: Record<string, number>;
    statusCodes: Record<string, number>;
  };
  temporalCorrelation?: {
    faultAppliedAt?: string;
    faultRemovedAt?: string;
    allFailuresDuringFaultWindow: boolean;
    errorsWithinWindowCount: number;
    errorsOutsideWindowCount: number;
    temporalOrderingCertain: boolean;
  };
  baselineComparison?: {
    baselineRunId?: string;
    baselineMedianLatencyMs?: number;
    faultedMedianLatencyMs?: number;
    observedDeltaMs?: number;
    compatible: boolean;
    incompatibilityReason?: string;
  };
  replayComparison?: {
    replayedFromRunId?: string;
    originalMedianLatencyMs?: number;
    replayMedianLatencyMs?: number;
    varianceMs?: number;
    reproduced: boolean;
    compatible: boolean;
    incompatibilityReason?: string;
  };
  cleanupStatus?: {
    cleaned: boolean;
    errorCode?: string | null;
    errorMessage?: string | null;
  };
}

export interface DiagnosisResponse {
  id: string;
  runId: string;
  version: number;
  status: DiagnosisStatus;
  confidence: DiagnosisConfidence;
  confidenceRationale: string;
  summary: string;
  findings: DiagnosisFinding[];
  likelyCauses: DiagnosisLikelyCause[];
  evidence: DiagnosisEvidence;
  limitations: DiagnosisLimitation[];
  recommendedChecks: RecommendedCheck[];
  engineContext: {
    engineId: string;
    engineVersion?: string;
    activeFaults: Array<{
      type: string;
      direction?: string;
      params: Record<string, any>;
    }>;
  };
  ruleEngineVersion: string;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// Scenarios (Step 12)
// ============================================================================

export type ScenarioCategory =
  | 'latency'
  | 'jitter'
  | 'packet_loss'
  | 'bandwidth'
  | 'timeout'
  | 'reset'
  | 'compound'
  | 'minimization';

export interface ScenarioParameterSpec {
  name: string;
  label: string;
  type: 'number' | 'string' | 'boolean';
  min?: number;
  max?: number;
  default: number | string | boolean;
  unit?: string;
  description: string;
}

export interface ScenarioDefinition {
  id: string;
  name: string;
  description: string;
  category: ScenarioCategory;
  version: string;
  isBuiltIn: boolean;
  engine: string;
  requiredCapabilities: string[];
  target: TargetConfig;
  faults: Fault[];
  requestCount: number;
  requestTimeoutMs: number;
  maxDurationMs: number;
  expectedBehavior: string;
  suggestedProcedure: string;
  safetyConstraints: string[];
  tags: string[];
  editableParameters: Record<string, ScenarioParameterSpec>;
}

export interface ScenarioResponse extends ScenarioDefinition {
  isAvailable: boolean;
  engineStatus: 'healthy' | 'degraded' | 'unavailable';
  availabilityReason?: string | null;
}

export interface ScenarioOverrides {
  latencyMs?: number;
  jitterMs?: number;
  rateKbps?: number;
  requestCount?: number;
  requestTimeoutMs?: number;
  targetPath?: string;
}

export interface ScenarioValidationResult {
  scenarioId: string;
  valid: boolean;
  engine: string;
  engineHealthy: boolean;
  capabilitiesSupported: boolean;
  missingCapabilities: string[];
  errors: string[];
  resolvedConfig?: ConfigSnapshot;
}

export interface ListScenariosQuery {
  category?: ScenarioCategory;
  tag?: string;
  engine?: string;
}

// --- Experiment Comparison Types (Step 13) ---
export type ComparisonMode =
  | 'baseline_vs_faulted'
  | 'before_vs_after'
  | 'original_vs_replay'
  | 'minimization'
  | 'benchmark_regression';

export type ComparisonClassification =
  | 'improved'
  | 'regressed'
  | 'unchanged'
  | 'inconclusive';

export type ComparisonMetricType =
  | 'medianLatency'
  | 'meanLatency'
  | 'p90Latency'
  | 'p95Latency'
  | 'maxLatency'
  | 'errorRate'
  | 'timeoutRate'
  | 'reproductionRate';

export interface ComparisonThresholds {
  latencyThresholdMs: number;
  latencyThresholdPercent: number;
  errorRateThreshold: number;
  timeoutRateThreshold: number;
  reproductionTolerance: number;
  minSampleSize: number;
  bestEffort: boolean;
  significanceAlpha: number;
}

export interface MetricComparisonResult {
  metric: ComparisonMetricType;
  label: string;
  unit: string;
  referenceValue: number | null;
  candidateValue: number | null;
  absoluteDiff: number | null;
  relativeDiffPercent: number | null;
  status: ComparisonClassification;
  meaningful: boolean;
  warning?: string;
}

export interface StatisticalTestResult {
  testName: string;
  metric: string;
  statistic: number;
  pValue: number;
  alpha: number;
  statisticallySignificant: boolean;
  assumptions: string[];
  interpretation: string;
  warning?: string;
}

export interface RegressionFinding {
  id: string;
  rule: string;
  severity: 'critical' | 'warning' | 'info';
  metric: string;
  title: string;
  description: string;
  referenceValue: number | null;
  candidateValue: number | null;
  diffText: string;
  thresholdText: string;
  isRegression: boolean;
}

export interface RunSummarySnapshot {
  id: string;
  profileName?: string;
  status: string;
  target?: {
    path?: string;
    method?: string;
  };
  faults: any[];
  sampleCount: number;
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  medianLatencyMs?: number;
  meanLatencyMs?: number;
  p90LatencyMs?: number;
  p95LatencyMs?: number;
  maxLatencyMs?: number;
  errorRate: number;
  timeoutRate: number;
  createdAt: string;
}

export interface ComparisonResponse {
  id: string;
  referenceRunId: string;
  candidateRunId: string;
  referenceRun: RunSummarySnapshot;
  candidateRun: RunSummarySnapshot;
  mode: ComparisonMode;
  classification: ComparisonClassification;
  summary: string;
  isCompatible: boolean;
  incompatibilityReason?: string | null;
  compatibilityWarnings: string[];
  thresholds: ComparisonThresholds;
  metrics: MetricComparisonResult[];
  findings: RegressionFinding[];
  statisticalTests: StatisticalTestResult[];
  algorithmVersion: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateComparisonBody {
  referenceRunId: string;
  candidateRunId: string;
  mode?: ComparisonMode;
  thresholds?: Partial<ComparisonThresholds>;
  bestEffort?: boolean;
}

export interface ListComparisonsQuery {
  runId?: string;
  mode?: ComparisonMode;
  classification?: ComparisonClassification;
  limit?: number;
  page?: number;
}


