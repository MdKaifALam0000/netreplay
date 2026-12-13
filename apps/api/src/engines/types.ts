/**
 * NetReplay Pluggable Fault Engine Interface & Types (Step 9)
 *
 * Defines the unified contract for network failure backends (Toxiproxy, Linux tc-netem, etc.),
 * normalized fault configurations, capability inspection, and lifecycle operations.
 */

export const ENGINE_INTERFACE_VERSION = '1.0.0';

/**
 * Common Engine Categories
 */
export type EngineType = 'proxy' | 'kernel_netem' | 'mock';

/**
 * Static metadata identifying a fault engine implementation.
 */
export interface EngineMetadata {
  id: string;
  name: string;
  version: string;
  type: EngineType;
  description: string;
  interfaceVersion: string;
  isExperimental?: boolean;
}

/**
 * Health check result returned by checkHealth().
 */
export interface EngineHealthResult {
  engineId: string;
  healthy: boolean;
  version: string;
  message?: string;
  details?: Record<string, unknown>;
  timestamp: string;
}

/**
 * Supported fault type names across all possible backends.
 */
export type SupportedFaultType = 'latency' | 'timeout' | 'bandwidth' | 'reset' | 'packet_loss';

/**
 * Traffic stream direction.
 */
export type FaultStream = 'upstream' | 'downstream' | 'both';

/**
 * Capabilities declared by an engine.
 */
export interface EngineCapabilities {
  supportedFaultTypes: SupportedFaultType[];
  supportedStreams: FaultStream[];
  parameterLimits: {
    minLatencyMs?: number;
    maxLatencyMs?: number;
    minJitterMs?: number;
    maxJitterMs?: number;
    minTimeoutMs?: number;
    maxTimeoutMs?: number;
    minBandwidthKbps?: number;
    maxBandwidthKbps?: number;
    maxPacketLossPercentage?: number;
  };
  supportsStateCapture: boolean;
  supportsStateRestore: boolean;
  supportsTrafficShaping: boolean;
  requiresPrivilegedAccess: boolean;
  executionBoundary: 'user_space_proxy' | 'kernel_namespace';
}

/**
 * Normalized Latency Fault
 */
export interface NormalizedLatencyFault {
  type: 'latency';
  name?: string;
  latencyMs: number;
  jitterMs?: number;
  stream?: FaultStream;
  toxicity?: number; // 0.0 - 1.0 probability
  engineExtensions?: Record<string, unknown>;
}

/**
 * Normalized Timeout Fault
 */
export interface NormalizedTimeoutFault {
  type: 'timeout';
  name?: string;
  timeoutMs: number;
  stream?: FaultStream;
  toxicity?: number;
  engineExtensions?: Record<string, unknown>;
}

/**
 * Normalized Bandwidth Restriction Fault
 */
export interface NormalizedBandwidthFault {
  type: 'bandwidth';
  name?: string;
  rateKbps: number;
  stream?: FaultStream;
  toxicity?: number;
  engineExtensions?: Record<string, unknown>;
}

/**
 * Normalized TCP Connection Reset Fault
 */
export interface NormalizedResetFault {
  type: 'reset' | 'reset_peer';
  name?: string;
  stream?: FaultStream;
  toxicity?: number;
  engineExtensions?: Record<string, unknown>;
}

/**
 * Normalized Packet Loss Fault
 */
export interface NormalizedPacketLossFault {
  type: 'packet_loss';
  name?: string;
  lossPercentage: number; // 0 - 100%
  stream?: FaultStream;
  toxicity?: number;
  engineExtensions?: Record<string, unknown>;
}

/**
 * Discriminated union of all normalized faults.
 */
export type NormalizedFault =
  | NormalizedLatencyFault
  | NormalizedTimeoutFault
  | NormalizedBandwidthFault
  | NormalizedResetFault
  | NormalizedPacketLossFault;

/**
 * Result of validating a fault against an engine.
 */
export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings?: string[];
}

/**
 * Result of applying a fault.
 */
export interface ApplyFaultResult {
  faultId: string;
  name: string;
  type: SupportedFaultType | 'reset_peer';
  stream: FaultStream;
  appliedAt: string;
  parameters: Record<string, unknown>;
}

/**
 * Snapshot of engine state used for state capture and restoration.
 */
export interface EngineState {
  engineId: string;
  capturedAt: string;
  activeFaults: Array<{
    name: string;
    type: string;
    parameters: Record<string, unknown>;
  }>;
  customData?: Record<string, unknown>;
}

/**
 * Base error class for all engine-related failures.
 */
export class EngineError extends Error {
  public readonly code: string;
  public readonly engineId: string;
  public readonly details?: Record<string, unknown>;

  constructor(message: string, code: string, engineId: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
    this.engineId = engineId;
    this.details = details;
  }
}

export class EngineNotFoundError extends EngineError {
  constructor(engineId: string) {
    super(`Fault engine '${engineId}' is not registered`, 'ENGINE_NOT_FOUND', engineId);
    this.name = 'EngineNotFoundError';
  }
}

export class EngineHealthError extends EngineError {
  constructor(engineId: string, message: string, details?: Record<string, unknown>) {
    super(`Fault engine '${engineId}' health check failed: ${message}`, 'ENGINE_UNHEALTHY', engineId, details);
    this.name = 'EngineHealthError';
  }
}

export class UnsupportedFaultError extends EngineError {
  constructor(engineId: string, faultType: string, reason?: string) {
    super(
      `Fault engine '${engineId}' does not support fault type '${faultType}'${reason ? `: ${reason}` : ''}`,
      'UNSUPPORTED_FAULT',
      engineId,
      { faultType, reason }
    );
    this.name = 'UnsupportedFaultError';
  }
}

export class FaultValidationError extends EngineError {
  constructor(engineId: string, errors: string[]) {
    super(
      `Fault configuration failed validation for engine '${engineId}': ${errors.join(', ')}`,
      'FAULT_VALIDATION_ERROR',
      engineId,
      { errors }
    );
    this.name = 'FaultValidationError';
  }
}

export class StateCaptureError extends EngineError {
  constructor(engineId: string, message: string) {
    super(`Failed to capture state for engine '${engineId}': ${message}`, 'STATE_CAPTURE_ERROR', engineId);
    this.name = 'StateCaptureError';
  }
}

export class StateRestoreError extends EngineError {
  constructor(engineId: string, message: string) {
    super(`Failed to restore state for engine '${engineId}': ${message}`, 'STATE_RESTORE_ERROR', engineId);
    this.name = 'StateRestoreError';
  }
}

export class EngineCleanupError extends EngineError {
  constructor(engineId: string, message: string) {
    super(`Failed to clean up faults for engine '${engineId}': ${message}`, 'ENGINE_CLEANUP_ERROR', engineId);
    this.name = 'EngineCleanupError';
  }
}

/**
 * Common Fault Engine Interface.
 * Every network fault backend (Toxiproxy, Linux tc-netem, Mock) implements this interface.
 */
export interface FaultEngine {
  /**
   * Retrieves static engine identity metadata.
   */
  getMetadata(): EngineMetadata;

  /**
   * Probes engine health and connectivity.
   */
  checkHealth(): Promise<EngineHealthResult>;

  /**
   * Returns explicit capabilities and parameter boundaries.
   */
  listCapabilities(): EngineCapabilities;

  /**
   * Validates a candidate fault configuration against engine capabilities.
   */
  validateFault(fault: NormalizedFault): ValidationResult;

  /**
   * Captures the current active fault configuration / state.
   */
  captureState(): Promise<EngineState>;

  /**
   * Injects a validated fault configuration.
   */
  applyFault(fault: NormalizedFault): Promise<ApplyFaultResult>;

  /**
   * Removes a specific named fault resource.
   */
  removeFault(faultName: string): Promise<boolean>;

  /**
   * Restores a previously captured engine state, cleaning up new faults.
   */
  restoreState(state: EngineState): Promise<void>;

  /**
   * Cleans all active faults managed by this engine.
   */
  clearAllFaults(): Promise<number>;

  /**
   * Releases engine resources, timers, or connection pools.
   */
  close(): Promise<void>;
}
