import * as fs from 'node:fs';
import * as path from 'node:path';
import type { CiExecutionReport } from './types.js';

export function generateMarkdownCiReport(report: CiExecutionReport): string {
  const lines: string[] = [];

  const statusBadge = report.overallDecision === 'PASSED'
    ? '✅ **PASSED**'
    : report.overallDecision === 'FAILED_REGRESSION'
    ? '❌ **REGRESSION DETECTED**'
    : report.overallDecision === 'FAILED_DEPENDENCY'
    ? '🔌 **DEPENDENCY UNAVAILABLE**'
    : report.overallDecision === 'TIMEOUT'
    ? '⏱️ **TIMEOUT**'
    : report.overallDecision === 'CANCELLED'
    ? '⚠️ **CANCELLED**'
    : '💥 **FAILED (INFRASTRUCTURE)**';

  lines.push(`# NetReplay CI Execution Report`);
  lines.push(``);
  lines.push(`**Suite Name**: ${report.configName}  `);
  lines.push(`**Overall Decision**: ${statusBadge}  `);
  lines.push(`**Exit Code**: \`${report.exitCode}\`  `);
  lines.push(`**Started At**: \`${report.startedAt}\`  `);
  lines.push(`**Finished At**: \`${report.finishedAt}\` (${report.totalDurationSeconds}s total)  `);

  if (report.gitCommit) {
    lines.push(`**Git Commit**: \`${report.gitCommit.slice(0, 8)}\` ${report.gitBranch ? `(${report.gitBranch})` : ''}  `);
  }
  if (report.engineVersion) {
    lines.push(`**Engine / API Version**: \`${report.engineVersion}\`  `);
  }

  lines.push(``);
  lines.push(`---`);
  lines.push(``);
  lines.push(`## 1. Scenario Execution & Policy Summary`);
  lines.push(``);
  lines.push(`| # | Scenario | Role | Trials | Duration | Median Latency | Error Rate | Outcome | Cleanup | Status |`);
  lines.push(`| :-: | :--- | :---: | :-: | :-: | :-: | :-: | :---: | :---: | :---: |`);

  report.scenarios.forEach((s, idx) => {
    const role = s.blocking ? 'Blocking' : 'Informational';
    const duration = `${(s.durationMs / 1000).toFixed(2)}s`;
    const median = s.actualMetrics?.medianLatencyMs !== undefined ? `${s.actualMetrics.medianLatencyMs.toFixed(1)}ms` : 'N/A';
    const errRate = s.actualMetrics?.errorRate !== undefined ? `${(s.actualMetrics.errorRate * 100).toFixed(1)}%` : 'N/A';
    const cleanup = s.cleanupStatus === 'cleaned' ? 'Cleaned' : s.cleanupStatus === 'cleanup_failed' ? '⚠️ FAILED' : 'Unknown';
    const status = s.status === 'passed'
      ? '✅ PASS'
      : s.status === 'failed'
      ? '❌ FAIL'
      : s.status === 'skipped'
      ? '⏭️ SKIP'
      : '💥 ERR';

    lines.push(`| ${idx + 1} | \`${s.scenarioId}\`<br><small>${s.name}</small> | ${role} | ${s.trials} | ${duration} | ${median} | ${errRate} | ${s.executionStatus} | ${cleanup} | **${status}** |`);
  });

  lines.push(``);

  // 2. Policy Violations & Findings
  lines.push(`## 2. Policy Violations & Regression Findings`);
  lines.push(``);
  if (report.violations.length === 0) {
    lines.push(`> [!NOTE]  `);
    lines.push(`> All evaluated scenarios satisfied their configured regression and expected-outcome policies.`);
    lines.push(``);
  } else {
    report.violations.forEach((v) => {
      const icon = v.blocking ? '❌ **[BLOCKING REGRESSION]**' : '⚠️ **[NON-BLOCKING WARNING]**';
      lines.push(`- ${icon} **${v.scenarioId}**: ${v.violation}`);
    });
    lines.push(``);
  }

  // 3. Baseline Comparison Details
  const scenariosWithDiff = report.scenarios.filter((s) => s.baselineDiff);
  if (scenariosWithDiff.length > 0) {
    lines.push(`## 3. Baseline Comparative Analysis`);
    lines.push(``);
    lines.push(`| Scenario | Baseline Run | Latency Delta (Δ) | Latency % | Error Rate Δ | Classification |`);
    lines.push(`| :--- | :---: | :-: | :-: | :-: | :---: |`);
    scenariosWithDiff.forEach((s) => {
      const d = s.baselineDiff!;
      const latDelta = d.latencyDeltaMs !== undefined ? `${d.latencyDeltaMs >= 0 ? '+' : ''}${d.latencyDeltaMs.toFixed(1)}ms` : 'N/A';
      const latPct = d.latencyDeltaPercent !== undefined ? `${d.latencyDeltaPercent >= 0 ? '+' : ''}${d.latencyDeltaPercent.toFixed(1)}%` : 'N/A';
      const errDelta = d.errorRateDelta !== undefined ? `${d.errorRateDelta >= 0 ? '+' : ''}${(d.errorRateDelta * 100).toFixed(1)}%` : 'N/A';
      const cls = d.classification || 'evaluated';
      lines.push(`| \`${s.scenarioId}\` | \`${d.baselineRunId.slice(0, 8)}\` | ${latDelta} | ${latPct} | ${errDelta} | \`${cls}\` |`);
    });
    lines.push(``);
  }

  // 4. Warnings & Diagnostics
  if (report.warnings.length > 0) {
    lines.push(`## 4. Warnings & Environmental Notices`);
    lines.push(``);
    report.warnings.forEach((w) => lines.push(`- ⚠️ ${w}`));
    lines.push(``);
  }

  // 5. Scientific Causal Disclaimer
  lines.push(`## 5. Scientific Causal Analysis & Disclaimer`);
  lines.push(``);
  lines.push(`> [!IMPORTANT]  `);
  lines.push(`> **Correlation vs Proven Causation**: Empirical regression detection records observed metric variations between recorded runs. In complex networked environments, network jitter, target garbage collection pauses, and host scheduling variations can contribute to latency increases. Single-cause attribution requires controlled baseline ablation and failure minimization.`);
  lines.push(``);

  return lines.join('\n');
}

export function saveCiReports(
  report: CiExecutionReport,
  paths: { markdownPath?: string; jsonPath?: string }
): { markdownSaved?: string; jsonSaved?: string } {
  const result: { markdownSaved?: string; jsonSaved?: string } = {};

  if (paths.markdownPath) {
    const resolvedMd = path.resolve(process.cwd(), paths.markdownPath);
    const dir = path.dirname(resolvedMd);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const mdContent = generateMarkdownCiReport(report);
    fs.writeFileSync(resolvedMd, mdContent, 'utf8');
    result.markdownSaved = resolvedMd;
  }

  if (paths.jsonPath) {
    const resolvedJson = path.resolve(process.cwd(), paths.jsonPath);
    const dir = path.dirname(resolvedJson);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const jsonContent = JSON.stringify(report, null, 2);
    fs.writeFileSync(resolvedJson, jsonContent, 'utf8');
    result.jsonSaved = resolvedJson;
  }

  return result;
}
