import type { CliCommandContext } from '../types.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';

export async function handleBenchmarksCommand(
  args: string[],
  ctx: CliCommandContext
): Promise<ExitCode> {
  const subAction = args[0] || 'list';

  // --- 1. List Benchmark Scenarios ---
  if (subAction === 'list') {
    const res: any = await ctx.client.listBenchmarks();
    const scenarios = Array.isArray(res) ? res : (res.scenarios || []);

    if (ctx.options.json) {
      ctx.output.json(res);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(ctx.output.bold('\nAvailable Benchmark Evaluation Scenarios:\n'));
    const rows = scenarios.map((s: any) => [
      s.id,
      s.name,
      s.category,
      `${s.defaultWarmupTrials}w / ${s.defaultMeasuredTrials}m`,
      s.description.length > 55 ? `${s.description.slice(0, 52)}...` : s.description,
    ]);

    ctx.output.table(['Scenario ID', 'Name', 'Category', 'Trials (w/m)', 'Description'], rows);
    return EXIT_CODES.SUCCESS;
  }

  // --- 2. Run Benchmark Scenario ---
  if (subAction === 'run') {
    const scenarioId = args[1];
    if (!scenarioId || scenarioId.startsWith('-')) {
      ctx.output.error('Scenario ID is required. Usage: netreplay benchmarks run <scenario-id>');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    let warmupTrials: number | undefined = undefined;
    let measuredTrials: number | undefined = undefined;
    let noWait = false;

    for (let i = 2; i < args.length; i++) {
      if (args[i] === '--warmup') {
        warmupTrials = parseInt(args[i + 1] || '2', 10);
        i++;
      } else if (args[i] === '--measured') {
        measuredTrials = parseInt(args[i + 1] || '10', 10);
        i++;
      } else if (args[i] === '--no-wait') {
        noWait = true;
      }
    }

    ctx.output.info(`Queueing benchmark evaluation scenario '${scenarioId}'...`);
    const initialRun = await ctx.client.runBenchmark(scenarioId, {
      warmupTrials,
      measuredTrials,
    });

    if (ctx.options.json && noWait) {
      ctx.output.json(initialRun);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(
      `${ctx.output.bold('Benchmark Run Started:')} ID ${ctx.output.cyan(initialRun.id)} (Status: ${initialRun.status})`
    );

    if (noWait) {
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(ctx.output.dim('Waiting for multi-trial benchmark phases to execute...'));
    const startTime = Date.now();
    const maxPollMs = Math.max(ctx.options.timeoutMs, 120000);

    while (true) {
      await new Promise((r) => setTimeout(r, 600));

      if (Date.now() - startTime > maxPollMs) {
        ctx.output.error(`Benchmark run timed out after ${Math.round(maxPollMs / 1000)}s.`);
        return EXIT_CODES.TIMEOUT;
      }

      const run = await ctx.client.getBenchmark(initialRun.id);

      if (['completed', 'failed', 'cancelled'].includes(run.status)) {
        const outcome = run.summary?.evaluationOutcome || run.evaluationVerdict || 'unknown';
        const isPass = outcome.toLowerCase() === 'pass';
        const outcomeReason = run.summary?.outcomeReason || run.outcomeRationale || '-';

        if (ctx.options.json) {
          ctx.output.json(run);
        } else {
          ctx.output.info(ctx.output.bold(`\nBenchmark Finished: ${run.scenarioId}\n`));
          ctx.output.info(`- Status:         ${run.status.toUpperCase()}`);
          ctx.output.info(`- Verdict:        ${isPass ? ctx.output.green('PASS') : ctx.output.red('FAIL')}`);
          ctx.output.info(`- Rationale:      ${outcomeReason}`);
          const ov = run.summary?.overhead;
          if (ov) {
            ctx.output.info(`- Direct Median:  ${ov.directMedianMs !== null && ov.directMedianMs !== undefined ? `${ov.directMedianMs.toFixed(2)}ms` : '-'}`);
            ctx.output.info(`- Clean Proxy:    ${ov.cleanMedianMs !== null && ov.cleanMedianMs !== undefined ? `${ov.cleanMedianMs.toFixed(2)}ms` : '-'}`);
            ctx.output.info(`- Proxy Overhead: ${ov.proxyOverheadMs !== null && ov.proxyOverheadMs !== undefined ? `${ov.proxyOverheadMs.toFixed(2)}ms` : '-'}`);
            if (ov.faultLatencyIncreaseMs !== null && ov.faultLatencyIncreaseMs !== undefined) {
              ctx.output.info(`- Fault Delta:    ${ov.faultLatencyIncreaseMs.toFixed(2)}ms`);
            }
          }
          if (run.summary?.reproductionRate !== null && run.summary?.reproductionRate !== undefined) {
            ctx.output.info(`- Repro Rate:     ${Math.round(run.summary.reproductionRate * 100)}%`);
          }
          ctx.output.info(`- Cleanup:        ${run.cleanupStatus === 'cleaned' ? ctx.output.green('CLEANED') : ctx.output.red(run.cleanupStatus)}`);
        }

        const isSuccess = run.status === 'completed' && isPass;
        return isSuccess ? EXIT_CODES.SUCCESS : EXIT_CODES.OPERATION_FAILED;
      }
    }
  }

  ctx.output.error(`Unknown benchmarks action '${subAction}'. Expected 'list' or 'run'.`);
  return EXIT_CODES.INVALID_ARGUMENTS;
}
