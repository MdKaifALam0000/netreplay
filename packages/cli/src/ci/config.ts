import * as fs from 'node:fs';
import * as path from 'node:path';
import type { NetReplayCiConfig, CiScenarioSpec } from './types.js';

export interface ConfigValidationResult {
  valid: boolean;
  errors: string[];
  config?: NetReplayCiConfig;
}

export const KNOWN_SCENARIOS = [
  'clean_baseline',
  'added_latency',
  'latency_near_deadline',
  'bounded_jitter',
  'bandwidth_limit',
  'connection_reset',
  'compound_latency_bandwidth',
  'reproducible_minimization',
] as const;

export function validateCiConfig(raw: any): ConfigValidationResult {
  const errors: string[] = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Configuration root must be a valid JSON object.'] };
  }

  // 1. Version Check
  if (!raw.version || typeof raw.version !== 'string') {
    errors.push("Missing or invalid 'version' field (expected string, e.g. '1.0').");
  }

  // 2. Target Security & Anti-SSRF Validation
  if (raw.target) {
    if (typeof raw.target !== 'object' || Array.isArray(raw.target)) {
      errors.push("'target' must be an object.");
    } else {
      if (raw.target.path !== undefined) {
        if (typeof raw.target.path !== 'string') {
          errors.push("'target.path' must be a string.");
        } else {
          const p = raw.target.path.trim();
          if (!p.startsWith('/')) {
            errors.push(`'target.path' must be a relative path starting with '/' (received: '${p}').`);
          }
          if (p.includes('://') || p.includes('169.254.169.254')) {
            errors.push(`'target.path' contains forbidden remote URI schemes or metadata addresses (anti-SSRF security violation).`);
          }
        }
      }

      if (raw.target.url !== undefined && typeof raw.target.url !== 'string') {
        errors.push("'target.url' must be a string.");
      }

      if (raw.target.allowedPaths !== undefined) {
        if (!Array.isArray(raw.target.allowedPaths) || !raw.target.allowedPaths.every((s: any) => typeof s === 'string')) {
          errors.push("'target.allowedPaths' must be an array of strings.");
        }
      }
    }
  }

  // 3. Execution Bounds Validation
  if (raw.execution) {
    if (typeof raw.execution !== 'object' || Array.isArray(raw.execution)) {
      errors.push("'execution' must be an object.");
    } else {
      if (raw.execution.maxTotalRuntimeSeconds !== undefined) {
        const val = raw.execution.maxTotalRuntimeSeconds;
        if (typeof val !== 'number' || !Number.isInteger(val) || val < 1 || val > 3600) {
          errors.push("'execution.maxTotalRuntimeSeconds' must be an integer between 1 and 3600.");
        }
      }
      if (raw.execution.defaultTimeoutMs !== undefined) {
        const val = raw.execution.defaultTimeoutMs;
        if (typeof val !== 'number' || !Number.isInteger(val) || val < 100 || val > 60000) {
          errors.push("'execution.defaultTimeoutMs' must be an integer between 100 and 60000 ms.");
        }
      }
      if (raw.execution.retryCount !== undefined) {
        const val = raw.execution.retryCount;
        if (typeof val !== 'number' || !Number.isInteger(val) || val < 0 || val > 3) {
          errors.push("'execution.retryCount' must be an integer between 0 and 3.");
        }
      }
    }
  }

  // 4. Baseline Validation
  if (raw.baseline) {
    if (typeof raw.baseline !== 'object' || Array.isArray(raw.baseline)) {
      errors.push("'baseline' must be an object.");
    } else {
      if (raw.baseline.policy !== undefined) {
        const allowedPolicies = ['record_only', 'fail_if_missing', 'require_baseline'];
        if (!allowedPolicies.includes(raw.baseline.policy)) {
          errors.push(`'baseline.policy' must be one of: ${allowedPolicies.join(', ')}.`);
        }
      }
      if (raw.baseline.latencyRegressionThresholdMs !== undefined) {
        const val = raw.baseline.latencyRegressionThresholdMs;
        if (typeof val !== 'number' || val < 0) {
          errors.push("'baseline.latencyRegressionThresholdMs' must be a non-negative number.");
        }
      }
      if (raw.baseline.latencyRegressionThresholdPercent !== undefined) {
        const val = raw.baseline.latencyRegressionThresholdPercent;
        if (typeof val !== 'number' || val < 0) {
          errors.push("'baseline.latencyRegressionThresholdPercent' must be a non-negative number.");
        }
      }
      if (raw.baseline.errorRateRegressionThreshold !== undefined) {
        const val = raw.baseline.errorRateRegressionThreshold;
        if (typeof val !== 'number' || val < 0 || val > 1) {
          errors.push("'baseline.errorRateRegressionThreshold' must be a number between 0.0 and 1.0.");
        }
      }
    }
  }

  // 5. Scenarios Validation
  if (!raw.scenarios || !Array.isArray(raw.scenarios) || raw.scenarios.length === 0) {
    errors.push("'scenarios' must be a non-empty array of scenario definitions.");
  } else {
    raw.scenarios.forEach((s: any, idx: number) => {
      const prefix = `scenarios[${idx}]`;
      if (!s || typeof s !== 'object' || Array.isArray(s)) {
        errors.push(`${prefix} must be an object.`);
        return;
      }

      if (!s.scenarioId || typeof s.scenarioId !== 'string') {
        errors.push(`${prefix} missing required 'scenarioId' string.`);
      } else {
        const idRegex = /^[a-z0-9_-]+$/i;
        if (!idRegex.test(s.scenarioId)) {
          errors.push(`${prefix}.scenarioId contains invalid characters (must match alphanumeric, _, -).`);
        }
      }

      if (s.trials !== undefined) {
        if (typeof s.trials !== 'number' || !Number.isInteger(s.trials) || s.trials < 1 || s.trials > 200) {
          errors.push(`${prefix}.trials must be an integer between 1 and 200.`);
        }
      }

      if (s.timeoutMs !== undefined) {
        if (typeof s.timeoutMs !== 'number' || s.timeoutMs < 100 || s.timeoutMs > 60000) {
          errors.push(`${prefix}.timeoutMs must be an integer between 100 and 60000.`);
        }
      }

      if (s.expectedOutcome !== undefined) {
        const allowedOutcomes = ['success', 'failure_reproduced', 'any'];
        if (!allowedOutcomes.includes(s.expectedOutcome)) {
          errors.push(`${prefix}.expectedOutcome must be one of: ${allowedOutcomes.join(', ')}.`);
        }
      }

      if (s.policy) {
        if (typeof s.policy !== 'object' || Array.isArray(s.policy)) {
          errors.push(`${prefix}.policy must be an object.`);
        } else {
          if (s.policy.maxErrorRate !== undefined && (typeof s.policy.maxErrorRate !== 'number' || s.policy.maxErrorRate < 0 || s.policy.maxErrorRate > 1)) {
            errors.push(`${prefix}.policy.maxErrorRate must be between 0.0 and 1.0.`);
          }
          if (s.policy.minErrorRate !== undefined && (typeof s.policy.minErrorRate !== 'number' || s.policy.minErrorRate < 0 || s.policy.minErrorRate > 1)) {
            errors.push(`${prefix}.policy.minErrorRate must be between 0.0 and 1.0.`);
          }
          if (s.policy.maxMedianLatencyMs !== undefined && (typeof s.policy.maxMedianLatencyMs !== 'number' || s.policy.maxMedianLatencyMs < 0)) {
            errors.push(`${prefix}.policy.maxMedianLatencyMs must be a non-negative number.`);
          }
          if (s.policy.latencyIncreaseLimitMs !== undefined && (typeof s.policy.latencyIncreaseLimitMs !== 'number' || s.policy.latencyIncreaseLimitMs < 0)) {
            errors.push(`${prefix}.policy.latencyIncreaseLimitMs must be a non-negative number.`);
          }
          if (s.policy.maxTimeoutRate !== undefined && (typeof s.policy.maxTimeoutRate !== 'number' || s.policy.maxTimeoutRate < 0 || s.policy.maxTimeoutRate > 1)) {
            errors.push(`${prefix}.policy.maxTimeoutRate must be between 0.0 and 1.0.`);
          }
          if (s.policy.minReproductionRate !== undefined && (typeof s.policy.minReproductionRate !== 'number' || s.policy.minReproductionRate < 0 || s.policy.minReproductionRate > 1)) {
            errors.push(`${prefix}.policy.minReproductionRate must be between 0.0 and 1.0.`);
          }
        }
      }
    });
  }

  // 6. Reporting Validation
  if (raw.reporting) {
    if (typeof raw.reporting !== 'object' || Array.isArray(raw.reporting)) {
      errors.push("'reporting' must be an object.");
    } else {
      if (raw.reporting.markdownPath !== undefined && typeof raw.reporting.markdownPath !== 'string') {
        errors.push("'reporting.markdownPath' must be a string file path.");
      }
      if (raw.reporting.jsonPath !== undefined && typeof raw.reporting.jsonPath !== 'string') {
        errors.push("'reporting.jsonPath' must be a string file path.");
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  // Normalize defaults
  const normalized: NetReplayCiConfig = {
    version: String(raw.version),
    name: raw.name || 'NetReplay CI Suite',
    target: {
      url: raw.target?.url,
      path: raw.target?.path || '/api/demo',
      allowedPaths: raw.target?.allowedPaths,
    },
    execution: {
      maxTotalRuntimeSeconds: raw.execution?.maxTotalRuntimeSeconds ?? 300,
      defaultTimeoutMs: raw.execution?.defaultTimeoutMs ?? 15000,
      stopOnFirstFailure: Boolean(raw.execution?.stopOnFirstFailure),
      retryCount: raw.execution?.retryCount ?? 0,
    },
    baseline: {
      runId: raw.baseline?.runId,
      scenarioId: raw.baseline?.scenarioId || 'clean_baseline',
      policy: raw.baseline?.policy || 'record_only',
      latencyRegressionThresholdMs: raw.baseline?.latencyRegressionThresholdMs ?? 50,
      latencyRegressionThresholdPercent: raw.baseline?.latencyRegressionThresholdPercent ?? 20,
      errorRateRegressionThreshold: raw.baseline?.errorRateRegressionThreshold ?? 0.05,
    },
    scenarios: raw.scenarios.map((s: any): CiScenarioSpec => ({
      scenarioId: s.scenarioId,
      name: s.name || s.scenarioId,
      blocking: s.blocking !== false,
      trials: s.trials,
      timeoutMs: s.timeoutMs,
      expectedOutcome: s.expectedOutcome || (s.scenarioId === 'connection_reset' ? 'failure_reproduced' : 'success'),
      overrides: s.overrides,
      requiredCapabilities: s.requiredCapabilities,
      policy: {
        requireCleanEnvironment: s.policy?.requireCleanEnvironment !== false,
        ...s.policy,
      },
    })),
    reporting: {
      markdownPath: raw.reporting?.markdownPath || 'reports/netreplay-ci-report.md',
      jsonPath: raw.reporting?.jsonPath || 'reports/netreplay-ci-report.json',
      summaryTable: raw.reporting?.summaryTable !== false,
    },
  };

  return { valid: true, errors: [], config: normalized };
}

export function loadCiConfigFile(filePath: string): NetReplayCiConfig {
  const resolvedPath = path.resolve(process.cwd(), filePath);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`Configuration file not found: '${resolvedPath}'`);
  }

  let content: string;
  try {
    content = fs.readFileSync(resolvedPath, 'utf8');
  } catch (err: any) {
    throw new Error(`Failed to read configuration file: ${err.message}`);
  }

  let parsed: any;
  try {
    parsed = JSON.parse(content);
  } catch (err: any) {
    throw new Error(`Configuration file is not valid JSON: ${err.message}`);
  }

  const result = validateCiConfig(parsed);
  if (!result.valid || !result.config) {
    throw new Error(`Configuration validation failed:\n - ${result.errors.join('\n - ')}`);
  }

  return result.config;
}

export function generateDefaultCiConfig(): NetReplayCiConfig {
  return {
    version: '1.0',
    name: 'Standard Application Failure Regression Suite',
    target: {
      path: '/api/demo',
      allowedPaths: ['/api/demo', '/ok', '/status/.*', '/slow', '/health'],
    },
    execution: {
      maxTotalRuntimeSeconds: 300,
      defaultTimeoutMs: 15000,
      stopOnFirstFailure: false,
      retryCount: 0,
    },
    baseline: {
      scenarioId: 'clean_baseline',
      policy: 'record_only',
      latencyRegressionThresholdMs: 50,
      latencyRegressionThresholdPercent: 20,
      errorRateRegressionThreshold: 0.05,
    },
    scenarios: [
      {
        scenarioId: 'clean_baseline',
        name: 'Clean Proxy Baseline (Sanity Check)',
        blocking: true,
        trials: 10,
        expectedOutcome: 'success',
        policy: {
          maxErrorRate: 0.0,
          maxMedianLatencyMs: 50,
        },
      },
      {
        scenarioId: 'added_latency',
        name: 'Downstream Added Latency Resilience (+150ms)',
        blocking: true,
        trials: 10,
        overrides: { latencyMs: 150 },
        expectedOutcome: 'success',
        policy: {
          maxErrorRate: 0.0,
          latencyIncreaseLimitMs: 250,
        },
      },
      {
        scenarioId: 'connection_reset',
        name: 'TCP Connection Reset Reproduction',
        blocking: true,
        trials: 8,
        expectedOutcome: 'failure_reproduced',
        policy: {
          minErrorRate: 0.8,
        },
      },
    ],
    reporting: {
      markdownPath: 'reports/netreplay-ci-report.md',
      jsonPath: 'reports/netreplay-ci-report.json',
      summaryTable: true,
    },
  };
}
