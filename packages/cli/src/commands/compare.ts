import * as fs from 'node:fs';
import * as path from 'node:path';
import type { CliCommandContext } from '../types.js';
import { EXIT_CODES, type ExitCode } from '../exit-codes.js';

export async function handleCompareCommand(
  args: string[],
  ctx: CliCommandContext
): Promise<ExitCode> {
  const subAction = args[0];

  // --- Subaction: list ---
  if (subAction === 'list') {
    let mode: string | undefined;
    let classification: string | undefined;
    let limit = 15;
    let page = 1;

    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--mode') {
        mode = args[i + 1];
        i++;
      } else if (args[i] === '--classification') {
        classification = args[i + 1];
        i++;
      } else if (args[i] === '--limit' || args[i] === '-l') {
        limit = parseInt(args[i + 1] || '15', 10);
        i++;
      } else if (args[i] === '--page') {
        page = parseInt(args[i + 1] || '1', 10);
        i++;
      }
    }

    const res = await ctx.client.listComparisons({ mode, classification, limit, page });

    if (ctx.options.json) {
      ctx.output.json(res);
      return EXIT_CODES.SUCCESS;
    }

    ctx.output.info(
      ctx.output.bold(`\nHistorical Experiment Comparisons (Page ${res.page} of ${res.totalPages}, Total: ${res.total}):\n`)
    );

    const rows = (res.items || []).map((c: any) => {
      let classStr = c.classification;
      if (c.classification === 'improved') classStr = ctx.output.green('improved');
      else if (c.classification === 'regressed') classStr = ctx.output.red('regressed');
      else if (c.classification === 'unchanged') classStr = ctx.output.cyan('unchanged');
      else classStr = ctx.output.yellow('inconclusive');

      return [
        c.id,
        c.mode,
        c.referenceRunId.slice(0, 10),
        c.candidateRunId.slice(0, 10),
        classStr,
        c.isCompatible ? ctx.output.green('yes') : ctx.output.red('no'),
        new Date(c.createdAt).toLocaleString(),
      ];
    });

    ctx.output.table(
      ['Comparison ID', 'Mode', 'Ref Run', 'Cand Run', 'Result', 'Compatible', 'Created At'],
      rows
    );
    return EXIT_CODES.SUCCESS;
  }

  // --- Subaction: get ---
  if (subAction === 'get') {
    const comparisonId = args[1];
    if (!comparisonId || comparisonId.startsWith('-')) {
      ctx.output.error('Comparison ID is required. Usage: netreplay compare get <comparison-id>');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    const res = await ctx.client.getComparison(comparisonId);

    if (ctx.options.json) {
      ctx.output.json(res);
      return EXIT_CODES.SUCCESS;
    }

    renderComparisonOutput(res, ctx);
    return EXIT_CODES.SUCCESS;
  }

  // --- Subaction: report ---
  if (subAction === 'report') {
    const comparisonId = args[1];
    if (!comparisonId || comparisonId.startsWith('-')) {
      ctx.output.error('Comparison ID is required. Usage: netreplay compare report <comparison-id> [options]');
      return EXIT_CODES.INVALID_ARGUMENTS;
    }

    let format: 'markdown' | 'json' = 'markdown';
    let outputPath: string | undefined;

    for (let i = 2; i < args.length; i++) {
      if (args[i] === '--format') {
        const fmt = (args[i + 1] || '').toLowerCase();
        if (fmt === 'json' || fmt === 'markdown') {
          format = fmt;
        }
        i++;
      } else if (args[i] === '--output' || args[i] === '-o') {
        outputPath = args[i + 1];
        i++;
      }
    }

    const reportText = await ctx.client.getComparisonReport(comparisonId, format);

    if (outputPath) {
      const resolved = path.resolve(process.cwd(), outputPath);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      fs.writeFileSync(resolved, reportText, 'utf8');
      ctx.output.success(`Comparison report exported to: ${ctx.output.cyan(resolved)}`);
      return EXIT_CODES.SUCCESS;
    }

    // Print directly
    process.stdout.write(reportText + '\n');
    return EXIT_CODES.SUCCESS;
  }

  // --- Default: Compare Two Runs ---
  // Usage: netreplay compare <ref-run-id> <cand-run-id> [options]
  const refRunId = args[0];
  const candRunId = args[1];

  if (!refRunId || refRunId.startsWith('-') || !candRunId || candRunId.startsWith('-')) {
    ctx.output.error(
      'Two run IDs are required.\nUsage: netreplay compare <reference-run-id> <candidate-run-id> [options]\n\n' +
      'Options:\n' +
      '  --mode <mode>                    Comparison mode (baseline_vs_faulted, before_vs_after, original_vs_replay, minimization, benchmark_regression)\n' +
      '  --latency-threshold-ms <ms>       Absolute latency regression ceiling (default: 50)\n' +
      '  --latency-threshold-percent <pct> Relative latency regression percentage (default: 20)\n' +
      '  --error-rate-threshold <rate>     Error rate regression threshold (default: 0.05)\n' +
      '  --timeout-rate-threshold <rate>   Timeout rate regression threshold (default: 0.05)\n' +
      '  --best-effort                    Allow comparison even if targets or profiles differ\n' +
      '  --exit-on-regression             Exit with status 1 if candidate regressed (CI integration)\n' +
      '  --export <path>                  Export formatted Markdown report to path\n' +
      '  --json                           Output structured JSON\n'
    );
    return EXIT_CODES.INVALID_ARGUMENTS;
  }

  let mode = 'baseline_vs_faulted';
  let bestEffort = false;
  let exitOnRegression = false;
  let exportPath: string | undefined;
  const thresholds: Record<string, any> = {};

  for (let i = 2; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--mode') {
      mode = args[i + 1] || mode;
      i++;
    } else if (arg === '--best-effort') {
      bestEffort = true;
    } else if (arg === '--exit-on-regression') {
      exitOnRegression = true;
    } else if (arg === '--export') {
      exportPath = args[i + 1];
      i++;
    } else if (arg === '--latency-threshold-ms') {
      thresholds.latencyThresholdMs = parseFloat(args[i + 1] || '50');
      i++;
    } else if (arg === '--latency-threshold-percent') {
      thresholds.latencyThresholdPercent = parseFloat(args[i + 1] || '20');
      i++;
    } else if (arg === '--error-rate-threshold') {
      thresholds.errorRateThreshold = parseFloat(args[i + 1] || '0.05');
      i++;
    } else if (arg === '--timeout-rate-threshold') {
      thresholds.timeoutRateThreshold = parseFloat(args[i + 1] || '0.05');
      i++;
    } else if (arg === '--reproduction-tolerance') {
      thresholds.reproductionTolerance = parseFloat(args[i + 1] || '0.10');
      i++;
    }
  }

  ctx.output.info(
    `Evaluating experiment comparison: Reference ${ctx.output.cyan(refRunId)} vs Candidate ${ctx.output.cyan(candRunId)} (Mode: ${mode})...`
  );

  const comparison = await ctx.client.createComparison({
    referenceRunId: refRunId,
    candidateRunId: candRunId,
    mode,
    thresholds,
    bestEffort,
  });

  if (exportPath) {
    const reportText = await ctx.client.getComparisonReport(comparison.id, 'markdown');
    const resolved = path.resolve(process.cwd(), exportPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, reportText, 'utf8');
    ctx.output.success(`Exported comparison report to: ${ctx.output.cyan(resolved)}`);
  }

  if (ctx.options.json) {
    ctx.output.json(comparison);
  } else {
    renderComparisonOutput(comparison, ctx);
  }

  if (exitOnRegression && comparison.classification === 'regressed') {
    ctx.output.warn(
      `Exiting with failure code 1 because --exit-on-regression is enabled and run was classified as REGRESSED.`
    );
    return EXIT_CODES.OPERATION_FAILED;
  }

  return EXIT_CODES.SUCCESS;
}

function renderComparisonOutput(c: any, ctx: CliCommandContext) {
  let badge = c.classification.toUpperCase();
  if (c.classification === 'improved') badge = ctx.output.green(`🟢 IMPROVED`);
  else if (c.classification === 'regressed') badge = ctx.output.red(`🔴 REGRESSED`);
  else if (c.classification === 'unchanged') badge = ctx.output.cyan(`⚪ UNCHANGED`);
  else badge = ctx.output.yellow(`🟡 INCONCLUSIVE`);

  ctx.output.info(ctx.output.bold(`\n======================================================`));
  ctx.output.info(ctx.output.bold(`  NetReplay Experiment Comparison: ${badge}`));
  ctx.output.info(ctx.output.bold(`======================================================\n`));

  ctx.output.info(`${ctx.output.bold('Comparison ID:')}  ${c.id}`);
  ctx.output.info(`${ctx.output.bold('Comparison Mode:')} ${c.mode}`);
  ctx.output.info(`${ctx.output.bold('Reference Run:')}   ${c.referenceRunId} (N = ${c.referenceRun?.sampleCount ?? '?'})`);
  ctx.output.info(`${ctx.output.bold('Candidate Run:')}   ${c.candidateRunId} (N = ${c.candidateRun?.sampleCount ?? '?'})`);
  ctx.output.info(`${ctx.output.bold('Summary:')}         ${c.summary}\n`);

  if (!c.isCompatible) {
    ctx.output.warn(`⚠️ Compatibility Notice: ${c.incompatibilityReason}`);
  }

  if (c.compatibilityWarnings && c.compatibilityWarnings.length > 0) {
    for (const w of c.compatibilityWarnings) {
      ctx.output.warn(`⚠️  ${w}`);
    }
    ctx.output.info('');
  }

  // Metric Variance Table
  if (c.metrics && c.metrics.length > 0) {
    ctx.output.info(ctx.output.bold('Metric Variances & Observed Differences:'));
    const rows = c.metrics.map((m: any) => {
      const refStr = m.referenceValue !== null ? `${m.referenceValue}${m.unit}` : 'N/A';
      const candStr = m.candidateValue !== null ? `${m.candidateValue}${m.unit}` : 'N/A';
      const absStr = m.absoluteDiff !== null ? `${m.absoluteDiff >= 0 ? '+' : ''}${m.absoluteDiff}${m.unit}` : 'N/A';
      const relStr = m.relativeDiffPercent !== null ? `${m.relativeDiffPercent >= 0 ? '+' : ''}${m.relativeDiffPercent}%` : 'N/A';

      let status = m.status;
      if (m.status === 'regressed') status = ctx.output.red('regressed');
      else if (m.status === 'improved') status = ctx.output.green('improved');
      else if (m.status === 'unchanged') status = ctx.output.cyan('unchanged');
      else status = ctx.output.yellow('inconclusive');

      return [m.label, refStr, candStr, absStr, relStr, status];
    });

    ctx.output.table(
      ['Metric', 'Reference', 'Candidate', 'Absolute Δ', 'Relative Δ', 'Status'],
      rows
    );
  }

  // Findings & Triggered Rules
  if (c.findings && c.findings.length > 0) {
    ctx.output.info(ctx.output.bold('\nRegression Findings & Threshold Violations:'));
    for (const f of c.findings) {
      const icon = f.isRegression ? ctx.output.red('✖ REGRESSION:') : ctx.output.green('✔ FINDING:');
      ctx.output.info(`  ${icon} ${f.title} (${f.rule})`);
      ctx.output.info(`    Observed: ${f.diffText} | Configured: ${f.thresholdText}`);
      ctx.output.info(`    ${f.description}\n`);
    }
  }

  // Statistical Tests
  if (c.statisticalTests && c.statisticalTests.length > 0) {
    ctx.output.info(ctx.output.bold('Inferential Statistical Hypothesis Tests:'));
    for (const st of c.statisticalTests) {
      const sig = st.statisticallySignificant
        ? ctx.output.green('STATISTICALLY SIGNIFICANT')
        : ctx.output.yellow('NOT SIGNIFICANT');
      ctx.output.info(`  • ${st.testName} (${st.metric}): [${sig}]`);
      ctx.output.info(`    p = ${st.pValue} (α = ${st.alpha}) | Test Stat: ${st.statistic}`);
      ctx.output.info(`    Interpretation: ${st.interpretation}\n`);
    }
  }

  ctx.output.info(
    ctx.output.dim('Note: Observed differences reflect empirical performance under test conditions. Correlation does not prove single-cause attribution without fault minimization.\n')
  );
}
