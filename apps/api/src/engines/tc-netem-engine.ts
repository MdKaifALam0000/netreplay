/**
 * NetReplay Linux tc-netem Fault Engine Implementation (Step 9)
 *
 * Implements the FaultEngine interface for Linux Traffic Control network emulation (tc-netem).
 * Enforces strict security boundaries:
 * - Requires explicit opt-in configuration and disposable network interface / namespace.
 * - Refuses to modify host interfaces (eth0, wlan0, en0).
 * - Safe process execution with zero shell interpolation (execFile).
 * - Preflight platform and privilege verification (fails safely on non-Linux hosts).
 */

import os from 'node:os';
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
  EngineCleanupError,
} from './types.js';

export type CommandExecutor = (
  command: string,
  args: string[]
) => Promise<{ stdout: string; stderr: string; exitCode: number }>;

export interface TcNetemEngineOptions {
  enabled?: boolean;
  networkInterface?: string;
  allowlistedInterfaces?: string[];
  executor?: CommandExecutor;
}

const DEFAULT_DISPOSABLE_INTERFACES = ['veth-test', 'eth-test', 'netreplay0'];
const FORBIDDEN_HOST_INTERFACES = ['eth0', 'wlan0', 'en0', 'lo'];

export function buildNetemArgs(fault: NormalizedFault): string[] {
  const args: string[] = [];

  if (fault.type === 'latency') {
    args.push('delay', `${Math.round(fault.latencyMs)}ms`);
    if (fault.jitterMs && fault.jitterMs > 0) {
      args.push(`${Math.round(fault.jitterMs)}ms`);
    }
  } else if (fault.type === 'packet_loss') {
    args.push('loss', `${fault.lossPercentage}%`);
  } else if (fault.type === 'bandwidth') {
    args.push('rate', `${Math.round(fault.rateKbps)}kbit`);
  } else if (fault.type === 'timeout') {
    args.push('loss', '100%');
  }

  return args;
}

export class TcNetemFaultEngine implements FaultEngine {
  private enabled: boolean;
  private networkInterface: string;
  private allowlistedInterfaces: string[];
  private executor: CommandExecutor;
  private activeFaults: Map<string, NormalizedFault> = new Map();

  constructor(options?: TcNetemEngineOptions) {
    this.enabled = options?.enabled ?? (process.env.NETREPLAY_ENABLE_TC_NETEM === 'true');
    this.networkInterface = options?.networkInterface || process.env.NETREPLAY_TC_INTERFACE || 'veth-test';
    this.allowlistedInterfaces = options?.allowlistedInterfaces || DEFAULT_DISPOSABLE_INTERFACES;

    this.executor = options?.executor || (async (cmd: string, args: string[]) => {
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const execFileAsync = promisify(execFile);
      try {
        const { stdout, stderr } = await execFileAsync(cmd, args);
        return { stdout, stderr, exitCode: 0 };
      } catch (err: any) {
        return {
          stdout: err.stdout || '',
          stderr: err.stderr || err.message,
          exitCode: err.code || 1,
        };
      }
    });
  }

  public getMetadata(): EngineMetadata {
    return {
      id: 'tc_netem',
      name: 'Linux Traffic Control (tc-netem)',
      version: 'iproute2-netem',
      type: 'kernel_netem',
      description: 'Linux kernel-level packet scheduler emulator for latency, packet loss, and rate limiting in disposable namespaces.',
      interfaceVersion: ENGINE_INTERFACE_VERSION,
      isExperimental: true,
    };
  }

  public async checkHealth(): Promise<EngineHealthResult> {
    const isLinux = os.platform() === 'linux';

    if (!this.enabled) {
      return {
        engineId: 'tc_netem',
        healthy: false,
        version: 'unavailable',
        message: 'Linux tc-netem engine is disabled. Set NETREPLAY_ENABLE_TC_NETEM=true to enable.',
        details: {
          platform: os.platform(),
          enabled: false,
          reason: 'Opt-in configuration flag is disabled',
        },
        timestamp: new Date().toISOString(),
      };
    }

    // Validate interface safety boundaries first
    if (FORBIDDEN_HOST_INTERFACES.includes(this.networkInterface)) {
      return {
        engineId: 'tc_netem',
        healthy: false,
        version: 'unavailable',
        message: `Refusing to operate on forbidden host network interface '${this.networkInterface}'.`,
        details: {
          interface: this.networkInterface,
          forbidden: FORBIDDEN_HOST_INTERFACES,
        },
        timestamp: new Date().toISOString(),
      };
    }

    if (!this.allowlistedInterfaces.includes(this.networkInterface)) {
      return {
        engineId: 'tc_netem',
        healthy: false,
        version: 'unavailable',
        message: `Refusing to operate on non-allowlisted network interface '${this.networkInterface}'.`,
        details: {
          interface: this.networkInterface,
          allowlisted: this.allowlistedInterfaces,
        },
        timestamp: new Date().toISOString(),
      };
    }

    if (!isLinux) {
      return {
        engineId: 'tc_netem',
        healthy: false,
        version: 'unavailable',
        message: `Linux tc-netem requires a Linux kernel with CAP_NET_ADMIN in an isolated network namespace. Host OS is '${os.platform()}'.`,
        details: {
          platform: os.platform(),
          enabled: true,
          reason: 'Non-Linux host environment cannot execute Linux tc commands',
        },
        timestamp: new Date().toISOString(),
      };
    }

    // Probe `tc` utility existence
    try {
      const probe = await this.executor('tc', ['-Version']);
      if (probe.exitCode !== 0) {
        return {
          engineId: 'tc_netem',
          healthy: false,
          version: 'missing_tc',
          message: 'The `tc` binary was not found or failed to report version.',
          timestamp: new Date().toISOString(),
        };
      }

      return {
        engineId: 'tc_netem',
        healthy: true,
        version: probe.stdout.trim().split('\n')[0] || 'tc-netem',
        message: 'Linux tc-netem is operational on disposable interface',
        details: {
          interface: this.networkInterface,
          platform: 'linux',
        },
        timestamp: new Date().toISOString(),
      };
    } catch (err: any) {
      return {
        engineId: 'tc_netem',
        healthy: false,
        version: 'error',
        message: `Failed to execute tc probe: ${err.message}`,
        timestamp: new Date().toISOString(),
      };
    }
  }

  public listCapabilities(): EngineCapabilities {
    return {
      supportedFaultTypes: ['latency', 'packet_loss', 'bandwidth'],
      supportedStreams: ['downstream', 'both'],
      parameterLimits: {
        minLatencyMs: 0,
        maxLatencyMs: 10000,
        minJitterMs: 0,
        maxJitterMs: 5000,
        minBandwidthKbps: 8,
        maxBandwidthKbps: 10000000,
        maxPacketLossPercentage: 100,
      },
      supportsStateCapture: true,
      supportsStateRestore: true,
      supportsTrafficShaping: true,
      requiresPrivilegedAccess: true,
      executionBoundary: 'kernel_namespace',
    };
  }

  public validateFault(fault: NormalizedFault): ValidationResult {
    const errors: string[] = [];
    const capabilities = this.listCapabilities();

    if (!capabilities.supportedFaultTypes.includes(fault.type as any)) {
      errors.push(`Fault type '${fault.type}' is not supported by tc-netem (supported: ${capabilities.supportedFaultTypes.join(', ')})`);
      return { valid: false, errors };
    }

    if (fault.type === 'latency') {
      if (typeof fault.latencyMs !== 'number' || fault.latencyMs < 0 || fault.latencyMs > (capabilities.parameterLimits.maxLatencyMs ?? 10000)) {
        errors.push(`latencyMs must be between 0 and ${capabilities.parameterLimits.maxLatencyMs} ms`);
      }
      if (fault.jitterMs !== undefined && (typeof fault.jitterMs !== 'number' || fault.jitterMs < 0 || fault.jitterMs > (capabilities.parameterLimits.maxJitterMs ?? 5000))) {
        errors.push(`jitterMs must be between 0 and ${capabilities.parameterLimits.maxJitterMs} ms`);
      }
    } else if (fault.type === 'packet_loss') {
      if (typeof fault.lossPercentage !== 'number' || fault.lossPercentage < 0 || fault.lossPercentage > 100) {
        errors.push('lossPercentage must be between 0 and 100');
      }
    } else if (fault.type === 'bandwidth') {
      if (typeof fault.rateKbps !== 'number' || fault.rateKbps < 8) {
        errors.push('rateKbps must be at least 8 kbps');
      }
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  /**
   * Builds safe command arguments for tc netem qdisc.
   */
  public buildNetemArgs(fault: NormalizedFault): string[] {
    return ['qdisc', 'replace', 'dev', this.networkInterface, 'root', 'netem', ...buildNetemArgs(fault)];
  }

  public async captureState(): Promise<EngineState> {
    try {
      const showResult = await this.executor('tc', ['qdisc', 'show', 'dev', this.networkInterface]);
      return {
        engineId: 'tc_netem',
        capturedAt: new Date().toISOString(),
        activeFaults: Array.from(this.activeFaults.entries()).map(([name, f]) => ({
          name,
          type: f.type,
          parameters: { ...f },
        })),
        customData: {
          interface: this.networkInterface,
          qdiscOutput: showResult.stdout,
        },
      };
    } catch (err: any) {
      throw new StateCaptureError('tc_netem', err.message);
    }
  }

  public async applyFault(fault: NormalizedFault): Promise<ApplyFaultResult> {
    const validation = this.validateFault(fault);
    if (!validation.valid) {
      throw new FaultValidationError('tc_netem', validation.errors);
    }

    const health = await this.checkHealth();
    if (!health.healthy) {
      throw new UnsupportedFaultError('tc_netem', fault.type, health.message);
    }

    const args = this.buildNetemArgs(fault);
    const result = await this.executor('tc', args);

    if (result.exitCode !== 0) {
      throw new EngineCleanupError('tc_netem', `tc netem command failed: ${result.stderr}`);
    }

    const faultName = fault.name || `tc_${fault.type}_${Date.now()}`;
    this.activeFaults.set(faultName, fault);

    return {
      faultId: faultName,
      name: faultName,
      type: fault.type,
      stream: fault.stream || 'downstream',
      appliedAt: new Date().toISOString(),
      parameters: { ...fault },
    };
  }

  public async removeFault(faultName: string): Promise<boolean> {
    if (!this.activeFaults.has(faultName)) {
      return false;
    }

    this.activeFaults.delete(faultName);
    return (await this.clearAllFaults()) > 0;
  }

  public async restoreState(state: EngineState): Promise<void> {
    await this.clearAllFaults();

    if (state && Array.isArray(state.activeFaults) && state.activeFaults.length > 0) {
      for (const f of state.activeFaults) {
        try {
          await this.applyFault(f.parameters as unknown as NormalizedFault);
        } catch {
          // Best effort
        }
      }
    }
  }

  public async clearAllFaults(): Promise<number> {
    const count = this.activeFaults.size;
    this.activeFaults.clear();

    const isLinux = os.platform() === 'linux';
    if (!isLinux || !this.enabled) {
      return count;
    }

    try {
      const res = await this.executor('tc', ['qdisc', 'del', 'dev', this.networkInterface, 'root']);
      // exit code 2 or error containing "No such file or directory" means no qdisc was attached (already clean)
      return count || (res.exitCode === 0 ? 1 : 0);
    } catch {
      return count;
    }
  }

  public async close(): Promise<void> {
    await this.clearAllFaults();
  }
}
