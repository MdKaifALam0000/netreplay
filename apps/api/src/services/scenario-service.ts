/**
 * NetReplay Scenario Service (Step 12)
 *
 * Implements discovery, parameter validation, capability checking, execution,
 * and profile cloning for predefined network failure scenarios.
 */

import { BUILT_IN_SCENARIOS } from './scenario-catalog.js';
import type {
  ScenarioDefinition,
  ScenarioResponse,
  ScenarioValidationResult,
  ScenarioOverrides,
  ListScenariosQuery,
} from '../schemas/scenario.js';
import type { ConfigSnapshot, RunResponse } from '../schemas/run.js';
import type { ProfileResponse } from '../schemas/profile.js';
import { engineRegistry } from '../engines/index.js';
import { runService } from './run-service.js';
import { profileService } from './profile-service.js';
import { NotFoundError, BadRequestError } from '../errors/api-error.js';

export class ScenarioService {
  /**
   * Lists available built-in scenarios, checking engine compatibility dynamically.
   */
  async listScenarios(query?: ListScenariosQuery): Promise<ScenarioResponse[]> {
    let scenarios = Object.values(BUILT_IN_SCENARIOS);

    if (query?.category) {
      scenarios = scenarios.filter((s) => s.category === query.category);
    }
    if (query?.tag) {
      const tagLower = query.tag.toLowerCase();
      scenarios = scenarios.filter((s) => s.tags.some((t) => t.toLowerCase().includes(tagLower)));
    }
    if (query?.engine) {
      scenarios = scenarios.filter((s) => s.engine === query.engine);
    }

    const evaluated = await Promise.all(scenarios.map((s) => this.evaluateScenarioAvailability(s)));
    return evaluated;
  }

  /**
   * Retrieves a single scenario by ID with engine readiness evaluation.
   */
  async getScenario(id: string): Promise<ScenarioResponse> {
    const scenario = BUILT_IN_SCENARIOS[id];
    if (!scenario) {
      throw new NotFoundError(`Scenario with ID '${id}' was not found`);
    }

    return this.evaluateScenarioAvailability(scenario);
  }

  /**
   * Evaluates engine health, capability support, and overall availability for a scenario.
   */
  private async evaluateScenarioAvailability(scenario: ScenarioDefinition): Promise<ScenarioResponse> {
    const engineId = scenario.engine || 'toxiproxy';

    if (!engineRegistry.has(engineId)) {
      return {
        ...scenario,
        isAvailable: false,
        engineStatus: 'unavailable',
        availabilityReason: `Required engine '${engineId}' is not registered on this system`,
      };
    }

    try {
      const engine = engineRegistry.get(engineId);
      const health = await engine.checkHealth();
      const capabilities = engine.listCapabilities();

      const missingCaps = scenario.requiredCapabilities.filter(
        (cap) => !capabilities.supportedFaultTypes.includes(cap as any)
      );

      if (!health.healthy) {
        return {
          ...scenario,
          isAvailable: false,
          engineStatus: 'degraded',
          availabilityReason: `Engine '${engineId}' is currently unhealthy: ${health.message || 'offline'}`,
        };
      }

      if (missingCaps.length > 0) {
        return {
          ...scenario,
          isAvailable: false,
          engineStatus: 'degraded',
          availabilityReason: `Engine '${engineId}' is missing required capabilities: ${missingCaps.join(', ')}`,
        };
      }

      return {
        ...scenario,
        isAvailable: true,
        engineStatus: 'healthy',
        availabilityReason: null,
      };
    } catch (err: any) {
      return {
        ...scenario,
        isAvailable: false,
        engineStatus: 'unavailable',
        availabilityReason: `Failed to inspect engine '${engineId}': ${err.message}`,
      };
    }
  }

  /**
   * Validates parameter overrides and compiles an immutable resolved ConfigSnapshot.
   */
  async validateOverrides(
    id: string,
    overrides?: ScenarioOverrides
  ): Promise<ScenarioValidationResult> {
    const scenario = BUILT_IN_SCENARIOS[id];
    if (!scenario) {
      throw new NotFoundError(`Scenario with ID '${id}' was not found`);
    }

    const errors: string[] = [];
    const missingCapabilities: string[] = [];
    const engineId = scenario.engine || 'toxiproxy';

    let engineHealthy = false;
    let capabilitiesSupported = false;
    let engineVersion = 'unknown';

    if (!engineRegistry.has(engineId)) {
      errors.push(`Engine '${engineId}' is not registered`);
    } else {
      const engine = engineRegistry.get(engineId);
      try {
        const health = await engine.checkHealth();
        engineHealthy = health.healthy;
        engineVersion = health.version;
        if (!engineHealthy) {
          errors.push(`Engine '${engineId}' is unhealthy: ${health.message}`);
        }

        const caps = engine.listCapabilities();
        for (const req of scenario.requiredCapabilities) {
          if (!caps.supportedFaultTypes.includes(req as any)) {
            missingCapabilities.push(req);
            errors.push(`Engine '${engineId}' does not support required capability '${req}'`);
          }
        }
        capabilitiesSupported = missingCapabilities.length === 0;
      } catch (err: any) {
        errors.push(`Failed to verify engine health: ${err.message}`);
      }
    }

    // Clone base faults and target
    const resolvedFaults: any[] = JSON.parse(JSON.stringify(scenario.faults));
    let resolvedTarget = JSON.parse(JSON.stringify(scenario.target));
    let resolvedRequestCount = scenario.requestCount;
    let resolvedTimeoutMs = scenario.requestTimeoutMs;

    if (overrides) {
      // Validate & apply target path override
      if (overrides.targetPath !== undefined) {
        if (!overrides.targetPath.startsWith('/') || overrides.targetPath.includes('://')) {
          errors.push("Target path override must be a relative path starting with '/' and cannot contain schemes");
        } else {
          resolvedTarget.path = overrides.targetPath;
        }
      }

      // Validate & apply requestCount
      if (overrides.requestCount !== undefined) {
        if (overrides.requestCount < 1 || overrides.requestCount > 100) {
          errors.push('Request count override must be between 1 and 100');
        } else {
          resolvedRequestCount = overrides.requestCount;
        }
      }

      // Validate & apply requestTimeoutMs
      if (overrides.requestTimeoutMs !== undefined) {
        if (overrides.requestTimeoutMs < 100 || overrides.requestTimeoutMs > 30000) {
          errors.push('Request timeout override must be between 100ms and 30,000ms');
        } else {
          resolvedTimeoutMs = overrides.requestTimeoutMs;
        }
      }

      // Validate & apply latencyMs
      if (overrides.latencyMs !== undefined) {
        const latencyFault = resolvedFaults.find((f) => f.type === 'latency');
        if (!latencyFault) {
          errors.push(`Scenario '${id}' does not have a latency fault to override with latencyMs`);
        } else if (overrides.latencyMs < 0 || overrides.latencyMs > 30000) {
          errors.push('Latency override must be between 0ms and 30,000ms');
        } else {
          latencyFault.latencyMs = overrides.latencyMs;
        }
      }

      // Validate & apply jitterMs
      if (overrides.jitterMs !== undefined) {
        const latencyFault = resolvedFaults.find((f) => f.type === 'latency');
        if (!latencyFault) {
          errors.push(`Scenario '${id}' does not have a latency fault to override with jitterMs`);
        } else if (overrides.jitterMs < 0 || overrides.jitterMs > 15000) {
          errors.push('Jitter override must be between 0ms and 15,000ms');
        } else {
          latencyFault.jitterMs = overrides.jitterMs;
        }
      }

      // Validate & apply rateKbps
      if (overrides.rateKbps !== undefined) {
        const bwFault = resolvedFaults.find((f) => f.type === 'bandwidth');
        if (!bwFault) {
          errors.push(`Scenario '${id}' does not have a bandwidth fault to override with rateKbps`);
        } else if (overrides.rateKbps < 1 || overrides.rateKbps > 1000000) {
          errors.push('Bandwidth rate override must be between 1 kbps and 1,000,000 kbps');
        } else {
          bwFault.rateKbps = overrides.rateKbps;
        }
      }
    }

    // Validate faults through engine if engine is available
    if (engineRegistry.has(engineId)) {
      const engine = engineRegistry.get(engineId);
      for (const fault of resolvedFaults) {
        const validation = engine.validateFault(fault);
        if (!validation.valid) {
          errors.push(...validation.errors);
        }
      }
    }

    const isValid = errors.length === 0 && engineHealthy && capabilitiesSupported;

    const resolvedConfig: ConfigSnapshot = {
      profileName: `${scenario.name} (Scenario: ${scenario.id})`,
      engine: engineId,
      target: resolvedTarget,
      faults: resolvedFaults,
      requestCount: resolvedRequestCount,
      requestTimeoutMs: resolvedTimeoutMs,
      tags: [...scenario.tags, 'scenario', scenario.id],
      engineVersion,
    };

    return {
      scenarioId: id,
      valid: isValid,
      engine: engineId,
      engineHealthy,
      capabilitiesSupported,
      missingCapabilities,
      errors,
      resolvedConfig: isValid ? resolvedConfig : undefined,
    };
  }

  /**
   * Executes a scenario through the real experiment runner with concurrency protection.
   */
  async executeScenario(
    id: string,
    overrides?: ScenarioOverrides
  ): Promise<RunResponse> {
    const validation = await this.validateOverrides(id, overrides);

    if (!validation.valid || !validation.resolvedConfig) {
      throw new BadRequestError(
        `Scenario validation failed: ${validation.errors.join('; ')}`
      );
    }

    return await runService.startWithSnapshot(validation.resolvedConfig, null);
  }

  /**
   * Clones a scenario and optional overrides into a user-owned Profile.
   */
  async saveAsProfile(
    id: string,
    overrides?: ScenarioOverrides,
    customName?: string,
    customDescription?: string
  ): Promise<ProfileResponse> {
    const validation = await this.validateOverrides(id, overrides);

    if (!validation.valid || !validation.resolvedConfig) {
      throw new BadRequestError(
        `Cannot save profile: scenario validation failed (${validation.errors.join('; ')})`
      );
    }

    const scenario = BUILT_IN_SCENARIOS[id]!;
    const name = customName?.trim() || `${scenario.name} (Custom)`;
    const description =
      customDescription?.trim() ||
      `Derived from failure scenario '${scenario.id}' (v${scenario.version}): ${scenario.description}`;

    return await profileService.create({
      name,
      description,
      engine: validation.resolvedConfig.engine,
      target: validation.resolvedConfig.target as any,
      faults: validation.resolvedConfig.faults,
      requestCount: validation.resolvedConfig.requestCount,
      requestTimeoutMs: validation.resolvedConfig.requestTimeoutMs,
      tags: [...scenario.tags, 'scenario-derived', scenario.id],
    });
  }
}

export const scenarioService = new ScenarioService();
