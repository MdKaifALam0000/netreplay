import * as fs from 'node:fs';
import * as path from 'node:path';
import type { CliCommandContext } from '../types.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';

export async function handleRunsCommand(
  args: string[],
  ctx: CliCommandContext
): Promise<ExitCode> {
  const subAction = args[0] || 'list';

  // --- 1. List Runs ---
  if (subAction === 'list') {
    let limit = 15;
    let page = 1;

    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--limit' || args[i] === '-l') {
        limit = parseInt(args[i + 1] || '15', 10);
        i++;
      } else if (args[i] === '--page') {
        page = parseInt(args[i + 1] || '1', 10);
        i++;
      }
    }

    const res = await ctx.client.listRuns(limit, page);

    if (ctx.options.json) {
      ctx.output.json(res);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(ctx.output.bold(`\nExperiment Runs (Page ${res.page} of ${res.totalPages}, Total: ${res.total}):\n`));

    const rows = (res.items || []).map((r: any) => {
      let statusStr = r.status;
      if (r.status === 'completed') statusStr = ctx.output.green('completed');
      else if (r.status === 'failed') statusStr = ctx.output.red('failed');
      else if (r.status === 'cancelled') statusStr = ctx.output.yellow('cancelled');
      else statusStr = ctx.output.cyan(r.status);

      let snapshotName = '-';
      try {
        const snap = JSON.parse(r.configSnapshot);
        snapshotName = snap.profileName || snap.target?.path || '-';
      } catch {
        // fallback
      }

      const median = r.summary?.medianLatencyMs ? `${r.summary.medianLatencyMs.toFixed(1)}ms` : '-';
      const requests = r.summary?.totalRequests
        ? `${r.summary.successCount}/${r.summary.totalRequests}`
        : '-';

      return [r.id, snapshotName, statusStr, median, requests, r.createdAt ? r.createdAt.slice(0, 19).replace('T', ' ') : '-'];
    });

    ctx.output.table(['Run ID', 'Profile / Target', 'Status', 'Median', 'Success / Total', 'Created At'], rows);
    return EXIT_CODES.SUCCESS;
  }

  // --- 2. Get Run Details ---
  if (subAction === 'get') {
    const id = args[1];
    if (!id || id.startsWith('-')) {
      ctx.output.error('Run ID is required. Usage: netreplay runs get <run-id>');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    const run = await ctx.client.getRun(id);

    if (ctx.options.json) {
      ctx.output.json(run);
      return EXIT_CODES.SUCCESS;
    }

    let snapshot: any = {};
    try {
      snapshot = JSON.parse(run.configSnapshot);
    } catch {
      // fallback
    }

    ctx.output.info(ctx.output.bold(`\nExperiment Run: ${run.id}\n`));
    ctx.output.info(`- Status:         ${run.status.toUpperCase()}`);
    ctx.output.info(`- Profile Name:   ${snapshot.profileName || 'Ad-hoc'}`);
    ctx.output.info(`- Engine:         ${snapshot.engine || 'toxiproxy'}`);
    ctx.output.info(`- Target:         ${snapshot.target?.method || 'GET'} ${snapshot.target?.path || '/'}`);
    ctx.output.info(`- Started At:     ${run.startedAt || '-'}`);
    ctx.output.info(`- Finished At:    ${run.finishedAt || '-'}`);

    if (run.errorCode) {
      ctx.output.error(`- Error Code:     ${run.errorCode}`);
      ctx.output.error(`- Error Message:  ${run.errorMessage}`);
    }

    if (run.summary) {
      ctx.output.info(ctx.output.bold('\nMeasurement Summary:'));
      ctx.output.info(`- Total Requests: ${run.summary.totalRequests}`);
      ctx.output.info(`- Success Count:  ${run.summary.successCount}`);
      ctx.output.info(`- Failure Count:  ${run.summary.failureCount}`);
      ctx.output.info(`- Timeout Count:  ${run.summary.timeoutCount}`);
      ctx.output.info(`- Median Latency: ${run.summary.medianLatencyMs.toFixed(1)}ms`);
      ctx.output.info(`- Min / Max:      ${run.summary.minLatencyMs.toFixed(1)}ms / ${run.summary.maxLatencyMs.toFixed(1)}ms`);
    }

    if (run.requests && run.requests.length > 0) {
      ctx.output.info(ctx.output.bold(`\nRecent Probe Telemetry (${run.requests.length} total):`));
      const sampleRows = run.requests.slice(0, 10).map((req: any) => [
        `#${req.requestIndex}`,
        req.outcome === 'success' ? ctx.output.green(req.outcome) : ctx.output.red(req.outcome),
        req.statusCode ?? '-',
        `${req.latencyMs.toFixed(1)}ms`,
        req.errorCategory || '-',
      ]);
      ctx.output.table(['Index', 'Outcome', 'Status Code', 'Latency', 'Error Detail'], sampleRows);
      if (run.requests.length > 10) {
        ctx.output.info(ctx.output.dim(`... and ${run.requests.length - 10} additional request measurements.`));
      }
    }

    ctx.output.info('');
    return EXIT_CODES.SUCCESS;
  }

  // --- 3. Replay Run ---
  if (subAction === 'replay') {
    const id = args[1];
    if (!id || id.startsWith('-')) {
      ctx.output.error('Run ID is required. Usage: netreplay runs replay <run-id> [--no-wait]');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    const noWait = args.includes('--no-wait');

    ctx.output.info(`Replaying experiment snapshot from historical run '${id}'...`);
    const replayRun = await ctx.client.replayRun(id);

    if (ctx.options.json && noWait) {
      ctx.output.json(replayRun);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(
      `${ctx.output.bold('Replay Run Started:')} ID ${ctx.output.cyan(replayRun.id)} (Status: ${replayRun.status})`
    );

    if (noWait) {
      ctx.output.info(`To check progress later, run: netreplay runs get ${replayRun.id}`);
      return EXIT_CODES.SUCCESS;
    }

    // Poll until completion
    ctx.output.info(ctx.output.dim('Waiting for replay execution to complete...'));
    const startTime = Date.now();
    while (true) {
      await new Promise((r) => setTimeout(r, 400));
      if (Date.now() - startTime > ctx.options.timeoutMs) {
        ctx.output.error(`Replay timed out after ${Math.round(ctx.options.timeoutMs / 1000)}s.`);
        return EXIT_CODES.TIMEOUT;
      }
      const poll = await ctx.client.getRun(replayRun.id);
      if (['completed', 'failed', 'cancelled'].includes(poll.status)) {
        if (ctx.options.json) {
          ctx.output.json(poll);
        } else {
          ctx.output.info(`Replay finished with status: ${poll.status.toUpperCase()}`);
          if (poll.summary) {
            ctx.output.info(`Median Latency: ${poll.summary.medianLatencyMs.toFixed(1)}ms (${poll.summary.successCount}/${poll.summary.totalRequests} succeeded)`);
          }
        }
        return poll.status === 'completed' ? EXIT_CODES.SUCCESS : EXIT_CODES.OPERATION_FAILED;
      }
    }
  }

  // --- 4. Cancel Run ---
  if (subAction === 'cancel') {
    const id = args[1];
    if (!id || id.startsWith('-')) {
      ctx.output.error('Run ID is required. Usage: netreplay runs cancel <run-id>');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    ctx.output.info(`Cancelling active experiment run '${id}'...`);
    const cancelled = await ctx.client.cancelRun(id);

    if (ctx.options.json) {
      ctx.output.json(cancelled);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.success(`Run '${id}' cancellation requested (Status: ${cancelled.status}). Fault cleanup triggered.`);
    return EXIT_CODES.SUCCESS;
  }

  // --- 5. Export Report ---
  if (subAction === 'report') {
    const id = args[1];
    if (!id || id.startsWith('-')) {
      ctx.output.error('Run ID is required. Usage: netreplay runs report <run-id> [--format json|markdown] [--output <path>]');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    let format: 'json' | 'markdown' = ctx.options.json ? 'json' : 'markdown';
    let outputPath: string | null = null;
    let overwrite = false;

    for (let i = 2; i < args.length; i++) {
      if (args[i] === '--format') {
        const fmt = (args[i + 1] || '').toLowerCase();
        if (fmt === 'json' || fmt === 'markdown') format = fmt;
        i++;
      } else if (args[i] === '--output' || args[i] === '-o') {
        outputPath = args[i + 1] || null;
        i++;
      } else if (args[i] === '--overwrite' || args[i] === '-f') {
        overwrite = true;
      }
    }

    const report = await ctx.client.getReport(id, format);

    if (outputPath) {
      const resolved = path.resolve(process.cwd(), outputPath);
      if (fs.existsSync(resolved) && !overwrite) {
        ctx.output.error(
          `Destination file already exists: ${resolved}. Pass --overwrite (or -f) to replace it.`
        );
        return EXIT_CODES.INVALID_ARGUMENTS;
      }

      const content = typeof report === 'string' ? report : JSON.stringify(report, null, 2);
      fs.writeFileSync(resolved, content, 'utf8');

      if (ctx.options.json) {
        ctx.output.json({ saved: true, path: resolved, format });
      } else {
        ctx.output.success(`Report saved successfully to: ${resolved}`);
      }
      return EXIT_CODES.SUCCESS;
    }

    if (format === 'json') {
      ctx.output.json(report);
    } else {
      process.stdout.write(typeof report === 'string' ? report : JSON.stringify(report, null, 2));
      process.stdout.write('\n');
    }
    return EXIT_CODES.SUCCESS;
  }

  // --- 6. Diagnose Failure ---
  if (subAction === 'diagnose') {
    const id = args[1];
    if (!id || id.startsWith('-')) {
      ctx.output.error('Run ID is required. Usage: netreplay runs diagnose <run-id> [--regenerate]');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    let forceRegenerate = false;
    let baselineRunId: string | undefined = undefined;

    for (let i = 2; i < args.length; i++) {
      if (args[i] === '--regenerate' || args[i] === '-r') {
        forceRegenerate = true;
      } else if (args[i] === '--baseline') {
        baselineRunId = args[i + 1];
        i++;
      }
    }

    ctx.output.debug(`Generating failure diagnosis for run '${id}'...`);
    const diagnosis = await ctx.client.diagnoseRun(id, { forceRegenerate, baselineRunId });

    if (ctx.options.json) {
      ctx.output.json(diagnosis);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(ctx.output.bold(`\nFailure Diagnosis & Root-Cause Analysis (Run: ${id})\n`));
    ctx.output.info(`- Status:               ${diagnosis.status.toUpperCase()}`);
    ctx.output.info(`- Confidence:           ${ctx.output.bold(diagnosis.confidence.toUpperCase())}`);
    ctx.output.info(`- Confidence Rationale: ${diagnosis.confidenceRationale}`);
    ctx.output.info(`- Summary:              ${ctx.output.yellow(diagnosis.summary)}`);

    if (diagnosis.findings && diagnosis.findings.length > 0) {
      ctx.output.info(ctx.output.bold('\nConfirmed Empirical Observations:'));
      for (const f of diagnosis.findings) {
        ctx.output.info(`  ${ctx.output.green('✔')} [${f.category}] ${ctx.output.bold(f.title)}`);
        ctx.output.info(`    ${f.description}`);
        if (f.evidence && f.evidence.length > 0) {
          ctx.output.info(`    Evidence: ${ctx.output.dim(f.evidence.join('; '))}`);
        }
      }
    }

    if (diagnosis.likelyCauses && diagnosis.likelyCauses.length > 0) {
      ctx.output.info(ctx.output.bold('\nRanked Causal Hypotheses:'));
      for (const c of diagnosis.likelyCauses) {
        ctx.output.info(`  ${ctx.output.yellow(`[Rank #${c.rank}]`)} ${ctx.output.bold(c.hypothesis)} (${c.confidence.toUpperCase()} confidence)`);
        ctx.output.info(`    ${c.explanation}`);
        if (c.supportingEvidence && c.supportingEvidence.length > 0) {
          ctx.output.info(`    Supporting: ${ctx.output.dim(c.supportingEvidence.join('; '))}`);
        }
      }
    }

    if (diagnosis.limitations && diagnosis.limitations.length > 0) {
      ctx.output.info(ctx.output.bold('\nLimitations & Missing Evidence:'));
      for (const lim of diagnosis.limitations) {
        ctx.output.info(`  ${ctx.output.dim('•')} Missing: ${lim.missingEvidence} (${lim.impact})`);
      }
    }

    if (diagnosis.recommendedChecks && diagnosis.recommendedChecks.length > 0) {
      ctx.output.info(ctx.output.bold('\nRecommended Next Debugging Actions:'));
      for (const rc of diagnosis.recommendedChecks) {
        ctx.output.info(`  ${ctx.output.cyan('➜')} ${ctx.output.bold(rc.check)}: ${rc.action}`);
        ctx.output.info(`    Rationale: ${ctx.output.dim(rc.rationale)}`);
      }
    }

    ctx.output.info('');
    return EXIT_CODES.SUCCESS;
  }

  // --- 7. Minimize Faults ---
  if (subAction === 'minimize') {
    const id = args[1];
    if (!id || id.startsWith('-')) {
      ctx.output.error('Run ID is required. Usage: netreplay runs minimize <run-id> [--no-wait]');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    let predicateType = 'deadline_exceeded';
    let deadlineMs = 500;
    let targetStatusCode = 500;
    let minReproductionRate = 0.8;
    let noWait = false;

    for (let i = 2; i < args.length; i++) {
      if (args[i] === '--predicate') {
        predicateType = args[i + 1] || predicateType;
        i++;
      } else if (args[i] === '--deadline-ms') {
        deadlineMs = parseInt(args[i + 1] || '500', 10);
        i++;
      } else if (args[i] === '--status-code') {
        targetStatusCode = parseInt(args[i + 1] || '500', 10);
        predicateType = 'status_5xx';
        i++;
      } else if (args[i] === '--no-wait') {
        noWait = true;
      }
    }

    let predicate: any = { type: predicateType };
    if (predicateType === 'deadline_exceeded') predicate.deadlineMs = deadlineMs;
    if (predicateType === 'status_5xx') predicate.statusCode = targetStatusCode;

    ctx.output.info(`Initializing delta-debugging failure minimization for run '${id}'...`);
    const minJob = await ctx.client.startMinimization(id, {
      predicate,
      minReproductionRate,
      maxAttempts: 15,
      deadlineSeconds: 60,
      trialsPerCandidate: 2,
      finalTrials: 5,
      strategy: 'staged_delta_debugging',
    });

    if (ctx.options.json && noWait) {
      ctx.output.json(minJob);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(
      `${ctx.output.bold('Minimization Job Started:')} ID ${ctx.output.cyan(minJob.id)} (Status: ${minJob.status})`
    );

    if (noWait) {
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(ctx.output.dim('Waiting for delta-debugging search to converge...'));
    const startTime = Date.now();
    while (true) {
      await new Promise((r) => setTimeout(r, 600));
      if (Date.now() - startTime > ctx.options.timeoutMs) {
        ctx.output.error(`Minimization timed out.`);
        return EXIT_CODES.TIMEOUT;
      }
      const poll = await ctx.client.getMinimization(minJob.id);
      if (['completed', 'failed', 'cancelled'].includes(poll.status)) {
        if (ctx.options.json) {
          ctx.output.json(poll);
        } else {
          ctx.output.info(ctx.output.bold(`\nMinimization Finished: ${poll.status.toUpperCase()}`));
          ctx.output.info(`- Original Components:  ${poll.originalComponentsCount}`);
          ctx.output.info(`- Minimized Components: ${ctx.output.green(String(poll.minimizedComponentsCount))}`);
          ctx.output.info(`- Reduction:            ${ctx.output.green(`${(poll.reductionPercentage ?? 0).toFixed(1)}%`)}`);
          ctx.output.info(`- Attempts Used:        ${poll.attemptsUsed}`);
          ctx.output.info(`- Reproduction Rate:    ${Math.round((poll.finalReproductionRate ?? 0) * 100)}%`);
        }
        return poll.status === 'completed' ? EXIT_CODES.SUCCESS : EXIT_CODES.OPERATION_FAILED;
      }
    }
  }

  ctx.output.error(
    `Unknown runs action '${subAction}'. Expected 'list', 'get', 'replay', 'cancel', 'report', 'diagnose', or 'minimize'.`
  );
  return EXIT_CODES.INVALID_ARGUMENTS;
}
