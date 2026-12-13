import { prisma } from '../db.js';
import { NotFoundError, BadRequestError } from '../../errors/api-error.js';
import {
  type CreateComparisonBody,
  type ComparisonResponse,
  type ListComparisonsQuery,
} from '../../schemas/comparison.js';
import { evaluateRuns, buildRunSummary, type RunWithRequests } from './engine.js';

export class ComparisonService {
  /**
   * Creates and evaluates an experiment comparison between two completed runs.
   * Source runs remain immutable historical records.
   */
  async createComparison(body: CreateComparisonBody): Promise<ComparisonResponse> {
    const [referenceRun, candidateRun] = await Promise.all([
      prisma.run.findUnique({
        where: { id: body.referenceRunId },
        include: { requests: { orderBy: { requestIndex: 'asc' } } },
      }),
      prisma.run.findUnique({
        where: { id: body.candidateRunId },
        include: { requests: { orderBy: { requestIndex: 'asc' } } },
      }),
    ]);

    if (!referenceRun) {
      throw new NotFoundError(`Reference run '${body.referenceRunId}' not found.`);
    }

    if (!candidateRun) {
      throw new NotFoundError(`Candidate run '${body.candidateRunId}' not found.`);
    }

    // Runs must be in a terminal state unless bestEffort is requested
    const terminalStates = ['completed', 'failed', 'cancelled'];
    if (!terminalStates.includes(referenceRun.status) && !body.bestEffort) {
      throw new BadRequestError(
        `Reference run '${referenceRun.id}' is still in status '${referenceRun.status}'. Comparisons require completed runs.`
      );
    }
    if (!terminalStates.includes(candidateRun.status) && !body.bestEffort) {
      throw new BadRequestError(
        `Candidate run '${candidateRun.id}' is still in status '${candidateRun.status}'. Comparisons require completed runs.`
      );
    }

    // Evaluate runs deterministically
    const result = evaluateRuns(
      referenceRun as RunWithRequests,
      candidateRun as RunWithRequests,
      {
        mode: body.mode,
        thresholds: body.thresholds,
        bestEffort: body.bestEffort,
      }
    );

    // Persist comparison record (source runs are untouched)
    const record = await prisma.comparison.create({
      data: {
        referenceRunId: body.referenceRunId,
        candidateRunId: body.candidateRunId,
        mode: result.mode,
        classification: result.classification,
        summary: result.summary,
        isCompatible: result.isCompatible,
        incompatibilityReason: result.incompatibilityReason,
        compatibilityWarnings: JSON.stringify(result.compatibilityWarnings),
        thresholds: JSON.stringify(result.thresholds),
        metrics: JSON.stringify(result.metrics),
        findings: JSON.stringify(result.findings),
        statisticalTests: JSON.stringify(result.statisticalTests),
        algorithmVersion: result.algorithmVersion,
      },
    });

    return {
      id: record.id,
      referenceRunId: record.referenceRunId,
      candidateRunId: record.candidateRunId,
      referenceRun: result.referenceRun,
      candidateRun: result.candidateRun,
      mode: result.mode,
      classification: result.classification,
      summary: result.summary,
      isCompatible: result.isCompatible,
      incompatibilityReason: result.incompatibilityReason,
      compatibilityWarnings: result.compatibilityWarnings,
      thresholds: result.thresholds,
      metrics: result.metrics,
      findings: result.findings,
      statisticalTests: result.statisticalTests,
      algorithmVersion: result.algorithmVersion,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  /**
   * Retrieves a comparison by its ID.
   */
  async getComparison(id: string): Promise<ComparisonResponse> {
    const record = await prisma.comparison.findUnique({
      where: { id },
      include: {
        referenceRun: { include: { requests: { orderBy: { requestIndex: 'asc' } } } },
        candidateRun: { include: { requests: { orderBy: { requestIndex: 'asc' } } } },
      },
    });

    if (!record) {
      throw new NotFoundError(`Comparison '${id}' not found.`);
    }

    const refSummary = buildRunSummary(record.referenceRun as RunWithRequests);
    const candSummary = buildRunSummary(record.candidateRun as RunWithRequests);

    return {
      id: record.id,
      referenceRunId: record.referenceRunId,
      candidateRunId: record.candidateRunId,
      referenceRun: refSummary,
      candidateRun: candSummary,
      mode: record.mode as any,
      classification: record.classification as any,
      summary: record.summary,
      isCompatible: record.isCompatible,
      incompatibilityReason: record.incompatibilityReason,
      compatibilityWarnings: record.compatibilityWarnings ? JSON.parse(record.compatibilityWarnings) : [],
      thresholds: JSON.parse(record.thresholds),
      metrics: JSON.parse(record.metrics),
      findings: JSON.parse(record.findings),
      statisticalTests: record.statisticalTests ? JSON.parse(record.statisticalTests) : [],
      algorithmVersion: record.algorithmVersion,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  /**
   * Lists historical comparisons with pagination and optional filters.
   */
  async listComparisons(query: ListComparisonsQuery): Promise<{
    items: ComparisonResponse[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const where: any = {};

    if (query.runId) {
      where.OR = [
        { referenceRunId: query.runId },
        { candidateRunId: query.runId },
      ];
    }

    if (query.mode) {
      where.mode = query.mode;
    }

    if (query.classification) {
      where.classification = query.classification;
    }

    const [total, records] = await Promise.all([
      prisma.comparison.count({ where }),
      prisma.comparison.findMany({
        where,
        include: {
          referenceRun: { include: { requests: { orderBy: { requestIndex: 'asc' } } } },
          candidateRun: { include: { requests: { orderBy: { requestIndex: 'asc' } } } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    const items: ComparisonResponse[] = records.map((record) => {
      const refSummary = buildRunSummary(record.referenceRun as RunWithRequests);
      const candSummary = buildRunSummary(record.candidateRun as RunWithRequests);

      return {
        id: record.id,
        referenceRunId: record.referenceRunId,
        candidateRunId: record.candidateRunId,
        referenceRun: refSummary,
        candidateRun: candSummary,
        mode: record.mode as any,
        classification: record.classification as any,
        summary: record.summary,
        isCompatible: record.isCompatible,
        incompatibilityReason: record.incompatibilityReason,
        compatibilityWarnings: record.compatibilityWarnings ? JSON.parse(record.compatibilityWarnings) : [],
        thresholds: JSON.parse(record.thresholds),
        metrics: JSON.parse(record.metrics),
        findings: JSON.parse(record.findings),
        statisticalTests: record.statisticalTests ? JSON.parse(record.statisticalTests) : [],
        algorithmVersion: record.algorithmVersion,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
      };
    });

    return {
      items,
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit) || 1,
    };
  }

  /**
   * Retrieves comparisons involving a specific run (either reference or candidate).
   */
  async getRunComparisons(runId: string): Promise<ComparisonResponse[]> {
    const run = await prisma.run.findUnique({ where: { id: runId } });
    if (!run) {
      throw new NotFoundError(`Run '${runId}' not found.`);
    }

    const res = await this.listComparisons({
      runId,
      page: 1,
      limit: 50,
    });

    return res.items;
  }

  /**
   * Generates a structured comparison report in Markdown or JSON format.
   */
  generateReport(comparison: ComparisonResponse, format: 'markdown' | 'json' = 'markdown'): string {
    if (format === 'json') {
      return JSON.stringify(comparison, null, 2);
    }

    return this.renderMarkdownReport(comparison);
  }

  private renderMarkdownReport(c: ComparisonResponse): string {
    const classificationBadge =
      c.classification === 'improved'
        ? '🟢 **IMPROVED**'
        : c.classification === 'regressed'
        ? '🔴 **REGRESSED**'
        : c.classification === 'unchanged'
        ? '⚪ **UNCHANGED**'
        : '🟡 **INCONCLUSIVE**';

    const lines: string[] = [];

    lines.push(`# NetReplay Experiment Comparison Report`);
    lines.push(``);
    lines.push(`**Comparison ID:** \`${c.id}\`  `);
    lines.push(`**Generated At:** \`${c.createdAt}\`  `);
    lines.push(`**Algorithm Version:** \`${c.algorithmVersion}\`  `);
    lines.push(`**Comparison Mode:** \`${c.mode}\`  `);
    lines.push(`**Overall Assessment:** ${classificationBadge}`);
    lines.push(``);
    lines.push(`---`);
    lines.push(``);

    // 1. Executive Summary
    lines.push(`## 1. Executive Summary`);
    lines.push(``);
    lines.push(c.summary);
    lines.push(``);

    // 2. Experiment Runs
    lines.push(`## 2. Compared Experiments`);
    lines.push(``);
    lines.push(`| Parameter | Reference Run | Candidate Run |`);
    lines.push(`|---|---|---|`);
    lines.push(`| **Run ID** | \`${c.referenceRun.id}\` | \`${c.candidateRun.id}\` |`);
    lines.push(`| **Profile** | ${c.referenceRun.profileName || 'Custom'} | ${c.candidateRun.profileName || 'Custom'} |`);
    lines.push(`| **Status** | \`${c.referenceRun.status}\` | \`${c.candidateRun.status}\` |`);
    lines.push(
      `| **Target** | ${c.referenceRun.target ? `\`${c.referenceRun.target.method} ${c.referenceRun.target.path}\`` : 'N/A'} | ${
        c.candidateRun.target ? `\`${c.candidateRun.target.method} ${c.candidateRun.target.path}\`` : 'N/A'
      } |`
    );
    lines.push(`| **Configured Faults** | ${c.referenceRun.faults.length} | ${c.candidateRun.faults.length} |`);
    lines.push(`| **Sample Count ($N$)** | ${c.referenceRun.sampleCount} | ${c.candidateRun.sampleCount} |`);
    lines.push(`| **Successes / Failures** | ${c.referenceRun.successCount} / ${c.referenceRun.failureCount} | ${c.candidateRun.successCount} / ${c.candidateRun.failureCount} |`);
    lines.push(`| **Timeouts** | ${c.referenceRun.timeoutCount} | ${c.candidateRun.timeoutCount} |`);
    lines.push(``);

    // 3. Compatibility & Validation Warnings
    lines.push(`## 3. Compatibility & Validation`);
    lines.push(``);
    if (!c.isCompatible) {
      lines.push(`> [!WARNING]`);
      lines.push(`> **Incompatible Experiment Comparison:** ${c.incompatibilityReason}`);
      lines.push(``);
    } else {
      lines.push(`- **Compatibility Status:** ✅ Verified compatible for \`${c.mode}\` mode.`);
    }

    if (c.compatibilityWarnings.length > 0) {
      lines.push(``);
      lines.push(`**Compatibility Warnings:**`);
      for (const w of c.compatibilityWarnings) {
        lines.push(`- ⚠️ ${w}`);
      }
    }
    lines.push(``);

    // 4. Metric Comparison Table
    lines.push(`## 4. Empirical Metric Comparison`);
    lines.push(``);
    lines.push(`| Metric | Unit | Reference Value | Candidate Value | Absolute Delta | Relative Delta (%) | Classification |`);
    lines.push(`|---|---|---|---|---|---|---|`);
    for (const m of c.metrics) {
      const refStr = m.referenceValue !== null ? m.referenceValue.toFixed(2) : 'N/A';
      const candStr = m.candidateValue !== null ? m.candidateValue.toFixed(2) : 'N/A';
      const absStr = m.absoluteDiff !== null ? `${m.absoluteDiff >= 0 ? '+' : ''}${m.absoluteDiff.toFixed(2)}` : 'N/A';
      const relStr = m.relativeDiffPercent !== null ? `${m.relativeDiffPercent >= 0 ? '+' : ''}${m.relativeDiffPercent.toFixed(1)}%` : 'N/A';
      const statusIcon =
        m.status === 'regressed' ? '🔴 Regressed' : m.status === 'improved' ? '🟢 Improved' : m.status === 'unchanged' ? '⚪ Unchanged' : '🟡 Inconclusive';
      lines.push(`| **${m.label}** | ${m.unit} | ${refStr} | ${candStr} | ${absStr} | ${relStr} | ${statusIcon} |`);
    }
    lines.push(``);

    // 5. Regression Findings & Threshold Violations
    lines.push(`## 5. Regression Findings & Threshold Violations`);
    lines.push(``);
    if (c.findings.length === 0) {
      lines.push(`*No threshold violations or regression rules triggered.*`);
    } else {
      for (const f of c.findings) {
        const icon = f.severity === 'critical' ? '🔴' : f.severity === 'warning' ? '⚠️' : 'ℹ️';
        lines.push(`### ${icon} ${f.title}`);
        lines.push(`- **Rule Triggered:** \`${f.rule}\` (${f.severity.toUpperCase()})`);
        lines.push(`- **Observed Variance:** ${f.diffText}`);
        lines.push(`- **Configured Threshold:** ${f.thresholdText}`);
        lines.push(`- **Finding Details:** ${f.description}`);
        lines.push(``);
      }
    }
    lines.push(``);

    // 6. Inferential Statistical Hypothesis Tests
    lines.push(`## 6. Inferential Statistical Hypothesis Tests`);
    lines.push(``);
    if (c.statisticalTests.length === 0) {
      lines.push(`*Statistical hypothesis testing unavailable or not evaluated due to insufficient sample size.*`);
    } else {
      for (const st of c.statisticalTests) {
        const sigBadge = st.statisticallySignificant ? '✅ Statistically Significant' : '❌ Not Statistically Significant';
        lines.push(`### ${st.testName} (${st.metric})`);
        lines.push(`- **Evaluation Result:** ${sigBadge} ($p = ${st.pValue.toFixed(4)}$, $\\alpha = ${st.alpha}$)`);
        lines.push(`- **Test Statistic:** $${st.statistic.toFixed(4)}$`);
        lines.push(`- **Interpretation:** ${st.interpretation}`);
        if (st.warning) {
          lines.push(`- **Statistical Advisory:** ⚠️ ${st.warning}`);
        }
        lines.push(`- **Assumptions of this Test:**`);
        for (const a of st.assumptions) {
          lines.push(`  - ${a}`);
        }
        lines.push(``);
      }
    }
    lines.push(``);

    // 7. Causal Analysis & Disclaimer
    lines.push(`---`);
    lines.push(``);
    lines.push(`## 7. Causal Analysis & Scientific Disclaimer`);
    lines.push(``);
    lines.push(`> [!IMPORTANT]`);
    lines.push(`> **Observed Differences vs. Proven Root Causes:**`);
    lines.push(`> NetReplay reports empirical telemetry differences observed between the reference and candidate runs under the exact network conditions applied.`);
    lines.push(`> Statistical significance ($p < \\alpha$) confirms that the observed divergence is unlikely to be an artifact of random sampling variance within the tested runs.`);
    lines.push(`> However, **statistical significance and regression classification do not prove causation by themselves**.`);
    lines.push(`> Uncontrolled environmental variables—such as CPU frequency scaling, host garbage collection, kernel context switches, or shared socket exhaustion—can produce reproducible shifts.`);
    lines.push(`> To definitively establish causation, use NetReplay's fault minimization engine (\`netreplay minimize\`) and repeated benchmark verification across multiple runs.`);
    lines.push(``);

    return lines.join('\n');
  }
}

export const comparisonService = new ComparisonService();
