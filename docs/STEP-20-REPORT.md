# Step 20 implementation report

## Repository assessment

The working tree included earlier uncommitted packaging, checkout and discovery work. Inspection found a Fastify and Zod API, React dashboard, standalone CLI, Prisma SQLite models for runs, requests, comparisons, diagnosis and reduction, and separate checkout files and discovery SQLite storage. The existing CI exercises TypeScript, tests, smoke runs, Docker and packaging. The optional netem integration is separate from the checkout engine.

The service already recorded request results, lifecycle events, checkout spans, invariant evidence and actual timestamps for applied and removed faults. Static scenarios could combine multiple faults. Checkout supported several approved dependencies at once. The checkout runner held faults around an entire workload. It had no general scheduled event stream. Existing pairwise comparison, diagnosis and predicate minimization did not by themselves verify a time-ordered application failure against imported evidence. Discovery already had a bounded grid, hashing, verification and a corpus. The missing pieces were a safe external evidence boundary, passive recording, clock-aware analysis, scheduling, weighted comparison, repeated incident verification and a workflow connecting them.

## What shipped

The [operator guide](incident-replay/README.md) includes PowerShell examples for recording, export, import, analysis, generation, temporal replay, calibration, minimization, promotion, CI checks and cancellation. It documents field validation, allowed clocks, the correlation rule, inference heuristics, score formula, limits and manual retention. The [evaluation](research/incident-replay-evaluation.md) addresses all seven research questions with actual measurements. All work runs locally. No deployment or Git push was performed.

An import validates and sanitizes in memory before creating an ANALYZED record. Recording listens to completed checkout observations only. Both paths produce the same evidence. A catalog intersection plus owner approval yields SCENARIO_GENERATED. Replay, study, calibration, minimization and promoted regression runs claim the shared runner and transition through REPLAYING to a measured outcome. Reanalysis of stored evidence never uses source fault settings. Regeneration changes the current plans and leaves trial snapshots intact. Promotion requires a clean confirmed study. Archive is terminal. Invalid imports create no record. On startup interrupted work becomes INCONCLUSIVE after the checkout recovery hook. No automatic resume or database reset is used.

The checkout-only SQLite migration creates data/incidents.db at schema version 1 in an immediate transaction. The primary key is the incident UUID. Separate status and modification-time indexes support the library. The owner hash, title, status and modification time sit alongside one nested JSON document. SQLite statement atomicity keeps the nested study, plan and trial references together on each checkpoint. Existing checkout job IDs are file references, so there is no foreign key to Prisma or to a file. Keep the entire data volume. No Prisma model or migration was changed.

## Measured demonstration

The [final verification](../reports/incident-verification.json) recorded 38 events. A 132 ms healthy control preceded a 342 ms failed order. Payment timed out. The expected release did not occur and the charge had no matching confirmed order. A later fresh checkout succeeded. The controlled source used a 480 ms downstream payment delay. Only observations crossed into inference. The engine suggested latency and stream timeout probes. Its 320 ms starting candidate scored 96.91%.

The verifier explicitly doubled the schedule offsets to allow for host contention. Fault magnitudes and application timeouts stayed unchanged. Calibration tried 192, 272 and 400 ms. At 192 ms the order passed. At 272 ms the replay scored 99.84% and the confirmation scored 99.48%. The selected pair matched twice in two attempts. All eleven dimensions were comparable. The first seven-trial study used 21 reserved order slots in 9,621 ms. Six trials matched, including the two tests of the reduced window. The scheduler measured 5–22 ms of drift across apply, workload and removal. The reduced plan kept 272 ms latency and changed the window from 106–828 ms to 106–728 ms. Both reduced trials matched.

A separate cancellation check stopped the first submission. A wrong-owner archive request returned HTTP 403. Promotion saved the reduced plan. The regression run reproduced the known fault in both trials, which would cause the CLI regression gate to reject the affected implementation. The verifier checked all four links and the five services after execution. Inspect incident `933ee2ae-28d8-4b1c-a307-9027d23b0c65` in the local library.

Earlier attempts included a response-loss case that missed the ledger signature, an expired recording during a host clock jump, an intermittent reduced schedule, a study that found no smaller matching variant under load and a rate-limited submission. Those outcomes were not counted as successful verifications. The recorder now discards expired evidence and rejects control-only saves. The script waits after a 429. The benchmark retains original timing. Time expansion in the separate demo can change behavior. Two confirmed matches are not a reliability guarantee.

## Files added

| Path | Purpose |
| --- | --- |
| apps/api/src/incidents/evidence.ts | Import registry, clock conversion, allowlist projection, scoped pseudonyms, observation extraction and SHA-256 bundle validation |
| apps/api/src/incidents/analysis.ts | Stable timeline, correlation, baselines, topology, fault hypotheses, application signatures and bounded longest common subsequence scoring |
| apps/api/src/incidents/replay.ts | Plans, options, budgets, calibration, repeated comparisons and reduction |
| apps/api/src/incidents/routes.ts | Opt-in REST handlers, recorder, ownership, SQLite migration, history and promotion |
| apps/api/src/services/checkout/schedule.ts | Monotonic deadlines, cancellation and measured timing |
| apps/api/test/incident.test.ts | Evidence, privacy, inference, fidelity, planning and budget tests |
| apps/api/test/incident-rollback.test.ts | Controlled engine failure, cancellation and journal retention tests |
| apps/web/src/pages/IncidentsPage.tsx | Library, import, recording, evidence, plan approval and comparison |
| packages/cli/src/commands/incidents.ts | Local files, management commands, polling, output and CI decision |
| packages/cli/test/incidents.test.ts | Local destination, import forwarding and CI expectation checks |
| fixtures/incidents/options.json | Example approved links and limits |
| fixtures/incidents/synthetic-temporary-latency.json | Temporary latency and recovery |
| fixtures/incidents/synthetic-reset.json | Interrupted inventory reservation |
| fixtures/incidents/synthetic-compound.json | Overlapping dependency degradation |
| fixtures/incidents/synthetic-transaction.json | Unmatched synthetic payment |
| fixtures/incidents/synthetic-recovery.json | Continued failure before recovery |
| fixtures/incidents/synthetic-ambiguous.json | Unmapped application timeout |
| scripts/incident-replay.mjs | Live demonstration and benchmark driver |
| reports/incident-verification.json | Measured demonstration |
| reports/incident-benchmark.json | Measured static and temporal studies |
| docs/incident-replay/README.md | Operator guide, supported formats, algorithms and limitations |
| docs/research/incident-replay-evaluation.md | Benchmark methodology and interpretation |
| docs/STEP-20-REPORT.md | Change inventory and acceptance record |

## Existing files changed during this step

The root README links the workflow and package.json exposes the three incident commands. The API factory in apps/api/src/app.ts gates the routes behind checkout and extends submission protection. apps/api/src/plugins/rate-limit.ts counts incident writes. apps/api/src/services/checkout/runner.ts adds passive notifications and optional timed windows while reusing the engine, registry, clean-state checks, ownership journal and finally cleanup. The React router in apps/web/src/App.tsx and navigation in apps/web/src/components/layout/Sidebar.tsx expose the page. packages/cli/src/index.ts adds dispatch and exit codes. packages/cli/src/client.ts restricts incident requests to loopback and rejects redirects.

## Verification record

Run from the project root. Run the release check in a disposable clean copy with no live data or local environment overrides. It installs dependencies, creates a temporary stack and retains the validation volume. The live commands use the checkout lab, so run them serially.

```powershell
npm.cmd run release:check
npm.cmd run build:cli
npm.cmd run test:cli:portable
npm.cmd run test:incidents
npm.cmd run demo:health
npm.cmd run verify:incident-replay
npm.cmd run benchmark:incident-replay
npm.cmd run verify:distributed
node scripts/discovery.mjs
```

The isolated release check passed installation, lint, type checks, builds, 39 engine unit tests, 31 web tests, 215 API tests, 72 CLI tests including live CI, six integration checks, smoke checks, 14 end-to-end stages, restart persistence and isolated packaging. The measured latency control delta was 500.96 ms. The final human-readable CLI changes were built separately and all 59 portable CLI tests passed, including three new incident tests. The final verification driver was run independently after moving cancellation ahead of the demonstrated study. The focused 20 API incident tests, distributed verifier and discovery verifier passed. The browser showed saved evidence and per-trial metrics with cleanup on port 5173. CLI import, generation, timeline, bundle round trip, list and archive were exercised locally. OpenAPI exposed 16 incident paths on the lab API.

## Acceptance

| # | Status | Evidence and boundary |
| --- | --- | --- |
| 1 | PASS | Created records persisted across checkout API rebuilds. |
| 2 | PASS | Native v1, JSON arrays, JSON Lines, simple CSV, OTLP JSON subset and bundle tests. |
| 3 | PASS | Bounded passive checkout subscription with explicit phases. |
| 4 | PASS | Allowlisted storage, scoped identifiers and sentinel checks. |
| 5 | PASS | Browser-facing API and CLI bundle round trip, corruption rejection. |
| 6 | PASS | Zoned ISO, explicit integer units, offsets, relative time and OTLP nanoseconds. |
| 7 | PASS | Stable order, duplicate handling and uncertainty flags. |
| 8 | PASS | Approved checkout catalog and owner-confirmed plan selection. |
| 9 | PASS | Direct and time-window links retain references to sanitized evidence. |
| 10 | PASS | Supporting observations, conflicts, alternatives and qualitative strength. |
| 11 | PASS | Unsupported jitter, loss and throughput observations have no executable checkout rule. |
| 12 | PASS | Overlapping bounded windows, unique approved links, constrained workload. |
| 13 | PASS | Live checkout runner and Toxiproxy engine with rollback tests. |
| 14 | PASS | Monotonic deadline and actual event timestamps with drift. |
| 15 | PASS | Synthetic checkout orders and fresh namespaces only. |
| 16 | PASS | Per-dimension scores, timing alignment, coverage and aggregate. |
| 17 | PASS | Missing dimensions excluded and unmapped timeout left inconclusive. |
| 18 | PASS | Shared reservations, bounded sequential exploration, deadline and cancellation. |
| 19 | PASS | Repeated signature, rate, sequence and fidelity checks plus observed negative cases. |
| 20 | PASS | Existing subset minimizer and confirmed single-link compound reduction. |
| 21 | PASS | SQLite library, bounded history, search, filtering, paging, export and archive. |
| 22 | PASS | Browser checked library, evidence and results at localhost port 5173. |
| 23 | PASS | CLI live round trip, local-only transport and exit-code tests. |
| 24 | PASS | Saved promotion and execution of the known regression using the checkout runner. |
| 25 | PASS | Privacy, unsafe input, wrong-owner, destination and existing security suites. |
| 26 | PASS | Live clean links after cancellation and replay. Mocked partial rollback retained the journal on cleanup failure. |
| 27 | PASS | Release check, distributed checkout and automated discovery verifiers. |
| 28 | PASS | Six measured studies, including unsuccessful probes and real drift. |

## Remaining limits

These results cover a trusted, opt-in local checkout lab. There was no production connection, live production test, packet capture or third-party telemetry integration. Unrecognized services cannot execute. Timing uncertainty, small samples, user-labelled baselines and the lack of independent network measurements limit causal inference. Network schedules cover one overlapping window per connection. The workload approximates count and concurrency and starts after the last apply. There is no mid-window update, arbitrary multi-episode scheduling or exact workload playback. Fresh recovery probes do not verify eventual settlement of the original transaction. The optional rolling trigger buffer was omitted.

Sanitization cannot rule out identification from retained measurements. Local readers can inspect sanitized evidence, a lost write key cannot be recovered, and storage is bounded by record and study counts without automatic expiry of saved records. Retain the original volume securely. A host crash during an actual incident was not forced. Interrupted startup handling reuses the journal and marks inactive studies inconclusive. CPU and memory consumption were not profiled. The benchmark reports workload, duration and control timing instead. No previous-stage blocker prevented the scoped local workflow.
