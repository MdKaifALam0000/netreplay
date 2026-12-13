/**
 * NetReplay Benchmark Metrics Calculator
 *
 * Provides pure, deterministic statistical calculations for benchmark evaluation,
 * including robust percentile estimation, standard deviation, and comparative overhead deltas.
 */

import { LatencyMetrics, OverheadMetrics } from '../schemas/benchmark.js';

/**
 * Calculates a percentile from an array of numbers using linear interpolation.
 *
 * @param sorted Sorted ascending array of numbers
 * @param p Percentile between 0 and 100
 */
export function calculatePercentile(sorted: number[], p: number): number | null {
  if (!sorted || sorted.length === 0) {
    return null;
  }
  if (sorted.length === 1) {
    return Math.round(sorted[0]! * 100) / 100;
  }

  const index = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;

  const value = sorted[lower]! + weight * (sorted[upper]! - sorted[lower]!);
  return Math.round(value * 100) / 100;
}

/**
 * Computes standard latency statistics across an array of measured durations.
 * Does not substitute zero for empty samples.
 */
export function calculateLatencyStats(timings: number[]): LatencyMetrics {
  if (!timings || timings.length === 0) {
    return {
      sampleCount: 0,
      min: null,
      max: null,
      mean: null,
      median: null,
      p90: null,
      p95: null,
      stdDev: null,
    };
  }

  const sorted = [...timings].sort((a, b) => a - b);
  const sampleCount = sorted.length;
  const min = Math.round(sorted[0]! * 100) / 100;
  const max = Math.round(sorted[sampleCount - 1]! * 100) / 100;

  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mean = Math.round((sum / sampleCount) * 100) / 100;

  const median = calculatePercentile(sorted, 50);
  const p90 = calculatePercentile(sorted, 90);
  const p95 = calculatePercentile(sorted, 95);

  let stdDev: number | null = null;
  if (sampleCount > 1) {
    const variance = sorted.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / (sampleCount - 1);
    stdDev = Math.round(Math.sqrt(variance) * 100) / 100;
  } else {
    stdDev = 0;
  }

  return {
    sampleCount,
    min,
    max,
    mean,
    median,
    p90,
    p95,
    stdDev,
  };
}

/**
 * Computes comparative proxy overhead and fault-induced latency delta.
 */
export function calculateOverhead(
  directMedian: number | null,
  cleanMedian: number | null,
  faultedMedian: number | null
): OverheadMetrics {
  let proxyOverheadMs: number | null = null;
  let proxyOverheadPercent: number | null = null;
  let faultLatencyIncreaseMs: number | null = null;

  if (cleanMedian !== null && directMedian !== null) {
    proxyOverheadMs = Math.round((cleanMedian - directMedian) * 100) / 100;
    if (directMedian > 0) {
      proxyOverheadPercent = Math.round(((cleanMedian - directMedian) / directMedian) * 10000) / 100;
    }
  }

  if (faultedMedian !== null && cleanMedian !== null) {
    faultLatencyIncreaseMs = Math.round((faultedMedian - cleanMedian) * 100) / 100;
  }

  return {
    directMedianMs: directMedian,
    cleanMedianMs: cleanMedian,
    faultedMedianMs: faultedMedian,
    proxyOverheadMs,
    proxyOverheadPercent,
    faultLatencyIncreaseMs,
  };
}
