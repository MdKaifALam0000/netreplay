# Step 18 implementation report

## Starting point

The checkout changes build on the working tree with Step 17 packaging already present. Root npm scripts coordinate independently locked Fastify and React apps, a TypeScript CLI, a Node HTTP target and a JavaScript Toxiproxy adapter. The existing Prisma schema stores profiles, runs, requests, events, minimizations and benchmark data. The standard runner targets an approved relative HTTP path through one configured engine. The adapter understands multiple named proxies, but the engine previously provisioned the same test-target mapping for each experiment. Multiple profile faults can affect that one connection. Profiles and the scenario catalog do not model arbitrary service graphs.

The existing comparison, diagnosis, benchmark, report and minimization paths operate on HTTP probe results. They cannot infer payment completion from a missing response. Extending the ordinary URL allowlist would not supply that evidence. The checkout extension therefore shares the engine contract, runner lock, minimizer and benchmark percentile calculation while keeping distinct application snapshots and reports. Existing run IDs and database schemas remain intact.

## Implementation inventory

The [lab guide](distributed-testing/README.md) is part of this report. It lists all five service responsibilities, the four proxy mappings, ten scenario IDs, predicates, limits, state machine, compensation policy and exact PowerShell commands. The [research evaluation](research/distributed-system-evaluation.md) records the benchmark setup and results. The [case studies](case-studies/checkout.md) connect these measurements to hypothetical uses.

### Created files

| Path | Purpose |
| --- | --- |
| compose.checkout.yml | Private optional project with fixed loopback ports, separate images, volumes, health checks and networks |
| services/demo-microservices/.dockerignore | Build context allowlist |
| services/demo-microservices/Dockerfile | Pinned non-root Node 22 runtime |
| services/demo-microservices/domain.mjs | Legal transitions, service mutations, retry delay and circuit policy |
| services/demo-microservices/server.mjs | Five role-specific HTTP processes, SQLite ledgers, checkout coordinator and tracing |
| services/demo-microservices/domain.test.mjs | Domain and policy tests |
| apps/api/src/routes/checkout.ts | Opt-in REST and OpenAPI plugin, ownership and cancellation |
| apps/api/src/services/checkout/catalog.ts | Fixed link registry, presets, predicates and bounded input schemas |
| apps/api/src/services/checkout/network.ts | Link-specific provisioning, capability checks, health and recovery |
| apps/api/src/services/checkout/runner.ts | Workload dispatch, journal, evidence, paired trials, minimization and restart handling |
| apps/api/src/services/checkout/analysis.ts | Terminal and immediate invariants, metrics and trace-based findings |
| apps/api/test/checkout.test.ts | Input and evidence tests |
| apps/api/test/checkout-rollback.test.ts | Simulated partial installation and rollback |
| apps/web/src/pages/CheckoutPage.tsx | Topology, controls, cancellation, live trials, comparison, timeline and ledger |
| scripts/verify-distributed.mjs | Local integration verification and repeated benchmark driver |
| docs/distributed-testing/README.md | Operations, methods, topology and semantics |
| docs/research/distributed-system-evaluation.md | Measured results and limitations |
| docs/research/checkout-trials.json | Measured trial metrics, modes and local job IDs |
| docs/case-studies/checkout.md | Four hypothetical industry applications |
| docs/STEP-18-REPORT.md | This implementation record |

### Modified files

| Path | Change |
| --- | --- |
| package.json | Demo lifecycle, health, verification and benchmark scripts |
| .github/workflows/release-check.yml | Linux demo verification and volume-preserving teardown |
| apps/api/src/app.ts | Enable routes only in the optional environment |
| apps/api/src/plugins/rate-limit.ts | Treat job creation as expensive |
| apps/api/src/engines/toxiproxy-engine.ts | Allow the link subclass to journal the generated name before dispatch and inspect the adapter |
| apps/api/src/services/experiment-runner.ts | Shared execution slot, cancellation and deadline |
| apps/api/src/services/minimizer.ts | Bounded subset search with a workload-specific evaluator |
| apps/web/src/App.tsx | Checkout route |
| apps/web/src/api/client.ts | Share the dashboard request helper |
| apps/web/src/components/layout/Sidebar.tsx | Distributed checkout navigation |
| packages/cli/src/client.ts | Typed client entry point for checkout requests |
| packages/cli/src/index.ts | List, show, run, compare and minimize commands with human and JSON output |
| README.md | Demo quick start and evidence links |

## Verification notes

The first concurrent retry check found that two simultaneous errors could open the circuit before either client retried. The tested policy now opens at four failures, and skips unnecessary compensation for operations rejected before first dispatch. An earlier cancellation test also found that the global redactor masked the returned token. The final client creates a random cancellation token. It is excluded from the saved specification and all responses. The verifier checks rejected and accepted cancellation attempts and scans the saved report for that token.

A browser comparison of receipt interruption moved from running to completed without reloading. Basic returned HTTP 502 in 89 ms and resilient returned HTTP 201 in 190 ms. Both trial panels reported cleanup verified. This observation preceded the breaker and cancellation changes. The final automated verification repeated the notification comparison against the revised service policy.

On the final browser build, an eight-order compound job was cancelled from the originating tab. The page showed cancelled after 4,961 ms and displayed all three removal events without a refresh. A new receipt comparison then returned HTTP 502 in 138 ms and HTTP 201 in 245 ms, with verified cleanup in both panels. A separate graceful Compose restart of the demo API during job `1797141403603-fd49b67d-14be-488f-83f4-ce4a07b65a36` recorded cancellation, three removals and cleanup true. The earlier minimization report remained readable after restart.

| Executed command or check | Observation |
| --- | --- |
| `npm run demo:up`, `npm run demo:health` | Five services healthy and four clean links with Toxiproxy 2.12.0. Docker published 127.0.0.1 ports 13100 and 15173 only. One early health check during container recreation failed, then passed after startup. |
| `npm --prefix apps/api test -- checkout` | Four tests across two files passed, including partial rollback. |
| `npm run verify:distributed` | Five service unit tests, the live scenario and cancellation verifier, and 39 adapter tests passed. The final baseline succeeded after cancellation. |
| `npm run cli -- checkout list`, `run baseline`, `run response-loss --json`, `show <id>`, `compare notification`, `minimize compound --json` under the checkout command | All succeeded against port 13100. CLI minimization independently returned the 500 ms payment link. |
| `npm run benchmark:distributed` | 42 trials, seven presets, three passes in each mode. All trial cleanup flags were true. Output copied from release/checkout-1797141328616.json. |
| `npm run release:pack` and offline npm prefix installation | 40 package entries verified. The installed CLI listed ten presets and four connections outside the repository. |
| GET /docs/json via dashboard | Listed checkout collection, job detail and cancellation paths. |
| `npm run release:check` in a fresh source copy | Exit 0. Locked installation, migrations, lint, type checks, production builds, Docker, startup, 39 adapter, 30 web, 182 API, 70 CLI and six integration results including the parent suite passed. Median smoke delta +500.05 ms. All 14 end-to-end stages, recovery, SQLite persistence and package validation passed. |
| `git diff --check` | Passed. |

## Scope and caveats

- Windows 11 x64, local Docker Desktop Linux containers and Node 24 on the host were exercised. Native Linux and macOS hosts, hosted Actions, hard power loss, disk exhaustion and multi-replica operation were NOT TESTED. The separate demo requires a Compose version that understands the override tags.
- The validation is local and synthetic. No external targets, cloud services, real transactions, emails, published images, public releases, Git commits or pushes were involved. The ordinary stack was left in place. Demo volumes and prior records were retained.
- This is an opt-in checkout catalog and report API. Existing HTTP profile files, generic comparison screens and the ordinary benchmark database do not import checkout jobs. The UI supports preset compounds and a single replacement fault. Custom combinations use REST. The cancellation token exists only for the initiating session. CLI runs wait for completion and do not offer interactive cancellation.
- A failed compensation acknowledgement can leave a transaction pending even after a successful refund. The lab observes these outcomes without silently resolving them. It has no background reconciler, durable message queue or real payment provider. A gateway failure and service rejection can share the same status. Consult trace and ledger evidence.
- The distributed interface offers latency, timeout and TCP reset only. The workload is intentionally small. The minimizer removes links within a finite budget and does not search for a global minimum or adjust delay values. Validation of a graceful restart does not establish forced-crash recovery under every failure mode.
- No new dependency audit or container CVE scan was performed. Earlier Step 17 advisories remain relevant. The new local CLI build supersedes the earlier archive hash. See `release/SHA256SUMS.txt` for current digests.

## Acceptance status

| # | Criterion | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Isolated demo starts | PASS | Separate nrcheckout project |
| 2 | Services healthy | PASS | Five role checks and proxy inspection |
| 3 | Dependency mappings | PASS | Four entries in the API, CLI and dashboard |
| 4 | Proxy routing | PASS | First-hop latency, payment delay, inventory and receipt interruptions |
| 5 | Baseline order | PASS | Confirmation, one charge and clean invariants |
| 6 | Payment latency | PASS | Recorded payment span and 500 ms deadline failure |
| 7 | Inventory failure | PASS | Reservation error and no charges |
| 8 | Notification failure | PASS | No delivery and confirmed purchase |
| 9 | Multiple connections | PASS | Three fault applications and three removals |
| 10 | Trace evidence | PASS | Parent identifiers, durations, outcomes and ledger correlation |
| 11 | Invariants | PASS | Clean control, terminal violations and unresolved cases |
| 12 | Payment idempotency | PASS | Repeated charge attempts produced one charge per tested key |
| 13 | Retry measurement | PASS | Attempt, delay, rejection and amplification records |
| 14 | Circuit breaker | PASS | Open rejection followed by successful half-open payment and inventory probes |
| 15 | Mode comparison | PASS | 21 paired experiments with measured differences |
| 16 | Application minimization | PASS | Three links reduced to a single payment delay in repeated tests |
| 17 | Cleanup | PASS | Post-run inspection, cancellation, graceful restart and simulated partial rollback |
| 18 | State isolation | PASS | Distinct namespaces and repeated reuse of the same order key |
| 19 | Dashboard and CLI | PASS | Live comparison, browser cancellation and CLI execution |
| 20 | Automated tests | PASS | Distributed verification and release regression results above |
| 21 | Industry applications | PASS | Four documented hypothetical uses |
| 22 | Existing functionality | PASS | Original adapter, API, CLI, dashboard, integration, smoke and end-to-end validation |
