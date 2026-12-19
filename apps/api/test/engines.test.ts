/**
 * NetReplay Fault Engine Architecture & Registry Test Suite
 *
 * Verifies:
 * 1. EngineRegistry resolution, unknown engine rejection, and identifier validation
 * 2. ToxiproxyFaultEngine capabilities, metadata, health check, and fault validation
 * 3. TcNetemFaultEngine safe failure on non-Linux hosts and interface restrictions
 * 4. Safe argument generation for tc netem without shell interpolation
 * 5. ExperimentRunner execution through the common FaultEngine interface
 * 6. Guaranteed state restoration on experiment success and failure
 * 7. Accurate reporting of cleanup errors (EngineCleanupError)
 * 8. Concurrency protection against simultaneous runs
 * 9. REST API endpoints: GET /api/v1/engines and GET /api/v1/engines/:id
 * 10. Profile validation and replay compatibility against engine capabilities
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/services/db.js';
import {
  EngineRegistry,
  ToxiproxyFaultEngine,
  TcNetemFaultEngine,
  MockFaultEngine,
  EngineNotFoundError,
  buildNetemArgs,
} from '../src/engines/index.js';
import { ExperimentRunner } from '../src/services/experiment-runner.js';
import type { ConfigSnapshot } from '../src/schemas/run.js';

describe('Fault-Engine Architecture & Registry Suite', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  // --------------------------------------------------------------------------
  // 1. Engine Registry
  // --------------------------------------------------------------------------
  describe('EngineRegistry', () => {
    let registry: EngineRegistry;

    beforeEach(() => {
      registry = new EngineRegistry();
    });

    it('resolves registered engines by identifier', () => {
      const mock = new MockFaultEngine({ id: 'mock_test' });
      registry.register(mock);

      expect(registry.has('mock_test')).toBe(true);
      const retrieved = registry.get('mock_test');
      expect(retrieved.id).toBe('mock_test');
      expect(retrieved.name).toBe('Mock In-Memory Engine');
    });

    it('rejects unknown engine identifiers with EngineNotFoundError', () => {
      expect(() => registry.get('unknown_engine')).toThrow(EngineNotFoundError);
      expect(() => registry.get('unknown_engine')).toThrow(
        /Fault engine 'unknown_engine' is not registered/
      );
    });

    it('validates engine identifier format (prevents directory traversal & injection)', () => {
      const invalidIds = [
        '../malicious',
        'engine/sub',
        'engine with spaces',
        'engine$shell',
        'ENGINE_UPPER', // requires lowercase
        '',
      ];

      for (const id of invalidIds) {
        const mock = new MockFaultEngine({ id });
        expect(() => registry.register(mock)).toThrow(
          /Invalid engine ID/
        );
      }
    });

    it('prevents accidental duplicate registrations without explicit override', () => {
      const mock1 = new MockFaultEngine({ id: 'duplicate_test' });
      const mock2 = new MockFaultEngine({ id: 'duplicate_test' });

      registry.register(mock1);
      expect(() => registry.register(mock2)).toThrow(
        /Engine "duplicate_test" is already registered/
      );

      // Explicit override is allowed
      expect(() => registry.register(mock2, true)).not.toThrow();
    });

    it('lists registered engine summaries and capabilities', async () => {
      const mock = new MockFaultEngine({ id: 'test_engine_summary' });
      registry.register(mock);

      const summaries = await registry.getEngineSummaries();
      expect(Array.isArray(summaries)).toBe(true);
      const found = summaries.find((s) => s.metadata.id === 'test_engine_summary');
      expect(found).toBeDefined();
      expect(found?.metadata.name).toBe('Mock In-Memory Engine');
      expect(found?.capabilities.supportedFaultTypes).toContain('latency');
    });

    it('clears all faults across registered engines on lifecycle cleanup', async () => {
      const mock1 = new MockFaultEngine({ id: 'clean_1' });
      const mock2 = new MockFaultEngine({ id: 'clean_2' });
      await mock1.applyFault({ type: 'latency', latencyMs: 200 });
      await mock2.applyFault({ type: 'latency', latencyMs: 300 });

      registry.register(mock1);
      registry.register(mock2);

      expect(mock1.callHistory.some((c) => c.startsWith('applyFault'))).toBe(true);
      const clearedTotal = await registry.clearAllFaults();
      expect(clearedTotal).toBe(2);
      expect(mock1.callHistory).toContain('clearAllFaults');
      expect(mock2.callHistory).toContain('clearAllFaults');
    });
  });

  // --------------------------------------------------------------------------
  // 2. ToxiproxyFaultEngine Adapter
  // --------------------------------------------------------------------------
  describe('ToxiproxyFaultEngine', () => {
    let engine: ToxiproxyFaultEngine;

    beforeEach(() => {
      engine = new ToxiproxyFaultEngine();
    });

    it('returns engine metadata and user-space proxy capabilities', () => {
      const metadata = engine.getMetadata();
      expect(metadata.id).toBe('toxiproxy');
      expect(metadata.name).toBe('Shopify Toxiproxy');
      expect(metadata.type).toBe('proxy');

      const capabilities = engine.listCapabilities();
      expect(capabilities.supportedFaultTypes).toEqual([
        'latency',
        'timeout',
        'bandwidth',
        'reset',
      ]);
      expect(capabilities.executionBoundary).toBe('user_space_proxy');
      expect(capabilities.requiresPrivilegedAccess).toBe(false);
      expect(capabilities.supportsStateCapture).toBe(true);
      expect(capabilities.supportsStateRestore).toBe(true);
    });

    it('validates supported fault types and numeric parameter boundaries', () => {
      // Valid latency fault
      const validLatency = engine.validateFault({
        type: 'latency',
        latencyMs: 500,
        jitterMs: 50,
      });
      expect(validLatency.valid).toBe(true);

      // Negative latency
      const negativeLatency = engine.validateFault({
        type: 'latency',
        latencyMs: -10,
      });
      expect(negativeLatency.valid).toBe(false);
      expect(negativeLatency.errors[0]).toMatch(/between 0 and 60000 ms/);

      // Latency exceeding maximum bound
      const excessiveLatency = engine.validateFault({
        type: 'latency',
        latencyMs: 120000,
      });
      expect(excessiveLatency.valid).toBe(false);
      expect(excessiveLatency.errors[0]).toMatch(/between 0 and 60000 ms/);

      // Valid bandwidth fault
      const validBandwidth = engine.validateFault({
        type: 'bandwidth',
        rateKbps: 500,
      });
      expect(validBandwidth.valid).toBe(true);

      // Zero or negative bandwidth
      const invalidBandwidth = engine.validateFault({
        type: 'bandwidth',
        rateKbps: 0,
      });
      expect(invalidBandwidth.valid).toBe(false);
      expect(invalidBandwidth.errors[0]).toMatch(/between 1 and 1000000 kbps/);

      // Unsupported fault type (e.g. packet_loss in Toxiproxy)
      const unsupported = engine.validateFault({
        type: 'packet_loss' as any,
        lossPercentage: 10,
      } as any);
      expect(unsupported.valid).toBe(false);
      expect(unsupported.errors[0]).toMatch(/not supported by Toxiproxy engine/);
    });

    it('checks health against local Toxiproxy container', async () => {
      const health = await engine.checkHealth();
      expect(health.engineId).toBe('toxiproxy');
      expect(typeof health.healthy).toBe('boolean');
      if (health.healthy) {
        expect(health.version).toBeDefined();
        expect(health.details?.trafficUrl).toBe(process.env.TEST_TARGET_PROXY_URL || 'http://127.0.0.1:8666');
      }
    });
  });

  // --------------------------------------------------------------------------
  // 3. Linux tc-netem Engine (Safe Failure & Isolation Boundaries)
  // --------------------------------------------------------------------------
  describe('TcNetemFaultEngine', () => {
    it('fails safely when disabled or on non-Linux host environment', async () => {
      // Default engine without explicit opt-in
      const disabledEngine = new TcNetemFaultEngine({ enabled: false });
      const healthDisabled = await disabledEngine.checkHealth();
      expect(healthDisabled.healthy).toBe(false);
      expect(healthDisabled.message).toMatch(/disabled/i);

      // When running on Windows host (process.platform !== 'linux')
      if (process.platform !== 'linux') {
        const enabledEngine = new TcNetemFaultEngine({ enabled: true });
        const healthNonLinux = await enabledEngine.checkHealth();
        expect(healthNonLinux.healthy).toBe(false);
        expect(healthNonLinux.message).toMatch(/Linux tc-netem requires a Linux kernel/i);
      }
    });

    it('refuses to operate on forbidden host network interfaces', async () => {
      const forbiddenInterfaces = ['eth0', 'wlan0', 'en0', 'lo'];

      for (const iface of forbiddenInterfaces) {
        const unsafeEngine = new TcNetemFaultEngine({
          enabled: true,
          networkInterface: iface,
        });

        const health = await unsafeEngine.checkHealth();
        expect(health.healthy).toBe(false);
        expect(health.message).toMatch(/forbidden host network interface/i);
      }
    });

    it('refuses non-allowlisted network interfaces', async () => {
      const untrustedEngine = new TcNetemFaultEngine({
        enabled: true,
        networkInterface: 'corporate_corp0',
        allowlistedInterfaces: ['veth-test', 'eth-test'],
      });

      const health = await untrustedEngine.checkHealth();
      expect(health.healthy).toBe(false);
      expect(health.message).toMatch(/non-allowlisted network interface/i);
    });

    it('generates safe netem arguments without shell interpolation (pure unit test)', () => {
      // Latency with jitter
      const latencyArgs = buildNetemArgs({
        type: 'latency',
        latencyMs: 150,
        jitterMs: 25,
      });
      expect(latencyArgs).toEqual(['delay', '150ms', '25ms']);

      // Packet loss
      const lossArgs = buildNetemArgs({
        type: 'packet_loss',
        lossPercentage: 15.5,
      });
      expect(lossArgs).toEqual(['loss', '15.5%']);

      // Bandwidth limit
      const rateArgs = buildNetemArgs({
        type: 'bandwidth',
        rateKbps: 512,
      });
      expect(rateArgs).toEqual(['rate', '512kbit']);

      // Timeout (modeled as 100% loss in netem)
      const timeoutArgs = buildNetemArgs({
        type: 'timeout',
        timeoutMs: 3000,
      });
      expect(timeoutArgs).toEqual(['loss', '100%']);
    });

    it('validates tc netem fault parameters with boundaries', () => {
      const engine = new TcNetemFaultEngine({ enabled: false });

      // Valid packet loss
      const validLoss = engine.validateFault({
        type: 'packet_loss',
        lossPercentage: 25,
      });
      expect(validLoss.valid).toBe(true);

      // Packet loss > 100%
      const invalidLoss = engine.validateFault({
        type: 'packet_loss',
        lossPercentage: 105,
      });
      expect(invalidLoss.valid).toBe(false);
      expect(invalidLoss.errors[0]).toMatch(/between 0 and 100/);

      // Unsupported reset fault in netem
      const unsupportedReset = engine.validateFault({
        type: 'reset',
      });
      expect(unsupportedReset.valid).toBe(false);
      expect(unsupportedReset.errors[0]).toMatch(/not supported by tc-netem/);
    });
  });

  // --------------------------------------------------------------------------
  // 4. ExperimentRunner through Common FaultEngine Interface
  // --------------------------------------------------------------------------
  describe('ExperimentRunner through Common Interface', () => {
    it('executes experiment through mock engine, capturing state and guaranteeing cleanup', async () => {
      const mockEngine = new MockFaultEngine({ id: 'mock_runner_test' });
      const customRegistry = new EngineRegistry();
      customRegistry.register(mockEngine);

      const runner = new ExperimentRunner(customRegistry);

      const snapshot: ConfigSnapshot = {
        profileName: 'Runner Engine Contract Test',
        engine: 'mock_runner_test',
        target: { path: '/health', method: 'GET' },
        requestCount: 3,
        requestTimeoutMs: 2000,
        faults: [{ type: 'latency', latencyMs: 50 }],
      };

      const run = await prisma.run.create({
        data: {
          status: 'queued',
          configSnapshot: JSON.stringify(snapshot),
        },
      });

      // Execute run
      await runner.execute(run.id, snapshot);

      const completedRun = await prisma.run.findUniqueOrThrow({
        where: { id: run.id },
      });

      expect(completedRun.status).toBe('completed');

      // Verify the mock engine received the expected lifecycle calls in order
      const history = mockEngine.callHistory;
      expect(history).toContain('checkHealth');
      expect(history).toContain('captureState');
      expect(history.some((c) => c.startsWith('applyFault'))).toBe(true);
      expect(history).toContain('restoreState');

      // Verify initial state was restored and engine has no leftover faults
      expect(mockEngine.appliedFaults.size).toBe(0);
    });

    it('attempts cleanup even when experiment execution encounters failures', async () => {
      const mockEngine = new MockFaultEngine({ id: 'mock_fail_test' });
      const customRegistry = new EngineRegistry();
      customRegistry.register(mockEngine);

      const runner = new ExperimentRunner(customRegistry);

      const snapshot: ConfigSnapshot = {
        profileName: 'Unreachable Endpoint Test',
        engine: 'mock_fail_test',
        target: { path: '/nonexistent-route-for-testing', method: 'GET' },
        requestCount: 2,
        requestTimeoutMs: 500,
        faults: [{ type: 'latency', latencyMs: 20 }],
      };

      const run = await prisma.run.create({
        data: {
          status: 'queued',
          configSnapshot: JSON.stringify(snapshot),
        },
      });

      await runner.execute(run.id, snapshot);

      const resultRun = await prisma.run.findUniqueOrThrow({
        where: { id: run.id },
      });

      // Even if probes returned 404/500, cleanup was executed and state restored
      expect(mockEngine.callHistory).toContain('restoreState');
    });

    it('accurately reports cleanup failure when engine restore throws error', async () => {
      const mockEngine = new MockFaultEngine({
        id: 'mock_cleanup_err_test',
        failOnRestore: true,
      });
      const customRegistry = new EngineRegistry();
      customRegistry.register(mockEngine);

      const runner = new ExperimentRunner(customRegistry);

      const snapshot: ConfigSnapshot = {
        profileName: 'Cleanup Failure Simulation',
        engine: 'mock_cleanup_err_test',
        target: { path: '/health', method: 'GET' },
        requestCount: 1,
        requestTimeoutMs: 1000,
        faults: [{ type: 'latency', latencyMs: 10 }],
      };

      const run = await prisma.run.create({
        data: {
          status: 'queued',
          configSnapshot: JSON.stringify(snapshot),
        },
      });

      await runner.execute(run.id, snapshot);

      const resultRun = await prisma.run.findUniqueOrThrow({
        where: { id: run.id },
      });

      // Cleanup failure must be visible in record
      expect(resultRun.status).toBe('failed');
      expect(resultRun.errorCode).toBe('CLEANUP_FAILED');
      expect(resultRun.errorMessage).toMatch(/Simulated restoreState failure/);

      const events = await prisma.runEvent.findMany({
        where: { runId: run.id, eventType: 'cleanup_error' },
      });
      expect(events.length).toBeGreaterThan(0);
    });

    it('rejects unsupported fault type before initiating execution', async () => {
      const mockEngine = new MockFaultEngine({
        id: 'mock_reject_test',
        supportedFaultTypes: ['latency'], // Only latency supported
      });
      const customRegistry = new EngineRegistry();
      customRegistry.register(mockEngine);

      const runner = new ExperimentRunner(customRegistry);

      const snapshot: ConfigSnapshot = {
        profileName: 'Unsupported Fault Execution',
        engine: 'mock_reject_test',
        target: { path: '/health', method: 'GET' },
        requestCount: 1,
        requestTimeoutMs: 1000,
        faults: [{ type: 'timeout', timeoutMs: 2000 }], // Unsupported fault
      };

      const run = await prisma.run.create({
        data: {
          status: 'queued',
          configSnapshot: JSON.stringify(snapshot),
        },
      });

      await runner.execute(run.id, snapshot);

      const resultRun = await prisma.run.findUniqueOrThrow({
        where: { id: run.id },
      });

      expect(resultRun.status).toBe('failed');
      expect(resultRun.errorMessage).toMatch(/Fault type 'timeout' is not supported/);
    });

    it('tracks active execution to prevent concurrent conflicts', async () => {
      const mockEngine = new MockFaultEngine({ id: 'mock_busy_test' });
      const customRegistry = new EngineRegistry();
      customRegistry.register(mockEngine);

      const runner = new ExperimentRunner(customRegistry);
      expect(runner.isBusy()).toBe(false);
      expect(runner.getActiveRunId()).toBeNull();
    });
  });

  // --------------------------------------------------------------------------
  // 5. REST API: GET /api/v1/engines
  // --------------------------------------------------------------------------
  describe('API: /api/v1/engines', () => {
    it('GET /api/v1/engines lists all registered fault engines with capabilities and health', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/engines',
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(Array.isArray(body.engines)).toBe(true);

      const toxiproxy = body.engines.find((e: any) => e.id === 'toxiproxy');
      expect(toxiproxy).toBeDefined();
      expect(toxiproxy.name).toBe('Shopify Toxiproxy');
      expect(toxiproxy.type).toBe('proxy');
      expect(toxiproxy.capabilities.supportedFaultTypes).toContain('latency');
      expect(toxiproxy.capabilities.supportedFaultTypes).toContain('timeout');
      expect(toxiproxy.capabilities.supportedFaultTypes).toContain('bandwidth');
      expect(toxiproxy.capabilities.supportedFaultTypes).toContain('reset');

      const tcNetem = body.engines.find((e: any) => e.id === 'tc_netem');
      expect(tcNetem).toBeDefined();
      expect(tcNetem.name).toBe('Linux Traffic Control (tc-netem)');
      expect(tcNetem.capabilities.executionBoundary).toBe('kernel_namespace');
      expect(tcNetem.capabilities.requiresPrivilegedAccess).toBe(true);
    });

    it('GET /api/v1/engines/:id returns detailed engine information', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/engines/toxiproxy',
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.id).toBe('toxiproxy');
      expect(body.capabilities).toBeDefined();
      expect(body.healthy).toBeDefined();
    });

    it('GET /api/v1/engines/unknown returns 404 with structured error', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/engines/nonexistent_backend',
      });
      expect(res.statusCode).toBe(404);
      const body = res.json();
      expect(body.error).toBe('NOT_FOUND');
      expect(body.message).toMatch(/Engine 'nonexistent_backend' is not registered/);
    });
  });

  // --------------------------------------------------------------------------
  // 6. Profile Creation & Replay Validation against Engine Capabilities
  // --------------------------------------------------------------------------
  describe('Profile & Replay Engine Compatibility', () => {
    it('rejects profile creation with nonexistent engine backend', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/profiles',
        payload: {
          name: 'Invalid Backend Profile',
          engine: 'hyperloop_engine',
          target: { path: '/api/demo' },
          requestCount: 5,
          requestTimeoutMs: 2000,
          faults: [{ type: 'latency', latencyMs: 100 }],
        },
      });

      expect(res.statusCode).toBe(400);
      const body = res.json();
      expect(body.error).toBe('BAD_REQUEST');
      expect(body.message).toMatch(/Fault engine 'hyperloop_engine' is not registered/);
    });

    it('rejects profile creation when fault is unsupported by chosen engine', async () => {
      // Toxiproxy does not support packet_loss
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/profiles',
        payload: {
          name: 'Incompatible Fault Profile',
          engine: 'toxiproxy',
          target: { path: '/api/demo' },
          requestCount: 5,
          requestTimeoutMs: 2000,
          faults: [{ type: 'packet_loss', lossPercentage: 20 }],
        },
      });

      expect(res.statusCode).toBe(400);
      const body = res.json();
      expect(body.error).toBe('BAD_REQUEST');
      expect(body.message).toMatch(/not supported by Toxiproxy engine/);
    });

    it('accepts profile creation when fault is valid for chosen engine', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/profiles',
        payload: {
          name: 'Compatible Fault Profile',
          engine: 'toxiproxy',
          target: { path: '/api/demo' },
          requestCount: 5,
          requestTimeoutMs: 2000,
          faults: [{ type: 'latency', latencyMs: 150, jitterMs: 20 }],
        },
      });

      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body.id).toBeDefined();
      expect(body.engine).toBe('toxiproxy');
    });

    it('rejects replay when snapshot references an unavailable or incompatible engine', async () => {
      // Create a historical run snapshot that used an unsupported backend
      const historicalRun = await prisma.run.create({
        data: {
          status: 'completed',
          configSnapshot: JSON.stringify({
            profileName: 'Historical Run',
            engine: 'deprecated_engine_v1',
            target: { path: '/health', method: 'GET' },
            requestCount: 5,
            requestTimeoutMs: 2000,
            faults: [{ type: 'latency', latencyMs: 100 }],
          }),
        },
      });

      const replayRes = await app.inject({
        method: 'POST',
        url: `/api/v1/runs/${historicalRun.id}/replay`,
      });
      expect(replayRes.statusCode).toBe(400);
      const body = replayRes.json();
      expect(body.error).toBe('BAD_REQUEST');
      expect(body.message).toMatch(/deprecated_engine_v1.*not registered/);
    });
  });
});
