import { describe, it, expect } from 'vitest';
import {
  calculatePercentile,
  calculateLatencyStats,
  calculateOverhead,
} from '../src/services/benchmark-metrics.js';

describe('Benchmark Metrics Unit Suite', () => {
  describe('calculatePercentile', () => {
    it('returns null for an empty array', () => {
      expect(calculatePercentile([], 50)).toBeNull();
      expect(calculatePercentile([], 90)).toBeNull();
      expect(calculatePercentile([], 95)).toBeNull();
    });

    it('returns exact value for single element array', () => {
      expect(calculatePercentile([42], 50)).toBe(42);
      expect(calculatePercentile([42], 90)).toBe(42);
      expect(calculatePercentile([42], 0)).toBe(42);
      expect(calculatePercentile([42], 100)).toBe(42);
    });

    it('calculates median correctly for odd and even length sorted arrays', () => {
      // Odd length: [10, 20, 30] -> median is 20
      expect(calculatePercentile([10, 20, 30], 50)).toBe(20);

      // Even length: [10, 20, 30, 40] -> index = 0.5 * 3 = 1.5 -> midpoint between 20 and 30 = 25
      expect(calculatePercentile([10, 20, 30, 40], 50)).toBe(25);
    });

    it('calculates p90 and p95 accurately with linear interpolation', () => {
      // 10 samples: 10, 20, 30, 40, 50, 60, 70, 80, 90, 100
      const samples = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
      // p90: index = 0.9 * 9 = 8.1 -> samples[8] + 0.1 * (samples[9] - samples[8]) = 90 + 1 = 91
      expect(calculatePercentile(samples, 90)).toBe(91);
      // p95: index = 0.95 * 9 = 8.55 -> samples[8] + 0.55 * (samples[9] - samples[8]) = 90 + 5.5 = 95.5
      expect(calculatePercentile(samples, 95)).toBe(95.5);
    });
  });

  describe('calculateLatencyStats', () => {
    it('handles empty samples without substituting zero for unavailable metrics', () => {
      const stats = calculateLatencyStats([]);
      expect(stats.sampleCount).toBe(0);
      expect(stats.min).toBeNull();
      expect(stats.max).toBeNull();
      expect(stats.mean).toBeNull();
      expect(stats.median).toBeNull();
      expect(stats.p90).toBeNull();
      expect(stats.p95).toBeNull();
      expect(stats.stdDev).toBeNull();
    });

    it('computes min, max, mean, median, p90, p95, and sample standard deviation accurately', () => {
      const timings = [100, 102, 104, 106, 108];
      const stats = calculateLatencyStats(timings);

      expect(stats.sampleCount).toBe(5);
      expect(stats.min).toBe(100);
      expect(stats.max).toBe(108);
      expect(stats.mean).toBe(104);
      expect(stats.median).toBe(104);
      expect(stats.stdDev).toBeCloseTo(3.16, 1);
    });

    it('handles single sample with 0 standard deviation', () => {
      const stats = calculateLatencyStats([50]);
      expect(stats.sampleCount).toBe(1);
      expect(stats.min).toBe(50);
      expect(stats.max).toBe(50);
      expect(stats.mean).toBe(50);
      expect(stats.median).toBe(50);
      expect(stats.stdDev).toBe(0);
    });
  });

  describe('calculateOverhead', () => {
    it('computes proxy overhead and fault latency increase correctly', () => {
      const direct = 3.0;
      const clean = 4.5;
      const faulted = 154.5;

      const overhead = calculateOverhead(direct, clean, faulted);

      expect(overhead.directMedianMs).toBe(3.0);
      expect(overhead.cleanMedianMs).toBe(4.5);
      expect(overhead.faultedMedianMs).toBe(154.5);

      // proxy overhead = 4.5 - 3.0 = 1.5ms
      expect(overhead.proxyOverheadMs).toBe(1.5);
      // percentage = (1.5 / 3.0) * 100 = 50%
      expect(overhead.proxyOverheadPercent).toBe(50);
      // fault latency increase = 154.5 - 4.5 = 150ms
      expect(overhead.faultLatencyIncreaseMs).toBe(150);
    });

    it('handles null values when a phase was not executed or failed', () => {
      const overhead = calculateOverhead(null, 5.0, null);
      expect(overhead.directMedianMs).toBeNull();
      expect(overhead.proxyOverheadMs).toBeNull();
      expect(overhead.proxyOverheadPercent).toBeNull();
      expect(overhead.faultLatencyIncreaseMs).toBeNull();
    });

    it('avoids division by zero if direct baseline is 0', () => {
      const overhead = calculateOverhead(0, 2.0, 50);
      expect(overhead.proxyOverheadMs).toBe(2.0);
      expect(overhead.proxyOverheadPercent).toBeNull();
    });
  });
});
