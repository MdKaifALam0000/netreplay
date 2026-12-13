/**
 * NetReplay Step 16 — Advanced Security Hardening and Production Readiness Test Suite
 *
 * Comprehensive validation of:
 * - Anti-SSRF defenses (cloud metadata, protocol-relative, userinfo, path traversal, hex/octal/decimal IPs)
 * - Redirect restrictions (redirect: 'manual')
 * - Malformed JSON and oversized payload rejection
 * - In-memory sliding-window rate limiting (429 Too Many Requests)
 * - Enhanced defensive security headers (CSP, nosniff, frame-options, permissions-policy, COOP, CORP)
 * - Crash recovery & stale toxic resource detection (RecoveryService)
 * - Sensitive-data redaction in report generation and structured logging
 * - Source run immutability during replay and comparison
 */

import { vi, describe, it, expect, beforeAll, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectDb, prisma } from '../src/services/db.js';
import { validateTargetPath, isApprovedDestination } from '../src/services/target-validator.js';
import { recoveryService } from '../src/services/recovery-service.js';
import { toxiproxyEngine } from '../src/engines/index.js';
import { ToxiproxyFaultEngine } from '../src/engines/toxiproxy-engine.js';
import { experimentRunner } from '../src/services/experiment-runner.js';
import { redact } from '../src/services/redaction.js';
import { reportService } from '../src/services/report-service.js';

describe('Advanced Security Hardening & Production Readiness Suite (Step 16)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
  });

  afterAll(async () => {
    await app.close();
    await disconnectDb();
  });

  // --------------------------------------------------------------------------
  // 1. Anti-SSRF & Target Path Security Validation
  // --------------------------------------------------------------------------
  describe('Anti-SSRF Target Validation', () => {
    it('accepts valid relative local target paths', () => {
      expect(validateTargetPath('/api/demo').valid).toBe(true);
      expect(validateTargetPath('/health').valid).toBe(true);
      expect(validateTargetPath('/slow?ms=200&flag=true').valid).toBe(true);
      expect(validateTargetPath('/status/503').valid).toBe(true);
    });

    it('rejects protocol-relative URL bypass attempts (//evil.com)', () => {
      const res = validateTargetPath('//169.254.169.254/latest/meta-data');
      expect(res.valid).toBe(false);
      expect(res.error).toContain('protocol-relative notation (//)');

      const res2 = validateTargetPath('//internal-host/admin');
      expect(res2.valid).toBe(false);
    });

    it('rejects backslash and Windows UNC path bypass attempts (/\\evil.com)', () => {
      const res1 = validateTargetPath('/\\169.254.169.254/secret');
      expect(res1.valid).toBe(false);
      expect(res1.error).toContain('backslashes');

      const res2 = validateTargetPath('\\\\127.0.0.1\\c$');
      expect(res2.valid).toBe(false);
    });

    it('rejects absolute URL schemes (http://, https://, file://, gopher://)', () => {
      expect(validateTargetPath('http://169.254.169.254/').valid).toBe(false);
      expect(validateTargetPath('https://internal.lan/api').valid).toBe(false);
      expect(validateTargetPath('file:///etc/passwd').valid).toBe(false);
      expect(validateTargetPath('gopher://127.0.0.1:8474/').valid).toBe(false);
    });

    it('rejects userinfo host-spoofing attempts containing @ symbol', () => {
      const res = validateTargetPath('/target@evil.com/path');
      expect(res.valid).toBe(false);
      expect(res.error).toContain("'@' symbol");
    });

    it('rejects path traversal attempts (../, /.., /../)', () => {
      expect(validateTargetPath('/api/../admin').valid).toBe(false);
      expect(validateTargetPath('/..').valid).toBe(false);
      expect(validateTargetPath('/api/demo/../../etc/passwd').valid).toBe(false);
    });

    it('rejects control characters, null bytes, carriage returns, and newlines', () => {
      expect(validateTargetPath('/api/demo%00admin').valid).toBe(false);
      expect(validateTargetPath('/api/demo\r\nHost: evil.com').valid).toBe(false);
      expect(validateTargetPath('/api/demo\0test').valid).toBe(false);
    });

    it('rejects alternate representations of cloud metadata addresses', () => {
      // Hex: 0xa9.0xfe...
      expect(validateTargetPath('/0xa9.0xfe.0xa9.0xfe').valid).toBe(false);
      // Dword decimal: 2852039166
      expect(validateTargetPath('/2852039166').valid).toBe(false);
      // Octal: 0251.0376...
      expect(validateTargetPath('/0251.0376.0251.0376').valid).toBe(false);
      // IPv6 mapped: ::ffff:169.254.169.254
      expect(validateTargetPath('/::ffff:169.254.169.254').valid).toBe(false);
    });

    it('rejects paths exceeding maximum length of 200 characters', () => {
      const longPath = '/' + 'a'.repeat(201);
      const res = validateTargetPath(longPath);
      expect(res.valid).toBe(false);
      expect(res.error).toContain('maximum permitted length of 200');
    });

    it('isApprovedDestination validates approved proxy and direct endpoints strictly', () => {
      const approved = ['http://127.0.0.1:8666', 'http://127.0.0.1:3000', 'http://test-target:3000'];
      expect(isApprovedDestination('http://127.0.0.1:8666/api/demo', approved)).toBe(true);
      expect(isApprovedDestination('http://127.0.0.1:3000/health', approved)).toBe(true);

      // Blocked destinations
      expect(isApprovedDestination('http://169.254.169.254/latest/meta-data', approved)).toBe(false);
      expect(isApprovedDestination('http://google.com/test', approved)).toBe(false);
      expect(isApprovedDestination('http://127.0.0.1:8474/proxies', approved)).toBe(false); // Toxiproxy control port
      expect(isApprovedDestination('file:///etc/hosts', approved)).toBe(false);
    });
  });

  // --------------------------------------------------------------------------
  // 2. Enhanced Defensive Security Headers
  // --------------------------------------------------------------------------
  describe('Enhanced Security Headers', () => {
    it('sets comprehensive security headers including CSP and Permissions-Policy', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/health',
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['x-xss-protection']).toBe('0');
      expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(res.headers['permissions-policy']).toContain('camera=()');
      expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
      expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    });
  });

  // --------------------------------------------------------------------------
  // 3. Request Validation & Malformed Payload Handling
  // --------------------------------------------------------------------------
  describe('Malformed Payload and Syntax Handling', () => {
    it('gracefully handles malformed JSON syntax with 400 BAD_REQUEST', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/profiles',
        headers: {
          'content-type': 'application/json',
        },
        payload: '{"name": "broken-json", "faults": [',
      });

      expect(res.statusCode).toBe(400);
      const body = res.json();
      expect(body.error).toBe('BAD_REQUEST');
      expect(body.message).toMatch(/JSON|validation/i);
    });

    it('rejects oversized ID parameters exceeding 128 characters with 400', async () => {
      const hugeId = 'a'.repeat(150);
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/runs/${hugeId}`,
      });

      expect([400, 414]).toContain(res.statusCode);
      const body = res.json();
      expect(['BAD_REQUEST', 'Bad Request', 'URI Too Long']).toContain(body.error);
    });
  });

  // --------------------------------------------------------------------------
  // 4. In-Memory Sliding-Window Rate Limiting
  // --------------------------------------------------------------------------
  describe('Rate Limiting & Abuse Prevention', () => {
    it('emits standard rate-limit headers on responses', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/health',
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['x-ratelimit-limit']).toBeDefined();
      expect(res.headers['x-ratelimit-remaining']).toBeDefined();
    });

    it('enforces rate limits on expensive operations and returns 429 when threshold breached', async () => {
      // Create a test instance with tight limits for testing
      const tightApp = await buildApp({ logger: false });

      // Trigger 35 rapid requests to expensive route
      let lastRes;
      for (let i = 0; i < 35; i++) {
        lastRes = await tightApp.inject({
          method: 'POST',
          url: '/api/v1/comparisons',
          payload: {
            referenceRunId: 'nonexistent-ref',
            candidateRunId: 'nonexistent-cand',
          },
        });
      }

      // After 30 requests within 1 minute, the 31st+ must return 429
      expect(lastRes?.statusCode).toBe(429);
      const body = lastRes?.json();
      expect(body.error).toBe('TOO_MANY_REQUESTS');
      expect(lastRes?.headers['retry-after']).toBeDefined();

      await tightApp.close();
    });
  });

  // --------------------------------------------------------------------------
  // 5. Crash Recovery & Stale Resource Detection
  // --------------------------------------------------------------------------
  describe('Crash Recovery & Stale Resource Detection', () => {
    it('detects interrupted runs on startup, cleans lingering faults, and marks INTERRUPTED_BY_CRASH', async () => {
      // 1. Create a simulated crashed run stuck in 'running' state
      const crashedRun = await prisma.run.create({
        data: {
          status: 'running',
          configSnapshot: JSON.stringify({
            profileName: 'Crash Recovery Test Run',
            engine: 'toxiproxy',
            target: { path: '/api/demo', method: 'GET' },
            faults: [{ type: 'latency', latencyMs: 150 }],
            requestCount: 10,
            requestTimeoutMs: 1000,
          }),
        },
      });

      // 2. Execute recovery sweep
      const outcome = await recoveryService.performStartupRecovery();

      expect(outcome.recoveredRuns).toBeGreaterThanOrEqual(1);

      // 3. Verify database state after recovery
      const recoveredRun = await prisma.run.findUniqueOrThrow({
        where: { id: crashedRun.id },
      });

      expect(recoveredRun.status).toBe('failed');
      expect(recoveredRun.errorCode).toBe('INTERRUPTED_BY_CRASH');
      expect(recoveredRun.errorMessage).toContain('Process terminated unexpectedly');
      expect(recoveredRun.finishedAt).toBeDefined();

      // 4. Verify recovery lifecycle event was recorded
      const events = await prisma.runEvent.findMany({
        where: { runId: crashedRun.id, eventType: 'recovered' },
      });
      expect(events.length).toBeGreaterThanOrEqual(1);

      // Cleanup test run
      await prisma.run.delete({ where: { id: crashedRun.id } });
    });

    it('exposes recovery status via GET /api/v1/system/recovery', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/system/recovery',
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.status).toBe('ok');
      expect(body.lastOutcome).toBeDefined();
    });

    it('allows idempotent manual recovery execution via POST /api/v1/system/recovery', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/system/recovery',
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.status).toBe('ok');
      expect(body.outcome).toBeDefined();
    });
  });

  // --------------------------------------------------------------------------
  // 6. Sensitive Data Redaction in Reports
  // --------------------------------------------------------------------------
  describe('Sensitive Data Redaction in Reports', () => {
    it('redacts authorization headers and tokens from JSON and Markdown reports', async () => {
      // Create a test run containing sensitive headers in target config
      const testRun = await prisma.run.create({
        data: {
          status: 'completed',
          configSnapshot: JSON.stringify({
            profileName: 'Report Sanitization Test',
            engine: 'toxiproxy',
            target: {
              path: '/api/demo',
              method: 'GET',
              headers: {
                Authorization: 'Bearer super-secret-jwt-token-12345',
                'X-Api-Key': 'my-private-api-key-999',
                Cookie: 'session_id=confidential_session_cookie',
                'Content-Type': 'application/json',
              },
            },
            faults: [],
            requestCount: 1,
            requestTimeoutMs: 1000,
          }),
        },
      });

      try {
        const jsonReport = await reportService.generateJson(testRun.id);
        const headers = jsonReport.configSnapshot.target.headers;

        expect(headers.Authorization).toBe('[REDACTED]');
        expect(headers['X-Api-Key']).toBe('[REDACTED]');
        expect(headers.Cookie).toBe('[REDACTED]');
        expect(headers['Content-Type']).toBe('application/json');

        const markdownReport = await reportService.generateMarkdown(testRun.id);
        expect(markdownReport).not.toContain('super-secret-jwt-token-12345');
        expect(markdownReport).not.toContain('my-private-api-key-999');
        expect(markdownReport).not.toContain('confidential_session_cookie');
      } finally {
        await prisma.run.delete({ where: { id: testRun.id } });
      }
    });
  });

  // --------------------------------------------------------------------------
  // 7. Source Immutability
  // --------------------------------------------------------------------------
  describe('Source Run Immutability', () => {
    it('replay creates a new run without mutating the original source snapshot', async () => {
      const originalSnapshot = {
        profileName: 'Immutability Check Profile',
        engine: 'toxiproxy',
        target: { path: '/api/demo', method: 'GET' },
        faults: [{ type: 'latency', latencyMs: 50 }],
        requestCount: 2,
        requestTimeoutMs: 1000,
      };

      const sourceRun = await prisma.run.create({
        data: {
          status: 'completed',
          configSnapshot: JSON.stringify(originalSnapshot),
          summary: JSON.stringify({ medianLatencyMs: 52.4, totalRequests: 2 }),
        },
      });

      try {
        const replayRes = await app.inject({
          method: 'POST',
          url: `/api/v1/runs/${sourceRun.id}/replay`,
        });

        expect(replayRes.statusCode).toBe(202);
        const replayed = replayRes.json();
        expect(replayed.id).not.toBe(sourceRun.id);
        expect(replayed.replayedFromId).toBe(sourceRun.id);

        // Verify source run was not mutated
        const untouchedSource = await prisma.run.findUniqueOrThrow({
          where: { id: sourceRun.id },
        });

        expect(untouchedSource.status).toBe('completed');
        expect(untouchedSource.configSnapshot).toBe(JSON.stringify(originalSnapshot));

        // Await replayed background execution completion to prevent database race during teardown
        await new Promise((r) => setTimeout(r, 800));
        await prisma.run.delete({ where: { id: replayed.id } }).catch(() => {});
      } finally {
        await prisma.run.delete({ where: { id: sourceRun.id } }).catch(() => {});
      }
    });
  });
});

describe('Security regression checks', () => {
  it('redacts nested snapshots, query credentials and diagnostic strings without mutation', () => {
    const input = {
      list: [{ headers: { 'X-API-Key': 'privateValue', Cookie: 'privateValue' } }],
      target: '/slow?ms=20&access%5Ftoken=privateValue&flag=true',
      error: 'Bearer privateValue password=privateValue',
      url: 'postgres://u:privateValue@localhost/db',
    };
    const safe = redact(input);
    expect(JSON.stringify(safe)).not.toContain('privateValue');
    expect(safe.target).toContain('ms=20');
    expect(input.error).toContain('privateValue');
  });

  it('ignores caller-supplied ownership and detects unsuccessful cleanup', async () => {
    const foreign = { name: 'foreign' };
    let toxics = [foreign];
    const adapter = {
      ensureProxy: async () => ({}),
      getProxy: async () => ({ toxics }),
      applyFault: async (_proxy: string, fault: { name: string }) => {
        toxics.push(fault);
        return fault;
      },
      clearFaults: vi.fn().mockResolvedValue(0),
    };
    const engine = new ToxiproxyFaultEngine({ adapter });
    const state = await engine.captureState();
    const applied = await engine.applyFault({ name: 'foreign', type: 'latency', latencyMs: 20 });
    expect(applied.name).toMatch(/^nr-/);
    expect(await engine.removeFault('foreign')).toBe(false);
    await expect(engine.restoreState(state)).rejects.toThrow();
    adapter.clearFaults.mockImplementation(async (_proxy, names) => {
      toxics = toxics.filter(t => !names.has(t.name));
      return 1;
    });
    await engine.restoreState(state);
    expect(toxics).toEqual([foreign]);
  });

  it('rejects manual recovery during active work', async () => {
    const busy = vi.spyOn(experimentRunner, 'isBusy').mockReturnValue(true);
    try {
      await expect(recoveryService.performStartupRecovery()).rejects.toThrow(/active work/);
    } finally { busy.mockRestore(); }
  });

  it('reports cleanup failure for queued jobs and retries with no interrupted rows', async () => {
    const run = await prisma.run.create({ data: { status: 'queued', configSnapshot: '{}' } });
    const health = vi.spyOn(toxiproxyEngine, 'checkHealth').mockResolvedValue({
      engineId: 'toxiproxy', healthy: true, timestamp: new Date().toISOString(),
    });
    const sweep = vi.spyOn(toxiproxyEngine, 'recoverStaleFaults')
      .mockRejectedValueOnce(new Error('secret=privateValue')).mockResolvedValueOnce(1);
    try {
      const outcome = await recoveryService.performStartupRecovery();
      expect(outcome.engineHealthy).toBe(false);
      expect(JSON.stringify(outcome)).not.toContain('privateValue');
      const row = await prisma.run.findUniqueOrThrow({ where: { id: run.id } });
      expect(row.errorCode).toBe('CLEANUP_FAILED');
      expect(row.status).toBe('failed');
      expect((await recoveryService.performStartupRecovery()).toxicsCleared).toBe(1);
    } finally {
      sweep.mockRestore();
      health.mockRestore();
      await prisma.run.delete({ where: { id: run.id } });
    }
  });
});
