/**
 * NetReplay Statistical Comparison & Hypothesis Testing Suite (Step 13)
 *
 * Provides mathematically rigorous summary metrics, percentile estimation,
 * and documented non-parametric / proportion statistical tests without heavy
 * external dependencies.
 */

/**
 * Calculates a specific percentile (0-100) using linear interpolation between
 * closest ranks (Method 7 / R-7 / NumPy default).
 *
 * Guaranteed to produce identical, reproducible results across reference and
 * candidate sample sets.
 */
export function calculatePercentile(values: number[], percentile: number): number | null {
  if (!values || values.length === 0) return null;
  if (values.length === 1) return Math.round(values[0]! * 100) / 100;
  if (percentile <= 0) return Math.min(...values);
  if (percentile >= 100) return Math.max(...values);

  const sorted = [...values].sort((a, b) => a - b);
  const index = (percentile / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;

  if (lower === upper) {
    return Math.round(sorted[lower]! * 100) / 100;
  }

  const result = sorted[lower]! * (1 - weight) + sorted[upper]! * weight;
  return Math.round(result * 100) / 100;
}

/**
 * Calculates arithmetic sample mean.
 */
export function calculateMean(values: number[]): number | null {
  if (!values || values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Math.round((sum / values.length) * 100) / 100;
}

/**
 * Calculates sample standard deviation with Bessel's correction (n - 1).
 */
export function calculateStdDev(values: number[]): number | null {
  if (!values || values.length < 2) return null;
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  const sumSquaredDiff = values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0);
  const variance = sumSquaredDiff / (values.length - 1);
  return Math.round(Math.sqrt(variance) * 100) / 100;
}

/**
 * Calculates Interquartile Range (IQR = p75 - p25).
 */
export function calculateIQR(values: number[]): number | null {
  const p25 = calculatePercentile(values, 25);
  const p75 = calculatePercentile(values, 75);
  if (p25 === null || p75 === null) return null;
  return Math.round((p75 - p25) * 100) / 100;
}

/**
 * Error function approximation (Abramowitz and Stegun 7.1.26)
 * Max error: 1.5e-7
 */
function erf(x: number): number {
  const sign = x >= 0 ? 1 : -1;
  const absX = Math.abs(x);

  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;

  const t = 1.0 / (1.0 + p * absX);
  const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-absX * absX);

  return sign * y;
}

/**
 * Standard Normal Cumulative Distribution Function Φ(z).
 */
export function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

/**
 * Two-tailed p-value from standard normal Z score.
 */
export function pValueFromZ(z: number): number {
  const absZ = Math.abs(z);
  const p = 2 * (1 - normalCdf(absZ));
  return Math.max(0, Math.min(1, Math.round(p * 10000) / 10000));
}

export interface MannWhitneyResult {
  uStatistic: number;
  zScore: number;
  pValue: number;
  n1: number;
  n2: number;
}

/**
 * Mann-Whitney U Test (Wilcoxon Rank-Sum Test)
 *
 * Tests the null hypothesis that it is equally likely that a randomly selected
 * value from sample 1 is less than or greater than a randomly selected value
 * from sample 2.
 *
 * Assumptions:
 * 1. Independent random observations between both groups.
 * 2. Continuous ordinal measurement scale (latency in milliseconds).
 * 3. Does NOT assume normal distribution (ideal for skewed network latency).
 */
export function calculateMannWhitneyU(sample1: number[], sample2: number[]): MannWhitneyResult | null {
  const n1 = sample1.length;
  const n2 = sample2.length;
  if (n1 < 3 || n2 < 3) return null;

  // Combine observations and record group origins
  type Item = { val: number; group: 1 | 2; rank: number };
  const combined: Item[] = [
    ...sample1.map((v) => ({ val: v, group: 1 as const, rank: 0 })),
    ...sample2.map((v) => ({ val: v, group: 2 as const, rank: 0 })),
  ].sort((a, b) => a.val - b.val);

  // Assign ranks with mid-rank tie resolution
  const N = combined.length;
  const tieCounts: number[] = [];
  let i = 0;
  while (i < N) {
    let j = i;
    while (j < N - 1 && combined[j + 1]!.val === combined[j]!.val) {
      j++;
    }
    const tieCount = j - i + 1;
    if (tieCount > 1) {
      tieCounts.push(tieCount);
    }
    const midRank = (i + 1 + (j + 1)) / 2;
    for (let k = i; k <= j; k++) {
      combined[k]!.rank = midRank;
    }
    i = j + 1;
  }

  // Calculate sum of ranks for group 1
  let rankSum1 = 0;
  for (const item of combined) {
    if (item.group === 1) {
      rankSum1 += item.rank;
    }
  }

  // Calculate U1 and U2
  const u1 = rankSum1 - (n1 * (n1 + 1)) / 2;
  const u2 = n1 * n2 - u1;
  const u = Math.min(u1, u2);

  // Asymptotic standard error with tie correction
  const meanU = (n1 * n2) / 2;
  let tieSum = 0;
  for (const t of tieCounts) {
    tieSum += (Math.pow(t, 3) - t);
  }

  const varU = (n1 * n2 / 12) * ((n1 + n2 + 1) - tieSum / ((n1 + n2) * (n1 + n2 - 1) || 1));
  const stdU = Math.sqrt(Math.max(1e-9, varU));

  // Compute continuity-corrected Z
  const diff = u - meanU;
  const continuityCorrection = diff > 0 ? -0.5 : diff < 0 ? 0.5 : 0;
  const z = (diff + continuityCorrection) / stdU;
  const pValue = pValueFromZ(z);

  return {
    uStatistic: Math.round(u * 10) / 10,
    zScore: Math.round(z * 1000) / 1000,
    pValue,
    n1,
    n2,
  };
}

export interface TwoProportionResult {
  zScore: number;
  pValue: number;
  p1: number;
  p2: number;
  riskDifference: number;
}

/**
 * Two-Proportion Z-Test with Continuity Correction
 *
 * Compares two observed proportions (e.g., error rate or timeout rate between runs).
 *
 * Assumptions:
 * 1. Independent Bernoulli trials.
 * 2. Adequate sample size per cell (returns null if trials < 2).
 */
export function calculateTwoProportionZTest(
  successes1: number,
  total1: number,
  successes2: number,
  total2: number
): TwoProportionResult | null {
  if (total1 < 3 || total2 < 3) return null;

  const p1 = successes1 / total1;
  const p2 = successes2 / total2;
  const riskDifference = p2 - p1;

  // If both proportions are identical (e.g. 0% and 0%, or 100% and 100%)
  if (p1 === p2) {
    return {
      zScore: 0,
      pValue: 1.0,
      p1: Math.round(p1 * 1000) / 1000,
      p2: Math.round(p2 * 1000) / 1000,
      riskDifference: 0,
    };
  }

  const pooledP = (successes1 + successes2) / (total1 + total2);
  const se = Math.sqrt(pooledP * (1 - pooledP) * (1 / total1 + 1 / total2));

  if (se === 0) {
    return {
      zScore: 0,
      pValue: 1.0,
      p1: Math.round(p1 * 1000) / 1000,
      p2: Math.round(p2 * 1000) / 1000,
      riskDifference: 0,
    };
  }

  // Continuity correction
  const cc = 0.5 * (1 / total1 + 1 / total2);
  const numerator = Math.abs(p2 - p1) > cc ? Math.abs(p2 - p1) - cc : 0;
  const sign = p2 >= p1 ? 1 : -1;
  const z = (sign * numerator) / se;
  const pValue = pValueFromZ(z);

  return {
    zScore: Math.round(z * 1000) / 1000,
    pValue,
    p1: Math.round(p1 * 1000) / 1000,
    p2: Math.round(p2 * 1000) / 1000,
    riskDifference: Math.round(riskDifference * 1000) / 1000,
  };
}
