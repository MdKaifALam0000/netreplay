# Incident replay evaluation

## Setup

The [benchmark](../../scripts/incident-replay.mjs) ran against the opt-in five-service Docker checkout on Windows. It issued one basic synthetic order per phase. Each source recording included a successful baseline, the incident and a fresh recovery order. The inference input consisted of application observations only. The verifier kept the injected settings in the source checkout jobs, outside the portable bundles.

The three ground truths were a 480 ms payment delay, an inventory stream reset and the checkout catalog's compound case (80 ms inventory delay, 500 ms payment delay and a notification interruption). These are controlled incidents. They say little about how often real production incidents have network causes.

The [raw benchmark](../../reports/incident-benchmark.json) records trial results and measured elapsed times. Run `npm.cmd run benchmark:incident-replay` with the demo healthy and idle. The command replaces that local report. Results vary with scheduling and service load. The original run used scale 1. A separate verifier uses scale 2 to leave extra time on slower hosts.

## Measurements

All six studies confirmed the selected candidate twice. All 25 trials reported cleanup and all 75 reserved synthetic order slots were budgeted, including controls and recovery. Internal retries, HTTP control requests, CPU and memory are outside that count. The timing column shows the largest measured scheduling drift, including workload onset, in milliseconds. Static execution has no scheduled deadlines.

| Evidence | Mode | Initial fidelity | Highest fidelity | Match count | Calibration trials | First confirmed minimum score | Peak drift | Study ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Payment | Static | .974 | .999 | 2/2 | 0 | — | — | 2357 |
| Payment | Temporal | .992 | .992 | 6/7 | 3 | .976 | 28 | 9342 |
| Inventory | Static | .885 | .904 | 2/2 | 0 | — | — | 2966 |
| Inventory | Temporal | .962 | .962 | 4/4 | 0 | .915 | 18 | 5216 |
| Compound | Static | .990 | .990 | 2/2 | 0 | — | — | 2722 |
| Compound | Temporal | .987 | .987 | 6/8 | 3 | .963 | 39 | 11292 |

Coverage was 1.0 for each comparison. That means all eleven selected dimensions were comparable. There was only one source order per condition, so the median and p95 have the same value. The full search includes intentionally weak probes. The 22 matching fingerprints out of 25 trials are not independent estimates of reproduction probability.

## What the experiments showed

1. **Conversion.** All three complete recordings produced executable plans. Payment took 446 ms end to end. The inferred 320 ms delay reproduced its timeout, retained inventory and unmatched charge even though the injected delay was 480 ms. The inventory recording took 64 ms and produced a reset hypothesis. The 486 ms compound recording produced delays of 38 and 320 ms on the approved inventory and payment links. The notification fault was not needed to explain the observed checkout failure.
2. **Behavior.** Initial similarity ranged from .885 to .992. The two selected trials per study matched the observed fingerprint and preserved required ordering. High scores on this small sample do not establish causal equivalence.
3. **Calibration.** Neither three-probe temporal search beat its initial candidate in this benchmark. A payment probe at 192 ms passed checkout. The reset had no magnitude parameter. Calibration took extra time and is useful for checking boundaries even when it finds no improvement.
4. **Completeness.** The synthetic ambiguous log has a timeout with no mapped dependency. The importer retained the symptom and emitted no executable candidate. In a separate interrupted benchmark attempt a host clock jump left only the control. That attempt failed before replay and was excluded. The recorder now rejects expired and baseline-only saves. There was no systematic missing-data sweep.
5. **Timing.** Both modes reproduced all three cases. These data show no failure that required temporal replay. The temporal studies also include extra trials, so their total time is not a per-order scheduling overhead estimate.
6. **Reduction.** Removing payment from the compound plan produced a passing order. Removing inventory retained the failure with scores .963 and .956, reducing two faults to one. The single-link cases shortened the window without removing a link. This is the smallest confirmed variant tested in each search.
7. **Ambiguity.** In an earlier response-loss demonstration, a connection interruption led to an upstream reset candidate. Both returned an HTTP failure, but the replay lacked the unmatched charge. The verifier classified it as NOT_REPRODUCED. A later short-window regression was intermittent under load. Neither observation supports inferring an exact device failure. No precision or recall estimate is justified by this sample.
