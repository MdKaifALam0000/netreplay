import type { Run, RequestResult, RunEvent } from '@prisma/client';
import type { ConfigSnapshot } from '../../schemas/run.js';
import type {
  DiagnosisFinding,
  DiagnosisLikelyCause,
  DiagnosisLimitation,
  RecommendedCheck,
  DiagnosisConfidence,
} from '../../schemas/diagnosis.js';
import type { BaselineComparisonResult } from './comparisons.js';
import type { TemporalCorrelationResult } from './temporal.js';

export interface RuleEvaluationContext {
  run: Run;
  snapshot: ConfigSnapshot;
  requests: RequestResult[];
  events: RunEvent[];
  baselineComparison?: BaselineComparisonResult;
  temporalCorrelation: TemporalCorrelationResult;
}

export interface RuleResult {
  ruleId: string;
  matched: boolean;
  findings: DiagnosisFinding[];
  hypotheses: DiagnosisLikelyCause[];
  limitations: DiagnosisLimitation[];
  recommendedChecks: RecommendedCheck[];
}

/**
 * Rule A — Latency-related deadline failure
 */
export function evaluateRuleA(ctx: RuleEvaluationContext): RuleResult {
  const ruleId = 'RULE_A_LATENCY_DEADLINE';
  const latencyFault = ctx.snapshot.faults?.find((f) => f.type === 'latency');

  const findings: DiagnosisFinding[] = [];
  const hypotheses: DiagnosisLikelyCause[] = [];
  const limitations: DiagnosisLimitation[] = [];
  const recommendedChecks: RecommendedCheck[] = [];

  if (!latencyFault) {
    return { ruleId, matched: false, findings, hypotheses, limitations, recommendedChecks };
  }

  const configuredLatency = (latencyFault as any).latencyMs ?? 0;
  const configuredJitter = (latencyFault as any).jitterMs ?? 0;
  const clientTimeoutMs = ctx.snapshot.requestTimeoutMs ?? 5000;
  const applicationDeadlineMs = ctx.snapshot.successCriteria?.maxMedianLatencyMs;

  const effectiveDeadline = applicationDeadlineMs
    ? Math.min(clientTimeoutMs, applicationDeadlineMs)
    : clientTimeoutMs;

  const timedOutRequests = ctx.requests.filter(
    (r) => r.outcome === 'timeout' || (r.errorCategory && r.errorCategory.includes('TIMEOUT'))
  );

  const deadlineExceededRequests = ctx.requests.filter(
    (r) => r.latencyMs >= effectiveDeadline || r.outcome === 'timeout'
  );

  const otherFaults = ctx.snapshot.faults.filter((f) => f.type !== 'latency');
  const hasMultipleFaults = otherFaults.length > 0;

  if (deadlineExceededRequests.length > 0) {
    const matched = true;
    const sampleCount = ctx.requests.length;
    const exceededCount = deadlineExceededRequests.length;
    const medianLatency =
      ctx.requests.length > 0
        ? Math.round(
            (ctx.requests.reduce((acc, r) => acc + r.latencyMs, 0) / ctx.requests.length) * 100
          ) / 100
        : 0;

    let baselineSnippet = '';
    if (ctx.baselineComparison?.compatible && ctx.baselineComparison.baselineMedianLatencyMs) {
      baselineSnippet = ` (Baseline median: ${ctx.baselineComparison.baselineMedianLatencyMs}ms, observed increase: +${ctx.baselineComparison.observedDeltaMs}ms)`;
    }

    findings.push({
      id: 'F-LATENCY-DEADLINE',
      category: 'latency_deadline',
      title: 'Request durations exceeded configured deadline under active latency injection',
      description: `${exceededCount} of ${sampleCount} request(s) exceeded the ${effectiveDeadline}ms deadline${baselineSnippet}. Configured fault added +${configuredLatency}ms latency (±${configuredJitter}ms jitter).`,
      evidence: [
        `Configured latency: +${configuredLatency}ms (jitter: ±${configuredJitter}ms)`,
        `Client timeout / deadline: ${effectiveDeadline}ms`,
        `Exceeded request indices: ${deadlineExceededRequests.map((r) => `#${r.requestIndex}`).slice(0, 10).join(', ')}`,
        ...(ctx.baselineComparison?.observedDeltaMs
          ? [`Observed baseline delta: +${ctx.baselineComparison.observedDeltaMs}ms`]
          : []),
      ],
      confirmed: true,
    });

    let confidence: DiagnosisConfidence = 'high';
    let explanation = `Observed request latencies (median ${medianLatency}ms) are consistent with injected +${configuredLatency}ms delay pushing responses past the client timeout of ${effectiveDeadline}ms.`;

    if (hasMultipleFaults) {
      confidence = 'medium';
      explanation += ` Note: ${otherFaults.length} other fault(s) (${otherFaults.map((f) => f.type).join(', ')}) were also active, which may have contributed to request failures.`;
      limitations.push({
        missingEvidence: 'Isolated single-fault evaluation',
        impact: `Experiment ran with multiple simultaneous fault types (${ctx.snapshot.faults.map((f) => f.type).join(', ')}). Latency cannot be confirmed as the sole factor.`,
      });
    }

    hypotheses.push({
      id: 'H-LATENCY-EXCEEDED-DEADLINE',
      rank: 1,
      ruleId,
      hypothesis: 'Injected downstream network latency pushed request duration past the client deadline.',
      explanation,
      supportingEvidence: [
        `Configured delay (+${configuredLatency}ms) plus network roundtrip closely aligns with observed latencies.`,
        `${timedOutRequests.length} request(s) resulted in explicit timeout errors.`,
      ],
      confidence,
      isHypothesis: true,
    });

    recommendedChecks.push({
      check: 'Client Timeout Setting',
      action: `Review client deadline configuration (currently ${effectiveDeadline}ms). If high-latency networks are expected, increase deadline or implement streaming heartbeats.`,
      rationale:
        'A client timeout shorter than expected network round-trip time guarantees deterministic failure.',
    });

    return { ruleId, matched, findings, hypotheses, limitations, recommendedChecks };
  }

  return { ruleId, matched: false, findings, hypotheses, limitations, recommendedChecks };
}

/**
 * Rule B — Connection reset
 */
export function evaluateRuleB(ctx: RuleEvaluationContext): RuleResult {
  const ruleId = 'RULE_B_CONNECTION_RESET';
  const resetFault = ctx.snapshot.faults?.find(
    (f) => f.type === 'reset' || f.type === 'reset_peer'
  );

  const findings: DiagnosisFinding[] = [];
  const hypotheses: DiagnosisLikelyCause[] = [];
  const limitations: DiagnosisLimitation[] = [];
  const recommendedChecks: RecommendedCheck[] = [];

  const resetSignatures = [
    'ECONNRESET',
    'ECONNREFUSED',
    'ERR_CONNECTION_RESET',
    'reset_peer',
    'connection closed',
    'UND_ERR_SOCKET',
    'socket hang up',
  ];

  const resetRequests = ctx.requests.filter((r) => {
    if (!r.errorCategory) return false;
    return resetSignatures.some((sig) =>
      r.errorCategory!.toLowerCase().includes(sig.toLowerCase())
    );
  });

  if (resetFault) {
    if (resetRequests.length > 0) {
      findings.push({
        id: 'F-TCP-RESET',
        category: 'connection_reset',
        title: 'TCP connection reset errors detected during active reset fault',
        description: `${resetRequests.length} request(s) terminated abruptly with connection-reset signatures (${resetRequests.map((r) => r.errorCategory).slice(0, 3).join(', ')}).`,
        evidence: [
          `Configured fault: ${resetFault.type} (${(resetFault as any).stream || 'downstream'})`,
          `Matching error categories: ${[...new Set(resetRequests.map((r) => r.errorCategory))].join(', ')}`,
          `Affected request indices: ${resetRequests.map((r) => `#${r.requestIndex}`).slice(0, 10).join(', ')}`,
        ],
        confirmed: true,
      });

      hypotheses.push({
        id: 'H-TCP-RST-INJECTION',
        rank: 1,
        ruleId,
        hypothesis:
          'Configured TCP RST fault caused the proxy to abruptly terminate established client sockets.',
        explanation:
          'Observed socket errors match the signature of abrupt TCP connection teardown triggered by the network fault engine.',
        supportingEvidence: [
          `Reset fault was active during probe execution.`,
          `${resetRequests.length} probes failed with explicit connection termination errors.`,
        ],
        confidence: 'high',
        isHypothesis: true,
      });

      recommendedChecks.push({
        check: 'Connection Retry and Reconnect Logic',
        action:
          'Inspect client-side socket pool resilience and exponential backoff retry behavior on abrupt TCP RST packets.',
        rationale:
          'Transient connection resets are common in distributed systems during rolling updates and network failovers.',
      });

      return { ruleId, matched: true, findings, hypotheses, limitations, recommendedChecks };
    } else {
      // Reset was configured, but errors didn't match or no errors occurred
      const genericFailures = ctx.requests.filter(
        (r) => r.outcome === 'failure' && r.errorCategory === 'NETWORK_ERROR'
      );

      if (genericFailures.length > 0) {
        findings.push({
          id: 'F-RESET-UNCONFIRMED',
          category: 'connection_reset',
          title: 'Reset fault configured; generic network failures observed',
          description: `A TCP reset fault was active and ${genericFailures.length} request(s) failed with generic NETWORK_ERROR. Specific TCP RST socket flag could not be disambiguated.`,
          evidence: [
            `Configured fault: ${resetFault.type}`,
            `${genericFailures.length} probe(s) reported generic errorCategory: NETWORK_ERROR`,
          ],
          confirmed: false,
        });

        hypotheses.push({
          id: 'H-RESET-UNCONFIRMED-CAUSE',
          rank: 2,
          ruleId,
          hypothesis:
            'Configured reset fault is the probable cause of generic network failures, though low-level RST flags were omitted by the HTTP client.',
          explanation:
            'Failures coincide temporally with reset fault injection, but probe runtime did not preserve raw socket errno.',
          supportingEvidence: ['Reset fault was active during all observed failures.'],
          confidence: 'medium',
          isHypothesis: true,
        });

        limitations.push({
          missingEvidence: 'Low-level socket errno',
          impact:
            'HTTP probe client abstracted socket error details into generic NETWORK_ERROR string.',
        });

        return { ruleId, matched: true, findings, hypotheses, limitations, recommendedChecks };
      }
    }
  }

  return { ruleId, matched: false, findings, hypotheses, limitations, recommendedChecks };
}

/**
 * Rule C — Timeout classification
 */
export function evaluateRuleC(ctx: RuleEvaluationContext): RuleResult {
  const ruleId = 'RULE_C_TIMEOUT_CLASSIFICATION';

  const findings: DiagnosisFinding[] = [];
  const hypotheses: DiagnosisLikelyCause[] = [];
  const limitations: DiagnosisLimitation[] = [];
  const recommendedChecks: RecommendedCheck[] = [];

  const timeoutFault = ctx.snapshot.faults?.find((f) => f.type === 'timeout');
  const timeoutRequests = ctx.requests.filter(
    (r) => r.outcome === 'timeout' || (r.errorCategory && r.errorCategory.includes('TIMEOUT'))
  );

  if (timeoutRequests.length === 0 && !timeoutFault) {
    return { ruleId, matched: false, findings, hypotheses, limitations, recommendedChecks };
  }

  const clientTimeoutMs = ctx.snapshot.requestTimeoutMs ?? 5000;
  const isSlowTargetEndpoint = ctx.snapshot.target.path.includes('/slow');

  if (timeoutRequests.length > 0) {
    let timeoutType: 'client_timeout' | 'upstream_timeout' | 'fault_induced_timeout' =
      'client_timeout';
    let explanation = '';

    if (timeoutFault) {
      timeoutType = 'fault_induced_timeout';
      explanation = `Observed timeouts align with configured timeout fault (+${(timeoutFault as any).timeoutMs}ms injected delay).`;
    } else if (isSlowTargetEndpoint) {
      timeoutType = 'upstream_timeout';
      explanation = `Target endpoint path '${ctx.snapshot.target.path}' simulates upstream service delay, which exceeded client deadline of ${clientTimeoutMs}ms.`;
    } else {
      explanation = `Requests failed to complete within the client-side timeout boundary of ${clientTimeoutMs}ms.`;
    }

    findings.push({
      id: 'F-TIMEOUT-OBSERVED',
      category: 'timeout',
      title: `Timeout failure observed (${timeoutType.replace(/_/g, ' ')})`,
      description: `${timeoutRequests.length} request(s) timed out. ${explanation}`,
      evidence: [
        `Client timeout setting: ${clientTimeoutMs}ms`,
        `Timed out request indices: ${timeoutRequests.map((r) => `#${r.requestIndex}`).slice(0, 10).join(', ')}`,
        ...(timeoutFault ? [`Configured timeout fault: ${(timeoutFault as any).timeoutMs}ms`] : []),
      ],
      confirmed: true,
    });

    hypotheses.push({
      id: 'H-TIMEOUT-CAUSE',
      rank: 1,
      ruleId,
      hypothesis:
        timeoutType === 'fault_induced_timeout'
          ? 'Configured network timeout fault halted socket data transmission.'
          : timeoutType === 'upstream_timeout'
            ? 'Upstream target application processing duration exceeded client request deadline.'
            : 'Client deadline elapsed before response headers or payload were completely received.',
      explanation,
      supportingEvidence: [
        `${timeoutRequests.length} probe(s) exceeded the ${clientTimeoutMs}ms client timeout.`,
      ],
      confidence: timeoutFault ? 'high' : 'medium',
      isHypothesis: true,
    });

    recommendedChecks.push({
      check: 'Timeout Disambiguation',
      action:
        'Verify target application server logs to verify whether the backend completed the request or if the socket stalled in transit.',
      rationale:
        'Client-side timeouts cannot determine whether the packet was dropped in transit or delayed inside backend application code.',
    });

    return { ruleId, matched: true, findings, hypotheses, limitations, recommendedChecks };
  }

  return { ruleId, matched: false, findings, hypotheses, limitations, recommendedChecks };
}

/**
 * Rule D — HTTP 5xx response
 */
export function evaluateRuleD(ctx: RuleEvaluationContext): RuleResult {
  const ruleId = 'RULE_D_HTTP_5XX';

  const findings: DiagnosisFinding[] = [];
  const hypotheses: DiagnosisLikelyCause[] = [];
  const limitations: DiagnosisLimitation[] = [];
  const recommendedChecks: RecommendedCheck[] = [];

  const serverErrorRequests = ctx.requests.filter(
    (r) => r.statusCode !== null && r.statusCode >= 500 && r.statusCode < 600
  );

  if (serverErrorRequests.length === 0) {
    return { ruleId, matched: false, findings, hypotheses, limitations, recommendedChecks };
  }

  const statusFrequencies: Record<number, number> = {};
  for (const r of serverErrorRequests) {
    if (r.statusCode) {
      statusFrequencies[r.statusCode] = (statusFrequencies[r.statusCode] || 0) + 1;
    }
  }

  const breakdownStr = Object.entries(statusFrequencies)
    .map(([code, count]) => `HTTP ${code} (${count}x)`)
    .join(', ');

  findings.push({
    id: 'F-HTTP-5XX-DETECTED',
    category: 'http_5xx',
    title: 'Server error responses (HTTP 5xx) returned by target or gateway',
    description: `Target returned ${serverErrorRequests.length} server error response(s): ${breakdownStr}.`,
    evidence: [
      `Status codes observed: ${breakdownStr}`,
      `Affected request indices: ${serverErrorRequests.map((r) => `#${r.requestIndex}`).slice(0, 10).join(', ')}`,
      `Temporal correlation: ${ctx.temporalCorrelation.explanation}`,
    ],
    confirmed: true,
  });

  const isBadGateway = statusFrequencies[502] || statusFrequencies[504];

  hypotheses.push({
    id: 'H-SERVER-ERROR-HYPOTHESIS',
    rank: 2,
    ruleId,
    hypothesis: isBadGateway
      ? 'Intermediary gateway or reverse proxy failed to communicate with the upstream server.'
      : 'Target application encountered an internal unhandled exception or deliberate error condition.',
    explanation:
      'An HTTP 5xx response is evidence of an application or intermediary error, not automatic proof of a network fault root cause.',
    supportingEvidence: [
      `HTTP status codes ${Object.keys(statusFrequencies).join(', ')} originated from application/proxy layer.`,
    ],
    confidence: 'medium',
    isHypothesis: true,
  });

  recommendedChecks.push({
    check: 'Target Service Application Logs',
    action:
      'Inspect application logs on target service around the failure timestamps to identify unhandled exceptions or error responses.',
    rationale:
      'HTTP 5xx errors originate from web application logic or reverse proxies, not directly from physical network interfaces.',
  });

  return { ruleId, matched: true, findings, hypotheses, limitations, recommendedChecks };
}

/**
 * Rule E — Bandwidth-related slowdown
 */
export function evaluateRuleE(ctx: RuleEvaluationContext): RuleResult {
  const ruleId = 'RULE_E_BANDWIDTH_SLOWDOWN';

  const findings: DiagnosisFinding[] = [];
  const hypotheses: DiagnosisLikelyCause[] = [];
  const limitations: DiagnosisLimitation[] = [];
  const recommendedChecks: RecommendedCheck[] = [];

  const bandwidthFault = ctx.snapshot.faults?.find((f) => f.type === 'bandwidth');
  if (!bandwidthFault) {
    return { ruleId, matched: false, findings, hypotheses, limitations, recommendedChecks };
  }

  const rateKbps = (bandwidthFault as any).rateKbps ?? ((bandwidthFault as any).rateBytesPerSec ? Math.round((bandwidthFault as any).rateBytesPerSec / 1024) : 0);

  // Check if target endpoint indicates size (e.g. /large?sizeKb=64)
  const targetPath = ctx.snapshot.target?.path || '';
  const sizeMatch = targetPath.match(/sizeKb=(\d+)/i);
  const sizeKb = sizeMatch ? parseInt(sizeMatch[1] || '0', 10) : undefined;

  const medianLatency = ctx.requests.length > 0
    ? Math.round(
        ctx.requests.reduce((acc, r) => acc + r.latencyMs, 0) / ctx.requests.length
      )
    : 0;

  if (sizeKb && rateKbps > 0) {
    const theoreticalTransferMs = Math.round((sizeKb / rateKbps) * 1000);
    findings.push({
      id: 'F-BANDWIDTH-RESTRICTION',
      category: 'bandwidth_slowdown',
      title: 'Transfer duration lengthened under configured bandwidth throttle',
      description: `Target returned ${sizeKb} KB payload under a ${rateKbps} KB/s throttle. Theoretical minimum serialization duration is ~${theoreticalTransferMs}ms; observed median latency was ${medianLatency}ms.`,
      evidence: [
        `Configured bandwidth rate: ${rateKbps} KB/s`,
        `Payload size: ${sizeKb} KB`,
        `Theoretical serialization duration: ~${theoreticalTransferMs}ms`,
        `Observed median latency: ${medianLatency}ms`,
      ],
      confirmed: true,
    });

    hypotheses.push({
      id: 'H-BANDWIDTH-BOTTLENECK',
      rank: 1,
      ruleId,
      hypothesis: 'Restricted network throughput throttled data transmission across the proxy.',
      explanation:
        'Measured transfer duration closely matches expected serialization time for the bounded payload size under the configured bandwidth ceiling.',
      supportingEvidence: [
        `Observed duration (${medianLatency}ms) reflects theoretical rate-limiting constraint (~${theoreticalTransferMs}ms).`,
      ],
      confidence: 'high',
      isHypothesis: true,
    });
  } else {
    findings.push({
      id: 'F-BANDWIDTH-RESTRICTION-UNKNOWN-SIZE',
      category: 'bandwidth_slowdown',
      title: 'Bandwidth restriction active during experiment',
      description: `A bandwidth restriction of ${rateKbps} KB/s was active, but payload size is not documented in the request records.`,
      evidence: [`Configured bandwidth rate: ${rateKbps} KB/s`],
      confirmed: true,
    });

    limitations.push({
      missingEvidence: 'Response payload size in bytes',
      impact:
        'Throughput cannot be estimated from request duration alone without verified response payload byte size.',
    });
  }

  return { ruleId, matched: true, findings, hypotheses, limitations, recommendedChecks };
}

/**
 * Rule F — Reproduction instability (Flakiness)
 */
export function evaluateRuleF(ctx: RuleEvaluationContext): RuleResult {
  const ruleId = 'RULE_F_REPRODUCTION_INSTABILITY';

  const findings: DiagnosisFinding[] = [];
  const hypotheses: DiagnosisLikelyCause[] = [];
  const limitations: DiagnosisLimitation[] = [];
  const recommendedChecks: RecommendedCheck[] = [];

  const total = ctx.requests.length;
  if (total <= 1) {
    return { ruleId, matched: false, findings, hypotheses, limitations, recommendedChecks };
  }

  const failures = ctx.requests.filter((r) => r.outcome !== 'success').length;
  const successes = total - failures;

  // Instability occurs when there are mixed outcomes
  if (failures > 0 && successes > 0) {
    const rate = Math.round((failures / total) * 100);

    // Check if any fault had a toxicity < 1.0 (probabilistic fault by design!)
    const probabilisticFault = ctx.snapshot.faults?.find(
      (f: any) => typeof f.toxicity === 'number' && f.toxicity < 1.0
    );

    let explanation = '';
    if (probabilisticFault) {
      explanation = `Active fault '${probabilisticFault.type}' was explicitly configured with probabilistic toxicity (${(probabilisticFault as any).toxicity}). Intermittent reproduction is by design.`;
    } else {
      explanation = `Repeated trials produced inconsistent results (${failures} failed, ${successes} succeeded). Latency jitter, target race condition, or threshold boundary may be present.`;
    }

    findings.push({
      id: 'F-REPRO-INSTABILITY',
      category: 'instability',
      title: 'Failure reproduction instability observed across identical trials',
      description: `Observed failure reproduction rate was ${rate}% (${failures} of ${total} trials). ${explanation}`,
      evidence: [
        `Success count: ${successes}`,
        `Failure count: ${failures}`,
        `Total trials: ${total}`,
        `Observed reproduction rate: ${rate}%`,
        ...(probabilisticFault
          ? [`Probabilistic fault toxicity: ${(probabilisticFault as any).toxicity}`]
          : []),
      ],
      confirmed: true,
    });

    hypotheses.push({
      id: 'H-INTERMITTENT-BEHAVIOR',
      rank: 2,
      ruleId,
      hypothesis: probabilisticFault
        ? 'Probabilistic toxicity configuration caused intermittent fault injection.'
        : 'Timing variance or race conditions near the deadline boundary caused non-deterministic failures.',
      explanation,
      supportingEvidence: [
        `Failure rate was strictly between 0% and 100% (${rate}%).`,
      ],
      confidence: probabilisticFault ? 'high' : 'medium',
      isHypothesis: true,
    });

    recommendedChecks.push({
      check: 'Trial Sample Count & Variance',
      action:
        'Increase request trial count to 20+ trials or run minimization to determine if the failure mode is stably reproducible.',
      rationale:
        'Low sample counts under jitter or probabilistic toxicity can mask underlying deterministic failure thresholds.',
    });

    return { ruleId, matched: true, findings, hypotheses, limitations, recommendedChecks };
  }

  return { ruleId, matched: false, findings, hypotheses, limitations, recommendedChecks };
}

/**
 * Rule G — Cleanup failure
 */
export function evaluateRuleG(ctx: RuleEvaluationContext): RuleResult {
  const ruleId = 'RULE_G_CLEANUP_FAILURE';

  const findings: DiagnosisFinding[] = [];
  const hypotheses: DiagnosisLikelyCause[] = [];
  const limitations: DiagnosisLimitation[] = [];
  const recommendedChecks: RecommendedCheck[] = [];

  const cleanupErrorEvent = ctx.events.find((e) => e.eventType === 'cleanup_error');
  const isCleanupFailed = ctx.run.errorCode === 'CLEANUP_FAILED' || !!cleanupErrorEvent;

  if (isCleanupFailed) {
    const errorMsg =
      ctx.run.errorMessage ||
      (cleanupErrorEvent?.details ? JSON.stringify(cleanupErrorEvent.details) : 'Unknown cleanup error');

    findings.push({
      id: 'F-CLEANUP-FAILED',
      category: 'cleanup_failure',
      title: 'CRITICAL: Fault cleanup failed after experiment completion',
      description: `The experiment runner was unable to guarantee state restoration on the network backend. Lingering faults may affect subsequent runs. Details: ${errorMsg}`,
      evidence: [
        `Run error code: ${ctx.run.errorCode || 'CLEANUP_FAILED'}`,
        `Error message: ${errorMsg}`,
      ],
      confirmed: true,
    });

    hypotheses.push({
      id: 'H-CLEANUP-FAULT-LINGERING',
      rank: 1,
      ruleId,
      hypothesis:
        'The fault engine control plane encountered an error during state restoration or toxic deletion.',
      explanation:
        'Network proxy state or interface qdiscs may retain injected failure rules until cleared manually.',
      supportingEvidence: [`Experiment recorded explicit CLEANUP_FAILED lifecycle event.`],
      confidence: 'high',
      isHypothesis: true,
    });

    recommendedChecks.push({
      check: 'Manual Fault Reset',
      action:
        'Execute "npm run clean:faults" locally or inspect Toxiproxy proxies to delete lingering toxics before initiating new experiments.',
      rationale:
        'Preventing cross-experiment fault interference is mandatory for reproducible evaluation.',
    });

    return { ruleId, matched: true, findings, hypotheses, limitations, recommendedChecks };
  }

  return { ruleId, matched: false, findings, hypotheses, limitations, recommendedChecks };
}
