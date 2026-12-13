import { performance } from 'node:perf_hooks';
import { CliApiClient, CliConnectionError, CliTimeoutError } from '../client.js';
import { OutputFormatter } from '../output.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';
import type { GlobalOptions } from '../types.js';
import type {
  NetReplayCiConfig,
  CiExecutionReport,
  CiScenarioResult,
  CiScenarioMetrics,
  CiBaselineDiff,
  CiAttemptRecord,
} from './types.js';
import { saveCiReports } from './report.js';

export async function runCiSuite(
  config: NetReplayCiConfig,
  client: CliApiClient,
  output: OutputFormatter,
  options: GlobalOptions
): Promise<{ report: CiExecutionReport; exitCode: ExitCode }> {
  const startedAt = new Date().toISOString();
  const startTime = performance.now();
  const maxRuntimeMs = (config.execution?.maxTotalRuntimeSeconds ?? 300) * 1000;

  const scenarioResults: CiScenarioResult[] = [];
  const globalViolations: Array<{ scenarioId: string; violation: string; blocking: boolean }> = [];
  const globalWarnings: string[] = [];

  let currentRunId: string | null = null;
  let isCancelled = false;
  let isTimedOut = false;
  let infrastructureFailed = false;

  // Signal handlers for graceful cancellation & cleanup
  const handleSignal = async () => {
    isCancelled = true;
    output.warn(`\n[CI] Process interrupted. Initiating emergency cancellation & cleanup...`);
    if (currentRunId) {
      try {
        await client.cancelRun(currentRunId);
        output.info(`[CI] In-flight run ${currentRunId} cancelled.`);
      } catch {
        // ignore best-effort cancellation error
      }
    }
  };

  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);

  let engineVersion = 'unknown';
  let apiVersion = '1.0.0';

  try {
    // ------------------------------------------------------------------------
    // 1. Pre-flight Readiness & Health Checks
    // ------------------------------------------------------------------------
    output.info(output.bold(`\nNetReplay CI Runner — Starting '${config.name}'`));
    output.info(`Target: ${config.target?.path || '/api/demo'} | Scenarios: ${config.scenarios.length} | Max Runtime: ${config.execution?.maxTotalRuntimeSeconds ?? 300}s`);

    try {
      const health = await client.getHealth();
      apiVersion = (health as any)?.version || apiVersion;
    } catch (err: any) {
      output.error(`[CI Preflight] NetReplay API is unreachable at ${options.apiUrl}: ${err.message}`);
      throw new CliConnectionError(`NetReplay API unreachable at ${options.apiUrl}`, options.apiUrl);
    }

    let catalogScenarios: any[] = [];
    let registeredEngines: any[] = [];
    try {
      catalogScenarios = await client.listScenarios();
      const enginesRes = await client.getEngines();
      registeredEngines = enginesRes?.engines || [];
      const primaryEngine = registeredEngines[0] || { version: 'unknown' };
      engineVersion = primaryEngine.version || primaryEngine.id || 'toxiproxy';
    } catch (err: any) {
      output.warn(`[CI Preflight] Could not query scenario catalog or engines: ${err.message}`);
    }

    // Verify all requested scenarios exist in the catalog
    if (catalogScenarios.length > 0) {
      const catalogIds = new Set(catalogScenarios.map((s: any) => s.id));
      for (const s of config.scenarios) {
        if (!catalogIds.has(s.scenarioId)) {
          const err = `Unknown scenario ID '${s.scenarioId}'. Registered in catalog: ${Array.from(catalogIds).join(', ')}`;
          output.error(`[CI Preflight] ${err}`);
          globalViolations.push({ scenarioId: s.scenarioId, violation: err, blocking: s.blocking !== false });
          infrastructureFailed = true;
          return {
            report: buildFinalReport(
              config,
              startedAt,
              startTime,
              'FAILED_INFRASTRUCTURE',
              EXIT_CODES.INVALID_CONFIG,
              scenarioResults,
              globalViolations,
              globalWarnings,
              engineVersion,
              apiVersion
            ),
            exitCode: EXIT_CODES.INVALID_CONFIG,
          };
        }
      }
    }

    // Verify required engine capabilities if specified
    if (registeredEngines.length > 0) {
      const availableCapabilities = new Set<string>();
      for (const eng of registeredEngines) {
        if (eng.status === 'healthy' || eng.status === 'ready' || eng.healthy || eng.id === 'toxiproxy') {
          if (eng.id) availableCapabilities.add(eng.id);
          if (Array.isArray(eng.supportedFaults)) {
            eng.supportedFaults.forEach((f: string) => availableCapabilities.add(f));
          }
          if (Array.isArray(eng.capabilities)) {
            eng.capabilities.forEach((c: string) => availableCapabilities.add(c));
          }
        }
      }

      for (const s of config.scenarios) {
        if (s.requiredCapabilities && s.requiredCapabilities.length > 0) {
          const missing = s.requiredCapabilities.filter((c) => !availableCapabilities.has(c));
          if (missing.length > 0) {
            const err = `Scenario '${s.scenarioId}' requires capability/engine [${missing.join(', ')}] which is not available.`;
            output.error(`[CI Preflight] ${err}`);
            globalViolations.push({ scenarioId: s.scenarioId, violation: err, blocking: s.blocking !== false });
            return {
              report: buildFinalReport(
                config,
                startedAt,
                startTime,
                'FAILED_DEPENDENCY',
                EXIT_CODES.DEPENDENCY_UNAVAILABLE,
                scenarioResults,
                globalViolations,
                globalWarnings,
                engineVersion,
                apiVersion
              ),
              exitCode: EXIT_CODES.DEPENDENCY_UNAVAILABLE,
            };
          }
        }
      }
    }

    // ------------------------------------------------------------------------
    // 2. Baseline Resolution
    // ------------------------------------------------------------------------
    let resolvedBaselineRunId: string | undefined = config.baseline?.runId;

    if (resolvedBaselineRunId) {
      try {
        const baselineRun = await client.getRun(resolvedBaselineRunId);
        if (!baselineRun || baselineRun.status !== 'completed' || !baselineRun.summary) {
          throw new Error(`Run '${resolvedBaselineRunId}' is not in completed state with measurements.`);
        }
        output.info(`[CI Baseline] Verified explicit baseline run: ${resolvedBaselineRunId} (median: ${baselineRun.summary.medianLatencyMs?.toFixed(1)}ms)`);
      } catch (err: any) {
        const errDesc = `Explicitly configured baseline run '${resolvedBaselineRunId}' could not be resolved or is invalid: ${err.message}`;
        output.error(`[CI Baseline] ${errDesc}`);
        if (config.baseline?.policy === 'fail_if_missing' || config.baseline?.policy === 'require_baseline') {
          globalViolations.push({ scenarioId: 'baseline', violation: errDesc, blocking: true });
          return {
            report: buildFinalReport(
              config,
              startedAt,
              startTime,
              'FAILED_REGRESSION',
              EXIT_CODES.REGRESSION_DETECTED,
              scenarioResults,
              globalViolations,
              globalWarnings,
              engineVersion,
              apiVersion
            ),
            exitCode: EXIT_CODES.REGRESSION_DETECTED,
          };
        } else {
          globalWarnings.push(errDesc);
          resolvedBaselineRunId = undefined;
        }
      }
    } else if (config.baseline?.scenarioId) {
      output.info(`[CI Baseline] Searching for existing baseline run for '${config.baseline.scenarioId}'...`);
      try {
        const recentRuns = await client.listRuns(50, 1);
        const targetScenarioId = config.baseline.scenarioId.toLowerCase();
        const match = recentRuns.items.find(
          (r: any) =>
            r.status === 'completed' &&
            r.summary &&
            (r.scenarioId === config.baseline?.scenarioId ||
              r.configSnapshot?.profileName?.toLowerCase().includes('baseline') ||
              r.configSnapshot?.profileName?.toLowerCase().includes(targetScenarioId))
        );
        if (match) {
          resolvedBaselineRunId = match.id;
          output.info(`[CI Baseline] Using historical baseline run: ${match.id} (median: ${match.summary.medianLatencyMs?.toFixed(1)}ms)`);
        } else if (config.baseline.policy === 'fail_if_missing' || config.baseline.policy === 'require_baseline') {
          const err = `Required baseline run missing for scenario '${config.baseline.scenarioId}' under policy '${config.baseline.policy}'.`;
          output.error(`[CI Baseline] ${err}`);
          globalViolations.push({ scenarioId: config.baseline.scenarioId, violation: err, blocking: true });
          return {
            report: buildFinalReport(
              config,
              startedAt,
              startTime,
              'FAILED_REGRESSION',
              EXIT_CODES.REGRESSION_DETECTED,
              scenarioResults,
              globalViolations,
              globalWarnings,
              engineVersion,
              apiVersion
            ),
            exitCode: EXIT_CODES.REGRESSION_DETECTED,
          };
        } else {
          output.info(`[CI Baseline] No existing baseline run found for '${config.baseline.scenarioId}'. Policy is '${config.baseline.policy || 'record_only'}'.`);
          globalWarnings.push(`No baseline run available for '${config.baseline.scenarioId}'. Regression comparisons evaluated in record_only mode.`);
        }
      } catch (err: any) {
        output.warn(`[CI Baseline] Error inspecting baseline runs: ${err.message}`);
        globalWarnings.push(`Failed to resolve baseline runs: ${err.message}`);
      }
    }

    // ------------------------------------------------------------------------
    // 3. Scenario Execution Loop
    // ------------------------------------------------------------------------
    for (let i = 0; i < config.scenarios.length; i++) {
      if (isCancelled) break;

      const elapsedMs = performance.now() - startTime;
      if (elapsedMs >= maxRuntimeMs) {
        isTimedOut = true;
        output.error(`\n[CI] Overall execution deadline of ${config.execution?.maxTotalRuntimeSeconds}s exceeded.`);
        break;
      }

      const spec = config.scenarios[i]!;
      const isBlocking = spec.blocking !== false;
      const scenarioAttempts: CiAttemptRecord[] = [];
      const scenarioViolations: string[] = [];
      const scenarioWarnings: string[] = [];

      output.info(`\n[${i + 1}/${config.scenarios.length}] Executing scenario '${spec.scenarioId}' (${spec.name || spec.scenarioId})...`);

      const maxRetries = config.execution?.retryCount ?? 0;
      let lastRun: any = null;
      let attemptDuration = 0;

      for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
        if (isCancelled) break;

        const attemptStart = performance.now();
        try {
          const resolvedOverrides: Record<string, any> = {
            ...(spec.overrides || {}),
          };
          if (config.target?.path) {
            resolvedOverrides.targetPath = config.target.path;
          }
          if (spec.trials) {
            resolvedOverrides.requestCount = spec.trials;
          }
          if (spec.timeoutMs) {
            resolvedOverrides.requestTimeoutMs = spec.timeoutMs;
          }

          const runResponse = await client.executeScenario(spec.scenarioId, resolvedOverrides);
          currentRunId = runResponse.id;

          // Poll for completion
          lastRun = await pollRunCompletion(client, runResponse.id, spec.timeoutMs || 30000);
          attemptDuration = Math.round(performance.now() - attemptStart);

          scenarioAttempts.push({
            attempt,
            runId: lastRun.id,
            durationMs: attemptDuration,
          });

          if (lastRun.status === 'completed') {
            break; // Succeeded execution
          }
        } catch (err: any) {
          attemptDuration = Math.round(performance.now() - attemptStart);
          scenarioAttempts.push({
            attempt,
            error: err.message,
            durationMs: attemptDuration,
          });
          output.warn(`  Attempt ${attempt} failed: ${err.message}`);
        } finally {
          currentRunId = null;
        }
      }

      // If run failed completely to execute
      if (!lastRun || lastRun.status !== 'completed') {
        const executionErr = lastRun?.errorMessage || scenarioAttempts[scenarioAttempts.length - 1]?.error || 'Run failed to complete.';
        scenarioViolations.push(`Execution error: ${executionErr}`);
        globalViolations.push({
          scenarioId: spec.scenarioId,
          violation: `Scenario failed execution: ${executionErr}`,
          blocking: isBlocking,
        });

        scenarioResults.push({
          scenarioId: spec.scenarioId,
          name: spec.name || spec.scenarioId,
          blocking: isBlocking,
          runId: lastRun?.id,
          status: 'error',
          isRegression: false,
          executionStatus: lastRun?.status || 'failed',
          durationMs: attemptDuration,
          trials: spec.trials || 10,
          violations: scenarioViolations,
          warnings: scenarioWarnings,
          cleanupStatus: (lastRun?.cleanupStatus as any) || 'unknown',
          attempts: scenarioAttempts,
        });

        if (config.execution?.stopOnFirstFailure && isBlocking) {
          output.warn(`[CI] Stopping on first failure as configured.`);
          break;
        }
        continue;
      }

      // ----------------------------------------------------------------------
      // 4. Policy & Assertion Evaluation
      // ----------------------------------------------------------------------
      const summary = lastRun.summary || {};
      const sampleCount = summary.totalRequests ?? 0;
      const successCount = summary.successCount ?? 0;
      const failureCount = summary.failureCount ?? 0;
      const timeoutCount = summary.timeoutCount ?? 0;
      const errorRate = sampleCount > 0 ? failureCount / sampleCount : 0;
      const timeoutRate = sampleCount > 0 ? timeoutCount / sampleCount : 0;
      const medianLatencyMs = summary.medianLatencyMs;
      const reproductionRate = sampleCount > 0 ? failureCount / sampleCount : 0;

      const actualMetrics: CiScenarioMetrics = {
        sampleCount,
        successCount,
        failureCount,
        timeoutCount,
        errorRate,
        timeoutRate,
        medianLatencyMs,
        meanLatencyMs: summary.meanLatencyMs,
        p90LatencyMs: summary.p90LatencyMs,
        p95LatencyMs: summary.p95LatencyMs,
        maxLatencyMs: summary.maxLatencyMs,
        reproductionRate,
      };

      // Check cleanup status
      let cleanupStatus: 'cleaned' | 'cleanup_failed' = 'cleaned';
      if (
        lastRun.cleanupStatus === 'cleanup_failed' ||
        lastRun.errorCode === 'CLEANUP_FAILED' ||
        (typeof lastRun.errorMessage === 'string' && lastRun.errorMessage.toLowerCase().includes('cleanup failed'))
      ) {
        cleanupStatus = 'cleanup_failed';
      } else if (lastRun.cleanupStatus === 'cleaned' || lastRun.status === 'completed') {
        cleanupStatus = 'cleaned';
      }

      if (spec.policy?.requireCleanEnvironment !== false && cleanupStatus === 'cleanup_failed') {
        const cleanErr = `Cleanup failed on engine. Leftover toxic faults may compromise subsequent tests.`;
        scenarioViolations.push(cleanErr);
        globalViolations.push({ scenarioId: spec.scenarioId, violation: cleanErr, blocking: true });
      }

      let isRegression = false;

      // Assertion: Minimum Sample Size
      if (spec.policy?.minSampleSize !== undefined && sampleCount < spec.policy.minSampleSize) {
        isRegression = true;
        const msg = `Sample count (${sampleCount}) is below required minimum sample size (${spec.policy.minSampleSize})`;
        scenarioViolations.push(msg);
        globalViolations.push({ scenarioId: spec.scenarioId, violation: msg, blocking: isBlocking });
      }

      // Assertion: Missing required measurement
      if (spec.policy?.maxMedianLatencyMs !== undefined && (medianLatencyMs === undefined || medianLatencyMs === null)) {
        isRegression = true;
        const msg = `Required measurement 'medianLatencyMs' is missing or inconclusive`;
        scenarioViolations.push(msg);
        globalViolations.push({ scenarioId: spec.scenarioId, violation: msg, blocking: isBlocking });
      }

      // Assertion: Expected Outcome
      const expectedOutcome = spec.expectedOutcome || 'success';
      if (expectedOutcome === 'success') {
        if (spec.policy?.maxErrorRate !== undefined && errorRate > spec.policy.maxErrorRate) {
          isRegression = true;
          const msg = `Error rate ${(errorRate * 100).toFixed(1)}% exceeded ceiling ${(spec.policy.maxErrorRate * 100).toFixed(1)}%`;
          scenarioViolations.push(msg);
          globalViolations.push({ scenarioId: spec.scenarioId, violation: msg, blocking: isBlocking });
        }
        if (spec.policy?.maxMedianLatencyMs !== undefined && medianLatencyMs !== undefined && medianLatencyMs > spec.policy.maxMedianLatencyMs) {
          isRegression = true;
          const msg = `Median latency ${medianLatencyMs.toFixed(1)}ms exceeded ceiling ${spec.policy.maxMedianLatencyMs}ms`;
          scenarioViolations.push(msg);
          globalViolations.push({ scenarioId: spec.scenarioId, violation: msg, blocking: isBlocking });
        }
        if (spec.policy?.maxTimeoutRate !== undefined && timeoutRate > spec.policy.maxTimeoutRate) {
          isRegression = true;
          const msg = `Timeout rate ${(timeoutRate * 100).toFixed(1)}% exceeded ceiling ${(spec.policy.maxTimeoutRate * 100).toFixed(1)}%`;
          scenarioViolations.push(msg);
          globalViolations.push({ scenarioId: spec.scenarioId, violation: msg, blocking: isBlocking });
        }
      } else if (expectedOutcome === 'failure_reproduced') {
        const requiredMinError = spec.policy?.minErrorRate ?? 0.5;
        if (errorRate < requiredMinError) {
          isRegression = true;
          const msg = `Expected failure was not reproduced: observed failure rate ${(errorRate * 100).toFixed(1)}% is below expected ${(requiredMinError * 100).toFixed(1)}%`;
          scenarioViolations.push(msg);
          globalViolations.push({ scenarioId: spec.scenarioId, violation: msg, blocking: isBlocking });
        }
      }

      // Baseline Comparative Evaluation
      let baselineDiff: CiBaselineDiff | undefined;
      if (resolvedBaselineRunId && resolvedBaselineRunId !== lastRun.id) {
        try {
          const comp = await client.createComparison({
            referenceRunId: resolvedBaselineRunId,
            candidateRunId: lastRun.id,
            mode: 'baseline_vs_faulted',
            bestEffort: true,
          });

          if (comp) {
            const latMetric = comp.metrics?.find((m: any) => m.metric === 'medianLatency');
            const errMetric = comp.metrics?.find((m: any) => m.metric === 'errorRate');

            baselineDiff = {
              baselineRunId: resolvedBaselineRunId,
              latencyDeltaMs: latMetric?.absoluteDiff ?? undefined,
              latencyDeltaPercent: latMetric?.relativeDiffPercent ?? undefined,
              errorRateDelta: errMetric?.absoluteDiff ?? undefined,
              classification: comp.classification,
            };

            if (spec.policy?.latencyIncreaseLimitMs !== undefined && baselineDiff.latencyDeltaMs !== undefined) {
              if (baselineDiff.latencyDeltaMs > spec.policy.latencyIncreaseLimitMs) {
                isRegression = true;
                const msg = `Latency increase +${baselineDiff.latencyDeltaMs.toFixed(1)}ms exceeded allowed baseline limit +${spec.policy.latencyIncreaseLimitMs}ms`;
                scenarioViolations.push(msg);
                globalViolations.push({ scenarioId: spec.scenarioId, violation: msg, blocking: isBlocking });
              }
            }

            if (comp.classification === 'regressed' && isBlocking) {
              const findingTitles = comp.findings?.map((f: any) => f.title).join('; ') || 'Threshold violated';
              scenarioWarnings.push(`Comparison classified run as regressed: ${findingTitles}`);
            }
          }
        } catch (err: any) {
          scenarioWarnings.push(`Could not compute baseline comparison: ${err.message}`);
        }
      }

      // If this scenario was the designated baseline, save its run ID
      if (spec.scenarioId === config.baseline?.scenarioId && !resolvedBaselineRunId) {
        resolvedBaselineRunId = lastRun.id;
        output.info(`[CI Baseline] Setting newly completed run ${lastRun.id} as reference baseline for subsequent scenarios.`);
      }

      const scenarioPassed = scenarioViolations.length === 0;
      scenarioResults.push({
        scenarioId: spec.scenarioId,
        name: spec.name || spec.scenarioId,
        blocking: isBlocking,
        runId: lastRun.id,
        status: scenarioPassed ? 'passed' : 'failed',
        isRegression,
        executionStatus: lastRun.status,
        durationMs: attemptDuration,
        trials: sampleCount,
        actualMetrics,
        baselineDiff,
        violations: scenarioViolations,
        warnings: scenarioWarnings,
        cleanupStatus,
        attempts: scenarioAttempts,
      });

      if (scenarioPassed) {
        output.success(`  ✓ PASSED: ${spec.scenarioId} (Median: ${medianLatencyMs?.toFixed(1) || '0'}ms, Errors: ${(errorRate * 100).toFixed(0)}%)`);
      } else {
        output.error(`  ✗ FAILED: ${spec.scenarioId} — ${scenarioViolations.join('; ')}`);
        if (config.execution?.stopOnFirstFailure && isBlocking) {
          output.warn(`[CI] Stopping on first failure as configured.`);
          break;
        }
      }
    }
  } catch (err: any) {
    if (err instanceof CliConnectionError) {
      output.error(`[CI Dependency Error] ${err.message}`);
      return {
        report: buildFinalReport(
          config,
          startedAt,
          startTime,
          'FAILED_INFRASTRUCTURE',
          EXIT_CODES.DEPENDENCY_UNAVAILABLE,
          scenarioResults,
          globalViolations,
          globalWarnings,
          engineVersion,
          apiVersion
        ),
        exitCode: EXIT_CODES.DEPENDENCY_UNAVAILABLE,
      };
    }

    output.error(`[CI Unexpected Error] ${err.message}`);
    infrastructureFailed = true;
  } finally {
    process.removeListener('SIGINT', handleSignal);
    process.removeListener('SIGTERM', handleSignal);
  }

  // --------------------------------------------------------------------------
  // 5. Final Report Construction & Decision
  // --------------------------------------------------------------------------
  let overallDecision: 'PASSED' | 'FAILED_REGRESSION' | 'FAILED_INFRASTRUCTURE' | 'FAILED_DEPENDENCY' | 'TIMEOUT' | 'CANCELLED';
  let exitCode: ExitCode;

  if (isCancelled) {
    overallDecision = 'CANCELLED';
    exitCode = EXIT_CODES.CANCELLED;
  } else if (isTimedOut) {
    overallDecision = 'TIMEOUT';
    exitCode = EXIT_CODES.TIMEOUT;
  } else if (infrastructureFailed) {
    overallDecision = 'FAILED_INFRASTRUCTURE';
    exitCode = EXIT_CODES.EXECUTION_ERROR;
  } else {
    const blockingViolations = globalViolations.filter((v) => v.blocking);
    if (blockingViolations.length > 0) {
      overallDecision = 'FAILED_REGRESSION';
      exitCode = EXIT_CODES.REGRESSION_DETECTED;
    } else {
      overallDecision = 'PASSED';
      exitCode = EXIT_CODES.SUCCESS;
    }
  }

  const report = buildFinalReport(
    config,
    startedAt,
    startTime,
    overallDecision,
    exitCode,
    scenarioResults,
    globalViolations,
    globalWarnings,
    engineVersion,
    apiVersion
  );

  // Save reports
  if (config.reporting) {
    try {
      const saved = saveCiReports(report, config.reporting);
      if (saved.markdownSaved) output.info(`[CI] Markdown report exported to: ${saved.markdownSaved}`);
      if (saved.jsonSaved) output.info(`[CI] JSON report exported to: ${saved.jsonSaved}`);
    } catch (err: any) {
      output.warn(`[CI] Failed to write report files: ${err.message}`);
    }
  }

  // Print Summary Table
  if (!options.json && config.reporting?.summaryTable !== false) {
    output.info(`\n================================================================`);
    output.info(`                    NETREPLAY CI SUMMARY                        `);
    output.info(`================================================================`);
    output.info(`Suite: ${config.name} | Duration: ${report.totalDurationSeconds}s`);
    output.info(`Decision: ${report.overallDecision} (Exit Code: ${report.exitCode})`);
    output.info(`Scenarios: ${report.totalScenarios} total, ${report.passedScenarios} passed, ${report.failedScenarios} failed\n`);

    scenarioResults.forEach((s) => {
      const mark = s.status === 'passed' ? '✓' : '✗';
      const role = s.blocking ? '[BLOCK]' : '[INFO]';
      const med = s.actualMetrics?.medianLatencyMs !== undefined ? `${s.actualMetrics.medianLatencyMs.toFixed(1)}ms` : 'N/A';
      const errs = s.actualMetrics?.errorRate !== undefined ? `${(s.actualMetrics.errorRate * 100).toFixed(0)}%` : 'N/A';
      output.info(` ${mark} ${s.scenarioId.padEnd(25)} ${role.padEnd(8)} Med: ${med.padEnd(9)} Err: ${errs.padEnd(6)} -> ${s.status.toUpperCase()}`);
    });

    if (globalViolations.length > 0) {
      output.info(`\nViolations:`);
      globalViolations.forEach((v) => {
        const flag = v.blocking ? '[BLOCKING]' : '[WARNING]';
        output.info(`  • ${flag} ${v.scenarioId}: ${v.violation}`);
      });
    }
    output.info(`================================================================\n`);
  }

  return { report, exitCode };
}

async function pollRunCompletion(client: CliApiClient, runId: string, timeoutMs: number): Promise<any> {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    const run = await client.getRun(runId);
    if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') {
      return run;
    }
    await new Promise((r) => setTimeout(r, 600));
  }
  throw new CliTimeoutError(`Run ${runId} timed out after ${timeoutMs}ms.`, timeoutMs);
}

function buildFinalReport(
  config: NetReplayCiConfig,
  startedAt: string,
  startTime: number,
  overallDecision: 'PASSED' | 'FAILED_REGRESSION' | 'FAILED_INFRASTRUCTURE' | 'FAILED_DEPENDENCY' | 'TIMEOUT' | 'CANCELLED',
  exitCode: ExitCode,
  scenarios: CiScenarioResult[],
  violations: Array<{ scenarioId: string; violation: string; blocking: boolean }>,
  warnings: string[],
  engineVersion: string,
  apiVersion: string
): CiExecutionReport {
  const finishedAt = new Date().toISOString();
  const totalDurationSeconds = Math.round((performance.now() - startTime) / 10) / 100;

  const passedScenarios = scenarios.filter((s) => s.status === 'passed').length;
  const failedScenarios = scenarios.filter((s) => s.status === 'failed' || s.status === 'error').length;
  const skippedScenarios = scenarios.filter((s) => s.status === 'skipped').length;

  return {
    version: '1.0',
    configName: config.name || 'NetReplay CI Suite',
    startedAt,
    finishedAt,
    totalDurationSeconds,
    overallDecision,
    exitCode,
    gitCommit: process.env.GITHUB_SHA || process.env.GIT_COMMIT,
    gitBranch: process.env.GITHUB_REF_NAME || process.env.GIT_BRANCH,
    engineVersion,
    apiVersion,
    totalScenarios: scenarios.length,
    passedScenarios,
    failedScenarios,
    skippedScenarios,
    scenarios,
    violations,
    warnings,
  };
}
