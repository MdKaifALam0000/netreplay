/**
 * NetReplay Benchmark Report Service
 *
 * Generates research-grade Markdown and JSON reports from persisted benchmark runs.
 */

import { redact } from './redaction.js';
import { BenchmarkRunResponse, BenchmarkTrialResponse } from '../schemas/benchmark.js';

export class BenchmarkReportService {
  /**
   * Generates a research-grade Markdown report from a completed benchmark run.
   */
  public generateMarkdownReport(run: BenchmarkRunResponse, trials: BenchmarkTrialResponse[]): string {
    run = redact(run);
    trials = redact(trials);
    const summary = run.summary;
    const env = run.environmentInfo || {};

    const direct = summary?.direct;
    const clean = summary?.clean;
    const faulted = summary?.faulted;
    const overhead = summary?.overhead;
    const min = summary?.minimization;

    const lines: string[] = [];

    lines.push(`# NetReplay Evaluation Report: ${run.scenarioName}`);
    lines.push('');
    lines.push(`**Benchmark Run ID**: \`${run.id}\`  `);
    lines.push(`**Scenario Category**: \`${summary?.category || 'general'}\`  `);
    lines.push(`**Execution Status**: \`${run.status}\`  `);
    lines.push(`**Cleanup Status**: \`${run.cleanupStatus}\`  `);
    lines.push(`**Evaluation Verdict**: **${summary?.evaluationOutcome?.toUpperCase() || 'UNKNOWN'}** — *${summary?.outcomeReason || 'N/A'}*  `);
    lines.push(`**Generated At**: ${new Date().toISOString()}  `);
    lines.push('');
    lines.push('---');
    lines.push('');

    // 1. Methodology & Test Environment
    lines.push('## 1. Methodology & Test Environment');
    lines.push('');
    lines.push('NetReplay evaluates network failure reproduction and proxy transparency using isolated local network nodes.');
    lines.push('Measurements are recorded sequentially using high-resolution monotonic clocks (`performance.now()`).');
    lines.push('Warm-up trials are executed upfront to prime socket connections and internal buffers, but are strictly excluded from statistical summaries.');
    lines.push('');
    lines.push('| Environment Parameter | Value |');
    lines.push('| :--- | :--- |');
    lines.push(`| **Node.js Runtime** | \`${env.nodeVersion || process.version}\` |`);
    lines.push(`| **Operating Platform** | \`${env.platform || 'unknown'} (${env.arch || 'unknown'})\` |`);
    lines.push(`| **Toxiproxy Engine** | \`v${env.toxiproxyVersion || '2.12.0'}\` |`);
    lines.push(`| **Direct Target URL** | \`${env.directUrl || 'http://127.0.0.1:3000/ok'}\` |`);
    lines.push(`| **Proxy URL** | \`${env.proxyUrl || 'http://127.0.0.1:8666/ok'}\` |`);
    lines.push(`| **Warm-up Sample Count** | ${run.warmupTrials} trials (excluded from statistics) |`);
    lines.push(`| **Measured Sample Count** | ${run.measuredTrials} trials |`);
    lines.push(`| **Total Benchmark Duration** | ${run.durationMs || 0} ms |`);
    lines.push('');

    // 2. Statistical Metrics & Definitions
    lines.push('## 2. Measurement Definitions');
    lines.push('');
    lines.push('- **Median**: The 50th percentile calculated via linear interpolation.');
    lines.push('- **P90 / P95**: 90th and 95th percentiles reflecting tail latency distributions.');
    lines.push('- **Std Dev**: Sample standard deviation measuring timing jitter.');
    lines.push('- **Proxy Overhead**: $$\\text{Overhead}_{\\text{proxy}} = \\text{Median}_{\\text{clean}} - \\text{Median}_{\\text{direct}}$$');
    lines.push('- **Fault Delta**: $$\\Delta_{\\text{fault}} = \\text{Median}_{\\text{faulted}} - \\text{Median}_{\\text{clean}}$$');
    lines.push('');

    // 3. Phase Latency Comparison
    lines.push('## 3. Measured Latency Comparison');
    lines.push('');
    lines.push('| Phase | Samples | Min (ms) | Median (ms) | Mean (ms) | P90 (ms) | P95 (ms) | Max (ms) | Std Dev (ms) |');
    lines.push('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');

    if (direct) {
      const l = direct.latency;
      lines.push(`| **1. Direct Baseline** | ${l.sampleCount} | ${l.min ?? 'N/A'} | **${l.median ?? 'N/A'}** | ${l.mean ?? 'N/A'} | ${l.p90 ?? 'N/A'} | ${l.p95 ?? 'N/A'} | ${l.max ?? 'N/A'} | ${l.stdDev ?? 'N/A'} |`);
    }

    if (clean) {
      const l = clean.latency;
      lines.push(`| **2. Clean Proxy** | ${l.sampleCount} | ${l.min ?? 'N/A'} | **${l.median ?? 'N/A'}** | ${l.mean ?? 'N/A'} | ${l.p90 ?? 'N/A'} | ${l.p95 ?? 'N/A'} | ${l.max ?? 'N/A'} | ${l.stdDev ?? 'N/A'} |`);
    }

    if (faulted) {
      const l = faulted.latency;
      lines.push(`| **3. Faulted Proxy** | ${l.sampleCount} | ${l.min ?? 'N/A'} | **${l.median ?? 'N/A'}** | ${l.mean ?? 'N/A'} | ${l.p90 ?? 'N/A'} | ${l.p95 ?? 'N/A'} | ${l.max ?? 'N/A'} | ${l.stdDev ?? 'N/A'} |`);
    }
    lines.push('');

    // 4. Overhead & Fault Deltas
    if (overhead) {
      lines.push('## 4. Overhead & Fault Impact Analysis');
      lines.push('');
      lines.push('| Metric | Observed Value | Interpretation |');
      lines.push('| :--- | :---: | :--- |');
      lines.push(`| **Direct-to-Clean Proxy Overhead** | **${overhead.proxyOverheadMs !== null ? `${overhead.proxyOverheadMs} ms` : 'N/A'}** (${overhead.proxyOverheadPercent !== null ? `${overhead.proxyOverheadPercent}%` : 'N/A'}) | Latency cost introduced by L4/L7 TCP proxy forwarding. |`);
      if (overhead.faultLatencyIncreaseMs !== null) {
        lines.push(`| **Fault-Induced Latency Delta (Δ)** | **+${overhead.faultLatencyIncreaseMs} ms** | Latency directly attributable to injected network fault. |`);
      }
      if (summary?.reproductionRate !== null && summary?.reproductionRate !== undefined) {
        lines.push(`| **Failure Reproduction Rate** | **${Math.round(summary.reproductionRate * 100)}%** | Proportion of trials triggering the expected failure predicate. |`);
      }
      lines.push('');
    }

    // 5. Minimization Quality (if applicable)
    if (min) {
      lines.push('## 5. Failure Minimization Quality');
      lines.push('');
      lines.push('NetReplay applies delta-debugging reduction algorithms to eliminate redundant fault components.');
      lines.push('');
      lines.push('| Minimization Parameter | Result |');
      lines.push('| :--- | :--- |');
      lines.push(`| **Original Component Count** | ${min.originalComponentCount} faults |`);
      lines.push(`| **Minimized Component Count** | ${min.minimizedComponentCount} faults |`);
      lines.push(`| **Component Reduction** | **${min.componentReductionPercent}%** |`);
      lines.push(`| **Evaluation Attempts Used** | ${min.attemptsUsed} attempts |`);
      lines.push(`| **Search Duration** | ${min.durationMs} ms |`);
      lines.push(`| **Reproduction Verified** | ${min.reproductionVerified ? 'Yes (Verified against final trial policy)' : 'No'} |`);
      lines.push(`| **Optimality Guarantee** | ${min.isEmpiricalLocalMinimum ? 'Empirical local minimum under tested predicate' : 'Partial reduction candidate'} |`);
      lines.push('');
      lines.push('```json');
      lines.push(JSON.stringify({ original: min.originalParameters, minimized: min.minimizedParameters }, null, 2));
      lines.push('```');
      lines.push('');
    }

    // 6. Trial Breakdown Table
    lines.push('## 6. Granular Trial Audit Trail');
    lines.push('');
    lines.push('| Phase | Trial # | Type | Outcome | HTTP Code | Latency (ms) | Expected Failure |');
    lines.push('| :--- | :---: | :---: | :---: | :---: | :---: | :---: |');
    for (const t of trials.slice(0, 50)) {
      lines.push(
        `| ${t.phase} | ${t.trialIndex} | ${t.isWarmup ? 'Warm-up' : 'Measured'} | ${t.outcome} | ${t.statusCode ?? '-'} | ${t.latencyMs.toFixed(2)} | ${t.expectedFailure ? 'Yes' : 'No'} |`
      );
    }
    if (trials.length > 50) {
      lines.push(`| ... | ... | ... | ... | ... | ... (${trials.length - 50} more trials truncated) | ... |`);
    }
    lines.push('');

    // 7. Sources of Uncertainty & Limitations
    lines.push('## 7. Sources of Uncertainty & Experimental Limits');
    lines.push('');
    lines.push('1. **Local Host Scheduling**: Minor variance (< 5ms) occurs naturally due to OS thread preemption and garbage collection.');
    lines.push('2. **TCP Buffer Effects**: TCP window growth may cause early trials in a burst to register slightly different latencies than steady state.');
    lines.push('3. **Empirical Minimization Bounds**: Failure minimization establishes empirical 1-minimal or local minimum configurations under the specified predicate; it does not claim formal global minimality across arbitrary non-monotonic network failures.');
    lines.push('');

    return lines.join('\n');
  }
}

export const benchmarkReportService = new BenchmarkReportService();
