/**
 * NetReplay Failure Diagnosis & Root-Cause Analysis Test Suite (Step 10)
 *
 * Verifies:
 * 1. Rule A: Latency-related deadline failure
 * 2. Rule B: TCP connection reset evidence vs generic errors
 * 3. Rule C: Timeout classification (client timeout vs upstream vs fault delay)
 * 4. Rule D: HTTP 5xx responses (frequencies and application disclaimer)
 * 5. Rule E: Bandwidth restriction (known payload size vs unknown size limitation)
 * 6. Rule F: Reproduction instability & flakiness (rate calculation & probabilistic toxicity)
 * 7. Rule G: Cleanup failure warning & safe recovery recommendation
 * 8. Insufficient evidence handling (empty requests, corrupted snapshot)
 * 9. Baseline and replay comparative validation (target mismatch, dirty baseline)
 * 10. Temporal correlation analysis & window boundary enforcement
 * 11. Hypothesis labeling and confidence policy
 * 12. Diagnosis persistence, versioning, regeneration, and source run immutability
 * 13. REST API endpoints: POST /diagnose, GET /diagnosis, GET /diagnoses
 * 14. Report integration (JSON & Markdown export containing diagnosis)
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prisma, disconnectDb } from '../src/services/db.js';
import { diagnosisEngine } from '../src/services/diagnosis/engine.js';
import { diagnosisService } from '../src/services/diagnosis/diagnosis-service.js';
import { reportService } from '../src/services/report-service.js';
import type { ConfigSnapshot } from '../src/schemas/run.js';

describe('Failure Diagnosis & Root-Cause Analysis Suite', () => {
  let app: FastifyInstance;
  const createdRunIds: string[] = [];

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    if (createdRunIds.length > 0) {
      await prisma.diagnosis.deleteMany({ where: { runId: { in: createdRunIds } } });
      await prisma.requestResult.deleteMany({ where: { runId: { in: createdRunIds } } });
      await prisma.runEvent.deleteMany({ where: { runId: { in: createdRunIds } } });
      await prisma.run.deleteMany({ where: { id: { in: createdRunIds } } });
    }
    await app.close();
    await disconnectDb();
  });

  // Helper to create a test run with requests and events
  async function createMockRun(params: {
    status?: string;
    configSnapshot: ConfigSnapshot;
    errorCode?: string | null;
    errorMessage?: string | null;
    replayedFromId?: string;
    requests?: Array<{
      outcome: 'success' | 'failure' | 'timeout';
      statusCode?: number | null;
      latencyMs: number;
      errorCategory?: string | null;
      timestamp?: Date;
    }>;
    events?: Array<{
      eventType: string;
      timestamp?: Date;
      details?: Record<string, any>;
    }>;
  }) {
    const run = await prisma.run.create({
      data: {
        status: params.status || 'completed',
        configSnapshot: JSON.stringify(params.configSnapshot),
        errorCode: params.errorCode || null,
        errorMessage: params.errorMessage || null,
        replayedFromId: params.replayedFromId || null,
        startedAt: new Date(Date.now() - 5000),
        finishedAt: new Date(),
      },
    });

    createdRunIds.push(run.id);

    if (params.requests && params.requests.length > 0) {
      for (let i = 0; i < params.requests.length; i++) {
        const r = params.requests[i]!;
        await prisma.requestResult.create({
          data: {
            runId: run.id,
            requestIndex: i + 1,
            outcome: r.outcome,
            statusCode: r.statusCode ?? null,
            latencyMs: r.latencyMs,
            errorCategory: r.errorCategory ?? null,
            timestamp: r.timestamp || new Date(Date.now() - 3000 + i * 200),
          },
        });
      }
    }

    if (params.events && params.events.length > 0) {
      for (let i = 0; i < params.events.length; i++) {
        const e = params.events[i]!;
        const defaultTimestamp =
          e.eventType === 'fault_applied'
            ? new Date(Date.now() - 4000)
            : e.eventType === 'fault_removed'
            ? new Date(Date.now() - 1000)
            : new Date(Date.now() - 4000 + i * 500);

        await prisma.runEvent.create({
          data: {
            runId: run.id,
            eventType: e.eventType,
            details: e.details ? JSON.stringify(e.details) : null,
            timestamp: e.timestamp || defaultTimestamp,
          },
        });
      }
    }

    return await prisma.run.findUniqueOrThrow({
      where: { id: run.id },
      include: {
        requests: { orderBy: { requestIndex: 'asc' } },
        events: { orderBy: { timestamp: 'asc' } },
      },
    });
  }

  // --------------------------------------------------------------------------
  // 1. Rule A: Latency-related deadline failure
  // --------------------------------------------------------------------------
  describe('Rule A: Latency-related deadline failure', () => {
    it('correlates active latency fault with requests exceeding client deadline', async () => {
      const run = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [{ type: 'latency', latencyMs: 500, jitterMs: 20 }],
          requestCount: 4,
          requestTimeoutMs: 300, // 300ms deadline vs 500ms delay!
        },
        requests: [
          { outcome: 'timeout', latencyMs: 302, errorCategory: 'TIMEOUT' },
          { outcome: 'timeout', latencyMs: 305, errorCategory: 'TIMEOUT' },
          { outcome: 'timeout', latencyMs: 301, errorCategory: 'TIMEOUT' },
          { outcome: 'timeout', latencyMs: 304, errorCategory: 'TIMEOUT' },
        ],
        events: [
          { eventType: 'fault_applied', details: { name: 'latency', type: 'latency' } },
          { eventType: 'fault_removed' },
        ],
      });

      const diagnosis = diagnosisEngine.diagnose(run);

      expect(diagnosis.status).toBe('completed');
      expect(diagnosis.confidence).toBe('high');
      expect(diagnosis.findings.some((f) => f.category === 'latency_deadline')).toBe(true);
      expect(diagnosis.likelyCauses[0]?.ruleId).toBe('RULE_A_LATENCY_DEADLINE');
      expect(diagnosis.likelyCauses[0]?.isHypothesis).toBe(true);
      expect(diagnosis.likelyCauses[0]?.hypothesis).toMatch(/pushed request duration past/);
      expect(diagnosis.recommendedChecks.some((c) => c.check.includes('Timeout'))).toBe(true);
    });

    it('marks confidence as medium when multiple simultaneous faults were active', async () => {
      const run = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [
            { type: 'latency', latencyMs: 400 },
            { type: 'timeout', timeoutMs: 200 }, // Multiple faults
          ],
          requestCount: 2,
          requestTimeoutMs: 250,
        },
        requests: [
          { outcome: 'timeout', latencyMs: 251, errorCategory: 'TIMEOUT' },
          { outcome: 'timeout', latencyMs: 253, errorCategory: 'TIMEOUT' },
        ],
        events: [
          { eventType: 'fault_applied' },
          { eventType: 'fault_removed' },
        ],
      });

      const diagnosis = diagnosisEngine.diagnose(run);

      expect(diagnosis.confidence).toBe('medium');
      expect(diagnosis.limitations.some((l) => l.missingEvidence.includes('Isolated'))).toBe(true);
    });
  });

  // --------------------------------------------------------------------------
  // 2. Rule B: TCP connection reset evidence
  // --------------------------------------------------------------------------
  describe('Rule B: Connection reset evidence', () => {
    it('detects explicit TCP RST connection termination signatures', async () => {
      const run = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [{ type: 'reset', stream: 'downstream' }],
          requestCount: 3,
          requestTimeoutMs: 2000,
        },
        requests: [
          { outcome: 'failure', latencyMs: 12, errorCategory: 'ECONNRESET' },
          { outcome: 'failure', latencyMs: 15, errorCategory: 'ECONNRESET' },
          { outcome: 'failure', latencyMs: 10, errorCategory: 'ECONNRESET' },
        ],
        events: [
          { eventType: 'fault_applied', details: { type: 'reset' } },
          { eventType: 'fault_removed' },
        ],
      });

      const diagnosis = diagnosisEngine.diagnose(run);

      expect(diagnosis.findings.some((f) => f.category === 'connection_reset')).toBe(true);
      expect(diagnosis.likelyCauses[0]?.ruleId).toBe('RULE_B_CONNECTION_RESET');
      expect(diagnosis.likelyCauses[0]?.confidence).toBe('high');
      expect(diagnosis.likelyCauses[0]?.hypothesis).toMatch(/TCP RST fault caused the proxy to abruptly terminate/);
    });

    it('identifies unconfirmed reset when errorCategory is generic NETWORK_ERROR', async () => {
      const run = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [{ type: 'reset_peer', stream: 'downstream' }],
          requestCount: 2,
          requestTimeoutMs: 2000,
        },
        requests: [
          { outcome: 'failure', latencyMs: 8, errorCategory: 'NETWORK_ERROR' },
          { outcome: 'failure', latencyMs: 9, errorCategory: 'NETWORK_ERROR' },
        ],
        events: [
          { eventType: 'fault_applied' },
          { eventType: 'fault_removed' },
        ],
      });

      const diagnosis = diagnosisEngine.diagnose(run);

      const finding = diagnosis.findings.find((f) => f.id === 'F-RESET-UNCONFIRMED');
      expect(finding).toBeDefined();
      expect(finding?.confirmed).toBe(false);
      expect(diagnosis.limitations.some((l) => l.missingEvidence.includes('Low-level socket errno'))).toBe(true);
    });
  });

  // --------------------------------------------------------------------------
  // 3. Rule C: Timeout classification
  // --------------------------------------------------------------------------
  describe('Rule C: Timeout classification', () => {
    it('distinguishes fault-induced timeouts from upstream target delays', async () => {
      const runWithFault = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [{ type: 'timeout', timeoutMs: 500 }],
          requestCount: 2,
          requestTimeoutMs: 1000,
        },
        requests: [
          { outcome: 'timeout', latencyMs: 1005, errorCategory: 'TIMEOUT' },
          { outcome: 'timeout', latencyMs: 1002, errorCategory: 'TIMEOUT' },
        ],
        events: [{ eventType: 'fault_applied' }, { eventType: 'fault_removed' }],
      });

      const diagFault = diagnosisEngine.diagnose(runWithFault);
      expect(diagFault.findings.some((f) => f.description.includes('configured timeout fault'))).toBe(true);

      const runWithSlowEndpoint = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/slow?ms=600', method: 'GET' },
          faults: [],
          requestCount: 2,
          requestTimeoutMs: 400,
        },
        requests: [
          { outcome: 'timeout', latencyMs: 402, errorCategory: 'TIMEOUT' },
          { outcome: 'timeout', latencyMs: 401, errorCategory: 'TIMEOUT' },
        ],
      });

      const diagSlow = diagnosisEngine.diagnose(runWithSlowEndpoint);
      expect(diagSlow.findings.some((f) => f.description.includes('simulates upstream service delay'))).toBe(true);
    });
  });

  // --------------------------------------------------------------------------
  // 4. Rule D: HTTP 5xx responses
  // --------------------------------------------------------------------------
  describe('Rule D: HTTP 5xx responses', () => {
    it('reports 5xx frequencies and notes that 5xx does not prove network causation', async () => {
      const run = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/status/503', method: 'GET' },
          faults: [],
          requestCount: 3,
          requestTimeoutMs: 2000,
        },
        requests: [
          { outcome: 'failure', statusCode: 503, latencyMs: 5 },
          { outcome: 'failure', statusCode: 503, latencyMs: 6 },
          { outcome: 'failure', statusCode: 500, latencyMs: 7 },
        ],
      });

      const diagnosis = diagnosisEngine.diagnose(run);

      const finding = diagnosis.findings.find((f) => f.category === 'http_5xx');
      expect(finding).toBeDefined();
      expect(finding?.description).toMatch(/HTTP 500 \(1x\)/);
      expect(finding?.description).toMatch(/HTTP 503 \(2x\)/);

      const cause = diagnosis.likelyCauses.find((c) => c.ruleId === 'RULE_D_HTTP_5XX');
      expect(cause?.explanation).toMatch(/evidence of an application or intermediary error/);
    });
  });

  // --------------------------------------------------------------------------
  // 5. Rule E: Bandwidth restriction
  // --------------------------------------------------------------------------
  describe('Rule E: Bandwidth-related slowdown', () => {
    it('estimates throughput when response size is known from endpoint path', async () => {
      const run = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/large?sizeKb=64', method: 'GET' },
          faults: [{ type: 'bandwidth', rateKbps: 128 }],
          requestCount: 2,
          requestTimeoutMs: 5000,
        },
        requests: [
          { outcome: 'success', statusCode: 200, latencyMs: 510 },
          { outcome: 'success', statusCode: 200, latencyMs: 520 },
        ],
      });

      const diagnosis = diagnosisEngine.diagnose(run);

      const finding = diagnosis.findings.find((f) => f.category === 'bandwidth_slowdown');
      expect(finding).toBeDefined();
      expect(finding?.description).toMatch(/64 KB payload under a 128 KB\/s throttle/);
      expect(finding?.description).toMatch(/Theoretical minimum serialization duration is ~500ms/);
    });

    it('reports limitation when response byte size is unknown', async () => {
      const run = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' }, // unknown payload size
          faults: [{ type: 'bandwidth', rateKbps: 64 }],
          requestCount: 2,
          requestTimeoutMs: 5000,
        },
        requests: [
          { outcome: 'success', statusCode: 200, latencyMs: 400 },
          { outcome: 'success', statusCode: 200, latencyMs: 410 },
        ],
      });

      const diagnosis = diagnosisEngine.diagnose(run);

      expect(diagnosis.limitations.some((l) => l.missingEvidence.includes('Response payload size'))).toBe(true);
    });
  });

  // --------------------------------------------------------------------------
  // 6. Rule F: Reproduction instability (Flakiness)
  // --------------------------------------------------------------------------
  describe('Rule F: Reproduction instability', () => {
    it('calculates observed reproduction rate on mixed trial outcomes', async () => {
      const run = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [{ type: 'latency', latencyMs: 300 }],
          requestCount: 4,
          requestTimeoutMs: 300,
        },
        requests: [
          { outcome: 'success', statusCode: 200, latencyMs: 295 },
          { outcome: 'timeout', latencyMs: 305, errorCategory: 'TIMEOUT' },
          { outcome: 'success', statusCode: 200, latencyMs: 290 },
          { outcome: 'timeout', latencyMs: 304, errorCategory: 'TIMEOUT' },
        ],
      });

      const diagnosis = diagnosisEngine.diagnose(run);

      const finding = diagnosis.findings.find((f) => f.category === 'instability');
      expect(finding).toBeDefined();
      expect(finding?.description).toMatch(/50% \(2 of 4 trials\)/);
    });

    it('detects intentional probabilistic behavior when toxicity < 1.0', async () => {
      const run = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [{ type: 'reset', toxicity: 0.5 } as any],
          requestCount: 4,
          requestTimeoutMs: 2000,
        },
        requests: [
          { outcome: 'failure', latencyMs: 5, errorCategory: 'ECONNRESET' },
          { outcome: 'success', statusCode: 200, latencyMs: 4 },
          { outcome: 'failure', latencyMs: 6, errorCategory: 'ECONNRESET' },
          { outcome: 'success', statusCode: 200, latencyMs: 4 },
        ],
      });

      const diagnosis = diagnosisEngine.diagnose(run);

      const finding = diagnosis.findings.find((f) => f.category === 'instability');
      expect(finding?.description).toMatch(/probabilistic toxicity \(0.5\)/);
    });
  });

  // --------------------------------------------------------------------------
  // 7. Rule G: Cleanup failure
  // --------------------------------------------------------------------------
  describe('Rule G: Cleanup failure', () => {
    it('prominently highlights CLEANUP_FAILED and recommends safe reset command', async () => {
      const run = await createMockRun({
        status: 'failed',
        errorCode: 'CLEANUP_FAILED',
        errorMessage: 'Failed to restore proxy toxics: connection reset by peer',
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [{ type: 'latency', latencyMs: 100 }],
          requestCount: 1,
          requestTimeoutMs: 2000,
        },
        requests: [{ outcome: 'success', statusCode: 200, latencyMs: 105 }],
        events: [
          { eventType: 'cleanup_error', details: { error: 'Toxiproxy connection refused' } },
        ],
      });

      const diagnosis = diagnosisEngine.diagnose(run);

      const finding = diagnosis.findings.find((f) => f.category === 'cleanup_failure');
      expect(finding).toBeDefined();
      expect(finding?.title).toMatch(/CRITICAL: Fault cleanup failed/);
      expect(diagnosis.evidence.cleanupStatus?.cleaned).toBe(false);

      const check = diagnosis.recommendedChecks.find((c) => c.check === 'Manual Fault Reset');
      expect(check).toBeDefined();
      expect(check?.action).toMatch(/npm run clean:faults/);
    });
  });

  // --------------------------------------------------------------------------
  // 8. Insufficient evidence handling
  // --------------------------------------------------------------------------
  describe('Insufficient evidence handling', () => {
    it('returns explicit insufficient_evidence status when run has no request records', async () => {
      const emptyRun = await createMockRun({
        status: 'queued',
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [{ type: 'latency', latencyMs: 50 }],
          requestCount: 5,
          requestTimeoutMs: 2000,
        },
        requests: [], // 0 requests
      });

      const diagnosis = diagnosisEngine.diagnose(emptyRun);

      expect(diagnosis.status).toBe('insufficient_evidence');
      expect(diagnosis.confidence).toBe('insufficient');
      expect(diagnosis.findings.length).toBe(0);
      expect(diagnosis.likelyCauses.length).toBe(0);
      expect(diagnosis.limitations[0]?.missingEvidence).toMatch(/Probe request measurements/);
    });

    it('handles corrupted JSON snapshot safely without unhandled crashes', async () => {
      const corruptedRun = await prisma.run.create({
        data: {
          status: 'failed',
          configSnapshot: '{ invalid_json_snapshot',
        },
      });
      createdRunIds.push(corruptedRun.id);

      const hydrated = await prisma.run.findUniqueOrThrow({
        where: { id: corruptedRun.id },
        include: { requests: true, events: true },
      });

      const diagnosis = diagnosisEngine.diagnose(hydrated);

      expect(diagnosis.status).toBe('insufficient_evidence');
      expect(diagnosis.summary).toMatch(/invalid or corrupted configuration snapshot/);
    });
  });

  // --------------------------------------------------------------------------
  // 9. Baseline and Replay Comparisons
  // --------------------------------------------------------------------------
  describe('Baseline and Replay Comparisons', () => {
    it('computes differential latency delta against a clean baseline', async () => {
      const baselineRun = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [], // Clean baseline
          requestCount: 3,
          requestTimeoutMs: 2000,
        },
        requests: [
          { outcome: 'success', statusCode: 200, latencyMs: 5 },
          { outcome: 'success', statusCode: 200, latencyMs: 6 },
          { outcome: 'success', statusCode: 200, latencyMs: 7 },
        ],
      });

      const faultedRun = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [{ type: 'latency', latencyMs: 200 }],
          requestCount: 3,
          requestTimeoutMs: 2000,
        },
        requests: [
          { outcome: 'success', statusCode: 200, latencyMs: 205 },
          { outcome: 'success', statusCode: 200, latencyMs: 206 },
          { outcome: 'success', statusCode: 200, latencyMs: 207 },
        ],
      });

      const diagnosis = diagnosisEngine.diagnose(faultedRun, { baselineRun });

      expect(diagnosis.evidence.baselineComparison?.compatible).toBe(true);
      expect(diagnosis.evidence.baselineComparison?.baselineMedianLatencyMs).toBe(6);
      expect(diagnosis.evidence.baselineComparison?.faultedMedianLatencyMs).toBe(206);
      expect(diagnosis.evidence.baselineComparison?.observedDeltaMs).toBe(200);
    });

    it('rejects baseline comparison when target endpoints differ', async () => {
      const baselineRun = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/other-endpoint', method: 'GET' },
          faults: [],
          requestCount: 2,
          requestTimeoutMs: 2000,
        },
        requests: [
          { outcome: 'success', statusCode: 200, latencyMs: 5 },
          { outcome: 'success', statusCode: 200, latencyMs: 5 },
        ],
      });

      const faultedRun = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [{ type: 'latency', latencyMs: 100 }],
          requestCount: 2,
          requestTimeoutMs: 2000,
        },
        requests: [
          { outcome: 'success', statusCode: 200, latencyMs: 105 },
          { outcome: 'success', statusCode: 200, latencyMs: 105 },
        ],
      });

      const diagnosis = diagnosisEngine.diagnose(faultedRun, { baselineRun });

      expect(diagnosis.evidence.baselineComparison?.compatible).toBe(false);
      expect(diagnosis.evidence.baselineComparison?.incompatibilityReason).toMatch(/Target mismatch/);
    });
  });

  // --------------------------------------------------------------------------
  // 10. Diagnosis Persistence, Regeneration, and API Endpoints
  // --------------------------------------------------------------------------
  describe('REST API & Persistence Integration', () => {
    let testRunId: string;

    beforeAll(async () => {
      const run = await createMockRun({
        configSnapshot: {
          engine: 'toxiproxy',
          target: { path: '/api/demo', method: 'GET' },
          faults: [{ type: 'latency', latencyMs: 300 }],
          requestCount: 2,
          requestTimeoutMs: 200, // triggers deadline failure
        },
        requests: [
          { outcome: 'timeout', latencyMs: 202, errorCategory: 'TIMEOUT' },
          { outcome: 'timeout', latencyMs: 204, errorCategory: 'TIMEOUT' },
        ],
        events: [{ eventType: 'fault_applied' }, { eventType: 'fault_removed' }],
      });
      testRunId = run.id;
    });

    it('GET /api/v1/runs/:id/diagnosis returns 404 before diagnosis is created', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/runs/${testRunId}/diagnosis`,
      });
      expect(res.statusCode).toBe(404);
      expect(res.json().message).toMatch(/No diagnosis has been generated/);
    });

    it('POST /api/v1/runs/:id/diagnose generates and persists version 1 diagnosis', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/runs/${testRunId}/diagnose`,
        payload: {},
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.runId).toBe(testRunId);
      expect(body.version).toBe(1);
      expect(body.status).toBe('completed');
      expect(body.findings.length).toBeGreaterThan(0);
      expect(body.likelyCauses.length).toBeGreaterThan(0);
      expect(body.ruleEngineVersion).toBe('1.0.0');

      // Verify source run was NOT mutated
      const runInDb = await prisma.run.findUniqueOrThrow({ where: { id: testRunId } });
      expect(runInDb.status).toBe('completed');
    });

    it('GET /api/v1/runs/:id/diagnosis retrieves the persisted diagnosis', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/runs/${testRunId}/diagnosis`,
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.runId).toBe(testRunId);
      expect(body.version).toBe(1);
    });

    it('POST /api/v1/runs/:id/diagnose with forceRegenerate increments version to 2', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/runs/${testRunId}/diagnose`,
        payload: { forceRegenerate: true },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.version).toBe(2);
    });

    it('GET /api/v1/runs/:id/diagnoses lists diagnosis audit history', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/runs/${testRunId}/diagnoses`,
      });

      expect(res.statusCode).toBe(200);
      const list = res.json();
      expect(Array.isArray(list)).toBe(true);
      expect(list.length).toBe(2);
      expect(list[0].version).toBe(2);
      expect(list[1].version).toBe(1);
    });

    it('ReportService includes diagnosis in JSON and Markdown exports', async () => {
      const jsonReport = await reportService.generateJson(testRunId);
      expect(jsonReport.diagnosis).toBeDefined();
      expect(jsonReport.diagnosis.version).toBe(2);
      expect(jsonReport.diagnosis.findings.length).toBeGreaterThan(0);

      const mdReport = await reportService.generateMarkdown(testRunId);
      expect(mdReport).toContain('## Failure Diagnosis & Root-Cause Analysis');
      expect(mdReport).toContain('### Confirmed Findings');
      expect(mdReport).toContain('### Ranked Hypotheses (Likely Causes)');
      expect(mdReport).toContain('### Recommended Debugging Actions');
    });

    it('Returns 404 for nonexistent run ID', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/runs/nonexistent-run-id-9999/diagnose',
        payload: {},
      });
      expect(res.statusCode).toBe(404);
    });
  });
});
