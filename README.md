# NetReplay

[![NetReplay CI](https://github.com/MdKaifALam0000/netreplay/actions/workflows/ci.yml/badge.svg)](https://github.com/MdKaifALam0000/netreplay/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

NetReplay is a local test bench for reproducing network failures. Add latency, limit bandwidth, stall a connection, or reset it mid-request. Inspect what happened to each request, then replay the same configuration after a code change.

A useful first question is **how much delay turns a slow response into a timeout?** Start with a fixed delay and a generous deadline. Run it again with a shorter deadline. NetReplay keeps both runs, including the exact fault settings, request timings, and cleanup events.

[Quick start](#quick-start) · [First experiment](#first-experiment) · [How it works](#how-it-works) · [CLI and CI](#cli-and-ci) · [Development](#development)

## Installation paths

- [Docker and developer installation](docs/INSTALLATION.md) includes upgrades, backups and restoration.
- [First experiment tutorial](docs/QUICKSTART.md) walks through a clean baseline, 500 ms delay, comparison, replay and report.
- [Install the standalone CLI](docs/CLI.md) from a local npm archive.
- [Configuration](docs/CONFIGURATION.md) and [platform compatibility](docs/COMPATIBILITY.md) describe the defaults and limitations.

## Quick start

You need Docker with the Compose plugin. Docker builds the dashboard, API, and local HTTP target, and starts Toxiproxy alongside them.

```sh
git clone https://github.com/MdKaifALam0000/netreplay.git
cd netreplay
docker compose up -d --build --wait
```

Open the [dashboard](http://localhost:5173). The [readiness endpoint](http://127.0.0.1:3100/api/v1/health) shows the database and engine connections. The [API reference](http://127.0.0.1:3100/docs) lists the available routes and request schemas.

When you're done, run `docker compose down`. The SQLite database lives in a named volume, so your profiles and run history survive a normal shutdown.

## First experiment

Open [New Experiment](http://localhost:5173/experiments/new) and name the run **300 ms fixed delay**. Use these settings to make the result easy to interpret.

| Setting | Value |
| --- | --- |
| Engine and target | Shopify Toxiproxy · `GET /api/demo` |
| Fault and direction | Latency · Downstream |
| Added delay | 300 ms |
| Jitter | 0 ms |
| Request probes | 10 |
| Request timeout | 5,000 ms |

Click **Start Experiment Run**. Watch the request table fill in, then check the **Lifecycle Event Audit Log** for `fault_removed` with `"status":"cleaned"`.

In a local browser run with these settings, all ten requests succeeded. The median was **303.5 ms**, with individual requests between 303 and 312 ms. The extra few milliseconds include time spent in the application and proxy. Your timings will vary.

Now try the same settings with a **200 ms request timeout**. The client should stop waiting before the delayed response arrives. A run can be marked **Completed** even when individual requests time out. The run status tells you whether the experiment finished. The request table tells you what the client experienced.

From the run details page you can:

- **Replay Snapshot** to repeat the saved configuration, even after editing the original profile.
- **Diagnose Run** to see which observations support a possible explanation for the failure.
- **Minimize Failure** to try fewer faults and smaller parameter values while checking whether the failure still occurs.
- Export a **JSON** or **Markdown** report to attach to a bug report.

Use **Run Comparison** to compare a reference run with a candidate. Keep the target, request count, and timeout the same when measuring a code change.

## Distributed checkout lab

What happens if a payment succeeds and its acknowledgement disappears? Run five local services behind four independently controlled TCP links and inspect the order history, charge ledger and retry traces.

```sh
npm run demo:up
npm run demo:health
npm run verify:distributed
```

Open [Distributed checkout](http://localhost:5173/checkout) and try **Missing payment acknowledgement**. Compare **Receipt interruption** in basic and resilient modes. The optional project uses its own volumes and ports. Stop it with `npm run demo:down`.

Read the [lab guide](docs/distributed-testing/README.md) for CLI examples, scenario limits and recovery semantics. See the [evaluation](docs/research/distributed-system-evaluation.md) and [case studies](docs/case-studies/checkout.md) for measured results and limitations.

## From an incident to a regression test

A checkout returned an error. Did the payment go through anyway? The [incident replay lab](docs/incident-replay/README.md) records the order, the dependency calls and the ledger checks together. You can also import a sanitized log or trace. Review the suggested faults before running them against the local checkout.

With the dashboard running, use `npm run demo:up`, then open [Incident Replay](http://localhost:5173/incidents). Run `npm run verify:incident-replay` for the complete demonstration. The [evaluation](docs/research/incident-replay-evaluation.md) shows where the replay matched and where the evidence left room for other explanations.

## Automated failure discovery

Open [Failure Discovery](http://localhost:5173/discovery) with the checkout lab running. Estimate a bounded space, create a session and start it. The runner checks clean controls before testing generated faults. Inspect repeated outcomes, reduce a confirmed scenario and explicitly promote it into the checkout regression library.

The [discovery guide](docs/discovery/README.md) covers budgets, five exploration strategies, CLI commands and reproduction limits. The [evaluation](docs/research/failure-discovery-evaluation.md) records the measured trials.

## How it works

```mermaid
flowchart LR
    UI[React dashboard] --> API[Fastify API]
    CLI[CLI or CI job] --> API
    API --> DB[(SQLite)]
    API -->|Configure faults| Proxy[Toxiproxy]
    API -->|Send probes| Proxy
    Proxy --> Target[Local HTTP target]
    API -. Direct baseline .-> Target
```

Toxiproxy is the default engine for latency, timeouts, bandwidth limits and TCP resets. The optional Linux tc-netem adapter is disabled by default. It needs an isolated namespace, a disposable interface and Linux network administration privileges. An unavailable engine is never silently replaced.

The [experiment runner](apps/api/src/services/experiment-runner.ts) saves a configuration snapshot, applies the faults, and records each request separately. It attempts cleanup on success, failure, and cancellation. The dashboard fetches the final measurements and events again when the run ends, even if the last live poll returned only some of the requests.

**What gets replayed?** NetReplay repeats the saved settings and sends fresh HTTP requests. It does not record packets or restore application state. Jitter, scheduling, and the target's own response time can change the result.

**How much delay did the fault add?** The [benchmark runner](apps/api/src/services/benchmark-runner.ts) measures the target directly, through a clean proxy, and through the faulted proxy. Comparing the last two separates the injected delay from the cost of proxying. In the [sample benchmark report](benchmark_report.md), a 150 ms fault added 150.44 ms. The [raw measurements](benchmark_results.json) are included for inspection.

**Why one experiment at a time?** Every run shares the same proxy. Overlapping experiments would change each other's measurements. The API rejects conflicting work with HTTP 409. Use one API process per dedicated proxy and run test suites sequentially.

## CLI and CI

With the Docker stack running, install Node.js 22 and run these commands from the repository root. The CLI uses the TypeScript compiler installed in the API workspace.

```sh
npm ci --prefix apps/api
npm run build:cli
npm run cli -- doctor
npm run cli -- scenarios list
npm run cli -- scenarios run added_latency
```

To install outside the source checkout, run `npm run release:pack` and `npm install --global ./release/netreplay-1.0.0-cli.tgz`. Check `netreplay --version` and `netreplay doctor`. The archive contains compiled code and needs no workspace symlinks.

The built-in `added_latency` scenario adds 150 ms. Open [Experiment Runs](http://localhost:5173/runs) to inspect it, or use the returned run ID with the CLI.

```sh
npm run cli -- runs get RUN_ID
npm run cli -- runs diagnose RUN_ID
npm run cli -- runs report RUN_ID --format markdown -o report.md
```

Replace `RUN_ID` with the actual ID before running the commands.

The checked-in [CI suite](netreplay-ci.json) exercises a clean baseline, added latency, and a connection reset. Review its thresholds before using them as a release gate.

```sh
npm run cli -- ci validate --config netreplay-ci.json
npm run cli -- ci run --config netreplay-ci.json
```

See the [GitHub Actions example](examples/ci/github-actions-consumer.yml) and a [sample CI report](reports/netreplay-ci-report.md).

## Development

Use Node.js 22, npm and Docker Compose v2. Stop the full stack with `docker compose down` when idle so the development servers can use the same ports.

```sh
npm ci
npm run setup
npm run build
```

Setup installs both locked app dependency trees, copies missing app environment examples, applies committed SQLite migrations and starts the test target and Toxiproxy. Run `npm run dev:api` and `npm run dev:web` in separate terminals. Use `npm start` for the compiled backend. See [installation](docs/INSTALLATION.md) for production settings.

### Release validation

Run `npm run release:check` for an isolated database and Docker validation, or `npm run release:check -- --portable` for the subset without Docker. See the [release procedure](docs/RELEASE.md), [changelog](CHANGELOG.md) and [troubleshooting guide](docs/TROUBLESHOOTING.md). No command publishes a package or container image.

### Tests

Run these from the repository root with an idle test stack. The full CLI suite needs a running API and creates test records. Use a dedicated stack or run `npm run release:check` for isolation. The end-to-end script loads the compiled API, so rebuild it after changing backend code.

| Command | What it checks |
| --- | --- |
| `npm test` | Proxy adapter, API, dashboard, and CLI suites |
| `npm run test:integration` | Live proxy provisioning, fault injection, and cleanup |
| `npm run test:smoke` | Whether a 500 ms fault increases median latency by at least 300 ms |
| `npm run test:e2e` | Profile creation, execution, replay, cancellation, reporting, minimization, and cleanup |

The [CI workflow](.github/workflows/ci.yml) also runs type checks and builds the application images.

### Where to start reading

| Area | Entry point |
| --- | --- |
| Run execution and cleanup | [Experiment runner](apps/api/src/services/experiment-runner.ts) · [Recovery service](apps/api/src/services/recovery-service.ts) |
| Fault injection | [Engine interface](apps/api/src/engines/types.ts) · [Toxiproxy adapter](packages/toxiproxy/src/adapter.js) |
| Failure analysis | [Minimizer](apps/api/src/services/minimizer.ts) · [Diagnosis rules](apps/api/src/services/diagnosis/rules.ts) |
| Dashboard | [Run details](apps/web/src/pages/RunDetailsPage.tsx) · [Data fetching](apps/web/src/api/hooks.ts) |
| Automation | [CLI](packages/cli/src/index.ts) · [CI runner](packages/cli/src/ci/runner.ts) |
| Local endpoints | [HTTP test target](services/test-target/server.js) |

## Troubleshooting and safety

- **Dashboard cannot reach the API.** Run `docker compose ps` and `docker compose logs --tail=100 api`. Check that ports 5173 and 3100 are available.
- **A run was interrupted.** Inspect [recovery status](http://127.0.0.1:3100/api/v1/system/recovery). If cleanup failed, restore connectivity and use `POST /api/v1/system/recovery` from the API docs while idle. New jobs remain blocked until recovery succeeds.
- **The API is offline and a delay persists.** Stop all workers before running `npm run clean:faults`. It removes reserved NetReplay fault names and leaves other faults alone. Older, unmarked faults need manual inspection.

Keep the default loopback bindings. The proxy control port is accessible to local processes and trusted containers on the Compose network. Use synthetic data because the database retains the original replay configuration. Read the [security policy](SECURITY.md), [threat model](docs/security/THREAT_MODEL.md), and [verification notes](docs/security/SECURITY_REVIEW.md) before changing the deployment.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development workflow. For a reproducible bug report, include the fault settings, expected outcome, observed request timings, and a sanitized report.

Licensed under the [MIT License](LICENSE).
