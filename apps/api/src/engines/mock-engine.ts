/**
 * NetReplay Mock Fault Engine (Step 9)
 *
 * In-memory test engine implementing FaultEngine for deterministic unit testing
 * of runner lifecycle, state transitions, state capture/restoration, and cleanup error handling.
 */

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
  EngineCleanupError,
} from './types.js';

export interface MockEngineOptions {
  id?: string;
  name?: string;
  healthy?: boolean;
  failOnApply?: boolean;
  failOnRestore?: boolean;
  failOnClear?: boolean;
  supportedFaultTypes?: Array<'latency' | 'timeout' | 'bandwidth' | 'reset' | 'packet_loss'>;
}

export class MockFaultEngine implements FaultEngine {
  public id: string;
  public name: string;
  public healthy: boolean;
  public failOnApply: boolean;
  public failOnRestore: boolean;
  public failOnClear: boolean;
  public supportedFaultTypes: Array<'latency' | 'timeout' | 'bandwidth' | 'reset' | 'packet_loss'>;

  public appliedFaults: Map<string, NormalizedFault> = new Map();
  public stateSnapshots: EngineState[] = [];
  public callHistory: string[] = [];

  constructor(options?: MockEngineOptions) {
    this.id = options?.id !== undefined ? options.id : 'mock_engine';
    this.name = options?.name || 'Mock In-Memory Engine';
    this.healthy = options?.healthy ?? true;
    this.failOnApply = options?.failOnApply ?? false;
    this.failOnRestore = options?.failOnRestore ?? false;
    this.failOnClear = options?.failOnClear ?? false;
    this.supportedFaultTypes = options?.supportedFaultTypes || ['latency', 'timeout', 'bandwidth', 'reset'];
  }

  public getMetadata(): EngineMetadata {
    return {
      id: this.id,
      name: this.name,
      version: '1.0.0-mock',
      type: 'mock',
      description: 'In-memory test double for deterministic testing of engine interfaces.',
      interfaceVersion: ENGINE_INTERFACE_VERSION,
    };
  }

  public async checkHealth(): Promise<EngineHealthResult> {
    this.callHistory.push('checkHealth');
    return {
      engineId: this.id,
      healthy: this.healthy,
      version: '1.0.0-mock',
      message: this.healthy ? 'Mock engine is healthy' : 'Simulated mock engine failure',
      timestamp: new Date().toISOString(),
    };
  }

  public listCapabilities(): EngineCapabilities {
    this.callHistory.push('listCapabilities');
    return {
      supportedFaultTypes: this.supportedFaultTypes,
      supportedStreams: ['upstream', 'downstream', 'both'],
      parameterLimits: {
        minLatencyMs: 0,
        maxLatencyMs: 60000,
        minJitterMs: 0,
        maxJitterMs: 30000,
        minTimeoutMs: 0,
        maxTimeoutMs: 60000,
        minBandwidthKbps: 1,
        maxBandwidthKbps: 1000000,
        maxPacketLossPercentage: 100,
      },
      supportsStateCapture: true,
      supportsStateRestore: true,
      supportsTrafficShaping: true,
      requiresPrivilegedAccess: false,
      executionBoundary: 'user_space_proxy',
    };
  }

  public validateFault(fault: NormalizedFault): ValidationResult {
    this.callHistory.push(`validateFault:${fault.type}`);
    if (!this.supportedFaultTypes.includes(fault.type as any)) {
      return {
        valid: false,
        errors: [`Fault type '${fault.type}' is not supported by ${this.name}`],
      };
    }

    return { valid: true, errors: [] };
  }

  public async captureState(): Promise<EngineState> {
    this.callHistory.push('captureState');
    const state: EngineState = {
      engineId: this.id,
      capturedAt: new Date().toISOString(),
      activeFaults: Array.from(this.appliedFaults.entries()).map(([name, f]) => ({
        name,
        type: f.type,
        parameters: { ...f },
      })),
    };
    this.stateSnapshots.push(state);
    return state;
  }

  public async applyFault(fault: NormalizedFault): Promise<ApplyFaultResult> {
    this.callHistory.push(`applyFault:${fault.type}`);
    if (this.failOnApply) {
      throw new UnsupportedFaultError(this.id, fault.type, 'Simulated applyFault failure in mock engine');
    }

    const validation = this.validateFault(fault);
    if (!validation.valid) {
      throw new FaultValidationError(this.id, validation.errors);
    }

    const name = fault.name || `${fault.type}_${Date.now()}`;
    this.appliedFaults.set(name, fault);

    return {
      faultId: name,
      name,
      type: fault.type,
      stream: fault.stream || 'downstream',
      appliedAt: new Date().toISOString(),
      parameters: { ...fault },
    };
  }

  public async removeFault(faultName: string): Promise<boolean> {
    this.callHistory.push(`removeFault:${faultName}`);
    return this.appliedFaults.delete(faultName);
  }

  public async restoreState(state: EngineState): Promise<void> {
    this.callHistory.push('restoreState');
    if (this.failOnRestore) {
      throw new EngineCleanupError(this.id, 'Simulated restoreState failure in mock engine');
    }

    this.appliedFaults.clear();
    if (state && Array.isArray(state.activeFaults)) {
      for (const f of state.activeFaults) {
        this.appliedFaults.set(f.name, f.parameters as unknown as NormalizedFault);
      }
    }
  }

  public async clearAllFaults(): Promise<number> {
    this.callHistory.push('clearAllFaults');
    if (this.failOnClear) {
      throw new EngineCleanupError(this.id, 'Simulated clearAllFaults failure in mock engine');
    }

    const count = this.appliedFaults.size;
    this.appliedFaults.clear();
    return count;
  }

  public async close(): Promise<void> {
    this.callHistory.push('close');
    this.appliedFaults.clear();
  }
}
