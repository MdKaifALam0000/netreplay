import type { Run, RequestResult, RunEvent } from '@prisma/client';
import type { ConfigSnapshot } from '../../schemas/run.js';
import type {
  DiagnosisResponse,
  DiagnosisStatus,
  DiagnosisConfidence,
  DiagnosisFinding,
  DiagnosisLikelyCause,
  DiagnosisLimitation,
  RecommendedCheck,
  DiagnosisEvidence,
  EngineContext,
} from '../../schemas/diagnosis.js';
import { analyzeTemporalCorrelation } from './temporal.js';
import { compareWithBaseline, compareWithReplay } from './comparisons.js';
import {
  evaluateRuleA,
  evaluateRuleB,
  evaluateRuleC,
  evaluateRuleD,
  evaluateRuleE,
  evaluateRuleF,
  evaluateRuleG,
  RuleEvaluationContext,
} from './rules.js';

export const RULE_ENGINE_VERSION = '1.0.0';

export interface DiagnosisEngineOptions {
  baselineRun?: Run & { requests: RequestResult[] };
  originalRun?: Run & { requests: RequestResult[] };
}

/**
 * Deterministic, rule-based failure diagnosis and root-cause analysis engine.
 */
export class DiagnosisEngine {
  public diagnose(
    run: Run & { requests: RequestResult[]; events: RunEvent[] },
    options: DiagnosisEngineOptions = {}
  ): Omit<DiagnosisResponse, 'id' | 'createdAt' | 'updatedAt'> {
    let snapshot: ConfigSnapshot;
    try {
      snapshot = JSON.parse(run.configSnapshot);
    } catch {
      return this.buildCorruptedSnapshotResult(run);
    }

    // 1. Check for Insufficient Evidence
    if (run.requests.length === 0 || run.status === 'queued' || run.status === 'preparing') {
      return this.buildInsufficientEvidenceResult(run, snapshot);
    }

    // 2. Correlate temporal lifecycle and measurements
    const temporalCorrelation = analyzeTemporalCorrelation(run.events, run.requests);

    // 3. Compute baseline and replay comparisons
    const baselineComparison = compareWithBaseline(
      snapshot,
      run.requests,
      options.baselineRun
    );

    const replayComparison = compareWithReplay(
      snapshot,
      run,
      run.requests,
      options.originalRun
    );

    // 4. Assemble Rule Evaluation Context
    const ctx: RuleEvaluationContext = {
      run,
      snapshot,
      requests: run.requests,
      events: run.events,
      baselineComparison,
      temporalCorrelation,
    };

    // 5. Evaluate Rules A through G
    const ruleResults = [
      evaluateRuleG(ctx), // Cleanup failure (highest priority)
      evaluateRuleA(ctx), // Latency-related deadline failure
      evaluateRuleB(ctx), // Connection reset
      evaluateRuleC(ctx), // Timeout classification
      evaluateRuleD(ctx), // HTTP 5xx responses
      evaluateRuleE(ctx), // Bandwidth slowdown
      evaluateRuleF(ctx), // Reproduction instability
    ];

    const allFindings: DiagnosisFinding[] = [];
    const allHypotheses: DiagnosisLikelyCause[] = [];
    const allLimitations: DiagnosisLimitation[] = [];
    const allRecommendedChecks: RecommendedCheck[] = [];

    for (const r of ruleResults) {
      if (r.matched) {
        allFindings.push(...r.findings);
        allHypotheses.push(...r.hypotheses);
        allLimitations.push(...r.limitations);
        allRecommendedChecks.push(...r.recommendedChecks);
      }
    }

    // Sort hypotheses by rank ascending
    allHypotheses.sort((a, b) => a.rank - b.rank);

    // 6. Build Request Summary Statistics for Evidence
    const errorCategories: Record<string, number> = {};
    const statusCodes: Record<string, number> = {};
    let successCount = 0;
    let failedCount = 0;
    let timeoutCount = 0;
    const latencies: number[] = [];

    for (const req of run.requests) {
      if (req.outcome === 'success') successCount++;
      else if (req.outcome === 'timeout') timeoutCount++;
      else failedCount++;

      if (req.errorCategory) {
        errorCategories[req.errorCategory] = (errorCategories[req.errorCategory] || 0) + 1;
      }
      if (req.statusCode) {
        statusCodes[String(req.statusCode)] = (statusCodes[String(req.statusCode)] || 0) + 1;
      }
      latencies.push(req.latencyMs);
    }

    latencies.sort((a, b) => a - b);
    const medianLatency =
      latencies.length > 0 ? latencies[Math.floor(latencies.length / 2)] : undefined;
    const maxLatency =
      latencies.length > 0 ? latencies[latencies.length - 1] : undefined;

    const evidence: DiagnosisEvidence = {
      requestSummary: {
        total: run.requests.length,
        success: successCount,
        failed: failedCount,
        timeout: timeoutCount,
        medianLatencyMs: medianLatency,
        maxLatencyMs: maxLatency,
        errorCategories,
        statusCodes,
      },
      temporalCorrelation,
      baselineComparison,
      replayComparison,
      cleanupStatus: {
        cleaned: run.errorCode !== 'CLEANUP_FAILED',
        errorCode: run.errorCode,
        errorMessage: run.errorMessage,
      },
    };

    // 7. Determine Diagnosis Status, Confidence, and Summary
    const totalFailures = failedCount + timeoutCount;

    let status: DiagnosisStatus = 'completed';
    let confidence: DiagnosisConfidence = 'high';
    let confidenceRationale = '';
    let summary = '';

    if (totalFailures === 0 && run.status === 'completed' && run.errorCode !== 'CLEANUP_FAILED') {
      // Clean run with no failures
      summary = `Experiment completed successfully without observed failures (${successCount} successful requests). Injected faults did not trigger failure predicates or client timeouts.`;
      confidence = 'high';
      confidenceRationale =
        'High confidence: All recorded requests succeeded within configured deadlines. No anomalies detected.';
    } else if (allHypotheses.length === 0) {
      // Failures occurred, but no rule matched specifically
      status = 'partial';
      confidence = 'low';
      confidenceRationale =
        'Low confidence: Failures were observed, but symptoms do not cleanly match standard fault signatures (generic failure).';
      summary = `Experiment encountered ${totalFailures} failed request(s). Observed errors did not match recognized rule signatures.`;
      allFindings.push({
        id: 'F-GENERIC-FAILURE',
        category: 'general',
        title: 'Unclassified experiment failures observed',
        description: `${totalFailures} request(s) failed with categories: ${Object.keys(errorCategories).join(', ')}.`,
        evidence: [`Total requests: ${run.requests.length}`, `Failures: ${totalFailures}`],
        confirmed: true,
      });
      allLimitations.push({
        missingEvidence: 'Matching diagnostic rule signature',
        impact: 'Root cause cannot be attributed to a specific network fault pattern.',
      });
      allRecommendedChecks.push({
        check: 'Inspect Raw Request Records',
        action:
          'Review errorCategory and status codes on individual requests to determine why requests failed.',
        rationale: 'Unclassified errors typically stem from network routing or application configuration issues.',
      });
    } else {
      // Hypotheses exist
      const topHypothesis = allHypotheses[0]!;
      confidence = topHypothesis.confidence;

      if (!temporalCorrelation.allFailuresDuringFaultWindow) {
        confidence = 'low';
        confidenceRationale =
          'Low confidence: Temporal discrepancy detected; some errors occurred outside the active fault window.';
      } else if (snapshot.faults.length > 1) {
        confidence = confidence === 'high' ? 'medium' : confidence;
        confidenceRationale = `Medium confidence: Multiple faults (${snapshot.faults.map((f) => f.type).join(', ')}) were active simultaneously.`;
      } else {
        confidenceRationale = `${confidence.toUpperCase()} confidence: Strong evidence correlation with single active ${snapshot.faults[0]?.type} fault.`;
      }

      summary = `${allFindings[0]?.title || 'Failure observed'}. Likely cause: ${topHypothesis.hypothesis}`;
    }

    // Engine Context
    const engineContext: EngineContext = {
      engineId: snapshot.engine,
      engineVersion: snapshot.engineVersion,
      activeFaults: (snapshot.faults || []).map((f) => {
        const { type, stream, ...params } = f as any;
        return { type, direction: stream, params };
      }),
    };

    return {
      runId: run.id,
      version: 1,
      status,
      confidence,
      confidenceRationale,
      summary,
      findings: allFindings,
      likelyCauses: allHypotheses,
      evidence,
      limitations: allLimitations,
      recommendedChecks: allRecommendedChecks,
      engineContext,
      ruleEngineVersion: RULE_ENGINE_VERSION,
    };
  }

  private buildInsufficientEvidenceResult(
    run: Run,
    snapshot: ConfigSnapshot
  ): Omit<DiagnosisResponse, 'id' | 'createdAt' | 'updatedAt'> {
    return {
      runId: run.id,
      version: 1,
      status: 'insufficient_evidence',
      confidence: 'insufficient',
      confidenceRationale:
        'Insufficient evidence: Run contains no request measurements or was terminated prior to probe execution.',
      summary: `Run '${run.id}' contains no probe measurements. Diagnosis cannot be performed without empirical request data.`,
      findings: [],
      likelyCauses: [],
      evidence: {
        cleanupStatus: {
          cleaned: run.errorCode !== 'CLEANUP_FAILED',
          errorCode: run.errorCode,
          errorMessage: run.errorMessage,
        },
      },
      limitations: [
        {
          missingEvidence: 'Probe request measurements',
          impact: 'Cannot evaluate latency, status codes, or failure reproduction rates.',
        },
      ],
      recommendedChecks: [
        {
          check: 'Run Experiment Probes',
          action: 'Ensure the experiment runner completes probe executions before diagnosing.',
          rationale: 'Diagnosis requires persisted request measurements and lifecycle events.',
        },
      ],
      engineContext: {
        engineId: snapshot.engine,
        engineVersion: snapshot.engineVersion,
        activeFaults: (snapshot.faults || []).map((f) => {
          const { type, stream, ...params } = f as any;
          return { type, direction: stream, params };
        }),
      },
      ruleEngineVersion: RULE_ENGINE_VERSION,
    };
  }

  private buildCorruptedSnapshotResult(
    run: Run
  ): Omit<DiagnosisResponse, 'id' | 'createdAt' | 'updatedAt'> {
    return {
      runId: run.id,
      version: 1,
      status: 'insufficient_evidence',
      confidence: 'insufficient',
      confidenceRationale:
        'Insufficient evidence: Configuration snapshot is corrupted and cannot be parsed.',
      summary: `Run '${run.id}' has an invalid or corrupted configuration snapshot.`,
      findings: [],
      likelyCauses: [],
      evidence: {},
      limitations: [
        {
          missingEvidence: 'Valid configuration snapshot JSON',
          impact: 'Cannot determine active faults, engine, or target endpoint.',
        },
      ],
      recommendedChecks: [
        {
          check: 'Inspect Database Record',
          action: 'Verify run.configSnapshot in SQLite database.',
          rationale: 'Malformed JSON prevents diagnosis analysis.',
        },
      ],
      engineContext: {
        engineId: 'unknown',
        activeFaults: [],
      },
      ruleEngineVersion: RULE_ENGINE_VERSION,
    };
  }
}

export const diagnosisEngine = new DiagnosisEngine();
