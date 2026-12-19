# Incident replay in the checkout lab

An order fails, but the payment ledger shows a charge. A reset before the request reached payment would explain the HTTP error. It would leave that charge unexplained. NetReplay keeps both observations so you can test the distinction.

Open [Incident Replay](http://localhost:5173/incidents). The local browser calls the isolated checkout API on loopback port 13100. The general API on 3100 has no incident routes. All examples use synthetic orders. For external evidence, export a small, authorized, sanitized slice offline. No collector logs into a production application.

## First run in PowerShell

From the repository root with Docker Desktop running and dependencies installed, run these commands.

```powershell
npm.cmd run demo:up
npm.cmd run demo:health
npm.cmd run build:cli
npm.cmd run test:incidents
npm.cmd run verify:incident-replay
```

The verifier creates local incidents, records a control and a payment delay, checks the export round trip, runs a bounded study, promotes the failure, tests the regression and cancels another run. It exits nonzero on an unmet assertion. If a control fails or the rate limit is reached, let the lab settle before retrying. Avoid other experiments during recording. Repeated verification consumes library space.

## Record, replay and verify manually

These examples use one PowerShell session. Use a new private UUID for your session. Keep it outside the evidence file. The lab stores a hash. The web app uses a separate tab-scoped key, so it can read CLI incidents but cannot change them. Losing a key means losing write access. Export and reimport the evidence to start a fresh study.

```powershell
$env:NETREPLAY_INCIDENT_TOKEN = [guid]::NewGuid().ToString()
function Invoke-NetReplayLab {
  node packages/cli/bin/netreplay.js --api-url http://127.0.0.1:13100 --json @args
}
Invoke-NetReplayLab incidents start baseline
Invoke-NetReplayLab checkout run baseline basic
Invoke-NetReplayLab incidents mark incident
Invoke-NetReplayLab checkout run compound basic
Invoke-NetReplayLab incidents mark recovery
Invoke-NetReplayLab checkout run baseline basic
Invoke-NetReplayLab incidents status
$record = Invoke-NetReplayLab incidents stop | ConvertFrom-Json
$export = Invoke-NetReplayLab incidents export $record.id | ConvertFrom-Json
$bundle = Join-Path $env:TEMP ("incident-" + $record.id + ".json")
[IO.File]::WriteAllText($bundle, ($export | ConvertTo-Json -Depth 10 -Compress))
$import = Invoke-NetReplayLab incidents import $bundle bundle | ConvertFrom-Json
$id = $import.id
$options = 'fixtures/incidents/options.json'
Invoke-NetReplayLab incidents list
Invoke-NetReplayLab incidents timeline $id
Invoke-NetReplayLab incidents analyze $id
Invoke-NetReplayLab incidents hypotheses $id
Invoke-NetReplayLab incidents generate $id $options
Invoke-NetReplayLab incidents study $id $options
Invoke-NetReplayLab incidents fidelity $id
```

Review the candidate index and approved links before execution. The example approves inventory and payment. A study combines calibration, confirmation and reduction. For separate studies use the following commands. Each starts its own budget against the selected generated plan. Regenerate after changing mode, count, concurrency, scale or static mode. Ctrl+C requests cancellation during polling. You can also use `incidents cancel $id` with the same key. Use `incidents discard` to abandon a recording.

```powershell
Invoke-NetReplayLab incidents replay $id $options
Invoke-NetReplayLab incidents calibrate $id $options
Invoke-NetReplayLab incidents minimize $id $options
```

Only promote after reviewing the last confirmed study. A regression is a saved checkout plan with the original observations, study reference and expectation. It uses the same checkout scenario validator and runner. A regression check is supposed to fail on the original broken implementation.

```powershell
Invoke-NetReplayLab incidents promote $id
Invoke-NetReplayLab incidents regress $id $options
if ($LASTEXITCODE -ne 0) { throw "Incident still present or verification inconclusive" }
```

In CI, run on a private lab runner with the persisted library and the owner key supplied as a secret. A successful regression check requires two clean, passing trials with zero request failures. An infrastructure problem, a different failure or an unconfirmed result fails the check. No external repository or pipeline is edited. Ordinary replay CLI commands return success for confirmed reproduction. Omit `--json` for indented output.

## Inputs and privacy

The import endpoint accepts a format and a UTF-8 string named `raw` up to 192 KiB. Use regular local files. Each import creates a new immutable evidence set of 1–256 observations. The six [synthetic examples](../../fixtures/incidents/) include a recovery trace and an ambiguous timeout. For example, `Invoke-NetReplayLab incidents import fixtures/incidents/synthetic-ambiguous.json native` creates an incident without a runnable hypothesis.

| Format | Accepted shape |
| --- | --- |
| native | JSON object with numeric `schema` 1, `events` array and optional `meta`. Application is checkout or other. Version is one to four numeric segments. Environment is local, test, production or unknown. |
| json | Array of event objects |
| jsonl | One event per nonempty line, with no interior blank lines |
| csv | Simple comma-delimited header and numeric metrics. Include timestamp and unit. No quotes or multiline cells. |
| otlp | OTLP JSON resourceSpans → scopeSpans → spans. Reads service.name, peer.service and error.type string attributes, status code 2, name, IDs and decimal nanosecond start/end strings. No Protobuf or automatic collector. |
| bundle | Single JSON envelope. Manifest v1 records UUID, creation time, source version when available, evidence types, policy, byte length and SHA-256 of the exact UTF-8 content string. Checksums detect changes to content but do not authenticate a sender. No archive, extraction, file paths or compression. |

```csv
timestamp,unit,phase,connection,rttMs,bytes,throughputKbps
0,relativeMs,baseline,order-to-payment,12,2048,240
500,relativeMs,incident,order-to-payment,125,2048,80
```

Event kinds are request, span, network, invariant and marker. Phases are baseline, incident and recovery. Use source and destination service names or a catalog connection. Errors can include TIMEOUT, CONNECTION, RESET, OPEN and HTTP. ECONNRESET and EPIPE indicate stream interruption. Attempts begin at 1. Durations and RTT use milliseconds, transfer sizes use bytes, throughput uses kbps and lossPct is a percentage. See [the schema](../../apps/api/src/incidents/evidence.ts) for the operation and invariant vocabulary.

The importer projects onto validated fields before storage. Unknown service and operation names collapse to unknown. Free text, headers, URLs, cookies, payment fields, arbitrary attributes and payloads are dropped. Trace, request, transaction, span and parent IDs use a fresh HMAC key per import, truncated to 80 bits. The optional `keep` array further narrows those fields and op. The dashboard reports omitted or masked fields without echoing their contents. Counts are diagnostics, not a complete detection inventory. Raw input exists in memory during parsing. Sanitize at source and inspect exports before sharing. Timing, rare behavior and numerical metadata can still identify people. Never put secrets into retained fields.

The recorder subscribes to completed local checkout trials. It observes all such trials while active, so use a dedicated lab. It extracts caller spans, status, duration, attempt and invariant results. Fault definitions, journal, request and response bodies are excluded. Start before checkout, mark phases between completed jobs, then stop. The default lifetime is 120 seconds and the maximum is 300. Expiry, discard and shutdown drop the in-memory buffer. Overflow rejects the recording. There is no continuous rolling capture, automatic trigger, traffic interception or packet driver.

## Reading evidence

- Timestamps accept zoned ISO 8601 or a decimal integer with unit s, ms, us, ns or relativeMs. Use strings for large integer ticks. Epoch and relative timelines cannot mix. For clock correction, supply signed offsetMs to add and nonnegative uncertaintyMs. Input ticks are retained. Ordering uses millisecond resolution and the input position for ties. A question mark signals overlapping or unknown uncertainty. The display order is not a causal claim.
- References are one-based sanitized event positions. Exact duplicates with a span or request ID collapse. Relations prefer matching trace, request, parent/span or transaction identifiers. Otherwise a matching link and operation within 250 ms is probable or ambiguous depending on uncertainty and multiplicity. Up to eight prior references are displayed.
- An explicitly marked baseline is separate from recovery. The analyzer reports its window, sample size, median, p95, error and timeout rates and retries. The lab never silently substitutes the recovery period. Compare matching versions and workloads before trusting a baseline.
- Only gateway → order and order → inventory, payment or notification are mapped. Exact catalog matches and explicit plan approval are both required. Hostnames and URLs never become targets. Unsupported measurements remain evidence.
- For a matched dependency, prefer median RTT change, otherwise use median duration change above 25 ms. A timeout also triggers a deadline probe of at least 320 ms and an alternative stream timeout. A 70–150% probe interval is a search heuristic. CONNECTION or RESET suggests a reset. Successful neighboring calls can contradict a persistent fault. Queuing, termination, database delays and CPU pressure remain possible. Four or more RTT readings support an interquartile spread estimate. Matched transfer sizes support throughput comparison. Retransmissions alone do not prove loss. The checkout adapter cannot replay true loss, bandwidth or jitter. No hypothesis strength is a probability.

## Execution and scoring

The runner validates the approved checkout spec and a clean topology. Each trial reserves a clean control, 1–4 orders with 1–3 workers, and a fresh-namespace recovery probe. The basic or resilient policy generates synthetic data. Controls must succeed. A fresh order checks service availability after cleanup. It cannot show whether the original transaction eventually settled.

Plans support one overlapping window per link, up to four links. Scheduled onset is relative to the first incident event. The end includes a 200 ms observation margin with a minimum 450 ms window. Timing scale ranges from 0.001 to 4. It changes offsets and observed durations, leaving fault magnitude, application deadlines and retry policy alone. Scaling can change behavior. All applies precede the workload. Removals run while orders may be in flight. The last apply must precede all removals and all windows must end by 8 seconds. Static mode holds faults through workload completion. In-place updates, disjoint episodes and exact traffic pacing are unsupported. Monotonic drift includes control latency. Cancellation skips remaining waits and still clears owned faults. Partial application triggers rollback. Unverified cleanup leaves the checkout journal blocking further work until recovery.

Each study allows 1–12 trials, 1–72 reserved top-level orders, 5–85 seconds and one active experiment. Internal bounded retries and health probes are separate. The existing 90-second runner deadline also applies. In-flight operations and cleanup may outlast cancellation. Calibration reuses discovery's parameter grid and canonical hash for up to three unique nearby probes at 60%, 85% and 125% of selected magnitudes. The best measured score is tracked separately from the best matching candidate. Minimization tests nonempty connection subsets from the existing minimizer, fewer orders, shorter windows and smaller magnitudes. It tries simpler plans first and confirms a retained reduction. The failure objective permits a score below threshold while retaining the signature, sequence and rate checks. Fidelity mode requires the full match. This is a budgeted local search.

Scoring v1 uses eleven dimensions. Compare median, p95, failure rate, timeout fraction of observed spans, retries per order and recovery failure rate with `1 − |a−b| / max(1,a,b)`. Compare error counts by class, affected links and invariant violations using multiset Dice similarity. The fingerprint is the exact sorted set of failed dependency, operation and non-HTTP error or status plus violated invariant names. Match it exactly. Compare the first 64 ordered failure or retry categories with twice the longest common subsequence length divided by combined length. Inspect timing offsets, unmatched items and order changes separately. The aggregate is a weighted mean of available scores. Weights default to 1 and may range from 0.1 to 5. Coverage is available weight divided by total weight. Missing dimensions are excluded. A single observation can cover many dimensions without providing statistical confidence.

A match needs a nonempty fingerprint, comparable request outcomes within 20 percentage points, preserved observed invariants, no missing required sequence events, coverage at least 0.55 and score at least 0.72 by default. Two matches on the same plan confirm reproduction. Partial evidence, inconsistent results, infrastructure failure and ordinary nonmatches are distinguished. Similar behavior never establishes identical cause.

## REST and storage

All routes are under `/api/v1/checkout/incidents` on the opt-in API. Fastify registers schemas with the existing OpenAPI plugin. GET supports list with q, status and page, recorder status, individual IDs and timeline, hypotheses, fidelity or export suffixes. POST at the root imports evidence. POST recorder accepts start, mark, stop or discard. POST under an ID supports generate, replay, calibrate, minimize, study, cancel, promote, regress and archive. Mutations use a UUID token in the JSON body. For execution include an options object like [this one](../../fixtures/incidents/options.json). The service is intended for a trusted local machine. Read access is shared, and the owner key is not multi-user authentication.

The dedicated SQLite database in data/incidents.db migrates on first use. Each row owns its evidence, scenarios, study history and promotion atomically. Checkout IDs refer to existing lab job files. Preserve those files when backing up the volume. The library accepts 100 records including archived records, 8 studies each and pages of 10. Archiving freezes writes and keeps evidence. No automatic deletion or raw-import retention. Back up and manage old volumes offline. On restart the checkout journal runs first and interrupted studies become inconclusive. No automatic experiment resume.

See the [measured evaluation](../research/incident-replay-evaluation.md) and [implementation report](../STEP-20-REPORT.md).
