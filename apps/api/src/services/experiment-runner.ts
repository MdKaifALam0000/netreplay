/**
 * NetReplay Experiment Runner Engine (Step 9 Pluggable Architecture)
 *
 * Coordinates execution of network failure experiments through pluggable FaultEngine backends.
 * Enforces strict single-experiment concurrency mutex, state capture, safe fault application,
 * monotonic progress events, and guaranteed state restoration.
 */

import { performance } from 'node:perf_hooks';
import { prisma } from './db.js';
import { engineRegistry, EngineRegistry } from '../engines/registry.js';
import { FaultEngine, EngineState, EngineHealthError, FaultValidationError } from '../engines/types.js';
import { config } from '../config.js';
import { ConfigSnapshot, RunSummary } from '../schemas/run.js';
import { SuccessCriteria } from '../schemas/profile.js';
import { validateTargetPath } from './target-validator.js';

export class ExperimentRunner {
  private activeRunId: string | null = null;
  private abortControllers = new Map<string, AbortController>();
  private registry: EngineRegistry;

  constructor(registry?: EngineRegistry) {
    this.registry = registry || engineRegistry;
  }

  public async withCheckout(id: string, execute: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (this.isBusy()) throw new Error('Experiment already active');
    const controller = new AbortController();
    this.activeRunId = id;
    this.abortControllers.set(id, controller);
    try {
      await execute(AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]));
    } finally {
      this.abortControllers.delete(id);
      this.activeRunId = null;
    }
  }

  public isBusy(): boolean {
    return this.activeRunId !== null;
  }

  public getActiveRunId(): string | null {
    return this.activeRunId;
  }

  public cancel(runId: string): boolean {
    const controller = this.abortControllers.get(runId);
    if (controller) {
      controller.abort();
      return true;
    }
    return false;
  }

  /**
   * Main experiment execution workflow operating purely through the FaultEngine contract.
   */
  public async execute(runId: string, snapshot: ConfigSnapshot): Promise<void> {
    this.activeRunId = runId;
    const abortController = new AbortController();
    this.abortControllers.set(runId, abortController);

    let engine: FaultEngine | null = null;
    let capturedState: EngineState | null = null;
    const timings: number[] = [];
    let successCount = 0;
    let failureCount = 0;
    let timeoutCount = 0;
    let finalStatus: 'completed' | 'failed' | 'cancelled' = 'completed';
    let errorMessage: string | null = null;
    let errorCode: string | null = null;
    let deadlineTimer: NodeJS.Timeout | null = null;

    try {
      // ----------------------------------------------------------------------
      // Step 1: Resolving Engine & Pre-flight Capability Verification
      // ----------------------------------------------------------------------
      await prisma.run.update({
        where: { id: runId },
        data: { status: 'preparing' },
      });
      await this.recordEvent(runId, 'state_change', { from: 'queued', to: 'preparing' });

      const engineId = snapshot.engine || 'toxiproxy';
      engine = this.registry.get(engineId);

      // Check engine health
      const health = await engine.checkHealth();
      if (!health.healthy) {
        throw new EngineHealthError(engineId, health.message || 'Engine reported unhealthy');
      }

      // Validate all requested faults against the engine's capabilities
      for (const fault of snapshot.faults) {
        const validation = engine.validateFault(fault as any);
        if (!validation.valid) {
          throw new FaultValidationError(engineId, validation.errors);
        }
      }

      // Capture initial state before applying faults
      capturedState = await engine.captureState();

      // Ensure a clean baseline before injecting this experiment's faults
      await engine.clearAllFaults();

      if (abortController.signal.aborted) {
        finalStatus = 'cancelled';
        return;
      }

      // ----------------------------------------------------------------------
      // Step 2: Apply Requested Faults
      // ----------------------------------------------------------------------
      for (const fault of snapshot.faults) {
        const applied = await engine.applyFault(fault as any);
        await this.recordEvent(runId, 'fault_applied', {
          name: applied.name,
          type: applied.type,
          stream: applied.stream,
        });
      }

      if (abortController.signal.aborted) {
        finalStatus = 'cancelled';
        return;
      }

      // ----------------------------------------------------------------------
      // Step 3: Running (Measurements)
      // ----------------------------------------------------------------------
      const startedAt = new Date();
      await prisma.run.update({
        where: { id: runId },
        data: { status: 'running', startedAt },
      });
      await this.recordEvent(runId, 'state_change', { from: 'preparing', to: 'running' });

      const targetBase = config.testTargetProxyUrl.replace(/\/+$/, '');
      const targetValidation = validateTargetPath(snapshot.target.path);
      if (!targetValidation.valid) {
        throw new Error(`Target path security validation failed: ${targetValidation.error}`);
      }
      const targetPath = targetValidation.sanitizedPath!;
      const method = snapshot.target.method || 'GET';
      const timeoutMs = snapshot.requestTimeoutMs || 5000;

      // Overall execution deadline protection (bounded runtime)
      const overallDeadlineMs = Math.min(
        snapshot.requestCount * (timeoutMs + 50) + 10000,
        120000
      );
      deadlineTimer = setTimeout(() => {
        abortController.abort();
      }, overallDeadlineMs);

      for (let i = 1; i <= snapshot.requestCount; i++) {
          if (abortController.signal.aborted) {
            finalStatus = 'cancelled';
            await this.recordEvent(runId, 'cancelled', { cancelledAtRequest: i });
            break;
          }

          const requestId = `run-${runId.slice(-6)}-${String(i).padStart(3, '0')}`;
          const delimiter = targetPath.includes('?') ? '&' : '?';
          const url = `${targetBase}${targetPath}${delimiter}requestId=${requestId}`;

          const requestSignal = AbortSignal.any([
            abortController.signal,
            AbortSignal.timeout(timeoutMs),
          ]);

          const startReq = performance.now();
          let outcome: 'success' | 'failure' | 'timeout' = 'success';
          let statusCode: number | null = null;
          let latencyMs = 0;
          let errorCategory: string | null = null;

          try {
            const res = await fetch(url, {
              method,
              headers: {
                'User-Agent': 'NetReplay-ExperimentRunner/1.0',
                'X-NetReplay-Run-Id': runId,
                'X-NetReplay-Request-Id': requestId,
              },
              signal: requestSignal,
              redirect: 'manual', // Enforce anti-SSRF: never follow unapproved redirects
            });

          latencyMs = Math.round((performance.now() - startReq) * 100) / 100;
          statusCode = res.status;

          if (res.ok) {
            outcome = 'success';
            successCount++;
          } else {
            outcome = 'failure';
            failureCount++;
            errorCategory = `HTTP_${res.status}`;
          }
        } catch (fetchErr: any) {
          latencyMs = Math.round((performance.now() - startReq) * 100) / 100;

          if (fetchErr.name === 'TimeoutError') {
            outcome = 'timeout';
            timeoutCount++;
            errorCategory = 'TIMEOUT';
          } else if (abortController.signal.aborted) {
            outcome = 'failure';
            failureCount++;
            errorCategory = 'ABORTED';
          } else {
            outcome = 'failure';
            failureCount++;
            errorCategory = fetchErr.code || fetchErr.name || 'NETWORK_ERROR';
          }
        }

        timings.push(latencyMs);

        // Record granular request measurement in DB
        await prisma.requestResult.create({
          data: {
            runId,
            requestIndex: i,
            outcome,
            statusCode,
            latencyMs,
            errorCategory,
          },
        });

        // Emit request completion event
        await this.recordEvent(runId, 'request_completed', {
          requestIndex: i,
          outcome,
          statusCode,
          latencyMs,
          errorCategory,
        });

        // Bounded inter-request throttle (10ms)
        if (i < snapshot.requestCount && !abortController.signal.aborted) {
          await new Promise((r) => setTimeout(r, 10));
        }
      }

      // ----------------------------------------------------------------------
      // Step 4: Collecting & Aggregating
      // ----------------------------------------------------------------------
      if (finalStatus !== 'cancelled') {
        await prisma.run.update({
          where: { id: runId },
          data: { status: 'collecting' },
        });
        await this.recordEvent(runId, 'state_change', { from: 'running', to: 'collecting' });
      }
    } catch (err: any) {
      finalStatus = 'failed';
      errorCode = err.code || 'EXECUTION_ERROR';
      errorMessage = err.message || 'An unexpected error occurred during experiment execution';
      await this.recordEvent(runId, 'error', { error: errorMessage, code: errorCode });
    } finally {
      if (deadlineTimer) {
        clearTimeout(deadlineTimer);
      }
      // ----------------------------------------------------------------------
      // Step 5: Guaranteed Cleanup & State Restoration
      // ----------------------------------------------------------------------
      if (engine) {
        try {
          if (capturedState) {
            await engine.restoreState(capturedState);
          } else {
            await engine.clearAllFaults();
          }
          await this.recordEvent(runId, 'fault_removed', { status: 'cleaned' });
        } catch (cleanupErr: any) {
          console.error(`[ExperimentRunner] Cleanup failed for run ${runId}:`);
          await this.recordEvent(runId, 'cleanup_error', { error: cleanupErr.message });
          finalStatus = 'failed';
          errorCode = errorCode || 'CLEANUP_FAILED';
          errorMessage = errorMessage
            ? `${errorMessage}; Cleanup failed: ${cleanupErr.message}`
            : `Fault cleanup failed: ${cleanupErr.message}`;
        }
      }

      const summary = this.computeStatistics(
        timings,
        successCount,
        failureCount,
        timeoutCount,
        snapshot.successCriteria
      );

      const finishedAt = new Date();

      try {
        await prisma.run.update({
          where: { id: runId },
          data: {
            status: finalStatus,
            finishedAt,
            summary: JSON.stringify(summary),
            errorCode,
            errorMessage,
            // Publish completion and its audit event in the same transaction.
            // No second asynchronous write should hold the slot after completion.
            events: {
              create: {
                eventType: 'state_change',
                details: JSON.stringify({ to: finalStatus, summary }),
              },
            },
          },
        });
      } catch {
        // Run record may have been deleted during test cleanup
      } finally {
        this.activeRunId = null;
        this.abortControllers.delete(runId);
      }
    }
  }

  private async recordEvent(runId: string, eventType: string, payload?: Record<string, unknown>): Promise<void> {
    try {
      await prisma.runEvent.create({
        data: {
          runId,
          eventType,
          details: payload ? JSON.stringify(payload) : null,
        },
      });
    } catch {
      // Event logging is non-fatal
    }
  }

  public computeStatistics(
    timings: number[],
    successCount: number,
    failureCount: number,
    timeoutCount: number,
    criteria?: SuccessCriteria
  ): RunSummary {
    const totalRequests = timings.length;
    if (totalRequests === 0) {
      return {
        totalRequests: 0,
        successCount,
        failureCount,
        timeoutCount,
        minLatencyMs: 0,
        maxLatencyMs: 0,
        medianLatencyMs: 0,
        meanLatencyMs: 0,
        successCriteriaMet: false,
      };
    }

    const sorted = [...timings].sort((a, b) => a - b);
    const minLatencyMs = sorted[0]!;
    const maxLatencyMs = sorted[sorted.length - 1]!;
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const meanLatencyMs = Math.round((sum / totalRequests) * 100) / 100;

    const mid = Math.floor(sorted.length / 2);
    const medianLatencyMs =
      sorted.length % 2 === 0
        ? Math.round(((sorted[mid - 1]! + sorted[mid]!) / 2) * 100) / 100
        : sorted[mid]!;

    let successCriteriaMet: boolean | undefined = undefined;
    if (criteria) {
      let meetsMedian = true;
      let meetsSuccessRate = true;

      if (criteria.maxMedianLatencyMs !== undefined) {
        meetsMedian = medianLatencyMs <= criteria.maxMedianLatencyMs;
      }
      if (criteria.minSuccessRate !== undefined) {
        const rate = totalRequests > 0 ? successCount / totalRequests : 0;
        meetsSuccessRate = rate >= criteria.minSuccessRate;
      }

      successCriteriaMet = meetsMedian && meetsSuccessRate;
    }

    return {
      totalRequests,
      successCount,
      failureCount,
      timeoutCount,
      minLatencyMs,
      maxLatencyMs,
      medianLatencyMs,
      meanLatencyMs,
      successCriteriaMet,
    };
  }
}

export const experimentRunner = new ExperimentRunner();
