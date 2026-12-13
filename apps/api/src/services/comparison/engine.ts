import type { Run, RequestResult } from '@prisma/client';
import type { ConfigSnapshot } from '../../schemas/run.js';
import {
  type ComparisonMode,
  type ComparisonClassification,
  type ComparisonThresholds,
  type MetricComparisonResult,
  type StatisticalTestResult,
  type RegressionFinding,
  type RunSummarySnapshot,
  ComparisonThresholdsSchema,
} from '../../schemas/comparison.js';
import {
  calculatePercentile,
  calculateMean,
  calculateMannWhitneyU,
  calculateTwoProportionZTest,
} from './statistics.js';

export interface ComparisonEvaluationResult {
  mode: ComparisonMode;
  classification: ComparisonClassification;
  summary: string;
  isCompatible: boolean;
  incompatibilityReason?: string | null;
  compatibilityWarnings: string[];
  thresholds: ComparisonThresholds;
  referenceRun: RunSummarySnapshot;
  candidateRun: RunSummarySnapshot;
  metrics: MetricComparisonResult[];
  findings: RegressionFinding[];
  statisticalTests: StatisticalTestResult[];
  algorithmVersion: string;
}

export interface RunWithRequests extends Run {
  requests: RequestResult[];
}

/**
 * Extracts and calculates descriptive summary metrics from a run and its request items.
 */
export function buildRunSummary(run: RunWithRequests): RunSummarySnapshot {
  let snapshot: Partial<ConfigSnapshot> = {};
  try {
    snapshot = JSON.parse(run.configSnapshot);
  } catch {
    // fallback if unparseable
  }

  const latencies = run.requests.map((r) => r.latencyMs).filter((v) => typeof v === 'number' && !isNaN(v));
  const successCount = run.requests.filter((r) => r.outcome === 'success').length;
  const timeoutCount = run.requests.filter((r) => r.outcome === 'timeout').length;
  const failureCount = run.requests.filter((r) => r.outcome === 'failure').length;
  const sampleCount = run.requests.length;

  const errorRate = sampleCount > 0 ? (failureCount + timeoutCount) / sampleCount : 0;
  const timeoutRate = sampleCount > 0 ? timeoutCount / sampleCount : 0;

  return {
    id: run.id,
    profileName: snapshot.profileName,
    status: run.status,
    target: snapshot.target ? { path: snapshot.target.path, method: snapshot.target.method } : undefined,
    faults: snapshot.faults || [],
    sampleCount,
    successCount,
    failureCount,
    timeoutCount,
    medianLatencyMs: calculatePercentile(latencies, 50) ?? undefined,
    meanLatencyMs: calculateMean(latencies) ?? undefined,
    p90LatencyMs: calculatePercentile(latencies, 90) ?? undefined,
    p95LatencyMs: calculatePercentile(latencies, 95) ?? undefined,
    maxLatencyMs: latencies.length > 0 ? Math.max(...latencies) : undefined,
    errorRate: Math.round(errorRate * 1000) / 1000,
    timeoutRate: Math.round(timeoutRate * 1000) / 1000,
    createdAt: run.createdAt.toISOString(),
  };
}

/**
 * Pure evaluation engine for comparing two completed experiment runs and
 * detecting regressions according to declared comparison modes and thresholds.
 */
export function evaluateRuns(
  referenceRun: RunWithRequests,
  candidateRun: RunWithRequests,
  options: {
    mode?: ComparisonMode;
    thresholds?: Partial<ComparisonThresholds>;
    bestEffort?: boolean;
  } = {}
): ComparisonEvaluationResult {
  const ALGORITHM_VERSION = '1.0.0';
  const mode = options.mode || 'baseline_vs_faulted';
  const bestEffort = Boolean(options.bestEffort ?? options.thresholds?.bestEffort ?? false);
  const thresholds: ComparisonThresholds = ComparisonThresholdsSchema.parse({
    ...options.thresholds,
    bestEffort,
  });

  const refSummary = buildRunSummary(referenceRun);
  const candSummary = buildRunSummary(candidateRun);

  const compatibilityWarnings: string[] = [];
  let isCompatible = true;
  let incompatibilityReason: string | null = null;

  // 1. Usable recorded measurements check
  if (refSummary.sampleCount === 0 || candSummary.sampleCount === 0) {
    isCompatible = false;
    incompatibilityReason = `One or both runs contain zero recorded request measurements (Reference: ${refSummary.sampleCount}, Candidate: ${candSummary.sampleCount}).`;
  }

  // 2. Target compatibility check
  const refPath = refSummary.target?.path || '/';
  const refMethod = refSummary.target?.method || 'GET';
  const candPath = candSummary.target?.path || '/';
  const candMethod = candSummary.target?.method || 'GET';

  if (refPath !== candPath || refMethod !== candMethod) {
    const msg = `Target endpoint mismatch: Reference probed '${refMethod} ${refPath}', but Candidate probed '${candMethod} ${candPath}'.`;
    if (bestEffort) {
      compatibilityWarnings.push(`Best-Effort Warning: ${msg} Differences may reflect endpoint variance rather than system change.`);
    } else {
      isCompatible = false;
      incompatibilityReason = msg;
    }
  }

  // 3. Mode-specific constraints
  if (mode === 'baseline_vs_faulted') {
    const refFaultCount = refSummary.faults.length;
    if (refFaultCount > 0) {
      const msg = `Reference run '${refSummary.id}' contains ${refFaultCount} configured fault(s). In 'baseline_vs_faulted' mode, reference run must be an uncorrupted baseline.`;
      if (bestEffort) {
        compatibilityWarnings.push(`Best-Effort Warning: ${msg}`);
      } else {
        isCompatible = false;
        incompatibilityReason = msg;
      }
    }
  } else if (mode === 'original_vs_replay') {
    if (candidateRun.replayedFromId && candidateRun.replayedFromId !== referenceRun.id) {
      compatibilityWarnings.push(
        `Candidate run was replayed from '${candidateRun.replayedFromId}', which does not match Reference run '${referenceRun.id}'.`
      );
    }
  }

  // 4. Sample size adequacy
  if (refSummary.sampleCount < thresholds.minSampleSize || candSummary.sampleCount < thresholds.minSampleSize) {
    compatibilityWarnings.push(
      `Sample size is below the recommended minimum of ${thresholds.minSampleSize} (Reference: ${refSummary.sampleCount}, Candidate: ${candSummary.sampleCount}). Findings may be inconclusive.`
    );
  }

  // Collect latencies for calculation
  const refLatencies = referenceRun.requests.map((r) => r.latencyMs).filter((v) => typeof v === 'number' && !isNaN(v));
  const candLatencies = candidateRun.requests.map((r) => r.latencyMs).filter((v) => typeof v === 'number' && !isNaN(v));

  // --- Compute Metric Variance Table ---
  const metrics: MetricComparisonResult[] = [];

  const addMetric = (
    metric: import('../../schemas/comparison.js').ComparisonMetricType,
    label: string,
    unit: string,
    refVal: number | null | undefined,
    candVal: number | null | undefined,
    higherIsBetter = false
  ) => {
    if (refVal === undefined || refVal === null || candVal === undefined || candVal === null) {
      metrics.push({
        metric,
        label,
        unit,
        referenceValue: refVal ?? null,
        candidateValue: candVal ?? null,
        absoluteDiff: null,
        relativeDiffPercent: null,
        status: 'inconclusive',
        meaningful: false,
        warning: 'Metric unavailable in one or both runs.',
      });
      return;
    }

    const absDiff = Math.round((candVal - refVal) * 100) / 100;
    let relDiff: number | null = null;
    let warning: string | undefined;

    if (refVal === 0) {
      if (candVal === 0) {
        relDiff = 0;
      } else {
        relDiff = null;
        warning = 'Relative percentage undefined when reference value is 0.';
      }
    } else {
      relDiff = Math.round(((candVal - refVal) / Math.abs(refVal)) * 1000) / 10;
    }

    // Determine directional status for this individual metric
    let status: ComparisonClassification = 'unchanged';
    const tolerance = metric.includes('Latency')
      ? thresholds.latencyThresholdMs
      : metric.includes('error') || metric.includes('timeout')
      ? thresholds.errorRateThreshold
      : thresholds.reproductionTolerance;

    if (Math.abs(absDiff) > tolerance) {
      if (higherIsBetter) {
        status = absDiff > 0 ? 'improved' : 'regressed';
      } else {
        status = absDiff > 0 ? 'regressed' : 'improved';
      }
    }

    metrics.push({
      metric,
      label,
      unit,
      referenceValue: refVal,
      candidateValue: candVal,
      absoluteDiff: absDiff,
      relativeDiffPercent: relDiff,
      status,
      meaningful: Math.abs(absDiff) > 0.001,
      warning,
    });
  };

  addMetric('medianLatency', 'Median Latency', 'ms', refSummary.medianLatencyMs, candSummary.medianLatencyMs);
  addMetric('meanLatency', 'Mean Latency', 'ms', refSummary.meanLatencyMs, candSummary.meanLatencyMs);
  addMetric('p90Latency', 'p90 Latency', 'ms', refSummary.p90LatencyMs, candSummary.p90LatencyMs);
  addMetric('p95Latency', 'p95 Latency', 'ms', refSummary.p95LatencyMs, candSummary.p95LatencyMs);
  addMetric('maxLatency', 'Max Latency', 'ms', refSummary.maxLatencyMs, candSummary.maxLatencyMs);
  addMetric('errorRate', 'Error Rate', '%', Math.round(refSummary.errorRate * 1000) / 10, Math.round(candSummary.errorRate * 1000) / 10);
  addMetric('timeoutRate', 'Timeout Rate', '%', Math.round(refSummary.timeoutRate * 1000) / 10, Math.round(candSummary.timeoutRate * 1000) / 10);

  // --- Regression Rules & Findings ---
  const findings: RegressionFinding[] = [];

  // Rule 1: Latency Regression Rule
  if (refSummary.medianLatencyMs !== undefined && candSummary.medianLatencyMs !== undefined) {
    const latDiff = candSummary.medianLatencyMs - refSummary.medianLatencyMs;
    const latRelDiff = refSummary.medianLatencyMs > 0 ? (latDiff / refSummary.medianLatencyMs) * 100 : null;

    if (mode === 'baseline_vs_faulted') {
      // In baseline_vs_faulted mode, added latency in candidate is the intended fault effect!
      findings.push({
        id: 'rule_fault_latency_effect',
        rule: 'Fault Injection Impact Analysis',
        severity: 'info',
        metric: 'medianLatency',
        title: 'Observed Fault Impact on Latency',
        description: `Applying network fault increased median round-trip time by ${latDiff.toFixed(1)}ms (${latRelDiff !== null ? `${latRelDiff.toFixed(1)}%` : 'N/A'}).`,
        referenceValue: refSummary.medianLatencyMs,
        candidateValue: candSummary.medianLatencyMs,
        diffText: `+${latDiff.toFixed(1)}ms`,
        thresholdText: 'Baseline reference comparison',
        isRegression: false,
      });
    } else {
      // In before_vs_after, original_vs_replay, benchmark_regression
      const isAbsoluteViolation = latDiff >= thresholds.latencyThresholdMs;
      const isRelativeViolation = latRelDiff !== null && latRelDiff >= thresholds.latencyThresholdPercent;

      if (isAbsoluteViolation && (latRelDiff === null || isRelativeViolation)) {
        findings.push({
          id: 'rule_latency_regression',
          rule: 'Latency Regression Threshold',
          severity: 'critical',
          metric: 'medianLatency',
          title: 'Candidate Exceeds Latency Threshold',
          description: `Candidate median latency (${candSummary.medianLatencyMs.toFixed(1)}ms) exceeds reference (${refSummary.medianLatencyMs.toFixed(1)}ms) by ${latDiff.toFixed(1)}ms (${latRelDiff?.toFixed(1)}%), violating the ${thresholds.latencyThresholdMs}ms / ${thresholds.latencyThresholdPercent}% ceiling.`,
          referenceValue: refSummary.medianLatencyMs,
          candidateValue: candSummary.medianLatencyMs,
          diffText: `+${latDiff.toFixed(1)}ms`,
          thresholdText: `Threshold: +${thresholds.latencyThresholdMs}ms (${thresholds.latencyThresholdPercent}%)`,
          isRegression: true,
        });
      } else if (latDiff <= -thresholds.latencyThresholdMs) {
        findings.push({
          id: 'rule_latency_improvement',
          rule: 'Latency Improvement',
          severity: 'info',
          metric: 'medianLatency',
          title: 'Candidate Shows Latency Improvement',
          description: `Candidate median latency improved by ${Math.abs(latDiff).toFixed(1)}ms compared to reference.`,
          referenceValue: refSummary.medianLatencyMs,
          candidateValue: candSummary.medianLatencyMs,
          diffText: `${latDiff.toFixed(1)}ms`,
          thresholdText: `Improvement threshold: -${thresholds.latencyThresholdMs}ms`,
          isRegression: false,
        });
      }
    }
  }

  // Rule 2: Error Rate Regression Rule
  const errorRateDiff = candSummary.errorRate - refSummary.errorRate;
  if (errorRateDiff >= thresholds.errorRateThreshold) {
    if (mode === 'baseline_vs_faulted') {
      findings.push({
        id: 'rule_fault_error_onset',
        rule: 'Fault Error Rate Onset',
        severity: 'warning',
        metric: 'errorRate',
        title: 'Network Fault Induced Failures',
        description: `Candidate encountered ${(candSummary.errorRate * 100).toFixed(1)}% error rate compared to ${(refSummary.errorRate * 100).toFixed(1)}% in baseline (+${(errorRateDiff * 100).toFixed(1)} percentage points).`,
        referenceValue: refSummary.errorRate,
        candidateValue: candSummary.errorRate,
        diffText: `+${(errorRateDiff * 100).toFixed(1)}%`,
        thresholdText: `Failure onset under active fault`,
        isRegression: false,
      });
    } else {
      findings.push({
        id: 'rule_error_rate_regression',
        rule: 'Error Rate Regression Threshold',
        severity: 'critical',
        metric: 'errorRate',
        title: 'Candidate Suffers Elevated Error Rate',
        description: `Candidate error rate (${(candSummary.errorRate * 100).toFixed(1)}%) exceeds reference (${(refSummary.errorRate * 100).toFixed(1)}%) by ${(errorRateDiff * 100).toFixed(1)} percentage points, violating the ${(thresholds.errorRateThreshold * 100).toFixed(1)}% threshold.`,
        referenceValue: refSummary.errorRate,
        candidateValue: candSummary.errorRate,
        diffText: `+${(errorRateDiff * 100).toFixed(1)}%`,
        thresholdText: `Threshold: +${(thresholds.errorRateThreshold * 100).toFixed(1)}%`,
        isRegression: true,
      });
    }
  }

  // Rule 3: Timeout Regression Rule
  const timeoutRateDiff = candSummary.timeoutRate - refSummary.timeoutRate;
  if (timeoutRateDiff >= thresholds.timeoutRateThreshold && mode !== 'baseline_vs_faulted') {
    findings.push({
      id: 'rule_timeout_regression',
      rule: 'Timeout Frequency Regression',
      severity: 'critical',
      metric: 'timeoutRate',
      title: 'Elevated Timeout Frequency in Candidate',
      description: `Candidate timeout frequency rose by ${(timeoutRateDiff * 100).toFixed(1)} percentage points, violating the ${(thresholds.timeoutRateThreshold * 100).toFixed(1)}% threshold.`,
      referenceValue: refSummary.timeoutRate,
      candidateValue: candSummary.timeoutRate,
      diffText: `+${(timeoutRateDiff * 100).toFixed(1)}%`,
      thresholdText: `Threshold: +${(thresholds.timeoutRateThreshold * 100).toFixed(1)}%`,
      isRegression: true,
    });
  }

  // Rule 4: Replay Fidelity & Reproduction Consistency
  if (mode === 'original_vs_replay') {
    const errorDelta = Math.abs(candSummary.errorRate - refSummary.errorRate);
    const latencyDelta =
      refSummary.medianLatencyMs && candSummary.medianLatencyMs
        ? Math.abs(candSummary.medianLatencyMs - refSummary.medianLatencyMs)
        : 0;

    const errorConsistent = errorDelta <= thresholds.reproductionTolerance;
    const latencyConsistent = latencyDelta <= thresholds.latencyThresholdMs;

    if (errorConsistent && latencyConsistent) {
      findings.push({
        id: 'rule_replay_high_fidelity',
        rule: 'Replay Fidelity Verification',
        severity: 'info',
        metric: 'reproductionRate',
        title: 'Replay Accurately Reproduces Original Run',
        description: `Replay outcome matched original experiment within tolerances (Error rate variance: ${(errorDelta * 100).toFixed(1)}%, Latency variance: ${latencyDelta.toFixed(1)}ms).`,
        referenceValue: refSummary.errorRate,
        candidateValue: candSummary.errorRate,
        diffText: `Δ ${latencyDelta.toFixed(1)}ms, ${(errorDelta * 100).toFixed(1)}%`,
        thresholdText: `Tolerance: ${thresholds.latencyThresholdMs}ms, ${(thresholds.reproductionTolerance * 100).toFixed(1)}%`,
        isRegression: false,
      });
    } else {
      findings.push({
        id: 'rule_replay_fidelity_drift',
        rule: 'Replay Fidelity Discrepancy',
        severity: 'warning',
        metric: 'reproductionRate',
        title: 'Replay Failed to Faithfully Reproduce Original Failure',
        description: `Replay exhibited significant variance from original run (Error rate variance: ${(errorDelta * 100).toFixed(1)}%, Latency variance: ${latencyDelta.toFixed(1)}ms). Reproduction rate drifted beyond allowed tolerance.`,
        referenceValue: refSummary.errorRate,
        candidateValue: candSummary.errorRate,
        diffText: `Δ ${latencyDelta.toFixed(1)}ms, ${(errorDelta * 100).toFixed(1)}%`,
        thresholdText: `Tolerance: ${thresholds.latencyThresholdMs}ms, ${(thresholds.reproductionTolerance * 100).toFixed(1)}%`,
        isRegression: true,
      });
    }
  }

  // Rule 5: Minimization Comparison
  if (mode === 'minimization') {
    const refFaultCount = refSummary.faults.length;
    const candFaultCount = candSummary.faults.length;
    const faultsReduced = candFaultCount < refFaultCount;
    const reproductionMaintained = Math.abs(candSummary.errorRate - refSummary.errorRate) <= thresholds.reproductionTolerance;

    if (faultsReduced && reproductionMaintained) {
      findings.push({
        id: 'rule_minimization_reduction',
        rule: 'Minimization Reduction Verification',
        severity: 'info',
        metric: 'reproductionRate',
        title: 'Fault Complexity Successfully Reduced',
        description: `Minimization candidate successfully reduced fault complexity from ${refFaultCount} to ${candFaultCount} fault(s) while maintaining failure reproduction.`,
        referenceValue: refFaultCount,
        candidateValue: candFaultCount,
        diffText: `-${refFaultCount - candFaultCount} faults`,
        thresholdText: `Maintained reproduction rate within ${(thresholds.reproductionTolerance * 100).toFixed(1)}%`,
        isRegression: false,
      });
    } else if (!reproductionMaintained) {
      findings.push({
        id: 'rule_minimization_reproduction_lost',
        rule: 'Minimization Reproduction Lost',
        severity: 'critical',
        metric: 'reproductionRate',
        title: 'Minimized Configuration Failed to Reproduce Failure',
        description: `The minimized configuration did not reproduce the failure observed in the original run.`,
        referenceValue: refSummary.errorRate,
        candidateValue: candSummary.errorRate,
        diffText: `${((candSummary.errorRate - refSummary.errorRate) * 100).toFixed(1)}%`,
        thresholdText: `Reproduction tolerance: ${(thresholds.reproductionTolerance * 100).toFixed(1)}%`,
        isRegression: true,
      });
    }
  }

  // --- Statistical Hypothesis Testing ---
  const statisticalTests: StatisticalTestResult[] = [];

  if (refLatencies.length >= 3 && candLatencies.length >= 3) {
    const mw = calculateMannWhitneyU(refLatencies, candLatencies);
    if (mw) {
      const isSignificant = mw.pValue < thresholds.significanceAlpha;
      statisticalTests.push({
        testName: 'Mann-Whitney U Test (Wilcoxon Rank-Sum)',
        metric: 'Latency Distribution',
        statistic: mw.uStatistic,
        pValue: mw.pValue,
        alpha: thresholds.significanceAlpha,
        statisticallySignificant: isSignificant,
        assumptions: [
          'Independent random observations between runs',
          'Continuous ordinal scale (round-trip latency in ms)',
          'Does not assume normal distribution (distribution-free)',
        ],
        interpretation: isSignificant
          ? `Statistically significant difference in latency distributions detected (U=${mw.uStatistic}, Z=${mw.zScore}, p=${mw.pValue.toFixed(4)} < α=${thresholds.significanceAlpha}).`
          : `No statistically significant shift in latency distributions (U=${mw.uStatistic}, Z=${mw.zScore}, p=${mw.pValue.toFixed(4)} >= α=${thresholds.significanceAlpha}). Observed differences may be random network noise.`,
      });
    }
  } else {
    statisticalTests.push({
      testName: 'Mann-Whitney U Test',
      metric: 'Latency Distribution',
      statistic: 0,
      pValue: 1.0,
      alpha: thresholds.significanceAlpha,
      statisticallySignificant: false,
      assumptions: ['Requires N >= 3 samples per group'],
      interpretation: 'Inferential hypothesis test unavailable: sample size is too small for statistical power.',
      warning: 'Relying exclusively on descriptive sample percentiles.',
    });
  }

  if (refSummary.sampleCount >= 3 && candSummary.sampleCount >= 3) {
    const refFailures = refSummary.failureCount + refSummary.timeoutCount;
    const candFailures = candSummary.failureCount + candSummary.timeoutCount;
    const propTest = calculateTwoProportionZTest(refFailures, refSummary.sampleCount, candFailures, candSummary.sampleCount);

    if (propTest) {
      const isSignificant = propTest.pValue < thresholds.significanceAlpha;
      statisticalTests.push({
        testName: 'Two-Proportion Z-Test (with Continuity Correction)',
        metric: 'Failure Rate Proportion',
        statistic: propTest.zScore,
        pValue: propTest.pValue,
        alpha: thresholds.significanceAlpha,
        statisticallySignificant: isSignificant,
        assumptions: [
          'Independent Bernoulli trials',
          'Fixed target environment',
        ],
        interpretation: isSignificant
          ? `Statistically significant shift in failure proportions observed (Z=${propTest.zScore}, p=${propTest.pValue.toFixed(4)} < α=${thresholds.significanceAlpha}).`
          : `Failure proportion difference is not statistically significant (Z=${propTest.zScore}, p=${propTest.pValue.toFixed(4)} >= α=${thresholds.significanceAlpha}).`,
      });
    }
  }

  // --- Derive Overall Classification ---
  let classification: ComparisonClassification = 'unchanged';
  let summary = '';

  if (!isCompatible) {
    classification = 'inconclusive';
    summary = `Inconclusive: Runs are incompatible (${incompatibilityReason || 'missing metadata'}).`;
  } else if (refSummary.sampleCount < thresholds.minSampleSize || candSummary.sampleCount < thresholds.minSampleSize) {
    classification = 'inconclusive';
    summary = `Inconclusive: Inadequate sample size (${Math.min(refSummary.sampleCount, candSummary.sampleCount)} < ${thresholds.minSampleSize}) prevents definitive regression classification.`;
  } else {
    const regressions = findings.filter((f) => f.isRegression);
    const improvements = findings.filter((f) => f.id.includes('improvement'));

    if (regressions.length > 0) {
      classification = 'regressed';
      summary = `Regressed: Candidate violated ${regressions.length} configured threshold rule(s) (${regressions.map((r) => r.rule).join(', ')}).`;
    } else if (improvements.length > 0) {
      classification = 'improved';
      summary = `Improved: Candidate demonstrated measurable performance gains without introducing errors.`;
    } else if (mode === 'baseline_vs_faulted') {
      classification = 'unchanged';
      summary = `Baseline Comparison Completed: Fault injection induced measurable latency shift without unhandled regressions.`;
    } else {
      classification = 'unchanged';
      summary = `Unchanged: Candidate performance is within acceptable threshold bounds of reference run.`;
    }
  }

  return {
    mode,
    classification,
    summary,
    isCompatible,
    incompatibilityReason,
    compatibilityWarnings,
    thresholds,
    referenceRun: refSummary,
    candidateRun: candSummary,
    metrics,
    findings,
    statisticalTests,
    algorithmVersion: ALGORITHM_VERSION,
  };
}
