#!/usr/bin/env node
/**
 * NetReplay Benchmark & Evaluation CLI Runner (Step 8)
 *
 * Runs deterministic benchmark scenarios against the local test target and Toxiproxy proxy,
 * measuring fault-injection correctness, reproducibility, minimization quality, and proxy overhead.
 * Generates research-grade Markdown and JSON benchmark reports.
 *
 * Usage:
 *   node scripts/run-benchmarks.mjs
 *   node scripts/run-benchmarks.mjs --scenario=clean_proxy_baseline
 *   node scripts/run-benchmarks.mjs --warmup=2 --trials=10 --output=reports
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Import compiled API services
const { prisma } = await import('../apps/api/dist/services/db.js');
const { benchmarkRunner } = await import('../apps/api/dist/services/benchmark-runner.js');
const { BENCHMARK_SCENARIOS, getScenario } = await import('../apps/api/dist/services/benchmark-scenarios.js');
const { ToxiproxyAdapter } = await import('../packages/toxiproxy/src/index.js');

// Parse CLI flags
const args = process.argv.slice(2);
function getArg(name, defaultValue) {
  const match = args.find((a) => a.startsWith(`--${name}=`));
  if (match) return match.split('=')[1];
  const idx = args.indexOf(`--${name}`);
  if (idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('--')) {
    return args[idx + 1];
  }
  return defaultValue;
}

const scenarioArg = getArg('scenario', 'all');
const warmupArg = getArg('warmup', null);
const trialsArg = getArg('trials', null);
const outputDirArg = getArg('output', 'reports');

const TOXIPROXY_CONTROL = process.env.TOXIPROXY_CONTROL_URL || 'http://127.0.0.1:8474';
const TARGET_DIRECT = process.env.TEST_TARGET_DIRECT_URL || 'http://127.0.0.1:3000';
const TARGET_PROXY = process.env.TEST_TARGET_PROXY_URL || 'http://127.0.0.1:8666';

console.log('========================================================================');
console.log('    NetReplay — Automated Research-Grade Benchmark & Evaluation Suite   ');
console.log('========================================================================\n');

async function checkPrerequisites() {
  process.stdout.write('[1/3] Checking environment readiness...');
  const adapter = new ToxiproxyAdapter({ baseUrl: TOXIPROXY_CONTROL });
  
  try {
    const health = await adapter.checkHealth();
    if (!health.healthy) {
      throw new Error(`Toxiproxy is not healthy at ${TOXIPROXY_CONTROL}`);
    }
  } catch (err) {
    console.error(`\n❌ Toxiproxy control service unreachable at ${TOXIPROXY_CONTROL}: ${err.message}`);
    console.error('   Please run "npm run up" or check docker compose before benchmarking.');
    process.exit(1);
  }

  try {
    const res = await fetch(`${TARGET_DIRECT}/health`);
    if (!res.ok) {
      throw new Error(`Test target returned HTTP ${res.status}`);
    }
  } catch (err) {
    console.error(`\n❌ Test target service unreachable at ${TARGET_DIRECT}: ${err.message}`);
    console.error('   Please run "npm run up" or "npm run target:start" before benchmarking.');
    process.exit(1);
  }

  console.log(' [OK]');
  console.log(`      Node: ${process.version} | OS: ${os.platform()} ${os.arch()} | Toxiproxy: ${TOXIPROXY_CONTROL}`);
  console.log(`      Direct Target: ${TARGET_DIRECT} | Proxy: ${TARGET_PROXY}\n`);
}

function fmt(num, suffix = 'ms') {
  if (num === null || num === undefined || isNaN(num)) return 'N/A';
  return `${Number(num).toFixed(2)}${suffix}`;
}

async function runScenario(scenarioDef) {
  const warmup = warmupArg ? parseInt(warmupArg, 10) : scenarioDef.defaultWarmupTrials;
  const measured = trialsArg ? parseInt(trialsArg, 10) : scenarioDef.defaultMeasuredTrials;

  console.log(`------------------------------------------------------------------------`);
  console.log(`▶ Running Scenario: ${scenarioDef.name} [${scenarioDef.id}]`);
  console.log(`  Category: ${scenarioDef.category} | Warm-up: ${warmup} | Measured: ${measured}`);
  console.log(`  Description: ${scenarioDef.description}`);

  const startBenchmarkInput = {
    scenarioId: scenarioDef.id,
    warmupTrials: warmup,
    measuredTrials: measured,
    requestTimeoutMs: scenarioDef.defaultTimeoutMs,
  };

  const startTime = Date.now();

  const run = await prisma.benchmarkRun.create({
    data: {
      scenarioId: scenarioDef.id,
      scenarioName: scenarioDef.name,
      status: 'queued',
      configSnapshot: JSON.stringify({ scenario: scenarioDef, input: startBenchmarkInput }),
      warmupTrials: warmup,
      measuredTrials: measured,
    },
  });

  await benchmarkRunner.execute(run.id, scenarioDef, startBenchmarkInput);

  const completedRun = await prisma.benchmarkRun.findUnique({
    where: { id: run.id },
  });

  if (!completedRun) {
    throw new Error(`Benchmark record ${run.id} disappeared`);
  }

  const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(2);
  const summary = completedRun.summary ? JSON.parse(completedRun.summary) : null;

  const directLatency = summary?.direct?.latency;
  const cleanLatency = summary?.clean?.latency;
  const faultedLatency = summary?.faulted?.latency;
  const overhead = summary?.overhead;
  const minimizationMetrics = summary?.minimization;

  console.log(`\n  Execution Status: ${completedRun.status.toUpperCase()} (${elapsedSec}s)`);
  console.log(`  Evaluation Outcome: ${summary?.evaluationOutcome?.toUpperCase() || 'N/A'}`);
  console.log(`  Outcome Rationale: ${summary?.outcomeReason || completedRun.errorMessage || 'Completed'}`);

  if (directLatency && cleanLatency) {
    console.log(`  Latency Metrics (Median / P95):`);
    console.log(`    - Direct Baseline:  ${fmt(directLatency.median)} / ${fmt(directLatency.p95)} (n=${directLatency.sampleCount})`);
    console.log(`    - Clean Proxy:      ${fmt(cleanLatency.median)} / ${fmt(cleanLatency.p95)} (n=${cleanLatency.sampleCount})`);
    if (faultedLatency) {
      console.log(`    - Faulted Proxy:    ${fmt(faultedLatency.median)} / ${fmt(faultedLatency.p95)} (n=${faultedLatency.sampleCount})`);
    }
  }

  if (overhead) {
    console.log(`  Overhead & Fault Delta:`);
    console.log(`    - Proxy Overhead (Clean - Direct): ${fmt(overhead.proxyOverheadMs)}`);
    if (overhead.faultLatencyIncreaseMs !== null && overhead.faultLatencyIncreaseMs !== undefined) {
      console.log(`    - Fault-Attributable Delta:        ${fmt(overhead.faultLatencyIncreaseMs)}`);
    }
    if (scenarioDef.expectedLatencyIncreaseMs) {
      console.log(`    - Target Delta:                    ${scenarioDef.expectedLatencyIncreaseMs}ms (Tolerance: ±${scenarioDef.acceptableTimingToleranceMs || 50}ms)`);
    }
  }

  if (summary?.reproductionRate !== null && summary?.reproductionRate !== undefined) {
    console.log(`  Reproduction Rate: ${(summary.reproductionRate * 100).toFixed(1)}%`);
  }

  if (minimizationMetrics) {
    console.log(`  Minimization Quality:`);
    console.log(`    - Components: ${minimizationMetrics.originalComponentCount} -> ${minimizationMetrics.minimizedComponentCount} (${minimizationMetrics.componentReductionPercent}% reduction)`);
    console.log(`    - Attempts Used: ${minimizationMetrics.attemptsUsed} | Duration: ${minimizationMetrics.durationMs}ms`);
    console.log(`    - Empirical Local Minimum Verified: ${minimizationMetrics.isEmpiricalLocalMinimum ? 'YES' : 'NO'}`);
  }

  console.log(`  Cleanup Outcome: ${completedRun.cleanupStatus.toUpperCase()}`);
  return { record: completedRun, summary };
}

function generateConsolidatedReport(runs) {
  const now = new Date().toISOString();
  let md = `# NetReplay Research-Grade Benchmark & Evaluation Report\n\n`;
  md += `**Generated At**: \`${now}\`  \n`;
  md += `**Platform**: \`${os.platform()} ${os.arch()}\`  \n`;
  md += `**Node Version**: \`${process.version}\`  \n`;
  md += `**Total Scenarios Evaluated**: \`${runs.length}\`  \n\n`;

  md += `## 1. Executive Summary\n\n`;
  md += `This report evaluates the NetReplay network failure reproduction engine across four critical dimensions:\n`;
  md += `1. **Fault-Injection Correctness**: Timing delta verification (latency, bandwidth degradation) against mathematical expectations.\n`;
  md += `2. **Experiment Reliability**: Reproduction rate and failure predicate consistency across repeated trials.\n`;
  md += `3. **Minimization Quality**: Automated delta-debugging efficiency in isolating necessary failure-inducing fault components.\n`;
  md += `4. **Execution Overhead**: Baseline proxy overhead separated from intentional network faults.\n\n`;

  md += `## 2. Multi-Scenario Results Matrix\n\n`;
  md += `| Scenario ID | Name | Outcome | Reproduction Rate | Clean Proxy Overhead | Fault Latency Delta | Cleanup |\n`;
  md += `| :--- | :--- | :---: | :---: | :---: | :---: | :---: |\n`;

  for (const { record: r, summary: s } of runs) {
    const overhead = s?.overhead;
    const repRate = s?.reproductionRate !== null && s?.reproductionRate !== undefined ? `${(s.reproductionRate * 100).toFixed(1)}%` : 'N/A';
    const proxyOverhead = overhead && overhead.proxyOverheadMs !== null ? `${overhead.proxyOverheadMs.toFixed(2)}ms` : 'N/A';
    const faultDelta = overhead && overhead.faultLatencyIncreaseMs !== null && overhead.faultLatencyIncreaseMs !== undefined
      ? `${overhead.faultLatencyIncreaseMs.toFixed(2)}ms`
      : 'N/A';
    const outcomeBadge = s?.evaluationOutcome === 'pass' ? 'PASS' : s?.evaluationOutcome === 'fail' ? 'FAIL' : 'INCONCLUSIVE';

    md += `| \`${r.scenarioId}\` | ${r.scenarioName} | **${outcomeBadge}** | ${repRate} | ${proxyOverhead} | ${faultDelta} | ${r.cleanupStatus.toUpperCase()} |\n`;
  }

  md += `\n## 3. Detailed Scenario Breakdowns\n\n`;

  for (const { record: r, summary: s } of runs) {
    const direct = s?.direct?.latency;
    const clean = s?.clean?.latency;
    const faulted = s?.faulted?.latency;
    const overhead = s?.overhead;
    const min = s?.minimization;

    md += `### Scenario: ${r.scenarioName} (\`${r.scenarioId}\`)\n\n`;
    md += `- **Outcome**: **${s?.evaluationOutcome?.toUpperCase() || 'N/A'}**\n`;
    md += `- **Rationale**: ${s?.outcomeReason || 'Execution finished'}\n`;
    md += `- **Warm-up Trials**: ${r.warmupTrials} (excluded from statistical aggregates)\n`;
    md += `- **Measured Trials**: ${r.measuredTrials}\n`;
    md += `- **Cleanup Status**: \`${r.cleanupStatus}\`\n\n`;

    if (direct && clean) {
      md += `#### Latency Distribution Comparison\n\n`;
      md += `| Phase | Sample Count | Min (ms) | Median / P50 (ms) | P90 (ms) | P95 (ms) | Max (ms) | Std Dev (ms) |\n`;
      md += `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |\n`;
      md += `| Direct Baseline | ${direct.sampleCount} | ${fmt(direct.min, '')} | ${fmt(direct.median, '')} | ${fmt(direct.p90, '')} | ${fmt(direct.p95, '')} | ${fmt(direct.max, '')} | ${fmt(direct.stdDev, '')} |\n`;
      md += `| Clean Proxy | ${clean.sampleCount} | ${fmt(clean.min, '')} | ${fmt(clean.median, '')} | ${fmt(clean.p90, '')} | ${fmt(clean.p95, '')} | ${fmt(clean.max, '')} | ${fmt(clean.stdDev, '')} |\n`;
      if (faulted) {
        md += `| Faulted Proxy | ${faulted.sampleCount} | ${fmt(faulted.min, '')} | ${fmt(faulted.median, '')} | ${fmt(faulted.p90, '')} | ${fmt(faulted.p95, '')} | ${fmt(faulted.max, '')} | ${fmt(faulted.stdDev, '')} |\n`;
      }
      md += `\n`;
    }

    if (overhead) {
      md += `#### Attribution & Overhead Analysis\n\n`;
      md += `- **Direct-to-Clean Proxy Overhead**: \`${fmt(overhead.proxyOverheadMs)}\`\n`;
      if (overhead.faultLatencyIncreaseMs !== null && overhead.faultLatencyIncreaseMs !== undefined) {
        md += `- **Fault-Attributable Median Delta**: \`${fmt(overhead.faultLatencyIncreaseMs)}\`\n`;
      }
      md += `\n`;
    }

    if (min) {
      md += `#### Minimization Quality Evaluation\n\n`;
      md += `- **Component Reduction**: \`${min.originalComponentCount}\` original fault components -> \`${min.minimizedComponentCount}\` minimal fault components (**${min.componentReductionPercent}% reduction**)\n`;
      md += `- **Minimizer Evaluation Attempts**: \`${min.attemptsUsed}\`\n`;
      md += `- **Total Search Duration**: \`${min.durationMs}ms\`\n`;
      md += `- **Reproduction Re-verified**: \`${min.reproductionVerified ? 'YES' : 'NO'}\`\n`;
      md += `- **Empirical Local Minimum Validated**: \`${min.isEmpiricalLocalMinimum ? 'YES (No single-component removal preserves failure)' : 'NO'}\`\n\n`;
    }
  }

  md += `## 4. Methodology & Statistical Rigor\n\n`;
  md += `- **Warm-up Exclusion**: All initial warm-up trials (DNS lookup, TCP handshake, socket establishment) are recorded with \`isWarmup: true\` and strictly excluded from statistical metrics.\n`;
  md += `- **Percentile Definition**: P50, P90, and P95 are computed via standard linear interpolation on sorted measured samples: $R = 1 + P \\times (N - 1)$.\n`;
  md += `- **Overhead Disambiguation**: Proxy latency overhead is computed strictly as $\\Delta_{\\text{proxy}} = \\text{Median}_{\\text{clean}} - \\text{Median}_{\\text{direct}}$. The fault-attributable latency is isolated as $\\Delta_{\\text{fault}} = \\text{Median}_{\\text{faulted}} - \\text{Median}_{\\text{clean}}$.\n`;
  md += `- **Guaranteed Cleanup**: Faults are deleted through Toxiproxy API in a guaranteed \`finally\` block with readiness verification. Any cleanup failure flags \`CLEANUP_FAILED\` and marks the experiment as failed.\n`;
  md += `- **Empirical Local Minimum vs Global Optimality**: Delta-debugging guarantees that the isolated subset is an *empirical 1-minimal configuration* (no single component can be removed without losing failure reproducibility). Because stochastic network schedules cannot be exhaustively proven minimal, NetReplay explicitly labels results as empirical local minima rather than globally minimal.\n\n`;

  md += `## 5. Limitations & Environmental Noise\n\n`;
  md += `1. **OS Process Scheduling Jitter**: On desktop operating systems (Windows/macOS/Linux), CPU contention and garbage collection cycles can introduce transient $\\pm 1\\text{--}10\\text{ms}$ latency jitter.\n`;
  md += `2. **Virtualization Overhead**: Docker Desktop networking on WSL2 introduces an L4 virtual switch hop that marginally increases base direct latency compared to bare-metal Linux.\n`;
  md += `3. **Scope of Proof**: Benchmarks confirm deterministic behavior for supported Toxiproxy primitives (latency, bandwidth, reset, slice) against bounded HTTP endpoints; stochastic or multi-tier distributed deadlocks require distributed tracing validation.\n`;

  return md;
}

async function main() {
  await checkPrerequisites();

  const scenariosToRun = [];
  if (scenarioArg === 'all') {
    scenariosToRun.push(...Object.values(BENCHMARK_SCENARIOS));
  } else {
    const sc = getScenario(scenarioArg);
    if (!sc) {
      console.error(`Unknown scenario: ${scenarioArg}`);
      console.error(`Available scenarios: ${Object.keys(BENCHMARK_SCENARIOS).join(', ')}`);
      process.exit(1);
    }
    scenariosToRun.push(sc);
  }

  console.log(`[2/3] Executing ${scenariosToRun.length} benchmark scenario(s)...\n`);
  const runs = [];
  let anyFailure = false;

  for (const sc of scenariosToRun) {
    try {
      const run = await runScenario(sc);
      runs.push(run);
      if (run.summary?.evaluationOutcome === 'fail' || run.record.status === 'failed') {
        anyFailure = true;
      }
    } catch (err) {
      console.error(`❌ Scenario ${sc.id} failed with error:`, err);
      anyFailure = true;
    }
  }

  console.log(`\n[3/3] Exporting research-grade evaluation reports...`);

  // Ensure output directory
  const outDir = path.isAbsolute(outputDirArg) ? outputDirArg : path.join(ROOT_DIR, outputDirArg);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const consolidatedMd = generateConsolidatedReport(runs);
  const consolidatedJson = JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      platform: {
        os: os.platform(),
        arch: os.arch(),
        node: process.version,
      },
      scenarioCount: runs.length,
      runs: runs.map(({ record: r, summary: s }) => ({
        id: r.id,
        scenarioId: r.scenarioId,
        scenarioName: r.scenarioName,
        status: r.status,
        evaluationOutcome: s?.evaluationOutcome,
        outcomeReason: s?.outcomeReason,
        warmupTrials: r.warmupTrials,
        measuredTrials: r.measuredTrials,
        observedReproductionRate: s?.reproductionRate,
        direct: s?.direct,
        clean: s?.clean,
        faulted: s?.faulted,
        overhead: s?.overhead,
        minimization: s?.minimization,
        cleanupStatus: r.cleanupStatus,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        durationMs: r.durationMs,
      })),
    },
    null,
    2
  );

  // Write files to output directory AND root for accessibility
  const mdPathOut = path.join(outDir, 'benchmark_report.md');
  const jsonPathOut = path.join(outDir, 'benchmark_results.json');
  const rootMdPath = path.join(ROOT_DIR, 'benchmark_report.md');
  const rootJsonPath = path.join(ROOT_DIR, 'benchmark_results.json');

  fs.writeFileSync(mdPathOut, consolidatedMd, 'utf8');
  fs.writeFileSync(jsonPathOut, consolidatedJson, 'utf8');
  fs.writeFileSync(rootMdPath, consolidatedMd, 'utf8');
  fs.writeFileSync(rootJsonPath, consolidatedJson, 'utf8');

  console.log(`  ✔ Consolidated Markdown report saved to: ${mdPathOut}`);
  console.log(`  ✔ Consolidated JSON results saved to:    ${jsonPathOut}`);
  console.log(`  ✔ Root copies updated for project review (${rootMdPath}, ${rootJsonPath})`);

  console.log('\n========================================================================');
  console.log(`    Benchmark Suite Finished: ${runs.length} Scenarios Completed        `);
  console.log('========================================================================\n');

  await prisma.$disconnect();

  if (anyFailure) {
    console.error('⚠️ One or more benchmark evaluations failed assertions.');
    process.exit(1);
  } else {
    console.log('🎉 All benchmark scenarios passed deterministic evaluations successfully!');
    process.exit(0);
  }
}

main().catch(async (err) => {
  console.error('Fatal benchmark error:', err);
  try {
    await prisma.$disconnect();
  } catch {}
  process.exit(1);
});
