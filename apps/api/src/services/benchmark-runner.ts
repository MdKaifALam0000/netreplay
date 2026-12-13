/**
 * NetReplay Benchmark Runner Engine
 *
 * Coordinates execution of multi-phase benchmark evaluations against local test targets
 * through the Toxiproxy adapter. Enforces strict concurrency locks, measures separate warm-up
 * and measured sample windows, computes research-grade statistical aggregates, and guarantees
 * safe fault cleanup.
 */

import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { prisma } from './db.js';
import { config } from '../config.js';
import { calculateLatencyStats, calculateOverhead } from './benchmark-metrics.js';
import {
  BenchmarkScenarioDefinition,
  StartBenchmarkInput,
  PhaseSummary,
  BenchmarkSummary,
  MinimizationBenchmarkMetrics,
} from '../schemas/benchmark.js';
import { defaultEvaluator } from './minimization-evaluator.js';
import { minimizerEngine } from './minimizer.js';
import { engineRegistry, EngineRegistry } from '../engines/registry.js';
import { FaultEngine, EngineHealthError, UnsupportedFaultError } from '../engines/types.js';

export class BenchmarkRunner {
  private activeBenchmarkId: string | null = null;
  private abortControllers = new Map<string, AbortController>();
  private registry: EngineRegistry;

  constructor(registry?: EngineRegistry) {
    this.registry = registry || engineRegistry;
  }

  public isBusy(): boolean {
    return this.activeBenchmarkId !== null;
  }

  public getActiveBenchmarkId(): string | null {
    return this.activeBenchmarkId;
  }

  public cancel(benchmarkId: string): boolean {
    const controller = this.abortControllers.get(benchmarkId);
    if (controller) {
      controller.abort();
      return true;
    }
    return false;
  }

  /**
   * Probes an endpoint and records granular measurement details.
   */
  private async executeProbe(
    url: string,
    method: string,
    timeoutMs: number,
    signal: AbortSignal,
    phase: string,
    trialIndex: number,
    expectedPredicate?: any
  ): Promise<{
    outcome: 'success' | 'failure' | 'timeout' | 'error';
    statusCode: number | null;
    latencyMs: number;
    errorCategory: string | null;
    expectedFailure: boolean;
    infraError: boolean;
    details: Record<string, unknown>;
  }> {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = AbortSignal.any([signal, timeoutSignal]);
    const start = performance.now();

    let outcome: 'success' | 'failure' | 'timeout' | 'error' = 'success';
    let statusCode: number | null = null;
    let errorCategory: string | null = null;
    let latencyMs = 0;
    let expectedFailure = false;
    let infraError = false;
    let reason = '';

    try {
      const res = await fetch(url, {
        method,
        signal: combinedSignal,
        headers: {
          'User-Agent': 'NetReplay-BenchmarkRunner/1.0',
          'X-NetReplay-Benchmark-Phase': phase,
          'X-NetReplay-Benchmark-Trial': String(trialIndex),
        },
        redirect: 'manual', // Enforce anti-SSRF: never follow unapproved redirects
      });

      latencyMs = Math.round((performance.now() - start) * 100) / 100;
      statusCode = res.status;

      if (res.ok) {
        outcome = 'success';
      } else {
        outcome = 'failure';
        errorCategory = `HTTP_${res.status}`;
      }
    } catch (err: any) {
      latencyMs = Math.round((performance.now() - start) * 100) / 100;

      if (signal.aborted) {
        outcome = 'error';
        errorCategory = 'CANCELLED';
        reason = 'Benchmark cancelled by user';
      } else if (err.name === 'TimeoutError' || err.name === 'AbortError') {
        outcome = 'timeout';
        errorCategory = 'TIMEOUT';
      } else {
        outcome = 'failure';
        errorCategory = err.code || err.cause?.code || err.name || 'NETWORK_ERROR';

        // Check if infrastructure is down (vs expected proxy fault)
        if (phase === 'direct_baseline') {
          infraError = true;
        }
      }
    }

    // Check if outcome matches expected scenario failure predicate
    if (expectedPredicate) {
      const match = defaultEvaluator.checkPredicateMatch(
        expectedPredicate,
        outcome === 'error' ? 'failure' : outcome,
        statusCode,
        latencyMs,
        errorCategory
      );
      expectedFailure = match.triggered;
      reason = match.reason;
    }

    return {
      outcome,
      statusCode,
      latencyMs,
      errorCategory,
      expectedFailure,
      infraError,
      details: {
        reason,
        url,
        method,
      },
    };
  }

  /**
   * Executes a multi-trial phase (warm-up followed by measured samples).
   */
  private async runPhase(
    benchmarkRunId: string,
    phase: 'direct_baseline' | 'clean_proxy' | 'faulted_proxy',
    targetUrl: string,
    method: string,
    warmupCount: number,
    measuredCount: number,
    timeoutMs: number,
    signal: AbortSignal,
    expectedPredicate?: any
  ): Promise<{ summary: PhaseSummary; expectedFailureCount: number; measuredTimings: number[] }> {
    const measuredTimings: number[] = [];
    let successCount = 0;
    let failureCount = 0;
    let timeoutCount = 0;
    let unexpectedErrorCount = 0;
    let expectedFailureCount = 0;

    const totalTrials = warmupCount + measuredCount;

    for (let i = 1; i <= totalTrials; i++) {
      if (signal.aborted) {
        break;
      }

      const isWarmup = i <= warmupCount;
      const trialIndex = isWarmup ? i : i - warmupCount;

      const delimiter = targetUrl.includes('?') ? '&' : '?';
      const requestId = `bench-${phase.slice(0, 4)}-${isWarmup ? 'w' : 'm'}-${trialIndex}`;
      const urlWithId = `${targetUrl}${delimiter}requestId=${requestId}`;

      const probe = await this.executeProbe(
        urlWithId,
        method,
        timeoutMs,
        signal,
        phase,
        trialIndex,
        expectedPredicate
      );

      // Persist trial result
      await prisma.benchmarkTrial.create({
        data: {
          benchmarkRunId,
          phase,
          trialIndex,
          isWarmup,
          outcome: probe.outcome,
          statusCode: probe.statusCode,
          latencyMs: probe.latencyMs,
          errorCategory: probe.errorCategory,
          expectedFailure: probe.expectedFailure,
          infraError: probe.infraError,
          details: JSON.stringify(probe.details),
        },
      });

      // Warm-up samples are completely excluded from measured metrics
      if (!isWarmup) {
        if (probe.outcome === 'success') {
          successCount++;
          measuredTimings.push(probe.latencyMs);
        } else if (probe.outcome === 'timeout') {
          timeoutCount++;
        } else if (probe.outcome === 'failure') {
          failureCount++;
          measuredTimings.push(probe.latencyMs);
        } else {
          unexpectedErrorCount++;
        }

        if (probe.expectedFailure) {
          expectedFailureCount++;
        }
      }
    }

    const latency = calculateLatencyStats(measuredTimings);

    return {
      summary: {
        phase,
        totalRequests: measuredCount,
        successCount,
        failureCount,
        timeoutCount,
        unexpectedErrorCount,
        latency,
      },
      expectedFailureCount,
      measuredTimings,
    };
  }

  /**
   * Main benchmark execution workflow.
   */
  public async execute(
    benchmarkRunId: string,
    scenario: BenchmarkScenarioDefinition,
    input: StartBenchmarkInput
  ): Promise<void> {
    this.activeBenchmarkId = benchmarkRunId;
    const abortController = new AbortController();
    this.abortControllers.set(benchmarkRunId, abortController);

    const startTime = performance.now();
    let finalStatus: 'completed' | 'failed' | 'cancelled' = 'completed';
    let cleanupStatus = 'cleaned';
    let errorCode: string | null = null;
    let errorMessage: string | null = null;

    let directSummary: PhaseSummary | null = null;
    let cleanSummary: PhaseSummary | null = null;
    let faultedSummary: PhaseSummary | null = null;
    let minimizationMetrics: MinimizationBenchmarkMetrics | null = null;
    let reproductionRate: number | null = null;
    let expectedFailureMatched: boolean | null = null;
    let evaluationOutcome: 'pass' | 'fail' | 'inconclusive' = 'pass';
    let outcomeReason = '';

    const targetPath = scenario.target.path.startsWith('/') ? scenario.target.path : `/${scenario.target.path}`;
    const directUrl = `${config.testTargetDirectUrl.replace(/\/+$/, '')}${targetPath}`;
    const proxyUrl = `${config.testTargetProxyUrl.replace(/\/+$/, '')}${targetPath}`;
    const method = scenario.target.method || 'GET';
    const timeoutMs = input.requestTimeoutMs || scenario.defaultTimeoutMs;

    let engine: FaultEngine | null = null;

    try {
      // Step 1: Resolving Engine & Capability Verification
      const engineId = scenario.engine || 'toxiproxy';
      engine = this.registry.get(engineId);

      const health = await engine.checkHealth();
      if (!health.healthy) {
        throw new EngineHealthError(engineId, health.message || 'Engine is unhealthy');
      }

      if (scenario.requiredCapabilities && scenario.requiredCapabilities.length > 0) {
        const caps = engine.listCapabilities();
        for (const reqCap of scenario.requiredCapabilities) {
          if (!caps.supportedFaultTypes.includes(reqCap as any)) {
            throw new UnsupportedFaultError(engineId, reqCap, `Scenario '${scenario.id}' requires unsupported capability '${reqCap}'`);
          }
        }
      }

      const envInfo = {
        platform: os.platform(),
        arch: os.arch(),
        nodeVersion: process.version,
        engineId,
        engineVersion: health.version,
        directUrl,
        proxyUrl,
      };

      await prisma.benchmarkRun.update({
        where: { id: benchmarkRunId },
        data: {
          status: 'running',
          startedAt: new Date(),
          environmentInfo: JSON.stringify(envInfo),
        },
      });

      // Clear any existing faults before beginning baseline measurements
      await engine.clearAllFaults();

      if (abortController.signal.aborted) {
        finalStatus = 'cancelled';
        return;
      }

      // Step 2: Phase 1 — Direct Baseline (Direct to target :3000)
      const directPhase = await this.runPhase(
        benchmarkRunId,
        'direct_baseline',
        directUrl,
        method,
        input.warmupTrials,
        input.measuredTrials,
        timeoutMs,
        abortController.signal
      );
      directSummary = directPhase.summary;

      if (abortController.signal.aborted) {
        finalStatus = 'cancelled';
        return;
      }

      // Step 3: Phase 2 — Clean Proxy Baseline (Pass-through :8666)
      const cleanPhase = await this.runPhase(
        benchmarkRunId,
        'clean_proxy',
        proxyUrl,
        method,
        input.warmupTrials,
        input.measuredTrials,
        timeoutMs,
        abortController.signal
      );
      cleanSummary = cleanPhase.summary;

      if (abortController.signal.aborted) {
        finalStatus = 'cancelled';
        return;
      }

      // Step 4: Phase 3 — Faulted Proxy Execution (Faults applied via Engine)
      if (scenario.faults.length > 0) {
        for (const fault of scenario.faults) {
          await engine.applyFault(fault as any);
        }

        const faultedPhase = await this.runPhase(
          benchmarkRunId,
          'faulted_proxy',
          proxyUrl,
          method,
          input.warmupTrials,
          input.measuredTrials,
          timeoutMs,
          abortController.signal,
          scenario.expectedPredicate
        );
        faultedSummary = faultedPhase.summary;

        if (scenario.expectedPredicate) {
          reproductionRate = Math.round((faultedPhase.expectedFailureCount / input.measuredTrials) * 100) / 100;
          const requiredThreshold = scenario.minReproductionRateThreshold || 0.8;
          expectedFailureMatched = reproductionRate >= requiredThreshold;
        }
      }

      if (abortController.signal.aborted) {
        finalStatus = 'cancelled';
        return;
      }

      // Step 5: Phase 4 — Failure Minimization (Optional evaluation)
      if (scenario.includesMinimization && scenario.expectedPredicate) {
        const minStart = performance.now();
        const origFaults = JSON.parse(JSON.stringify(scenario.faults));

        // Create a temporary run record for minimizer to operate on
        const tempRun = await prisma.run.create({
          data: {
            status: 'failed',
            configSnapshot: JSON.stringify({
              target: scenario.target,
              faults: scenario.faults,
              requestCount: input.measuredTrials,
              requestTimeoutMs: timeoutMs,
            }),
          },
        });

        const minRecord = await prisma.minimization.create({
          data: {
            sourceRunId: tempRun.id,
            status: 'queued',
            originalConfigSnapshot: tempRun.configSnapshot,
            predicate: JSON.stringify(scenario.expectedPredicate),
            minReproductionRate: scenario.minReproductionRateThreshold || 0.8,
            maxAttempts: 15,
          },
        });

        // Run minimizer
        await minimizerEngine.execute(
          minRecord.id,
          JSON.parse(tempRun.configSnapshot),
          {
            predicate: scenario.expectedPredicate,
            minReproductionRate: scenario.minReproductionRateThreshold || 0.8,
            strategy: 'staged_delta_debugging',
            maxAttempts: 15,
            deadlineSeconds: 45,
            trialsPerCandidate: 1,
            finalTrials: 2,
          }
        );

        const updatedMin = await prisma.minimization.findUnique({
          where: { id: minRecord.id },
        });

        const minFaults = updatedMin?.minimizedConfig ? JSON.parse(updatedMin.minimizedConfig) : [];
        const originalCount = origFaults.length;
        const minimizedCount = minFaults.length;
        const reductionPercent = originalCount > 0 ? Math.round(((originalCount - minimizedCount) / originalCount) * 10000) / 100 : 0;

        minimizationMetrics = {
          originalComponentCount: originalCount,
          minimizedComponentCount: minimizedCount,
          componentReductionPercent: reductionPercent,
          originalParameters: { faults: origFaults },
          minimizedParameters: { faults: minFaults },
          attemptsUsed: updatedMin?.attemptsUsed || 0,
          durationMs: Math.round(performance.now() - minStart),
          reproductionVerified: updatedMin?.status === 'completed',
          budgetExhausted: updatedMin?.status === 'budget_exhausted',
          isEmpiricalLocalMinimum: updatedMin?.status === 'completed',
        };

        // Clean up temp run
        await prisma.run.delete({ where: { id: tempRun.id } }).catch(() => {});
      }

      // Step 6: Compute comparative overhead and evaluation outcome
      const overhead = calculateOverhead(
        directSummary?.latency.median ?? null,
        cleanSummary?.latency.median ?? null,
        faultedSummary?.latency.median ?? null
      );

      // Evaluate benchmark verdict against expectations
      if (scenario.id === 'clean_proxy_baseline') {
        const tolerance = scenario.acceptableTimingToleranceMs || 50;
        if (overhead.proxyOverheadMs !== null && Math.abs(overhead.proxyOverheadMs) <= tolerance) {
          evaluationOutcome = 'pass';
          outcomeReason = `Proxy overhead (${overhead.proxyOverheadMs}ms) remained within acceptable ceiling of ±${tolerance}ms`;
        } else {
          evaluationOutcome = 'fail';
          outcomeReason = `Proxy overhead (${overhead.proxyOverheadMs}ms) exceeded acceptable ceiling of ${tolerance}ms`;
        }
      } else if (scenario.category === 'correctness' && scenario.expectedLatencyIncreaseMs) {
        const expected = scenario.expectedLatencyIncreaseMs;
        const tolerance = scenario.acceptableTimingToleranceMs || 50;
        const observedIncrease = overhead.faultLatencyIncreaseMs || 0;

        if (Math.abs(observedIncrease - expected) <= tolerance) {
          evaluationOutcome = 'pass';
          outcomeReason = `Observed latency increase (+${observedIncrease}ms) matched target (+${expected}ms) within ±${tolerance}ms tolerance`;
        } else {
          evaluationOutcome = 'fail';
          outcomeReason = `Observed latency increase (+${observedIncrease}ms) deviated from target (+${expected}ms) beyond ±${tolerance}ms tolerance`;
        }
      } else if (scenario.category === 'reproducibility') {
        const threshold = scenario.minReproductionRateThreshold || 0.8;
        if (reproductionRate !== null && reproductionRate >= threshold) {
          evaluationOutcome = 'pass';
          outcomeReason = `Failure reproduction rate (${Math.round(reproductionRate * 100)}%) met required threshold of ${Math.round(threshold * 100)}%`;
        } else {
          evaluationOutcome = 'fail';
          outcomeReason = `Failure reproduction rate (${reproductionRate !== null ? Math.round(reproductionRate * 100) : 0}%) failed to achieve required threshold of ${Math.round(threshold * 100)}%`;
        }
      } else if (scenario.category === 'minimization' && minimizationMetrics) {
        if (minimizationMetrics.reproductionVerified && minimizationMetrics.componentReductionPercent > 0) {
          evaluationOutcome = 'pass';
          outcomeReason = `Minimizer reduced components by ${minimizationMetrics.componentReductionPercent}% while preserving failure reproducibility`;
        } else {
          evaluationOutcome = 'fail';
          outcomeReason = 'Minimizer failed to reduce fault components or failed to verify reproduction';
        }
      }

      const totalDuration = Math.round(performance.now() - startTime);

      const summary: BenchmarkSummary = {
        scenarioId: scenario.id,
        scenarioName: scenario.name,
        category: scenario.category,
        warmupTrials: input.warmupTrials,
        measuredTrials: input.measuredTrials,
        reproductionRate,
        expectedFailureMatched,
        direct: directSummary,
        clean: cleanSummary,
        faulted: faultedSummary,
        overhead,
        minimization: minimizationMetrics,
        evaluationOutcome,
        outcomeReason,
      };

      await prisma.benchmarkRun.update({
        where: { id: benchmarkRunId },
        data: {
          status: finalStatus,
          finishedAt: new Date(),
          durationMs: totalDuration,
          summary: JSON.stringify(summary),
        },
      });
    } catch (err: any) {
      finalStatus = 'failed';
      errorCode = 'BENCHMARK_ERROR';
      errorMessage = err.message || 'An unexpected error occurred during benchmark execution';
    } finally {
      // Guaranteed Cleanup in finally block
      if (engine) {
        try {
          await engine.clearAllFaults();
        } catch (cleanErr: any) {
          cleanupStatus = 'cleanup_failed';
          finalStatus = 'failed';
          errorCode = errorCode || 'CLEANUP_FAILED';
          errorMessage = (errorMessage ? `${errorMessage}; ` : '') + `Cleanup failed: ${cleanErr.message}`;
          console.error(`[BenchmarkRunner] Cleanup failed for benchmark ${benchmarkRunId}:`);
        }
      }

      const totalDuration = Math.round(performance.now() - startTime);

      try {
        await prisma.benchmarkRun.update({
          where: { id: benchmarkRunId },
          data: {
            status: finalStatus,
            cleanupStatus,
            finishedAt: new Date(),
            durationMs: totalDuration,
            errorCode,
            errorMessage,
          },
        });
      } catch {
        // Record may have been removed
      } finally {
        this.activeBenchmarkId = null;
        this.abortControllers.delete(benchmarkRunId);
      }
    }
  }
}

export const benchmarkRunner = new BenchmarkRunner();
