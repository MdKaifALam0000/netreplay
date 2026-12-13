import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/app.js';
import { FastifyInstance } from 'fastify';
import { prisma } from '../src/services/db.js';

describe('Benchmark Evaluation API Suite', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('GET /api/v1/benchmarks/scenarios returns available scenarios with metadata', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/benchmarks/scenarios',
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.scenarios).toBeInstanceOf(Array);
    expect(body.scenarios.length).toBeGreaterThanOrEqual(5);

    const baseline = body.scenarios.find((s: any) => s.id === 'clean_proxy_baseline');
    expect(baseline).toBeDefined();
    expect(baseline.category).toBe('overhead');

    const latency = body.scenarios.find((s: any) => s.id === 'fixed_latency');
    expect(latency).toBeDefined();
    expect(latency.expectedLatencyIncreaseMs).toBe(150);
  });

  it('GET /api/v1/benchmarks/scenarios/:id returns single scenario details', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/benchmarks/scenarios/clean_proxy_baseline',
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.id).toBe('clean_proxy_baseline');
    expect(body.target.path).toBe('/ok');

    const notFound = await app.inject({
      method: 'GET',
      url: '/api/v1/benchmarks/scenarios/non_existent_scenario',
    });
    expect(notFound.statusCode).toBe(404);
  });

  it('POST /api/v1/benchmarks/runs rejects invalid scenario ID with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/benchmarks/runs',
      payload: {
        scenarioId: 'invalid_scenario',
        warmupTrials: 1,
        measuredTrials: 5,
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('BAD_REQUEST');
  });

  it('POST /api/v1/benchmarks/runs queues a valid benchmark run and executes', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/v1/benchmarks/runs',
      payload: {
        scenarioId: 'clean_proxy_baseline',
        warmupTrials: 1,
        measuredTrials: 3,
        requestTimeoutMs: 3000,
      },
    });

    expect(startRes.statusCode).toBe(202);
    const run = startRes.json();
    expect(run.id).toBeDefined();
    expect(run.scenarioId).toBe('clean_proxy_baseline');
    expect(['queued', 'running', 'completed']).toContain(run.status);

    // Poll for benchmark completion
    let completedRun: any = run;
    const start = Date.now();
    while (Date.now() - start < 15000) {
      const pollRes = await app.inject({
        method: 'GET',
        url: `/api/v1/benchmarks/runs/${run.id}`,
      });
      completedRun = pollRes.json();
      if (['completed', 'failed', 'cancelled'].includes(completedRun.status)) {
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    expect(completedRun.status).toBe('completed');
    expect(completedRun.cleanupStatus).toBe('cleaned');
    expect(completedRun.summary).toBeDefined();
    expect(completedRun.summary.direct).toBeDefined();
    expect(completedRun.summary.clean).toBeDefined();
    expect(['pass', 'fail']).toContain(completedRun.summary.evaluationOutcome);

    // Inspect trial measurements
    const trialsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/benchmarks/runs/${run.id}/trials`,
    });

    expect(trialsRes.statusCode).toBe(200);
    const trials = trialsRes.json();
    expect(trials.length).toBeGreaterThanOrEqual(6); // 1 warmup + 3 measured * 2 phases = 8

    const warmups = trials.filter((t: any) => t.isWarmup);
    const measured = trials.filter((t: any) => !t.isWarmup);
    expect(warmups.length).toBeGreaterThan(0);
    expect(measured.length).toBeGreaterThanOrEqual(6);

    // Test Markdown report export
    const mdReportRes = await app.inject({
      method: 'GET',
      url: `/api/v1/benchmarks/runs/${run.id}/report?format=markdown`,
    });

    expect(mdReportRes.statusCode).toBe(200);
    expect(mdReportRes.headers['content-type']).toContain('text/markdown');
    expect(mdReportRes.body).toContain('# NetReplay Evaluation Report: Clean Proxy Overhead Baseline');
    expect(mdReportRes.body).toContain('## 3. Measured Latency Comparison');
    expect(mdReportRes.body).toContain('## 4. Overhead & Fault Impact Analysis');

    // Test JSON report export
    const jsonReportRes = await app.inject({
      method: 'GET',
      url: `/api/v1/benchmarks/runs/${run.id}/report?format=json`,
    });

    expect(jsonReportRes.statusCode).toBe(200);
    expect(jsonReportRes.json().run.id).toBe(run.id);
    expect(jsonReportRes.json().summary).toBeDefined();
  });

  it('POST /api/v1/benchmarks/runs/:id/cancel cleanly cancels a running benchmark', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/v1/benchmarks/runs',
      payload: {
        scenarioId: 'clean_proxy_baseline',
        warmupTrials: 2,
        measuredTrials: 25, // Longer run to allow cancellation
        requestTimeoutMs: 3000,
      },
    });

    expect(startRes.statusCode).toBe(202);
    const runId = startRes.json().id;

    // Immediately trigger cancellation
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/benchmarks/runs/${runId}/cancel`,
    });

    expect(cancelRes.statusCode).toBe(200);

    // Wait for cancel to finalize
    let finalRes;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 100));
      finalRes = await app.inject({
        method: 'GET',
        url: `/api/v1/benchmarks/runs/${runId}`,
      });
      if (['cancelled', 'completed'].includes(finalRes.json().status)) {
        break;
      }
    }

    expect(['cancelled', 'completed']).toContain(finalRes?.json().status);
    expect(finalRes?.json().cleanupStatus).toBe('cleaned');
  });
});
