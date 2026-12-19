# Step 19 delivery record

## Repository assessment

The starting tree included local changes from the previous stages. The main app has a Fastify API, React dashboard, CLI, Prisma/SQLite run records, a static scenario library, comparison and diagnosis rules, benchmark services and an HTTP minimizer. Toxiproxy advertises latency including jitter, bandwidth, timeout and reset. The optional Linux engine advertises latency, packet loss and bandwidth. The mock is reserved for tests. Ordinary profiles support multiple faults on one proxy. The optional checkout project already supported bounded multi-link experiments, four fixed dependencies, transaction evidence, compensation, breakers, replayable synthetic state, subset reduction and ownership-aware cleanup.

No campaign scheduler, searchable failure corpus or persistent discovery checkpoints existed. Discovery uses only the checkout runner's validated downstream delays and timeouts and upstream TCP resets. Both the runner and the registry validate generated inputs. This keeps control-plane addresses and arbitrary programs outside the configuration model. No changes to ordinary experiment profiles or CI are required.

## Architecture and files

The [operating guide](discovery/README.md) is part of this report. It includes exact PowerShell examples for setup, creation, watching, lifecycle actions, reproduction, reduction, promotion, regression and testing. It documents the five strategies, canonicalization, seed version, scoring, mutation, complexity, coverage and SQLite layout. See [benchmark results and research questions](research/failure-discovery-evaluation.md) for all ten campaigns and the full fingerprint of the verified fixture.

### New files

| Path | Responsibility |
| --- | --- |
| apps/api/src/discovery/space.ts | Strict schema, six presets, exact size, indexed scenario decoding, lazy strategy selection, hashes and coverage |
| apps/api/src/discovery/session.ts | Work queue, baseline, reservation, classification, fingerprint grouping, repeats, reductions, stop conditions and metrics |
| apps/api/src/discovery/routes.ts | Fastify endpoints, local owner validation, SQLite initialization, recovery, promotion and regression instantiation |
| apps/api/test/discovery.test.ts | Generators, hashes, coverage, feedback, budgets and outcome rules |
| apps/api/test/discovery-recovery.test.ts | Simulated interrupted checkpoint and unverifiable cleanup |
| apps/web/src/pages/DiscoveryPage.tsx | Search editor, estimate, live monitoring, corpus, evidence and JSON export |
| packages/cli/test/discovery.test.ts | Client-contract tests for creation, control and invalid identifiers |
| examples/discovery.json | Two-value payment fixture |
| scripts/discovery.mjs | Live verification and comparative benchmark |
| docs/discovery/README.md | Setup, API, algorithm and safety reference |
| docs/research/failure-discovery-evaluation.md | Results and interpretation |
| docs/research/discovery-benchmark.json | Ten measured benchmark rows |
| docs/research/discovery-example.json | Measured campaign export |
| docs/STEP-19-REPORT.md | This record |

### Changed files

| Path | Change |
| --- | --- |
| apps/api/src/app.ts | Opt-in plugin registration after checkout recovery |
| apps/api/src/plugins/rate-limit.ts | Expensive operation limits for discovery |
| apps/api/src/routes/checkout.ts | Reject interactive checkout during a campaign |
| apps/api/src/services/checkout/runner.ts | Release an empty journal on pre-injection cancellation only when owned, and recheck cancellation before a recovery request |
| apps/api/src/services/minimizer.ts | Share bounded subset generation between minimizers |
| apps/web/src/App.tsx and apps/web/src/components/layout/Sidebar.tsx | Main dashboard route and navigation |
| packages/cli/src/client.ts and packages/cli/src/index.ts | Loopback discovery client, bounded polling, configuration and management commands |
| package.json | Test, verify and benchmark scripts |
| README.md | Entry point on port 5173 |

## Verification

- A first clean order timed out while Docker was building. It was flagged as a control failure and excluded from the corpus. A later run found cancellation before any fault installation left an empty journal. The runner now checks the journal owner and releases that empty reservation. The live verifier subsequently passed invalid input, owner rejection, invalid transition, pause, resume, cancellation, control failure, cleanup, collection, reduction, promotion and replay checks.
- Rebuilt the optional API and main web service locally. Ran `node scripts/discovery.mjs` against the started stack. The verifier measured 7/10 trials, 2/2 configurations, 2/2 defined pairs, one group and five repeated occurrences. The payment fixture showed retained inventory and an unmatched charge. It matched 2/2 confirmations and 2/2 reductions. Every recorded trial verified cleanup. The regression replay of the 300 ms setting reproduced the original symptom. [JSON evidence](research/discovery-example.json).
- Ran `npm run benchmark:discovery` with two seeds. All ten sessions executed seven trials. The two groups were the same across strategies. Confirmation consumed budget, leaving one group unconfirmed in one session. These are known synthetic symptoms.
- In the browser at [port 5173](http://localhost:5173/discovery), estimated two configurations, created and started a new campaign, saw the reserved control reduce the remaining budget, then observed completion after 2,568 ms with one confirmed group, two matching confirmations, clear cleanup and export available. Checked the trace links in the saved verification session.
- `npm run test:discovery` passed 13 tests. `npm run build:cli` and `npm run test:cli:portable` passed with 56 portable tests. Live CLI estimates, listing, strategies, watch, show and regression library reads succeeded. Automatic approval review blocked the commands setting a discovery owner token for live CLI writes, including the combined restart test. The review supplied no detailed reason. API control writes were exercised by the verifier and browser. CLI management requests were tested with a mocked client. Interrupted startup was tested with simulated storage. A forced live restart during discovery remains untested.
- `npm run verify:distributed` passed the five domain tests, checkout verification and 39 adapter tests. `npm run demo:health` returned five healthy services and clean proxy links.
- `npm run release:check` exited 0 in an isolated source copy. It passed locked installation, migrations, lint, type checks, builds, Docker readiness, 39 adapter tests, 31 web tests, 193 API tests, 70 CLI tests, six integration results, all 14 end-to-end stages, restart persistence and installed archive verification. The smoke delta was +499.62 ms. The separate release probe measured +500.28 ms. The copy preceded the final CLI loopback restriction, formatting correction and additional CLI and recovery tests. Those changes were checked separately with the targeted commands above. Counts overlap and should not be added.

## Limits and interpretation

The tested system is a single local API process backed by SQLite and a trusted synthetic checkout network. It rejects competing starts rather than implementing a fair multi-session queue. Only this application and engine combination is exposed. The editable JSON dashboard uses the same schema as the CLI. The corpus is scoped to a session, with open status and a promotion marker. There is no multi-tenant authorization, full issue lifecycle, disk quota across sessions or automatic CI modification. The dashboard shows the latest 20 sessions. Reports are JSON. The regression library is a separate checkout collection, not an ordinary single-proxy HTTP profile.

Deadlines limit scheduling and initiate cancellation. In-flight HTTP work and cleanup may outlast deadlines. Actual downstream calls include bounded retries. Configuration coverage excludes confirmations, reductions and unfinished candidates. The benchmark does not establish a universal boundary, root cause, optimal strategy or production severity. No external systems were targeted. No public release, Git push or database reset occurred.

## Acceptance status

Results are scoped to the tested lab and the specific evidence below. The untested variants above remain unverified.

| # | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Discovery sessions can be created and persisted. | PASS | SQLite session and result readback |
| 2 | Search spaces are validated. | PASS | Strict input rejection tests |
| 3 | Search space size is estimated. | PASS | Exact index count and browser preview |
| 4 | Scenario generation is deterministic for matching inputs and seeds. | PASS | Repeatable sequences for all five strategies given matching feedback |
| 5 | Generated scenarios have stable canonical hashes. | PASS | SHA-256 equivalence and difference tests |
| 6 | Exhaustive exploration works for bounded spaces. | PASS | Complete small fixture and bounded benchmark |
| 7 | Seeded random exploration works. | PASS | Two seeds in live comparison |
| 8 | Boundary exploration works. | PASS | Endpoint and deadline ordering |
| 9 | Pairwise exploration works. | PASS | All eight defined pairs observed |
| 10 | Adaptive exploration works. | PASS | Feedback test plus two live seeds |
| 11 | Every generated scenario passes existing validation. | PASS | Generated checkout specs pass the existing strict request parser and engine validation before injection |
| 12 | Experiments execute through the existing runner. | PASS | Shared checkout slot and runner artifacts |
| 13 | Baseline failures are distinguished from injected failures. | PASS | Failed control stopped with no discovery |
| 14 | Application failures are detected using configured predicates. | PASS | Payment fixture triggered invariant checks |
| 15 | Infrastructure failures are classified separately. | PASS | Simulated infrastructure and cleanup failure |
| 16 | Failure fingerprints are generated. | PASS | Stable symptom hash in linked export |
| 17 | Duplicate failure occurrences are grouped appropriately. | PASS | Six observations retained under one group |
| 18 | Reproduction verification works. | PASS | Two of two matching control repeats for original failure |
| 19 | Intermittent failures are represented honestly. | PASS | Mixed results classified in unit tests |
| 20 | Automatic minimization integrates with discovered failures where supported. | PASS | Subset reuse and repeated 300 ms reduction |
| 21 | Discovery results are persisted. | PASS | Export read back through API, browser and CLI |
| 22 | Experiment budgets are enforced. | PASS | Seven-trial caps and shared request reservation tests |
| 23 | Pause, resume and cancellation work. | PASS | Live pause, resume and cancellation |
| 24 | Coverage metrics are available. | PASS | Distinct candidates, parameters and measured pairs |
| 25 | Discovery reports are generated. | PASS | JSON file and browser export |
| 26 | Dashboard integration works. | PASS | Live session completed on 5173 |
| 27 | CLI integration works. | PASS | Live read commands, mocked CLI management and real API management |
| 28 | Discovered failures can be promoted into regression scenarios. | PASS | Promoted fixture replayed in fresh namespace |
| 29 | Fault cleanup is verified. | PASS | Verified after trials and on cancellation |
| 30 | Automated tests pass. | PASS | Targeted tests and clean release run |
| 31 | Existing NetReplay functionality remains operational. | PASS | Distributed verifier, original tests and smoke checks |
| 32 | Benchmark results contain actual measured values. | PASS | Ten recorded benchmark sessions |
