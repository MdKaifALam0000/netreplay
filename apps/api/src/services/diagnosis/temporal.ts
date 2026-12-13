import type { RequestResult, RunEvent } from '@prisma/client';

export interface TemporalCorrelationResult {
  faultAppliedAt?: string;
  faultRemovedAt?: string;
  allFailuresDuringFaultWindow: boolean;
  errorsWithinWindowCount: number;
  errorsOutsideWindowCount: number;
  temporalOrderingCertain: boolean;
  explanation: string;
}

/**
 * Analyzes the chronological ordering of fault lifecycle events and probe measurements.
 * Determines whether observed request failures fall strictly within the active fault window.
 */
export function analyzeTemporalCorrelation(
  events: RunEvent[],
  requests: RequestResult[]
): TemporalCorrelationResult {
  const faultAppliedEvent = events.find((e) => e.eventType === 'fault_applied');
  const faultRemovedEvent = events.find((e) => e.eventType === 'fault_removed');

  const faultAppliedTime = faultAppliedEvent ? new Date(faultAppliedEvent.timestamp).getTime() : null;
  const faultRemovedTime = faultRemovedEvent ? new Date(faultRemovedEvent.timestamp).getTime() : null;

  const failedRequests = requests.filter((r) => r.outcome !== 'success');

  // If no events or no failed requests
  if (failedRequests.length === 0) {
    return {
      faultAppliedAt: faultAppliedEvent?.timestamp.toISOString(),
      faultRemovedAt: faultRemovedEvent?.timestamp.toISOString(),
      allFailuresDuringFaultWindow: true,
      errorsWithinWindowCount: 0,
      errorsOutsideWindowCount: 0,
      temporalOrderingCertain: true,
      explanation: 'No failed requests recorded during the experiment.',
    };
  }

  // If fault events are missing, temporal ordering is uncertain
  if (faultAppliedTime === null) {
    return {
      allFailuresDuringFaultWindow: false,
      errorsWithinWindowCount: 0,
      errorsOutsideWindowCount: failedRequests.length,
      temporalOrderingCertain: false,
      explanation:
        'Fault application event is missing from lifecycle timeline. Temporal relationship between faults and request failures cannot be verified with certainty.',
    };
  }

  let withinCount = 0;
  let outsideCount = 0;

  for (const req of failedRequests) {
    const reqTime = new Date(req.timestamp).getTime();
    const afterApplied = reqTime >= faultAppliedTime - 50; // 50ms clock skew tolerance
    const beforeRemoved = faultRemovedTime ? reqTime <= faultRemovedTime + 50 : true;

    if (afterApplied && beforeRemoved) {
      withinCount++;
    } else {
      outsideCount++;
    }
  }

  const allWithin = outsideCount === 0;

  let explanation = '';
  if (allWithin) {
    explanation = `All ${withinCount} failure(s) occurred strictly while the configured network fault was active.`;
  } else {
    explanation = `${withinCount} failure(s) occurred during active fault window, but ${outsideCount} failure(s) occurred outside this window (temporal discrepancy).`;
  }

  return {
    faultAppliedAt: faultAppliedEvent?.timestamp.toISOString(),
    faultRemovedAt: faultRemovedEvent?.timestamp.toISOString(),
    allFailuresDuringFaultWindow: allWithin,
    errorsWithinWindowCount: withinCount,
    errorsOutsideWindowCount: outsideCount,
    temporalOrderingCertain: true,
    explanation,
  };
}
