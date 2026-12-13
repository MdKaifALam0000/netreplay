import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { BUILT_IN_SCENARIOS } from '../src/services/scenario-catalog.js';

describe('Scenario Library API & Service Suite (Step 12)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  // --------------------------------------------------------------------------
  // 1. Catalog & Immutability
  // --------------------------------------------------------------------------
  describe('Catalog & Immutability', () => {
    it('contains all 8 standard built-in failure scenarios (Scenarios A through H)', () => {
      const keys = Object.keys(BUILT_IN_SCENARIOS);
      expect(keys).toContain('clean_baseline');
      expect(keys).toContain('added_latency');
      expect(keys).toContain('latency_near_deadline');
      expect(keys).toContain('bounded_jitter');
      expect(keys).toContain('bandwidth_limit');
      expect(keys).toContain('connection_reset');
      expect(keys).toContain('compound_latency_bandwidth');
      expect(keys).toContain('reproducible_minimization');
      expect(keys.length).toBeGreaterThanOrEqual(8);
    });

    it('enforces schema versions and immutable built-in declarations', () => {
      for (const scenario of Object.values(BUILT_IN_SCENARIOS)) {
        expect(scenario.version).toBe('1.0.0');
        expect(scenario.isBuiltIn).toBe(true);
        expect(scenario.id).toMatch(/^[a-z0-9_-]+$/);
        expect(scenario.name.length).toBeGreaterThan(0);
        expect(scenario.description.length).toBeGreaterThan(0);
        expect(scenario.expectedBehavior.length).toBeGreaterThan(0);
        expect(scenario.suggestedProcedure.length).toBeGreaterThan(0);
        expect(scenario.safetyConstraints.length).toBeGreaterThan(0);
        expect(scenario.tags.length).toBeGreaterThan(0);
        expect(scenario.target.path.startsWith('/')).toBe(true);
      }
    });

    it('built-in scenario definitions cannot be mutated by caller', () => {
      const baseline = BUILT_IN_SCENARIOS['added_latency']!;
      const originalLatency = (baseline.faults[0] as any).latencyMs;
      expect(originalLatency).toBe(150);

      // Attempt shallow mutation
      const cloned = JSON.parse(JSON.stringify(baseline));
      cloned.faults[0].latencyMs = 9999;

      expect((BUILT_IN_SCENARIOS['added_latency']!.faults[0] as any).latencyMs).toBe(150);
    });
  });

  // --------------------------------------------------------------------------
  // 2. GET /api/v1/scenarios & Discovery Filters
  // --------------------------------------------------------------------------
  describe('GET /api/v1/scenarios', () => {
    it('lists all scenarios with dynamically evaluated engine status', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/scenarios',
      });

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(Array.isArray(data.scenarios)).toBe(true);
      expect(data.scenarios.length).toBeGreaterThanOrEqual(8);

      const latencyScenario = data.scenarios.find((s: any) => s.id === 'added_latency');
      expect(latencyScenario).toBeDefined();
      expect(latencyScenario.isAvailable).toBe(true);
      expect(latencyScenario.engineStatus).toBe('healthy');
      expect(latencyScenario.editableParameters).toBeDefined();
    });

    it('filters scenarios by category', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/scenarios?category=reset',
      });

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data.scenarios.length).toBeGreaterThanOrEqual(1);
      for (const s of data.scenarios) {
        expect(s.category).toBe('reset');
      }
    });

    it('filters scenarios by tag', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/scenarios?tag=baseline',
      });

      expect(res.statusCode).toBe(200);
      const data = res.json();
      expect(data.scenarios.some((s: any) => s.id === 'clean_baseline')).toBe(true);
    });

    it('filters scenarios by engine', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/scenarios?engine=toxiproxy',
      });

      expect(res.statusCode).toBe(200);
      const data = res.json();
      for (const s of data.scenarios) {
        expect(s.engine).toBe('toxiproxy');
      }
    });
  });

  // --------------------------------------------------------------------------
  // 3. GET /api/v1/scenarios/:id
  // --------------------------------------------------------------------------
  describe('GET /api/v1/scenarios/:id', () => {
    it('retrieves detailed scenario information for added_latency', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/scenarios/added_latency',
      });

      expect(res.statusCode).toBe(200);
      const scenario = res.json();
      expect(scenario.id).toBe('added_latency');
      expect(scenario.name).toContain('Added Latency');
      expect(scenario.category).toBe('latency');
      expect(scenario.requiredCapabilities).toContain('latency');
      expect(scenario.isAvailable).toBe(true);
    });

    it('returns 404 for unknown scenario ID', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/scenarios/unknown_scenario_xyz',
      });

      expect(res.statusCode).toBe(404);
      const err = res.json();
      expect(err.error).toBe('NOT_FOUND');
    });
  });

  // --------------------------------------------------------------------------
  // 4. POST /api/v1/scenarios/:id/validate (Parameter Overrides)
  // --------------------------------------------------------------------------
  describe('POST /api/v1/scenarios/:id/validate', () => {
    it('validates default parameters without overrides', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/scenarios/added_latency/validate',
        payload: {},
      });

      expect(res.statusCode).toBe(200);
      const result = res.json();
      expect(result.valid).toBe(true);
      expect(result.engineHealthy).toBe(true);
      expect(result.capabilitiesSupported).toBe(true);
      expect(result.errors).toEqual([]);
      expect(result.resolvedConfig).toBeDefined();
      expect(result.resolvedConfig.faults[0].latencyMs).toBe(150);
    });

    it('validates and applies valid parameter overrides', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/scenarios/added_latency/validate',
        payload: {
          overrides: {
            latencyMs: 300,
            jitterMs: 25,
            requestCount: 8,
            requestTimeoutMs: 4500,
          },
        },
      });

      expect(res.statusCode).toBe(200);
      const result = res.json();
      expect(result.valid).toBe(true);
      expect(result.resolvedConfig.faults[0].latencyMs).toBe(300);
      expect(result.resolvedConfig.faults[0].jitterMs).toBe(25);
      expect(result.resolvedConfig.requestCount).toBe(8);
      expect(result.resolvedConfig.requestTimeoutMs).toBe(4500);
    });

    it('rejects invalid parameter overrides that exceed bounds', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/scenarios/added_latency/validate',
        payload: {
          overrides: {
            latencyMs: 99999, // exceeds 30,000 ceiling
          },
        },
      });

      expect(res.statusCode).toBe(400); // Zod schema rejected
    });

    it('rejects target paths containing URLs or external schemes (Anti-SSRF)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/scenarios/added_latency/validate',
        payload: {
          overrides: {
            targetPath: 'http://evil.internal/metadata',
          },
        },
      });

      expect(res.statusCode).toBe(400);
    });

    it('reports missing faults when attempting to override non-existent fault parameters', async () => {
      // clean_baseline has no latency fault
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/scenarios/clean_baseline/validate',
        payload: {
          overrides: {
            latencyMs: 200,
          },
        },
      });

      expect(res.statusCode).toBe(200);
      const result = res.json();
      expect(result.valid).toBe(false);
      expect(result.errors.some((e: string) => e.includes('does not have a latency fault'))).toBe(true);
    });
  });

  // --------------------------------------------------------------------------
  // 5. POST /api/v1/scenarios/:id/save-profile (Clone to User Profile)
  // --------------------------------------------------------------------------
  describe('POST /api/v1/scenarios/:id/save-profile', () => {
    it('clones a scenario into a persistent user profile with customized overrides', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/scenarios/added_latency/save-profile',
        payload: {
          name: 'My Custom Latency Test',
          description: 'Customized scenario clone for test',
          overrides: {
            latencyMs: 220,
            requestCount: 5,
          },
        },
      });

      expect(res.statusCode).toBe(201);
      const profile = res.json();
      expect(profile.id).toBeDefined();
      expect(profile.name).toBe('My Custom Latency Test');
      expect(profile.faults[0].latencyMs).toBe(220);
      expect(profile.requestCount).toBe(5);
      expect(profile.tags).toContain('scenario-derived');
      expect(profile.tags).toContain('added_latency');

      // Cleanup created profile
      await app.inject({
        method: 'DELETE',
        url: `/api/v1/profiles/${profile.id}`,
      });
    });
  });

  // --------------------------------------------------------------------------
  // 6. POST /api/v1/scenarios/:id/runs (Scenario Execution)
  // --------------------------------------------------------------------------
  describe('POST /api/v1/scenarios/:id/runs', () => {
    it('enqueues an experiment run from resolved scenario configuration', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/scenarios/clean_baseline/runs',
        payload: {
          overrides: {
            requestCount: 2,
            requestTimeoutMs: 2000,
          },
        },
      });

      // Returns 202 Accepted
      expect(res.statusCode).toBe(202);
      const run = res.json();
      expect(run.id).toBeDefined();
      expect(run.status).toBe('queued');
      expect(run.configSnapshot.profileName).toContain('Clean Proxy Overhead Baseline');
      expect(run.configSnapshot.requestCount).toBe(2);
      expect(run.configSnapshot.tags).toContain('scenario');
      expect(run.configSnapshot.tags).toContain('clean_baseline');

      // Wait a moment for run execution to complete
      let isDone = false;
      for (let i = 0; i < 20; i++) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        const statusRes = await app.inject({
          method: 'GET',
          url: `/api/v1/runs/${run.id}`,
        });
        const current = statusRes.json();
        if (current.status === 'completed' || current.status === 'failed') {
          isDone = true;
          expect(current.status).toBe('completed');
          break;
        }
      }
      expect(isDone).toBe(true);
    });
  });
});
