/**
 * NetReplay Toxiproxy Fault Engine Implementation (Step 9)
 *
 * Implements the FaultEngine interface for Shopify Toxiproxy, mapping normalized fault models
 * to Toxiproxy toxics, supporting granular state capture/restoration, and proxy lifecycle checks.
 */

import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
// @ts-expect-error - JavaScript package without ambient types
import { ToxiproxyAdapter } from '../../../../packages/toxiproxy/src/index.js';
import {
  FaultEngine,
  EngineMetadata,
  EngineCapabilities,
  EngineHealthResult,
  NormalizedFault,
  ValidationResult,
  ApplyFaultResult,
  EngineState,
  ENGINE_INTERFACE_VERSION,
  UnsupportedFaultError,
  FaultValidationError,
  StateCaptureError,
  StateRestoreError,
  EngineCleanupError,
} from './types.js';

export interface ToxiproxyEngineOptions {
  controlUrl?: string;
  proxyName?: string;
  trafficUrl?: string;
  adapter?: any;
}

export class ToxiproxyFaultEngine implements FaultEngine {
  protected adapter: any;
  private readonly owned = new Set<string>();
  public readonly controlUrl: string;
  public readonly proxyName: string;
  public readonly trafficUrl: string;
  private cachedVersion = '2.12.0';

  constructor(options?: ToxiproxyEngineOptions) {
    this.controlUrl = options?.controlUrl || config.toxiproxyControlUrl;
    this.proxyName = options?.proxyName || config.toxiproxyProxyName;
    this.trafficUrl = options?.trafficUrl || config.testTargetProxyUrl;

    if (options?.adapter) {
      this.adapter = options.adapter;
    } else {
      this.adapter = new ToxiproxyAdapter({
        baseUrl: this.controlUrl,
        userAgent: 'NetReplay-Engine-Toxiproxy/1.0',
      });
    }
  }

  public getMetadata(): EngineMetadata {
    return {
      id: 'toxiproxy',
      name: 'Shopify Toxiproxy',
      version: this.cachedVersion,
      type: 'proxy',
      description: 'L4/L7 TCP reverse proxy fault injection engine with fine-grained toxic manipulation.',
      interfaceVersion: ENGINE_INTERFACE_VERSION,
    };
  }

  public async checkHealth(): Promise<EngineHealthResult> {
    try {
      const health = await this.adapter.checkHealth();
      if (health.version) {
        this.cachedVersion = String(health.version);
      }
      return {
        engineId: 'toxiproxy',
        healthy: Boolean(health?.healthy),
        version: String(health?.version || this.cachedVersion),
        message: health?.healthy ? 'Toxiproxy control API is responding' : 'Toxiproxy reported unhealthy',
        details: {
          controlUrl: this.controlUrl,
          proxyName: this.proxyName,
          trafficUrl: this.trafficUrl,
        },
        timestamp: new Date().toISOString(),
      };
    } catch (err: any) {
      return {
        engineId: 'toxiproxy',
        healthy: false,
        version: this.cachedVersion,
        message: `Failed to connect to Toxiproxy at ${this.controlUrl}: ${err.message}`,
        details: {
          controlUrl: this.controlUrl,
          proxyName: this.proxyName,
          error: err.message,
        },
        timestamp: new Date().toISOString(),
      };
    }
  }

  public listCapabilities(): EngineCapabilities {
    return {
      supportedFaultTypes: ['latency', 'timeout', 'bandwidth', 'reset'],
      supportedStreams: ['upstream', 'downstream'],
      parameterLimits: {
        minLatencyMs: 0,
        maxLatencyMs: 60000,
        minJitterMs: 0,
        maxJitterMs: 30000,
        minTimeoutMs: 0,
        maxTimeoutMs: 60000,
        minBandwidthKbps: 1,
        maxBandwidthKbps: 1000000,
      },
      supportsStateCapture: true,
      supportsStateRestore: true,
      supportsTrafficShaping: true,
      requiresPrivilegedAccess: false,
      executionBoundary: 'user_space_proxy',
    };
  }

  public validateFault(fault: NormalizedFault): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    const capabilities = this.listCapabilities();

    const normalizedType = fault.type === 'reset_peer' ? 'reset' : fault.type;
    if (!capabilities.supportedFaultTypes.includes(normalizedType as any)) {
      errors.push(`Fault type '${fault.type}' is not supported by Toxiproxy engine (supported: ${capabilities.supportedFaultTypes.join(', ')})`);
      return { valid: false, errors, warnings };
    }

    if (fault.stream && !capabilities.supportedStreams.includes(fault.stream)) {
      errors.push(`Stream direction '${fault.stream}' is not supported by Toxiproxy (supported: ${capabilities.supportedStreams.join(', ')})`);
    }

    if (fault.toxicity !== undefined && (fault.toxicity < 0 || fault.toxicity > 1)) {
      errors.push(`Toxicity must be a probability between 0.0 and 1.0 (got ${fault.toxicity})`);
    }

    if (fault.type === 'latency') {
      const limits = capabilities.parameterLimits;
      if (typeof fault.latencyMs !== 'number' || fault.latencyMs < (limits.minLatencyMs ?? 0) || fault.latencyMs > (limits.maxLatencyMs ?? 60000)) {
        errors.push(`latencyMs must be an integer between ${limits.minLatencyMs} and ${limits.maxLatencyMs} ms`);
      }
      if (fault.jitterMs !== undefined) {
        if (typeof fault.jitterMs !== 'number' || fault.jitterMs < 0 || fault.jitterMs > (limits.maxJitterMs ?? 30000)) {
          errors.push(`jitterMs must be an integer between 0 and ${limits.maxJitterMs} ms`);
        }
      }
    } else if (fault.type === 'timeout') {
      const limits = capabilities.parameterLimits;
      if (typeof fault.timeoutMs !== 'number' || fault.timeoutMs < 0 || fault.timeoutMs > (limits.maxTimeoutMs ?? 60000)) {
        errors.push(`timeoutMs must be an integer between 0 and ${limits.maxTimeoutMs} ms`);
      }
    } else if (fault.type === 'bandwidth') {
      const limits = capabilities.parameterLimits;
      if (typeof fault.rateKbps !== 'number' || fault.rateKbps < 1 || fault.rateKbps > (limits.maxBandwidthKbps ?? 1000000)) {
        errors.push(`rateKbps must be an integer between 1 and ${limits.maxBandwidthKbps} kbps`);
      }
    } else if (fault.type === 'packet_loss') {
      errors.push('Toxiproxy engine does not support raw packet_loss. Use bandwidth throttle or latency instead.');
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
    };
  }

  public async captureState(): Promise<EngineState> {
    try {
      await this.ensureProxyReady();
      const proxy = await this.adapter.getProxy(this.proxyName);
      const toxics: any[] = proxy?.toxics || [];

      return {
        engineId: 'toxiproxy',
        capturedAt: new Date().toISOString(),
        activeFaults: toxics.map((t) => ({
          name: t.name,
          type: t.type,
          parameters: {
            stream: t.stream,
            toxicity: t.toxicity,
            attributes: t.attributes,
          },
        })),
        customData: {
          proxyName: this.proxyName,
          listen: proxy?.listen,
          upstream: proxy?.upstream,
          enabled: proxy?.enabled,
        },
      };
    } catch (err: any) {
      throw new StateCaptureError('toxiproxy', err.message);
    }
  }

  protected allocateName(): string {
    return 'nr-' + randomUUID();
  }

  public async applyFault(fault: NormalizedFault): Promise<ApplyFaultResult> {
    const validation = this.validateFault(fault);
    if (!validation.valid) {
      throw new FaultValidationError('toxiproxy', validation.errors);
    }

    try {
      await this.ensureProxyReady();
      const name = this.allocateName();
      // Register before dispatch so an ambiguous network failure can still be cleaned.
      this.owned.add(name);
      const applied = await this.adapter.applyFault(this.proxyName, { ...fault, name });

      return {
        faultId: applied.name || `${fault.type}_${fault.stream || 'downstream'}`,
        name: applied.name || `${fault.type}_${fault.stream || 'downstream'}`,
        type: fault.type,
        stream: (fault.stream as any) || 'downstream',
        appliedAt: new Date().toISOString(),
        parameters: { ...fault },
      };
    } catch (err: any) {
      throw new UnsupportedFaultError('toxiproxy', fault.type, err.message);
    }
  }

  public async removeFault(faultName: string): Promise<boolean> {
    try {
      if (!this.owned.has(faultName)) return false;
      const removed = await this.adapter.removeFault(this.proxyName, faultName);
      this.owned.delete(faultName);
      return removed;
    } catch (err: any) {
      if (err.statusCode === 404) return false;
      throw new EngineCleanupError('toxiproxy', `Failed to remove fault '${faultName}': ${err.message}`);
    }
  }

  public async restoreState(_state: EngineState): Promise<void> {
    try {
      // Foreign faults were never removed. Do not recreate or overwrite them.
      await this.clearAllFaults();
    } catch (err: any) {
      throw new StateRestoreError('toxiproxy', err.message);
    }
  }

  public async clearAllFaults(): Promise<number> {
    try {
      const names = new Set(this.owned);
      if (!names.size) return 0;
      const count = await this.adapter.clearFaults(this.proxyName, names);
      const proxy = await this.adapter.getProxy(this.proxyName);
      if (proxy?.toxics?.some((t: any) => names.has(t.name))) {
        throw new Error('Owned faults remain after cleanup');
      }
      for (const name of names) this.owned.delete(name);
      return count;
    } catch (err: any) {
      throw new EngineCleanupError('toxiproxy', `Failed to clear faults: ${err.message}`);
    }
  }

  public async recoverStaleFaults(): Promise<number> {
    if (!await this.adapter.getProxy(this.proxyName)) return 0;
    const count = await this.adapter.clearFaults(this.proxyName);
    const remaining = await this.adapter.getProxy(this.proxyName);
    if (remaining?.toxics?.some((t: any) => ToxiproxyAdapter.isManagedFault(t.name))) {
      throw new Error('Stale faults remain after recovery');
    }
    this.owned.clear();
    return count;
  }

  public async ensureProxyReady(): Promise<any> {
    return await this.adapter.ensureProxy({
      name: this.proxyName,
      listen: '0.0.0.0:8666',
      upstream: 'test-target:3000',
      enabled: true,
    });
  }

  public async close(): Promise<void> {
    // Adapter uses standard fetch; no persistent sockets to close
  }
}
