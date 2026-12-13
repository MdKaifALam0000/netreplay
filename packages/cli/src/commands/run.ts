import type { CliCommandContext } from '../types.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';

export async function handleRunCommand(
  args: string[],
  ctx: CliCommandContext
): Promise<ExitCode> {
  let profileId: string | null = null;
  let noWait = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--profile' || arg === '-p') {
      profileId = args[i + 1] || null;
      i++;
    } else if (arg === '--no-wait') {
      noWait = true;
    } else if (!arg.startsWith('-') && !profileId) {
      profileId = arg;
    }
  }

  if (!profileId) {
    ctx.output.error(
      'Missing required option: --profile <profile-id>. Usage: netreplay run --profile <profile-id> [--no-wait]'
    );
    return EXIT_CODES.INVALID_ARGUMENTS;
  }

  // 1. Submit Run to Real Backend API
  ctx.output.debug(`Submitting experiment run for profile '${profileId}'...`);
  const initialRun = await ctx.client.createRun({ profileId });

  if (ctx.options.json && noWait) {
    ctx.output.json(initialRun);
    return EXIT_CODES.SUCCESS;
  }

  ctx.output.info(
    `${ctx.output.bold('Experiment Run Started:')} ID ${ctx.output.cyan(initialRun.id)} (Status: ${initialRun.status})`
  );

  if (noWait) {
    ctx.output.info(`To check progress later, run: netreplay runs get ${initialRun.id}`);
    return EXIT_CODES.SUCCESS;
  }

  // 2. Poll Status Until Terminal State
  ctx.output.info(ctx.output.dim('Waiting for experiment execution to complete... (Press Ctrl+C to stop following)'));

  let isInterrupted = false;
  const onSigInt = () => {
    isInterrupted = true;
    process.stderr.write('\n');
    ctx.output.warn(
      `Interrupted. Experiment is still executing on server with ID '${initialRun.id}'.`
    );
    ctx.output.info(
      `To inspect status: netreplay runs get ${initialRun.id}\nTo cancel run:    netreplay runs cancel ${initialRun.id}`
    );
    process.exit(EXIT_CODES.INTERRUPTED);
  };

  process.once('SIGINT', onSigInt);

  try {
    const startTime = Date.now();
    const maxPollMs = Math.max(ctx.options.timeoutMs, 60000);

    while (!isInterrupted) {
      await new Promise((r) => setTimeout(r, 400));

      if (Date.now() - startTime > maxPollMs) {
        process.removeListener('SIGINT', onSigInt);
        ctx.output.error(`Polling timed out after ${Math.round(maxPollMs / 1000)}s.`);
        return EXIT_CODES.TIMEOUT;
      }

      const run = await ctx.client.getRun(initialRun.id);

      if (run.status === 'completed') {
        process.removeListener('SIGINT', onSigInt);

        if (ctx.options.json) {
          ctx.output.json(run);
        } else {
          ctx.output.info(ctx.output.bold(`\nExperiment Finished: ${run.id}`));
          ctx.output.info(`- Status:         ${ctx.output.green('COMPLETED')}`);
          if (run.summary) {
            ctx.output.info(`- Total Requests: ${run.summary.totalRequests}`);
            ctx.output.info(`- Success Count:  ${ctx.output.green(String(run.summary.successCount))}`);
            ctx.output.info(`- Failure Count:  ${run.summary.failureCount > 0 ? ctx.output.red(String(run.summary.failureCount)) : '0'}`);
            ctx.output.info(`- Timeout Count:  ${run.summary.timeoutCount > 0 ? ctx.output.yellow(String(run.summary.timeoutCount)) : '0'}`);
            ctx.output.info(`- Median Latency: ${run.summary.medianLatencyMs.toFixed(1)}ms`);
            ctx.output.info(`- Min / Max:      ${run.summary.minLatencyMs.toFixed(1)}ms / ${run.summary.maxLatencyMs.toFixed(1)}ms`);
          }
          ctx.output.info(`\nTo diagnose results: netreplay runs diagnose ${run.id}`);
          ctx.output.info(`To export report:     netreplay runs report ${run.id} --format markdown`);
        }

        const hasFailures = (run.summary?.failureCount ?? 0) > 0 || (run.summary?.timeoutCount ?? 0) > 0;
        return hasFailures ? EXIT_CODES.OPERATION_FAILED : EXIT_CODES.SUCCESS;
      }

      if (run.status === 'failed') {
        process.removeListener('SIGINT', onSigInt);
        if (ctx.options.json) {
          ctx.output.json(run);
        } else {
          ctx.output.error(`Experiment run failed: ${run.errorMessage || 'Unknown error'}`);
          if (run.errorCode) {
            ctx.output.error(`Error Code: ${run.errorCode}`);
          }
        }
        return EXIT_CODES.OPERATION_FAILED;
      }

      if (run.status === 'cancelled') {
        process.removeListener('SIGINT', onSigInt);
        if (ctx.options.json) {
          ctx.output.json(run);
        } else {
          ctx.output.warn(`Experiment run was cancelled.`);
        }
        return EXIT_CODES.INTERRUPTED;
      }
    }
  } finally {
    process.removeListener('SIGINT', onSigInt);
  }

  return EXIT_CODES.INTERRUPTED;
}
