import type { Run, RequestResult } from '@prisma/client';
import type { ConfigSnapshot } from '../../schemas/run.js';

export interface BaselineComparisonResult {
  baselineRunId?: string;
  baselineMedianLatencyMs?: number;
  faultedMedianLatencyMs?: number;
  observedDeltaMs?: number;
  compatible: boolean;
  incompatibilityReason?: string;
  notes: string;
}

export interface ReplayComparisonResult {
  replayedFromRunId?: string;
  originalMedianLatencyMs?: number;
  replayMedianLatencyMs?: number;
  varianceMs?: number;
  reproduced: boolean;
  compatible: boolean;
  incompatibilityReason?: string;
  notes: string;
}

function calculateMedian(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const midVal = sorted[mid];
  if (midVal === undefined) return undefined;
  if (sorted.length % 2 !== 0) {
    return midVal;
  }
  const prevVal = sorted[mid - 1];
  if (prevVal === undefined) return midVal;
  return Math.round(((prevVal + midVal) / 2) * 100) / 100;
}

/**
 * Validates and compares faulted run measurements against a clean baseline run.
 */
export function compareWithBaseline(
  currentSnapshot: ConfigSnapshot,
  currentRequests: RequestResult[],
  baselineRun?: Run & { requests: RequestResult[] }
): BaselineComparisonResult {
  if (!baselineRun) {
    return {
      compatible: false,
      incompatibilityReason: 'No clean baseline run was provided for differential comparison.',
      notes: 'Absolute measurements analyzed without comparative baseline subtraction.',
    };
  }

  let baselineSnapshot: ConfigSnapshot;
  try {
    baselineSnapshot = JSON.parse(baselineRun.configSnapshot);
  } catch {
    return {
      baselineRunId: baselineRun.id,
      compatible: false,
      incompatibilityReason: 'Baseline configuration snapshot is corrupted or unparseable.',
      notes: 'Cannot verify baseline compatibility.',
    };
  }

  // 1. Verify Target endpoint matches
  if (
    !baselineSnapshot.target ||
    !currentSnapshot.target ||
    baselineSnapshot.target.path !== currentSnapshot.target.path ||
    baselineSnapshot.target.method !== currentSnapshot.target.method
  ) {
    const curDesc = currentSnapshot.target ? `${currentSnapshot.target.method || 'GET'} ${currentSnapshot.target.path}` : 'unknown';
    const baseDesc = baselineSnapshot.target ? `${baselineSnapshot.target.method || 'GET'} ${baselineSnapshot.target.path}` : 'unknown';
    return {
      baselineRunId: baselineRun.id,
      compatible: false,
      incompatibilityReason: `Target mismatch: Current run probed '${curDesc}', but baseline probed '${baseDesc}'.`,
      notes: 'Comparisons across different target endpoints are invalid.',
    };
  }

  // 2. Verify Baseline is actually clean (no active faults)
  if (baselineSnapshot.faults && baselineSnapshot.faults.length > 0) {
    return {
      baselineRunId: baselineRun.id,
      compatible: false,
      incompatibilityReason: `Selected baseline run '${baselineRun.id}' contains ${baselineSnapshot.faults.length} active fault(s). A clean baseline must have 0 faults.`,
      notes: 'Comparative baseline must be fault-free.',
    };
  }

  // 3. Verify adequate sample size in both runs
  if (baselineRun.requests.length < 2 || currentRequests.length < 2) {
    return {
      baselineRunId: baselineRun.id,
      compatible: false,
      incompatibilityReason: `Insufficient sample size for statistical comparison (baseline has ${baselineRun.requests.length} requests, current has ${currentRequests.length} requests). Minimum required is 2.`,
      notes: 'Sample size too small for reliable percentile estimation.',
    };
  }

  const baselineLatencies = baselineRun.requests
    .filter((r) => r.outcome === 'success')
    .map((r) => r.latencyMs);

  const currentLatencies = currentRequests
    .filter((r) => r.outcome === 'success')
    .map((r) => r.latencyMs);

  const baselineMedian = calculateMedian(baselineLatencies);
  const currentMedian = calculateMedian(currentLatencies);

  if (baselineMedian === undefined || currentMedian === undefined) {
    return {
      baselineRunId: baselineRun.id,
      compatible: true,
      baselineMedianLatencyMs: baselineMedian,
      faultedMedianLatencyMs: currentMedian,
      notes: 'Baseline comparison valid, but insufficient successful requests to compute median latencies.',
    };
  }

  const delta = Math.round((currentMedian - baselineMedian) * 100) / 100;

  return {
    baselineRunId: baselineRun.id,
    compatible: true,
    baselineMedianLatencyMs: baselineMedian,
    faultedMedianLatencyMs: currentMedian,
    observedDeltaMs: delta,
    notes: `Observed median latency delta between clean baseline and faulted run: ${delta >= 0 ? '+' : ''}${delta}ms (baseline: ${baselineMedian}ms, faulted: ${currentMedian}ms).`,
  };
}

/**
 * Validates and compares an experiment run with the historical run it replayed from.
 */
export function compareWithReplay(
  currentSnapshot: ConfigSnapshot,
  currentRun: Run,
  currentRequests: RequestResult[],
  originalRun?: Run & { requests: RequestResult[] }
): ReplayComparisonResult | undefined {
  if (!originalRun || !currentRun.replayedFromId) {
    return undefined;
  }

  let originalSnapshot: ConfigSnapshot;
  try {
    originalSnapshot = JSON.parse(originalRun.configSnapshot);
  } catch {
    return {
      replayedFromRunId: originalRun.id,
      reproduced: false,
      compatible: false,
      incompatibilityReason: 'Original configuration snapshot could not be parsed.',
      notes: 'Unable to evaluate replay fidelity.',
    };
  }

  // Check engine compatibility
  if (originalSnapshot.engine !== currentSnapshot.engine) {
    return {
      replayedFromRunId: originalRun.id,
      reproduced: false,
      compatible: false,
      incompatibilityReason: `Engine changed between runs: Original ran on '${originalSnapshot.engine}', replay ran on '${currentSnapshot.engine}'.`,
      notes: 'Cross-engine replay comparisons cannot guarantee identical timing or fault semantics.',
    };
  }

  const originalFailures = originalRun.requests.filter((r) => r.outcome !== 'success').length;
  const currentFailures = currentRequests.filter((r) => r.outcome !== 'success').length;

  const originalFailed = originalFailures > 0;
  const currentFailed = currentFailures > 0;

  const reproduced = (originalFailed && currentFailed) || (!originalFailed && !currentFailed);

  const origLatencies = originalRun.requests.filter((r) => r.outcome === 'success').map((r) => r.latencyMs);
  const currLatencies = currentRequests.filter((r) => r.outcome === 'success').map((r) => r.latencyMs);

  const origMedian = calculateMedian(origLatencies);
  const currMedian = calculateMedian(currLatencies);

  let varianceMs: number | undefined;
  if (origMedian !== undefined && currMedian !== undefined) {
    varianceMs = Math.round(Math.abs(currMedian - origMedian) * 100) / 100;
  }

  let notes = '';
  if (reproduced) {
    notes = `Failure behavior was successfully reproduced on replay. Variance between original and replay medians: ${varianceMs ?? 'N/A'}ms.`;
  } else {
    notes = `Failure reproduction discrepancy: Original run observed ${originalFailures} failure(s), but replay observed ${currentFailures} failure(s).`;
  }

  return {
    replayedFromRunId: originalRun.id,
    originalMedianLatencyMs: origMedian,
    replayMedianLatencyMs: currMedian,
    varianceMs,
    reproduced,
    compatible: true,
    notes,
  };
}
