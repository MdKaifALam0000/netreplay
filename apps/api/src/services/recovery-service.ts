/**
 * NetReplay Crash Recovery & Stale Resource Detection Service (Step 16)
 *
 * Scans for interrupted/stuck experiments, benchmarks, and minimizations following
 * an ungraceful API termination, Docker restart, or worker crash.
 * Inspects engine state, cleans up lingering toxics, and marks records with
 * deterministic error codes (INTERRUPTED_BY_CRASH / CLEANUP_FAILED).
 */

import { ToxiproxyFaultEngine } from '../engines/toxiproxy-engine.js';
import { experimentRunner } from './experiment-runner.js';
import { benchmarkRunner } from './benchmark-runner.js';
import { minimizerEngine } from './minimizer.js';
import { ConflictError } from '../errors/api-error.js';
import { prisma } from './db.js';
import { engineRegistry } from '../engines/index.js';

export interface RecoveryOutcome {
  timestamp: string;
  recoveredRuns: number;
  recoveredMinimizations: number;
  recoveredBenchmarks: number;
  toxicsCleared: number;
  engineHealthy: boolean;
  warnings: string[];
}

export class RecoveryService {
  private lastRecoveryOutcome: RecoveryOutcome | null = null;

  public getLastOutcome(): RecoveryOutcome | null {
    return this.lastRecoveryOutcome;
  }

  /**
   * Executes startup recovery check. Must be idempotent and safe to run on every boot.
   */
  public async performStartupRecovery(): Promise<RecoveryOutcome> {
    if (experimentRunner.isBusy() || benchmarkRunner.isBusy() || minimizerEngine.isBusy()) {
      throw new ConflictError('Recovery cannot run during active work');
    }
    const outcome: RecoveryOutcome = {
      timestamp: new Date().toISOString(),
      recoveredRuns: 0,
      recoveredMinimizations: 0,
      recoveredBenchmarks: 0,
      toxicsCleared: 0,
      engineHealthy: true,
      warnings: [],
    };

    try {
      // 1. Detect incomplete runs
      const incompleteRuns = await prisma.run.findMany({
        where: {
          status: { in: ['queued', 'preparing', 'running', 'collecting'] },
        },
      });

      // 2. Detect incomplete minimizations
      const incompleteMinimizations = await prisma.minimization.findMany({
        where: {
          status: { in: ['queued', 'running'] },
        },
      });

      // 3. Detect incomplete benchmarks
      const incompleteBenchmarks = await prisma.benchmarkRun.findMany({
        where: {
          status: { in: ['queued', 'running'] },
        },
      });

      // Even an empty queue can have orphaned faults after an interrupted cleanup.
      let engineAvailable = false;
      try {
        const engine = engineRegistry.get('toxiproxy');
        if (!(await engine.checkHealth()).healthy) throw new Error('Unavailable');
        outcome.toxicsCleared = engine instanceof ToxiproxyFaultEngine
          ? await engine.recoverStaleFaults()
          : await engine.clearAllFaults();
        engineAvailable = true;
      } catch {
        outcome.engineHealthy = false;
        outcome.warnings.push('Could not verify Toxiproxy cleanup. Retry recovery before running experiments.');
      }

      // 5. Update interrupted runs
      const now = new Date();
      for (const run of incompleteRuns) {
        const finalErrorCode = engineAvailable ? 'INTERRUPTED_BY_CRASH' : 'CLEANUP_FAILED';
        const finalErrorMessage = engineAvailable
          ? 'Process terminated unexpectedly during execution. Lingering faults cleared during safe startup recovery.'
          : 'Process terminated unexpectedly and cleanup could not be verified during recovery. Lingering faults may exist; run npm run clean:faults.';

        await prisma.run.update({
          where: { id: run.id },
          data: {
            status: 'failed',
            errorCode: finalErrorCode,
            errorMessage: finalErrorMessage,
            finishedAt: now,
          },
        });

        // Record recovery event
        try {
          await prisma.runEvent.create({
            data: {
              runId: run.id,
              eventType: 'recovered',
              details: JSON.stringify({
                reason: 'process_restart',
                engineAvailable,
                cleanedAt: engineAvailable ? now.toISOString() : null,
              }),
            },
          });
        } catch {
          // Non-fatal
        }

        outcome.recoveredRuns++;
      }

      // 6. Update interrupted minimizations
      for (const m of incompleteMinimizations) {
        await prisma.minimization.update({
          where: { id: m.id },
          data: {
            status: 'failed',
            errorCode: engineAvailable ? 'INTERRUPTED_BY_CRASH' : 'CLEANUP_FAILED',
            errorMessage: 'Failure minimization interrupted by process termination.',
            cleanupStatus: engineAvailable ? 'cleaned' : 'cleanup_failed',
            finishedAt: now,
          },
        });
        outcome.recoveredMinimizations++;
      }

      // 7. Update interrupted benchmarks
      for (const b of incompleteBenchmarks) {
        await prisma.benchmarkRun.update({
          where: { id: b.id },
          data: {
            status: 'failed',
            errorCode: engineAvailable ? 'INTERRUPTED_BY_CRASH' : 'CLEANUP_FAILED',
            errorMessage: 'Benchmark run interrupted by process termination.',
            cleanupStatus: engineAvailable ? 'cleaned' : 'cleanup_failed',
            finishedAt: now,
          },
        });
        outcome.recoveredBenchmarks++;
      }

      console.log(
        `[RecoveryService] Recovery sweep finished: ${outcome.recoveredRuns} run(s), ` +
        `${outcome.recoveredMinimizations} minimization(s), and ${outcome.recoveredBenchmarks} benchmark(s) recovered.`
      );
    } catch (recoveryErr: any) {
      outcome.engineHealthy = false;
      outcome.warnings.push('Recovery incomplete. Check database availability and retry.');
    }

    this.lastRecoveryOutcome = outcome;
    return outcome;
  }
}

export const recoveryService = new RecoveryService();
