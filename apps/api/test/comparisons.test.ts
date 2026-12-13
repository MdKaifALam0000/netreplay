import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prisma, disconnectDb } from '../src/services/db.js';
import { evaluateRuns, buildRunSummary, type RunWithRequests } from '../src/services/comparison/engine.js';
import {
  calculatePercentile,
  calculateMean,
  calculateStdDev,
  calculateIQR,
  calculateMannWhitneyU,
  calculateTwoProportionZTest,
} from '../src/services/comparison/statistics.js';

describe('Experiment Comparison & Regression Detection Engine (Step 13)', () => {
  let app: FastifyInstance;
  const createdRunIds: string[] = [];
  const createdComparisonIds: string[] = [];

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    if (createdComparisonIds.length > 0) {
      await prisma.comparison.deleteMany({
        where: { id: { in: createdComparisonIds } },
      });
    }
    if (createdRunIds.length > 0) {
      await prisma.requestResult.deleteMany({
        where: { runId: { in: createdRunIds } },
      });
      await prisma.run.deleteMany({
        where: { id: { in: createdRunIds } },
      });
    }
    await app.close();
    await disconnectDb();
  });

  // Helper to build synthetic run fixtures
  function createSyntheticRun(
    id: string,
    options: {
      profileName?: string;
      targetPath?: string;
      targetMethod?: string;
      faults?: any[];
      latencies: number[];
      outcomes?: Array<'success' | 'failure' | 'timeout'>;
      status?: string;
    }
  ): RunWithRequests {
    const status = options.status || 'completed';
    const targetPath = options.targetPath || '/api/data';
    const targetMethod = options.targetMethod || 'GET';
    const faults = options.faults || [];
    const outcomes = options.outcomes || options.latencies.map(() => 'success');

    const configSnapshot = JSON.stringify({
      profileName: options.profileName || 'Benchmark Profile',
      target: { path: targetPath, method: targetMethod },
      faults,
      requestCount: options.latencies.length,
      requestTimeoutMs: 2000,
    });

    const requests = options.latencies.map((latencyMs, idx) => ({
      id: `req_${id}_${idx}`,
      runId: id,
      requestIndex: idx,
      outcome: outcomes[idx] || 'success',
      statusCode: outcomes[idx] === 'success' ? 200 : outcomes[idx] === 'timeout' ? null : 500,
      latencyMs,
      errorCategory: outcomes[idx] === 'success' ? null : outcomes[idx] === 'timeout' ? 'TIMEOUT' : 'HTTP_500',
      timestamp: new Date(Date.now() + idx * 50),
    }));

    return {
      id,
      profileId: null,
      replayedFromId: null,
      status,
      configSnapshot,
      startedAt: new Date(),
      finishedAt: new Date(),
      summary: JSON.stringify({
        totalRequests: requests.length,
        successCount: requests.filter((r) => r.outcome === 'success').length,
        failureCount: requests.filter((r) => r.outcome === 'failure').length,
        timeoutCount: requests.filter((r) => r.outcome === 'timeout').length,
      }),
      cleanupStatus: 'cleaned',
      errorCode: null,
      errorMessage: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      requests,
    };
  }

  // --------------------------------------------------------------------------
  // 1. Statistical Math Library & Percentiles
  // --------------------------------------------------------------------------
  describe('Statistical Math Library & Percentiles', () => {
    it('calculates exact percentiles using linear interpolation (R-7 method)', () => {
      const data = [10, 20, 30, 40, 50];
      expect(calculatePercentile(data, 0)).toBe(10);
      expect(calculatePercentile(data, 50)).toBe(30);
      expect(calculatePercentile(data, 100)).toBe(50);
      expect(calculatePercentile(data, 25)).toBe(20);
      expect(calculatePercentile(data, 75)).toBe(40);
    });

    it('handles single-element, unsorted, and empty arrays safely', () => {
      expect(calculatePercentile([], 50)).toBeNull();
      expect(calculatePercentile([42], 50)).toBe(42);
      expect(calculatePercentile([50, 10, 40, 20, 30], 50)).toBe(30);
    });

    it('calculates mean, standard deviation (Bessel correction), and IQR', () => {
      const data = [2, 4, 4, 4, 5, 5, 7, 9];
      const mean = calculateMean(data);
      expect(mean).toBe(5);

      const stdDev = calculateStdDev(data);
      expect(stdDev).toBeCloseTo(2.138, 2);

      const iqr = calculateIQR(data);
      expect(iqr).toBe(1.5);
    });

    it('computes Mann-Whitney U test with mid-rank tie handling and normal approximation', () => {
      // Group A clearly faster than Group B
      const refLatencies = [10, 12, 11, 13, 12, 10, 14, 11, 12, 13];
      const candLatencies = [110, 112, 115, 109, 114, 111, 113, 116, 112, 110];

      const res = calculateMannWhitneyU(refLatencies, candLatencies);
      expect(res).not.toBeNull();
      expect(res!.pValue).toBeLessThan(0.01);
      expect(res!.uStatistic).toBe(0); // All candidate elements rank higher than reference
    });

    it('computes Two-Proportion Z-Test for failure rates with continuity correction', () => {
      // Baseline: 0 failures out of 20 (0%)
      // Faulted: 10 failures out of 20 (50%)
      const zTest = calculateTwoProportionZTest(0, 20, 10, 20);
      expect(zTest).not.toBeNull();
      expect(zTest!.pValue).toBeLessThanOrEqual(0.001);
    });
  });

  // --------------------------------------------------------------------------
  // 2. Deterministic Regression Rules & Classification
  // --------------------------------------------------------------------------
  describe('Deterministic Regression Rules & Classifications', () => {
    it('1. Identical runs are classified as unchanged within configured tolerance', () => {
      const runA = createSyntheticRun('run_identical_1', {
        latencies: [20, 22, 21, 19, 20, 21, 22, 20],
      });
      const runB = createSyntheticRun('run_identical_2', {
        latencies: [20, 22, 21, 19, 20, 21, 22, 20],
      });

      const result = evaluateRuns(runA, runB, { mode: 'before_vs_after' });
      expect(result.isCompatible).toBe(true);
      expect(result.classification).toBe('unchanged');
      expect(result.findings.some((f) => f.isRegression)).toBe(false);
    });

    it('2. Latency increase exceeding regression threshold is classified as regressed', () => {
      const runBaseline = createSyntheticRun('run_lat_ref', {
        latencies: [20, 21, 22, 20, 21],
      });
      const runSlow = createSyntheticRun('run_lat_cand', {
        latencies: [120, 125, 122, 121, 123],
      });

      const result = evaluateRuns(runBaseline, runSlow, {
        mode: 'before_vs_after',
        thresholds: { latencyThresholdMs: 50, latencyThresholdPercent: 20 },
      });

      expect(result.classification).toBe('regressed');
      const latencyFinding = result.findings.find((f) => f.id === 'rule_latency_regression');
      expect(latencyFinding).toBeDefined();
      expect(latencyFinding?.isRegression).toBe(true);
      expect(latencyFinding?.severity).toBe('critical');
    });

    it('3. Error rate increase exceeding threshold is classified as regressed', () => {
      const runHealthy = createSyntheticRun('run_err_ref', {
        latencies: [20, 20, 20, 20, 20],
        outcomes: ['success', 'success', 'success', 'success', 'success'],
      });
      const runFailing = createSyntheticRun('run_err_cand', {
        latencies: [20, 20, 20, 20, 20],
        outcomes: ['success', 'failure', 'failure', 'failure', 'success'],
      });

      const result = evaluateRuns(runHealthy, runFailing, {
        mode: 'before_vs_after',
        thresholds: { errorRateThreshold: 0.1 },
      });

      expect(result.classification).toBe('regressed');
      const errFinding = result.findings.find((f) => f.id === 'rule_error_rate_regression');
      expect(errFinding).toBeDefined();
      expect(errFinding?.isRegression).toBe(true);
    });

    it('4. Configured metric improvement is classified as improved', () => {
      const runSlow = createSyntheticRun('run_imp_ref', {
        latencies: [200, 210, 195, 205, 202],
      });
      const runFast = createSyntheticRun('run_imp_cand', {
        latencies: [50, 48, 52, 51, 49],
      });

      const result = evaluateRuns(runSlow, runFast, {
        mode: 'before_vs_after',
        thresholds: { latencyThresholdMs: 50 },
      });

      expect(result.classification).toBe('improved');
      const impFinding = result.findings.find((f) => f.id === 'rule_latency_improvement');
      expect(impFinding).toBeDefined();
      expect(impFinding?.isRegression).toBe(false);
    });

    it('5. Missing measurements produce unavailable results and clear warnings', () => {
      const emptyRun = createSyntheticRun('run_empty', {
        latencies: [],
      });
      const validRun = createSyntheticRun('run_valid', {
        latencies: [20, 21, 22],
      });

      const result = evaluateRuns(emptyRun, validRun, { mode: 'before_vs_after' });
      expect(result.isCompatible).toBe(false);
      expect(result.classification).toBe('inconclusive');
      expect(result.incompatibilityReason).toContain('zero recorded request measurements');
    });

    it('6. Handles zero denominators and percentage-difference calculations cleanly', () => {
      const zeroLatRun = createSyntheticRun('run_zero_lat', {
        latencies: [0, 0, 0],
      });
      const nonzeroRun = createSyntheticRun('run_nonzero_lat', {
        latencies: [25, 25, 25],
      });

      const result = evaluateRuns(zeroLatRun, nonzeroRun, { mode: 'before_vs_after' });
      const medianMetric = result.metrics.find((m) => m.metric === 'medianLatency');
      expect(medianMetric).toBeDefined();
      expect(medianMetric?.absoluteDiff).toBe(25);
      expect(medianMetric?.relativeDiffPercent).toBeNull(); // Division by zero handled gracefully!
      expect(medianMetric?.warning).toContain('Relative percentage undefined');
    });

    it('7. Rejects incompatible targets and success criteria with clear reasons', () => {
      const runTargetA = createSyntheticRun('run_target_a', {
        targetPath: '/api/v1/orders',
        latencies: [20, 21, 22],
      });
      const runTargetB = createSyntheticRun('run_target_b', {
        targetPath: '/api/v1/users',
        latencies: [20, 21, 22],
      });

      const result = evaluateRuns(runTargetA, runTargetB, { mode: 'before_vs_after' });
      expect(result.isCompatible).toBe(false);
      expect(result.incompatibilityReason).toContain('Target endpoint mismatch');
    });

    it('8. Best-effort comparison allowed when explicitly requested with transparent warnings', () => {
      const runTargetA = createSyntheticRun('run_be_a', {
        targetPath: '/api/v1/orders',
        latencies: [20, 21, 22],
      });
      const runTargetB = createSyntheticRun('run_be_b', {
        targetPath: '/api/v1/users',
        latencies: [20, 21, 22],
      });

      const result = evaluateRuns(runTargetA, runTargetB, {
        mode: 'before_vs_after',
        bestEffort: true,
      });

      expect(result.isCompatible).toBe(true);
      expect(result.compatibilityWarnings.some((w) => w.includes('Best-Effort Warning'))).toBe(true);
    });

    it('9. Insufficient sample sizes (N < 3) return inconclusive classification', () => {
      const runSmallA = createSyntheticRun('run_n1_a', {
        latencies: [20],
      });
      const runSmallB = createSyntheticRun('run_n1_b', {
        latencies: [200],
      });

      const result = evaluateRuns(runSmallA, runSmallB, {
        mode: 'before_vs_after',
        thresholds: { minSampleSize: 3 },
      });

      expect(result.classification).toBe('inconclusive');
      expect(result.compatibilityWarnings.some((w) => w.includes('Sample size is below the recommended minimum'))).toBe(true);
    });

    it('10. Replay-fidelity comparisons identify reproduction consistency and drift', () => {
      const origRun = createSyntheticRun('run_orig_1', {
        latencies: [100, 102, 105, 98, 101],
        outcomes: ['failure', 'failure', 'failure', 'failure', 'failure'],
        faults: [{ type: 'latency', latencyMs: 100 }],
      });
      const replayedRun = createSyntheticRun('run_replay_1', {
        latencies: [102, 101, 104, 99, 100],
        outcomes: ['failure', 'failure', 'failure', 'failure', 'failure'],
        faults: [{ type: 'latency', latencyMs: 100 }],
      });

      const result = evaluateRuns(origRun, replayedRun, { mode: 'original_vs_replay' });
      expect(result.isCompatible).toBe(true);
      expect(result.classification).toBe('unchanged');
      const fidelityFinding = result.findings.find((f) => f.id === 'rule_replay_high_fidelity');
      expect(fidelityFinding).toBeDefined();
      expect(fidelityFinding?.severity).toBe('info');
    });

    it('11. Minimization comparisons identify successful fault reduction', () => {
      const origRun = createSyntheticRun('run_min_orig', {
        latencies: [150, 160, 155],
        outcomes: ['failure', 'failure', 'failure'],
        faults: [
          { type: 'latency', latencyMs: 100 },
          { type: 'bandwidth', rate: 1000 },
          { type: 'jitter', jitterMs: 50 },
        ],
      });
      const minRun = createSyntheticRun('run_min_cand', {
        latencies: [150, 155, 152],
        outcomes: ['failure', 'failure', 'failure'],
        faults: [{ type: 'latency', latencyMs: 100 }],
      });

      const result = evaluateRuns(origRun, minRun, { mode: 'minimization' });
      expect(result.isCompatible).toBe(true);
      const minFinding = result.findings.find((f) => f.id === 'rule_minimization_reduction');
      expect(minFinding).toBeDefined();
      expect(minFinding?.description).toContain('successfully reduced fault complexity');
    });

    it('12. Multiple regression rules combine appropriately into overall regressed status', () => {
      const baseline = createSyntheticRun('run_multi_base', {
        latencies: [20, 20, 20, 20, 20],
        outcomes: ['success', 'success', 'success', 'success', 'success'],
      });
      const candidate = createSyntheticRun('run_multi_cand', {
        latencies: [200, 220, 210, 205, 215],
        outcomes: ['failure', 'failure', 'timeout', 'failure', 'success'],
      });

      const result = evaluateRuns(baseline, candidate, {
        mode: 'before_vs_after',
        thresholds: {
          latencyThresholdMs: 50,
          errorRateThreshold: 0.1,
          timeoutRateThreshold: 0.1,
        },
      });

      expect(result.classification).toBe('regressed');
      expect(result.findings.filter((f) => f.isRegression).length).toBeGreaterThanOrEqual(2);
    });
  });

  // --------------------------------------------------------------------------
  // 3. Database Persistence & Immutability Verification
  // --------------------------------------------------------------------------
  describe('Database Persistence & Source Immutability', () => {
    it('13. Persists comparison results matching computed output without mutating source runs', async () => {
      // 1. Seed two runs directly into Prisma
      const runA = await prisma.run.create({
        data: {
          status: 'completed',
          configSnapshot: JSON.stringify({
            profileName: 'Persistence Ref',
            target: { path: '/api/v1/ping', method: 'GET' },
            faults: [],
            requestCount: 5,
            requestTimeoutMs: 2000,
          }),
          summary: JSON.stringify({ totalRequests: 5, successCount: 5, failureCount: 0 }),
          requests: {
            create: [
              { requestIndex: 0, outcome: 'success', latencyMs: 10, statusCode: 200 },
              { requestIndex: 1, outcome: 'success', latencyMs: 11, statusCode: 200 },
              { requestIndex: 2, outcome: 'success', latencyMs: 10, statusCode: 200 },
              { requestIndex: 3, outcome: 'success', latencyMs: 12, statusCode: 200 },
              { requestIndex: 4, outcome: 'success', latencyMs: 11, statusCode: 200 },
            ],
          },
        },
      });
      createdRunIds.push(runA.id);

      const runB = await prisma.run.create({
        data: {
          status: 'completed',
          configSnapshot: JSON.stringify({
            profileName: 'Persistence Cand',
            target: { path: '/api/v1/ping', method: 'GET' },
            faults: [],
            requestCount: 5,
            requestTimeoutMs: 2000,
          }),
          summary: JSON.stringify({ totalRequests: 5, successCount: 5, failureCount: 0 }),
          requests: {
            create: [
              { requestIndex: 0, outcome: 'success', latencyMs: 80, statusCode: 200 },
              { requestIndex: 1, outcome: 'success', latencyMs: 85, statusCode: 200 },
              { requestIndex: 2, outcome: 'success', latencyMs: 82, statusCode: 200 },
              { requestIndex: 3, outcome: 'success', latencyMs: 81, statusCode: 200 },
              { requestIndex: 4, outcome: 'success', latencyMs: 84, statusCode: 200 },
            ],
          },
        },
      });
      createdRunIds.push(runB.id);

      // Record snapshot timestamps and counts of source runs
      const runABefore = await prisma.run.findUnique({
        where: { id: runA.id },
        include: { requests: true },
      });

      // 2. Perform comparison via API
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/comparisons',
        payload: {
          referenceRunId: runA.id,
          candidateRunId: runB.id,
          mode: 'before_vs_after',
          thresholds: { latencyThresholdMs: 30 },
        },
      });

      expect(res.statusCode).toBe(201);
      const json = res.json();
      createdComparisonIds.push(json.id);

      expect(json.classification).toBe('regressed');
      expect(json.referenceRunId).toBe(runA.id);
      expect(json.candidateRunId).toBe(runB.id);

      // 3. Verify source runs remained completely unchanged (immutable)
      const runAAfter = await prisma.run.findUnique({
        where: { id: runA.id },
        include: { requests: true },
      });
      expect(runAAfter?.status).toBe(runABefore?.status);
      expect(runAAfter?.requests.length).toBe(runABefore?.requests.length);
      expect(runAAfter?.summary).toBe(runABefore?.summary);
      expect(runAAfter?.updatedAt.toISOString()).toBe(runABefore?.updatedAt.toISOString());
    });
  });

  // --------------------------------------------------------------------------
  // 4. REST API Endpoints & Report Export
  // --------------------------------------------------------------------------
  describe('REST API Endpoints & Report Export', () => {
    it('14. GET /api/v1/comparisons/:id retrieves persisted comparison', async () => {
      const comparisonId = createdComparisonIds[0];
      expect(comparisonId).toBeDefined();

      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/comparisons/${comparisonId}`,
      });

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data.id).toBe(comparisonId);
      expect(data.metrics.length).toBeGreaterThanOrEqual(5);
      expect(data.algorithmVersion).toBe('1.0.0');
    });

    it('15. GET /api/v1/comparisons lists comparisons with pagination and filters', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/comparisons?mode=before_vs_after&limit=10',
      });

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(Array.isArray(data.items)).toBe(true);
      expect(data.total).toBeGreaterThanOrEqual(1);
    });

    it('16. GET /api/v1/comparisons/:id/report exports structured Markdown and JSON reports', async () => {
      const comparisonId = createdComparisonIds[0];

      // Markdown export
      const mdRes = await app.inject({
        method: 'GET',
        url: `/api/v1/comparisons/${comparisonId}/report?format=markdown`,
      });

      expect(mdRes.statusCode).toBe(200);
      expect(mdRes.headers['content-type']).toContain('text/markdown');
      const mdBody = mdRes.body;
      expect(mdBody).toContain('# NetReplay Experiment Comparison Report');
      expect(mdBody).toContain('Causal Analysis & Scientific Disclaimer');
      expect(mdBody).toContain('Empirical Metric Comparison');

      // JSON export
      const jsonRes = await app.inject({
        method: 'GET',
        url: `/api/v1/comparisons/${comparisonId}/report?format=json`,
      });

      expect(jsonRes.statusCode).toBe(200);
      expect(jsonRes.headers['content-type']).toContain('application/json');
      const parsed = JSON.parse(jsonRes.body);
      expect(parsed.id).toBe(comparisonId);
    });

    it('17. GET /api/v1/runs/:id/comparisons returns comparisons involving a run', async () => {
      const refRunId = createdRunIds[0];
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/runs/${refRunId}/comparisons`,
      });

      expect(res.statusCode).toBe(200);
      const json = res.json();
      expect(Array.isArray(json.comparisons)).toBe(true);
      expect(json.comparisons.length).toBeGreaterThanOrEqual(1);
    });

    it('18. Returns 404 for nonexistent run or comparison IDs', async () => {
      const nonExistentRunRes = await app.inject({
        method: 'POST',
        url: '/api/v1/comparisons',
        payload: {
          referenceRunId: 'non_existent_ref',
          candidateRunId: createdRunIds[0],
        },
      });
      expect(nonExistentRunRes.statusCode).toBe(404);

      const nonExistentCompRes = await app.inject({
        method: 'GET',
        url: '/api/v1/comparisons/non_existent_comp_id',
      });
      expect(nonExistentCompRes.statusCode).toBe(404);
    });
  });
});
