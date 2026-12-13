# NetReplay — Network Failure Reproduction Platform

NetReplay is an open-source network failure reproduction engine designed to help engineers simulate, capture, reliably replay, and automatically minimize complex distributed system network faults (latency, packet drops, bandwidth throttles, TCP connection resets, and timeouts).

This repository includes **Step 8: Benchmarking, Evaluation, and Research-Grade Results**, providing a reproducible evaluation framework to measure fault-injection timing correctness, experiment reliability, delta-debugging minimization quality, and baseline proxy overhead with guaranteed cleanup and mathematical rigor.

---

## Table of Contents

1. [Architecture & Topology](#architecture--topology)
2. [What Step 7 Adds (Release Readiness & E2E Validation)](#what-step-7-adds-release-readiness--e2e-validation)
3. [Step 8: Benchmarking, Evaluation & Research-Grade Results](#step-8-benchmarking-evaluation--research-grade-results)
4. [Step 9: Pluggable Fault-Engine Architecture](#step-9-pluggable-fault-engine-architecture)
5. [Step 10: Failure Diagnosis and Root-Cause Analysis](#step-10-failure-diagnosis-and-root-cause-analysis)
6. [Step 11: Production-Quality CLI (`netreplay`)](#step-11-production-quality-cli-netreplay)
7. [Step 12: Reusable Network Failure Scenario Library](#step-12-reusable-network-failure-scenario-library)
8. [Step 13: Experiment Comparison & Regression Detection](#step-13-experiment-comparison--regression-detection)
9. [Step 14: CI/CD Integration & Automated Failure Testing](#step-14-cicd-integration--automated-failure-testing)
10. [The Complete User Journey](#the-complete-user-journey)
11. [First Experiment Tutorial (Step-by-Step)](#first-experiment-tutorial-step-by-step)
12. [Deterministic Local Test Target](#deterministic-local-test-target)
13. [Security Architecture & Defensive Boundaries](#security-architecture--defensive-boundaries)
14. [Reliable Fault Cleanup & Recovery](#reliable-fault-cleanup--recovery)
15. [Docker Compose & Container Deployment](#docker-compose--container-deployment)
16. [GitHub Actions CI/CD Pipeline](#github-actions-cicd-pipeline)
17. [Dashboard Pages & Features](#dashboard-pages--features)
18. [REST API Contract (`/api/v1`)](#rest-api-contract-apiv1)
19. [Environment Configuration & Secrets Management](#environment-configuration--secrets-management)
20. [Quickstart & PowerShell Commands](#quickstart--powershell-commands)
21. [Running Automated Verification & Tests](#running-automated-verification--tests)
22. [Dependency & Code Quality Audit](#dependency--code-quality-audit)
23. [Contributing & Release Hygiene](#contributing--release-hygiene)
24. [Troubleshooting & Emergency Recovery Guide](#troubleshooting--emergency-recovery-guide)
25. [License](#license)

---

## Architecture & Topology

```
+--------------------------------------------------------------------------------------------------+
|                                           HOST MACHINE                                           |
|                                                                                                  |
|  +-------------------------------------------------------------+                                 |
|  |             React Web Dashboard (`apps/web`) — Port :5173   |                                 |
|  |                                                             |                                 |
|  |  * Views: Overview, Profiles, Experiment Builder,           |                                 |
|  |           Runs, Run Details, Run Comparison, Minimization   |                                 |
|  |  * Recharts: Latency timeline & bucket distribution         |                                 |
|  |  * TanStack Query: Bounded polling for active runs          |                                 |
|  +------------------------------+------------------------------+                                 |
|                                 |                                                                |
|                                 | HTTP / JSON (CORS restricted to localhost:5173)                |
|                                 v                                                                |
|  +------------------------------------------------------------------------------+                |
|  |                 Fastify REST API (`apps/api`) — Port :3100                   |                |
|  |                                                                              |                |
|  |  * Security: 1MB Body Limit, Security Headers, Redacted Auth Logging         |                |
|  |  * Routes: Health, Engines, Profiles, Runs, Replay, Reports, Minimization   |                |
|  |  * Schemas: Strict Zod validation with fastify-type-provider-zod            |                |
|  |  * OpenAPI: Swagger UI live at http://127.0.0.1:3100/docs                    |                |
|  |  * Storage: SQLite via Prisma ORM (`apps/api/prisma/dev.db` / Docker Vol)   |                |
|  |  * Concurrency: Strict 1-active-experiment mutex per proxy                   |                |
|  +-----------------------+-----------------------------+------------------------+                |
|                          |                             |                                         |
|                          | Imports                     | Direct HTTP Calls                       |
|                          v                             |                                         |
|  +--------------------------------------------------+  |                                         |
|  |     packages/toxiproxy (ToxiproxyAdapter)        |  |                                         |
|  |  * Low-level client with NetReplay User-Agent    |  |                                         |
|  |  * withFault scoped cleanup in finally block     |  |                                         |
|  +-----------------------+--------------------------+  |                                         |
+--------------------------|-----------------------------|-----------------------------------------+
                           |                             |
         HTTP Control API  |             Proxied Traffic | Direct Baseline
         (:8474)           |             (:8666)         | (:3000)
                           |                             |
+--------------------------v-----------------------------v-----------------------------------------+
| DOCKER BRIDGE NETWORK (`netreplay-network`)                                                      |
|                                                                                                  |
|  +-----------------------------+               +--------------------------------+                |
|  |     netreplay-toxiproxy     |               |     netreplay-test-target      |                |
|  |                             |   TCP Fwd     |                                |                |
|  |  * Control API: :8474       |-------------->|  * Port: :3000                 |                |
|  |    (Bound strictly to       |               |  * Healthcheck: /health        |                |
|  |     127.0.0.1 loopback)     |               |  * Endpoints: /api/demo, /ok,  |                |
|  |  * Traffic Listener: :8666  |               |               /slow, /status,  |                |
|  |  * Toxics: latency, timeout,|               |               /large           |                |
|  |            bandwidth, reset |               |  * Runs as unprivileged node   |                |
|  +-----------------------------+               +--------------------------------+                |
+--------------------------------------------------------------------------------------------------+
```

---

## What Step 7 Adds (Release Readiness & E2E Validation)

Step 7 prepares NetReplay for open-source adoption, community contributions, and clean-checkout verification:

1. **Preflight Environment Diagnostic (`npm run check:setup`)**:
   - Automated script (`scripts/check-setup.mjs`) verifying Node runtime ($\ge 20$), `.env` presence, database accessibility, Docker service responsiveness (`:3000`, `:8474`), and port availability with actionable diagnostics.
2. **Complete 14-Stage End-to-End Journey (`npm run test:e2e`)**:
   - Automated scenario (`scripts/verify-api-e2e.mjs`) covering test target health, direct baseline, clean proxy baseline, low-level toxic injection, guaranteed cleanup, API health/Swagger, profile CRUD, experiment run execution with monotonic measurement polling, snapshot replay, concurrency mutex (409 Conflict), cancellation cleanup, report generation, failure minimization, and safe profile deletion.
3. **Deterministic Local Test Target Enhancements**:
   - Enhanced `services/test-target/server.js` exposing predictable, bounded probe endpoints: `GET /health`, `GET /ok` (and `/api/demo`), `GET /slow?ms=...`, `GET /status/:code`, and `GET /large?sizeKb=...`.
4. **First-Run Dashboard UX**:
   - Prominent failure & cleanup status alert banner on `RunDetailsPage` highlighting `CLEANUP_FAILED` with recovery instructions.
   - Enhanced topology and emergency recovery reference on `OverviewPage`.
5. **Open-Source Repository Hygiene**:
   - Formal [LICENSE](LICENSE) (MIT License).
   - Contributor documentation in [CONTRIBUTING.md](CONTRIBUTING.md).
   - GitHub Issue & Pull Request templates (`.github/pull_request_template.md`, `.github/ISSUE_TEMPLATE/`).
   - Cross-editor consistency via [.editorconfig](.editorconfig).


---

## Step 8: Benchmarking, Evaluation & Research-Grade Results

Step 8 adds a reproducible, peer-reviewable benchmarking and evaluation framework to NetReplay. It systematically measures four core engine guarantees using real executions against the isolated test target:

### 1. The Four Evaluation Pillars
1. **Fault-Injection Correctness**: Verifies whether observed timing and transfer degradations match mathematical expectations within explicit tolerances:
   - Fixed Added Latency: verifies observed median increase $\Delta_{\text{fault}} \approx 150\text{ms} \pm 40\text{ms}$.
   - Bandwidth Restriction: verifies throughput degradation on bounded payloads (e.g. 64KB over 256kbps).
2. **Experiment Reliability & Reproducibility**: Measures how consistently an intentional fault triggers expected failure predicates across repeated trials:
   - Application Deadline Exceeded (+350ms latency with 200ms client deadline): $\ge 90\%$ reproduction rate.
   - TCP Connection Reset (`reset_peer` RST packet): $\ge 80\%$ reproduction rate.
   - Disambiguates target application errors, expected failure predicates, and infrastructure failures.
3. **Minimization Quality**: Evaluates the delta-debugging algorithm on failure configurations with redundant fault components:
   - Measures component count reduction (e.g., 3 components reduced to 1 minimal component, a 66.7% reduction).
   - Reports search attempts, wall-clock duration, budget exhaustion, and verifies reproduction.
   - **Empirical Local Minimum**: NetReplay rigorously labels results as *empirical 1-minimal configurations* (no single component can be removed without losing failure reproduction) rather than claiming untestable global minimality.
4. **Execution Overhead**: Separates baseline proxy pass-through overhead from intentional faults:
   - Compares Direct requests (`http://127.0.0.1:3000`) with Clean Proxy requests (`http://127.0.0.1:8666`).
   - Observed clean proxy overhead on local loopback is consistently $< 1.5\text{ms}$.

### 2. Built-in Deterministic Benchmark Scenarios
| Scenario ID | Name | Category | Warm-up | Measured | Key Target & Fault Assertion |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `clean_proxy_baseline` | Clean Proxy Overhead Baseline | Overhead | 3 | 15 | Direct vs Clean Proxy latency ($\le \pm 50\text{ms}$ ceiling) |
| `fixed_latency` | Fixed Added Latency Correctness | Correctness | 2 | 10 | Target $+150\text{ms}$ downstream latency ($\pm 40\text{ms}$ tolerance) |
| `deadline_exceeded` | Application Deadline Exceeded | Reproducibility | 2 | 10 | $+350\text{ms}$ delay vs $200\text{ms}$ deadline ($\ge 90\%$ repro rate) |
| `connection_reset` | TCP Connection Reset | Reproducibility | 1 | 8 | Downstream TCP RST packet classification ($\ge 80\%$ repro rate) |
| `bandwidth_throttle` | Bandwidth Restriction Degradation | Correctness | 1 | 5 | 256 kbps throttle on 64KB bounded payload transfer |
| `minimization_quality` | Minimization Quality & Reduction | Minimization | 2 | 6 | 3 components $\to$ 1 minimal component ($\ge 50\%$ reduction) |

### 3. Statistical Rigor & Metric Definitions
- **Warm-up Exclusion**: All initial warm-up trials (socket establishment, TCP handshake, initial JIT) are flagged with `isWarmup: true` and excluded from all statistical aggregations.
- **Percentile Calculation**: P50 (median), P90, and P95 use linear interpolation on sorted measured samples:
  $$R = 1 + P \times (N - 1)$$
- **Overhead Disambiguation**:
  $$\text{Proxy Overhead} = \text{Median}_{\text{clean}} - \text{Median}_{\text{direct}}$$
  $$\text{Fault Latency Delta} = \text{Median}_{\text{faulted}} - \text{Median}_{\text{clean}}$$
- **Guaranteed Cleanup**: Toxic faults are cleaned via Toxiproxy API inside a guaranteed `finally` block with post-run verification. Any cleanup failure flags `CLEANUP_FAILED` and halts further benchmark runs.

### 4. Running the Benchmark Suite
```powershell
# Run the entire benchmark suite (all 6 scenarios)
npm run benchmark

# Run a specific deterministic scenario
node scripts/run-benchmarks.mjs --scenario=fixed_latency

# Run with custom sample sizes and output directory
node scripts/run-benchmarks.mjs --warmup=2 --trials=10 --output=reports
```
*Artifacts exported automatically*:
- Markdown Report: [`benchmark_report.md`](benchmark_report.md)
- JSON Report: [`benchmark_results.json`](benchmark_results.json)

---

## Step 9: Pluggable Fault-Engine Architecture

Step 9 refactors the fault-injection subsystem into a clean, extensible, backend-agnostic architecture. While Shopify Toxiproxy remains the battle-tested production default for L4/L7 TCP application proxying, the core platform now supports multiple network fault backends (including Linux kernel `tc netem` and in-memory mock engines) without rewriting the experiment runner, API routes, failure minimizer, benchmark system, or dashboard.

```
                    +-------------------------------------------------------------+
                    |                 Fastify REST API & Runner                   |
                    |   (ExperimentRunner, MinimizerEngine, BenchmarkRunner)      |
                    +------------------------------+------------------------------+
                                                   |
                                                   | Resolves via Engine ID
                                                   v
                    +-------------------------------------------------------------+
                    |               Engine Registry (engineRegistry)              |
                    |     * Validates IDs (^[a-z0-9_-]+$)                         |
                    |     * Prevents arbitrary code loading / injection           |
                    |     * Coordinates lifecycle cleanup & shutdown              |
                    +------+-----------------------+-----------------------+------+
                           |                       |                       |
            +--------------+                       |                       +--------------+
            |                                      |                                      |
            v                                      v                                      v
+-----------------------+      +-----------------------+      +-----------------------+
|   ToxiproxyEngine     |      |    TcNetemEngine      |      |    MockFaultEngine    |
|   (id: "toxiproxy")   |      |   (id: "tc_netem")    |      |     (id: "mock")      |
|                       |      |                       |      |                       |
| * L4/L7 stream proxy  |      | * Linux kernel netem  |      | * Deterministic mock  |
| * Latency & jitter    |      | * Packet loss & drops |      | * In-memory state map |
| * Timeout & bandwidth |      | * Namespace-isolated  |      | * Call history log    |
| * TCP connection RST  |      | * Strict safety gates |      | * Simulated failures  |
| * Production default  |      | * Non-Linux fallback  |      | * CI & Unit Testing   |
+-----------------------+      +-----------------------+      +-----------------------+
```

### 1. The Common `FaultEngine` Interface

All engines implement the strongly typed `FaultEngine` contract defined in [`apps/api/src/engines/types.ts`](apps/api/src/engines/types.ts):

```typescript
export interface FaultEngine {
  readonly id: string;
  getMetadata(): EngineMetadata;
  checkHealth(): Promise<EngineHealthResult>;
  listCapabilities(): EngineCapabilities;
  validateFault(fault: NormalizedFault): FaultValidationResult;
  captureState(target: string): Promise<EngineStateSnapshot>;
  applyFault(fault: NormalizedFault, target: string): Promise<ApplyFaultResult>;
  removeFault(handle: string, target: string): Promise<void>;
  restoreState(snapshot: EngineStateSnapshot): Promise<void>;
  clearAllFaults(target?: string): Promise<void>;
  close?(): Promise<void>;
}
```

#### Standardized Error Hierarchy:
- `EngineError`: Base error class with `code` and `engineId`.
- `EngineNotFoundError`: Thrown when an engine identifier is not registered.
- `EngineHealthError`: Thrown when an engine fails its health probe before execution.
- `UnsupportedFaultError`: Thrown before execution if an engine cannot support a requested fault type.
- `FaultValidationError`: Thrown when fault parameters exceed engine limits or contain invalid values.
- `StateCaptureError` / `StateRestoreError`: Thrown if initial state preservation or rollback fails.
- `EngineCleanupError`: Structured error when fault cleanup cannot be guaranteed.

### 2. Normalized Fault Model & Units

NetReplay unifies network failure configurations into a normalized fault schema with strictly documented units and unambiguous semantics:

| Fault Type | Normalized Parameters | Units & Constraints | Toxiproxy Translation | `tc netem` Translation |
| :--- | :--- | :--- | :--- | :--- |
| `latency` | `latencyMs`, `jitterMs` | Integer milliseconds ($\ge 0$) | `latency` toxic (`latency`, `jitter`) | `netem delay <ms>ms <jitter>ms` |
| `timeout` | `timeoutMs` | Integer milliseconds ($\ge 0$) | `timeout` toxic (`timeout`) | Unsupported (L4 TCP connection level) |
| `bandwidth` | `rateBytesPerSec` | Integer bytes/sec ($\ge 128$) | `bandwidth` toxic (`rate` in KB/s) | Unsupported (handled via `tc tbf`) |
| `reset` | `immediate`, `closeTimeoutMs` | Boolean / Integer ms | `reset_peer` toxic | Unsupported (handled via `iptables -j REJECT`) |
| `packet_loss` | `lossPercentage` | Float percentage ($0.0 - 100.0\%$) | Unsupported (TCP proxy guarantees delivery) | `netem loss <lossPercentage>%` |

- **Directionality**: Defaults to `downstream` (fault applied to responses returning from target to client); optionally supports `upstream` (fault applied to requests from client to target).
- **Target / Scope**: Specifies the logical proxy name (e.g. `netreplay-demo`) or network interface name (e.g. `veth-test`).

### 3. The Engine Registry (`engineRegistry`)

Engines are resolved through a centralized registry singleton (`apps/api/src/engines/registry.ts`):
- **Identifier Validation**: Engine IDs must match strict regex `^[a-z0-9_-]+$`.
- **Injection Defense**: Dynamic imports of arbitrary user-supplied file paths are strictly forbidden. Only statically registered, validated implementations are permitted.
- **Duplicate Prevention**: Re-registering an engine identifier throws an error unless explicit override options are set.
- **Global Lifecycle Coordination**: `engineRegistry.clearAllFaults()` and `engineRegistry.closeAll()` guarantee that all registered backends release resources upon server shutdown or emergency reset.

### 4. Registered Engine Implementations

#### A. Shopify Toxiproxy Engine (`toxiproxy`) — Production Default
- **Role**: Standard network proxying for distributed microservices and containerized applications.
- **Health Verification**: Queries Toxiproxy control-plane `GET /version` via private loopback interface (`http://127.0.0.1:8474`).
- **Capabilities**: Supports `latency`, `timeout`, `bandwidth`, and `reset`. Explicitly reports `packet_loss` as unsupported.
- **Ownership & Rollback**: Uses toxic name prefixing (`netreplay_`) to prevent deleting unrelated toxics on shared proxies. Implements snapshot capture and rollback.

#### B. Linux `tc netem` Engine (`tc_netem`) — Kernel Network Emulation
- **Role**: Hardware-level packet emulation (packet loss, kernel delay, jitter) inside dedicated network namespaces.
- **Defensive Security & Safety Boundaries**:
  - **Opt-in Only**: Requires environment variable `NETREPLAY_ENABLE_TC_NETEM=true`.
  - **Platform Requirement**: Requires a Linux kernel (`os.platform() === 'linux'`) with `CAP_NET_ADMIN` in an isolated network namespace or container.
  - **Graceful Non-Linux Fallback**: On Windows development hosts (`win32`), macOS, or unprivileged containers, the engine safely initializes but marks `healthy: false` with the explicit diagnostic:
    > *"Linux tc-netem requires a Linux kernel with CAP_NET_ADMIN in an isolated network namespace. Host OS is 'win32'."*
  - **Host Interface Protection**: Strictly prohibits operating on host-wide or physical interfaces (`eth0`, `lo`, `wlan0`, `en0`, `docker0`, etc.) to prevent host networking disruption.
  - **Disposable Interface Allowlist**: Restricted exclusively to explicitly configured virtual interfaces (defaults to `veth-test`, `eth-test`).
  - **Safe Process Execution**: Executes `/sbin/tc` directly with fixed string arrays via `child_process.execFile`. **Never invokes `sh -c` or shell string interpolation**, eliminating command injection vulnerabilities.

#### C. Mock Fault Engine (`mock`) — Deterministic Testing Engine
- **Role**: Deterministic in-memory unit testing for API endpoints, experiment runner lifecycle verification, and CI pipelines without Docker dependencies.
- **Inspection & Fault Triggers**: Exposes `callHistory` to verify the exact order of `captureState` $\to$ `applyFault` $\to$ `restoreState`, and supports simulated failures (`failOnApply`, `failOnRestore`, `failOnClear`) to test runner cleanup resilience.

### 5. Cross-Subsystem Integration

1. **Experiment Runner (`ExperimentRunner`)**:
   - Resolves the engine dynamically via `engineRegistry.get(config.engine || 'toxiproxy')`.
   - Probes engine health and validates the fault configuration *before* launching the experiment.
   - Captures pre-run state snapshot, applies the fault, monitors probe executions, and guarantees state restoration inside a `finally` block.
   - Accurately flags `errorCode = 'CLEANUP_FAILED'` if post-run restoration fails.
2. **Failure Minimizer (`MinimizerEngine`)**:
   - Executes delta-debugging through the common `FaultEngine` interface, dynamically verifying capability support for candidate subsets.
3. **Benchmark Runner (`BenchmarkRunner`)**:
   - Scenarios declare `requiredCapabilities` (e.g. `supportsLatency`, `supportsTimeout`).
   - The runner verifies capability compatibility against the active engine before running warm-up trials.
4. **Experiment Replay (`RunService`)**:
   - Experiment configuration snapshots persist the active `engine` identifier and engine `version`.
   - On replay, NetReplay verifies that the requested engine is still registered, healthy, and capable of reproducing the historical fault.
5. **Dashboard & Web UI**:
   - Overview page features a real-time **Pluggable Fault Engines** status card.
   - Experiment Builder features an **Engine Backend** selector that adapts available fault types, inputs, and limits to the selected engine's reported capabilities.

### 6. Developer Guide: How to Safely Add a New Fault Engine

To implement and register a new fault engine (e.g. an eBPF-based packet drop engine or an Envoy proxy adapter):

1. **Implement `FaultEngine`**:
   Create a new class in `apps/api/src/engines/my-engine.ts` implementing `FaultEngine`:
   ```typescript
   import { FaultEngine, EngineMetadata, EngineHealthResult, EngineCapabilities, NormalizedFault, FaultValidationResult } from './types.js';

   export class MyFaultEngine implements FaultEngine {
     readonly id = 'my_engine';

     getMetadata(): EngineMetadata {
       return { id: this.id, name: 'My Custom Engine', version: '1.0.0', description: 'Custom backend' };
     }

     async checkHealth(): Promise<EngineHealthResult> {
       return { healthy: true, message: 'Custom engine ready' };
     }

     listCapabilities(): EngineCapabilities {
       return {
         supportsLatency: true,
         supportsJitter: false,
         supportsPacketLoss: true,
         supportsBandwidth: false,
         supportsTimeout: false,
         supportsReset: false,
         supportedDirections: ['downstream'],
         limits: { maxLatencyMs: 30000, maxPacketLossPercentage: 100 },
       };
     }

     validateFault(fault: NormalizedFault): FaultValidationResult {
       // Validate against capabilities and numerical boundaries
       return { valid: true };
     }

     async captureState(target: string) { return { engineId: this.id, target, capturedAt: new Date().toISOString(), data: {} }; }
     async applyFault(fault: NormalizedFault, target: string) { return { handle: 'handle-1', faultType: fault.type, appliedAt: new Date().toISOString() }; }
     async removeFault(handle: string, target: string) { /* Remove fault resources */ }
     async restoreState(snapshot: any) { /* Restore state */ }
     async clearAllFaults(target?: string) { /* Clear all faults */ }
   }
   ```

2. **Register the Engine in `apps/api/src/engines/index.ts`**:
   ```typescript
   engineRegistry.register(new MyFaultEngine());
   ```

3. **Verify with Automated Tests**:
   Create an engine unit test in `apps/api/test/` asserting health probes, capability reporting, validation boundaries, and state restoration.

---

## Step 10: Failure Diagnosis and Root-Cause Analysis

Step 10 introduces an **evidence-based, deterministic diagnosis engine** that analyzes completed and failed experiments to generate actionable, audit-ready explanations of observed network failures.

The diagnosis subsystem helps engineers answer six critical questions:
1. **What failed?** (Specific HTTP status codes, socket resets, timeout conditions, or deadline slips)
2. **When did it fail?** (Correlated against the active fault-injection time window)
3. **Which configured network fault was active?** (Engine backend, fault type, and exact parameters)
4. **What empirical evidence supports the diagnosis?** (Measured latencies, error breakdowns, event timestamps, baseline differentials)
5. **What is the likely cause?** (Ranked hypotheses with explicit qualitative and quantitative confidence)
6. **How can the failure be investigated or reproduced again?** (Concrete debugging commands, log inspection steps, and replay triggers)

```
+--------------------------------------------------------------------------------------------------+
|                            EVIDENCE-BASED DIAGNOSIS SUBSYSTEM                                    |
|                                                                                                  |
|  [ Persisted Experiment Run ]                                                                    |
|    - Engine & Fault Configuration (Type, Parameters, Target)                                     |
|    - Request Measurements (Status, Duration, Error Code/Reason)                                  |
|    - Lifecycle Events (Timestamps: Start, Fault Applied, Fault Removed, Finished)                 |
|    - Baseline & Replay Snapshots                                                                 |
|                                                                                                  |
|                                         |                                                        |
|                                         v                                                        |
|  +--------------------------------------------------------------------------------------------+  |
|  | Deterministic Diagnosis Engine (Rules A - G)                                               |  |
|  |                                                                                            |  |
|  |  * Rule A: Latency & Deadline Correlation   * Rule E: Bandwidth & Throughput Slowdown      |  |
|  |  * Rule B: Connection Reset Verification    * Rule F: Reproduction Rate Instability        |  |
|  |  * Rule C: Granular Timeout Classification  * Rule G: Cleanup Failure Warning              |  |
|  |  * Rule D: HTTP 5xx Response Correlation                                                   |  |
|  |                                                                                            |  |
|  |  +---------------------------+  +--------------------------+  +-------------------------+  |  |
|  |  | Temporal Correlation     |  | Baseline/Replay Comp.    |  | Confidence Policy       |  |  |
|  |  | (Fault window matching)  |  | (Delta & Reproduction)   |  | (High/Med/Low/Insuff.)  |  |  |
|  |  +---------------------------+  +--------------------------+  +-------------------------+  |  |
|  +--------------------------------------------------------------------------------------------+  |
|                                         |                                                        |
|                                         v                                                        |
|  [ Validated, Versioned Diagnosis Record (Stored in SQLite via Prisma) ]                         |
|    - Confirmed Findings (`confirmed: true`) vs Ranked Hypotheses (`isHypothesis: true`)         |
|    - Empirical Evidence & Supporting Event Identifiers                                           |
|    - Known Limitations & Missing Evidence Warnings                                              |
|    - Actionable, Non-Destructive Next Debugging Steps                                            |
+--------------------------------------------------------------------------------------------------+
```

### 1. Deterministic, Local-Only Architecture

- **Zero AI / External Dependencies**: Runs entirely offline via deterministic rule sets. No third-party AI APIs, cloud services, or paid subscriptions are required.
- **Non-Mutating Execution**: Generating or regenerating a diagnosis never mutates original experiment runs, request measurements, or timeline events.
- **Audit-Ready Versioning**: Diagnoses are versioned (`version: 1, 2, ...`) and stored alongside the `ruleEngineVersion` (`1.0.0`). Historical diagnoses are preserved for auditing.

### 2. Confirmed Observations vs. Ranked Hypotheses

To maintain research-grade scientific integrity, NetReplay strictly enforces separation between empirical facts and deductive inferences:

| Category | Indicator | Definition | Example |
| :--- | :--- | :--- | :--- |
| **Confirmed Finding** | `confirmed: true` | Direct, indisputable empirical measurement recorded in the experiment log. | *"10/10 requests failed with status code 503 Service Unavailable during the active fault window."* |
| **Ranked Hypothesis** | `isHypothesis: true` | Causal deduction supported by evidence, but not provable as the sole root cause. | *"Observed latency (+500ms) pushed request durations past the 300ms client-side deadline."* |

> [!IMPORTANT]
> **Core Anti-Hallucination Policy**: A hypothesis is **never** presented as an absolute root cause solely because it is consistent with observed symptoms. If multiple faults were active or clean baselines are missing, NetReplay explicitly documents uncertainty.

### 3. Diagnostic Rules Implemented (Rules A — G)

#### Rule A — Latency-Related Deadline Failure
- **Trigger**: Active latency fault + request durations increase relative to clean baseline + requests exceed client/application deadline.
- **Output**: Reports latency-deadline correlation, includes baseline median, faulted median, and latency delta ($\Delta$).
- **Multi-Fault Caveat**: If multiple faults were active simultaneously, confidence is downgraded to `medium` and an explicit limitation notes that latency cannot be confirmed as the sole contributor.

#### Rule B — Connection Reset
- **Trigger**: Configured `reset` fault + request errors match TCP RST signatures (`ECONNRESET`, `reset_peer`, `read ECONNRESET`, socket hangup).
- **Output**: Correlates socket reset errors with the configured reset fault.
- **Missing Evidence Handling**: If the reset fault was active but request errors lack reset signatures, states that reset was configured but specific socket closure could not be verified.

#### Rule C — Timeout Classification
- **Trigger**: Configured timeout fault or request timeout encountered.
- **Granular Classification**:
  - **Fault-Induced Timeout**: Injected delay directly exceeded the client timeout.
  - **Client-Side Deadline**: Target responded, but total round-trip exceeded client deadline.
  - **Upstream Target Delay**: Target endpoint (e.g. `/slow?ms=...`) induced the timeout before proxying.
  - **Experiment-Level Deadline**: Run deadline elapsed before all requests could be dispatched.

#### Rule D — HTTP 5xx Responses
- **Trigger**: Target or intermediary returned HTTP 5xx responses (500, 502, 503, 504).
- **Output**: Tabulates status code breakdown, computes failure rate, and measures temporal correlation against the active fault window.
- **Application Disclaimer**: Explicitly reminds developers that 5xx indicates application or gateway failure, not automatic proof of a network fault.

#### Rule E — Bandwidth-Related Slowdown
- **Trigger**: Configured bandwidth restriction + response payload size available + clean baseline available.
- **Output**: Computes theoretical serialization delay and estimated effective throughput (KB/s).
- **Missing Payload Handling**: If response payload size is unknown, avoids guessing throughput and emits an explicit limitation.

#### Rule F — Reproduction Instability
- **Trigger**: Multiple trials yield inconsistent outcomes ($0 < \text{rate} < 1$).
- **Output**: Calculates observed reproduction rate ($k/N$ successful reproductions), distinguishes probabilistic toxic behavior (`toxicity < 1.0`) from network jitter, and suggests additional controlled trials.

#### Rule G — Cleanup Failure
- **Trigger**: Experiment completed with `cleanupStatus === 'failed'` or `CLEANUP_FAILED` event.
- **Output**: Prominently displays high-priority cleanup warning, identifies unreleased toxic resources, and provides safe recovery instructions (`npm run clean:faults`) without destructively clearing unrelated proxies.

### 4. Temporal Correlation & Window Analysis

NetReplay correlates timeline events with millisecond precision:
1. `run_started`
2. `fault_applied`
3. Granular request start and completion timestamps
4. `fault_removed`
5. `cleanup_completed` / `cleanup_failed`

- **Fault Window Metric**: Computes `allFailuresDuringFaultWindow` (failures occurring between `fault_applied` and `fault_removed`).
- **Clock Precision Warning**: If events lack timestamps or arrive out of sequence, NetReplay flags temporal ordering as uncertain rather than inferring cause.

### 5. Baseline & Replay Differential Comparison

- **Clean Baseline Verification**: Verifies whether a comparable baseline run exists (matching target endpoint, method, engine, and zero active faults).
- **Latency & Error Differentials**: Calculates $\Delta$ median latency and error rate increase.
- **Replay Reproduction Check**: Compares original run against replay runs to verify whether the failure was reproduced under identical conditions.

### 6. Transparent Confidence Policy

Confidence is deterministically calculated and justified with an explicit `confidenceRationale`:

| Confidence Level | Policy Criteria |
| :--- | :--- |
| **High** | Strong empirical evidence across multiple requests, clean baseline confirmed, single isolated fault active, 100% of failures occurred inside the fault window. |
| **Medium** | Evidence supports hypothesis, but concurrent faults were active, baseline was absent, or failure reproduction was partial ($< 100\%$). |
| **Low** | Few samples ($< 3$ requests), inconsistent timestamps, or conflicting observations. |
| **Insufficient** | Run contains zero request measurements, or experiment aborted before execution could commence. Status set to `insufficient_evidence`. |

### 7. REST API Endpoints

- `POST /api/v1/runs/:id/diagnose`: Generates a new diagnosis or regenerates an existing one (increments `version`).
- `GET /api/v1/runs/:id/diagnosis`: Retrieves the latest diagnosis for a given run ID (404 if not yet generated).
- `GET /api/v1/runs/:id/diagnoses`: Returns the complete versioned audit history of diagnoses for the run.

### 8. Web Dashboard & Report Integration

- **Run Details Page (`apps/web/src/pages/RunDetailsPage.tsx`)**: Features a dedicated **Automated Failure Diagnosis & Root-Cause Analysis** card displaying the status badge, confidence rating with rationale, confirmed observations, ranked hypotheses, supporting evidence, limitations, and actionable debugging commands.
- **JSON & Markdown Reports**: All exported reports automatically embed the latest diagnosis summary, findings table, hypotheses, and debugging checklist.

---

## Step 11: Production-Quality CLI (`netreplay`)

Step 11 introduces a **first-class, scriptable, production-grade Command-Line Interface (`netreplay`)** located in `packages/cli/`. The CLI allows engineers, SREs, and CI/CD pipelines to interact directly with the NetReplay backend from a terminal without requiring a web browser.

```
+--------------------------------------------------------------------------------------------------+
|                                    NETREPLAY CLI ARCHITECTURE                                    |
|                                                                                                  |
|  [ User / CI Script ]                                                                            |
|        |                                                                                         |
|        v                                                                                         |
|  +--------------------------------------------------------------------------------------------+  |
|  | `netreplay` Command-Line Interface (`packages/cli/bin/netreplay.js`)                       |  |
|  |                                                                                            |  |
|  |  * Zero External CLI Runtime Dependencies (Native Node.js `fetch`, `AbortSignal`, `fs`)    |  |
|  |  * Strict Deterministic Exit Codes (0=Success, 1=Fail, 2=Args, 3=Deps, 4=Timeout, 5=Cancel) |  |
|  |  * Offline-First: `--help` and `--version` work with zero network or backend dependencies   |  |
|  |  * Pure JSON Output: `--json` guarantees uncontaminated stdout for `jq` / automation       |  |
|  +--------------------------------------------------------------------------------------------+  |
|        |                                                                                         |
|        | HTTP REST / JSON via typed `CliApiClient`                                               |
|        v                                                                                         |
|  +--------------------------------------------------------------------------------------------+  |
|  | Fastify API Service (`http://127.0.0.1:3100/api/v1`)                                       |  |
|  |  * Concurrency Mutex Lock Enforcement (Rejects concurrent proxy mutations with 409)        |  |
|  |  * Strict Anti-SSRF Whitelist & Path Validation                                            |  |
|  |  * Pluggable Engine Routing & Lifecycle Event Auditing                                     |  |
|  +--------------------------------------------------------------------------------------------+  |
+--------------------------------------------------------------------------------------------------+
```

### 1. Deterministic Exit Codes

The CLI strictly enforces deterministic POSIX-style exit codes, enabling robust CI/CD integration:

| Exit Code | Constant | Meaning | Example Scenario |
| :---: | :--- | :--- | :--- |
| **`0`** | `SUCCESS` | Operation completed successfully | Profile created, run completed with 100% success rate, benchmark passed |
| **`1`** | `EXPERIMENT_FAILED` | Experiment or verification failed | Run finished with requests failing or timeout threshold exceeded |
| **`2`** | `INVALID_ARGUMENTS` | Invalid arguments or missing files | Unknown command, missing `--profile`, invalid JSON file, report overwrite rejected |
| **`3`** | `DEPENDENCY_UNAVAILABLE` | Backend or engine offline | API offline during `doctor`, Toxiproxy container stopped |
| **`4`** | `TIMEOUT` | Operation timed out | Execution exceeded `--timeout` ceiling |
| **`5`** | `CANCELLED` | Operation cancelled or interrupted | User pressed `Ctrl+C` (SIGINT) or cancellation requested |

### 2. Global Flags

Global options can be provided before or after any command:

| Flag | Short | Default | Description |
| :--- | :---: | :--- | :--- |
| `--api-url <url>` | `-u` | `http://127.0.0.1:3100` | Custom NetReplay backend API URL (also reads `NETREPLAY_API_URL` env) |
| `--json` | `-j` | `false` | Emits pure, uncontaminated machine-readable JSON to stdout (logs to stderr) |
| `--quiet` | `-q` | `false` | Suppresses informational banners, tables, and progress indicators |
| `--verbose` | `-v` | `false` | Prints detailed debug timings, request traces, and HTTP headers |
| `--timeout <ms>` | `-t` | `30000` | Client-side HTTP request timeout in milliseconds |
| `--no-color` | | `false` | Disables ANSI color sequences (also honored if `NO_COLOR=1` or `TERM=dumb`) |

### 3. Command Reference & Examples

#### `netreplay doctor`
Performs comprehensive preflight diagnostics across the entire execution stack: Node runtime, Fastify API connectivity, SQLite database status, Toxiproxy proxy health, and deterministic test target.
```powershell
npm run cli -- doctor
npm run cli -- doctor --json
```

#### `netreplay engines`
Inspects pluggable fault engines and runtime capabilities:
```powershell
# List registered engines
npm run cli -- engines list

# Inspect detailed status and capabilities of an engine
npm run cli -- engines status toxiproxy
```

#### `netreplay profiles`
Manages reusable experiment configuration profiles:
```powershell
# List saved profiles
npm run cli -- profiles list --limit 10

# Inspect profile details
npm run cli -- profiles get <profile-id>

# Create profile from a JSON definition file
npm run cli -- profiles create --file ./my-profile.json

# Delete profile (with confirmation prompt or --yes flag)
npm run cli -- profiles delete <profile-id> --yes
```

#### `netreplay run`
Executes an experiment run. By default, follows the experiment live with interactive progress until complete.
```powershell
# Run and follow to completion
npm run cli -- run --profile <profile-id>

# Enqueue run asynchronously and return immediately
npm run cli -- run --profile <profile-id> --no-wait --json
```

#### `netreplay runs`
Inspects historical runs, replays experiments, generates reports, and triggers diagnosis or minimization:
```powershell
# List recent runs
npm run cli -- runs list --limit 10

# Inspect specific run details and request statistics
npm run cli -- runs get <run-id>

# Replay run using its exact immutable configuration snapshot
npm run cli -- runs replay <run-id>

# Cancel an in-progress run
npm run cli -- runs cancel <run-id>

# Export experiment report (with overwrite protection)
npm run cli -- runs report <run-id> --format markdown --output report.md --overwrite

# Run evidence-based failure diagnosis on a run
npm run cli -- runs diagnose <run-id>

# Enqueue delta-debugging failure minimization
npm run cli -- runs minimize <run-id> --trials 2 --min-rate 0.8
```

#### `netreplay benchmarks`
Runs research-grade evaluation scenarios measuring fault-injection correctness, proxy overhead, and reproducibility:
```powershell
# List available evaluation scenarios
npm run cli -- benchmarks list

# Run clean proxy overhead benchmark
npm run cli -- benchmarks run clean_proxy_baseline --measured 10 --warmup 3

# Run fixed latency correctness benchmark (+150ms)
npm run cli -- benchmarks run fixed_latency --json
```

---

## Step 12: Reusable Network Failure Scenario Library

Step 12 introduces a **first-class, reusable scenario library** enabling developers, QA engineers, and SREs to discover, configure, validate, execute, replay, and compare predefined network-failure scenarios.

All scenarios execute through the **actual NetReplay execution pipeline** (`ExperimentRunner` $\to$ `engineRegistry` $\to$ Toxiproxy). There is zero simulation, zero hardcoded success metrics, and zero duplicate fault implementations.

```
+--------------------------------------------------------------------------------------------------+
+                                  SCENARIO LIBRARY ARCHITECTURE                                   +
|                                                                                                  |
|   +------------------------------------------------------------------------------------------+   |
|   |                      Immutable Scenario Catalog (`scenario-catalog.ts`)                  |   |
|   |  * Scenario A: Clean Baseline (Zero Fault)                                               |   |
|   |  * Scenario B: Added Latency (+150ms Downstream)                                         |   |
|   |  * Scenario C: Latency Near Deadline (+450ms Latency vs 500ms Probe Deadline)           |   |
|   |  * Scenario D: Bounded Jitter (100ms Base Latency ± 40ms Jitter)                         |   |
|   |  * Scenario E: Bandwidth Limitation (256 kbps Throttle on Bounded 64KB Payload)          |   |
|   |  * Scenario F: Connection Reset (Immediate TCP RST Injection via reset_peer)             |   |
|   |  * Scenario G: Compound Failure (+100ms Latency + 512 kbps Throttle on 32KB Payload)     |   |
|   |  * Scenario H: Reproducible Minimization (+350ms Latency + Redundant 1024 kbps Throttle)|   |
|   +---------------------------------------------+--------------------------------------------+   |
|                                                 |                                                |
|                                                 v                                                |
|   +------------------------------------------------------------------------------------------+   |
|   |                       Scenario Service (`ScenarioService`)                               |   |
|   |  * Discovery & Filtering: Category, tag, and engine capability queries                   |   |
|   |  * Strict Override Validation: Enforces parameter limits and anti-SSRF path boundaries   |   |
|   |  * Immutability Guarantee: Built-in catalog is frozen; overrides yield resolved snapshot |   |
|   |  * Profile Bridge: Clones custom snapshots into user-owned Profile records               |   |
|   +---------------------+------------------------------------------------+-------------------+   |
|                         |                                                |                       |
|                         v                                                v                       |
|   +--------------------------------------------+   +-----------------------------------------+   |
|   | React Dashboard Page (`/scenarios`)        |   | CLI Engine (`netreplay scenarios ...`)  |   |
|   | * Category pills, search bar, & tags       |   | * `list`, `get`, `validate`, `run`      |   |
|   | * Real-time engine health badge            |   | * Pure JSON output via `--json`         |   |
|   | * In-modal parameter override & validation |   | * Scriptable POSIX exit codes           |   |
|   | * Run execution with live progress link    |   | * Offline help and file validation      |   |
|   | * "Save as Profile" database persistence   |   |                                         |   |
|   +---------------------+----------------------+   +---------------------+-------------------+   |
|                         |                                                |                       |
|                         +-----------------------+------------------------+                       |
|                                                 |                                                |
|                                                 v                                                |
|   +------------------------------------------------------------------------------------------+   |
|   | Fastify REST API (`/api/v1/scenarios`)                                                   |   |
|   |  * Mutex Lock Guard: Rejects concurrent proxy modifications with HTTP 409 Conflict       |   |
|   |  * Preflight Engine Check: Confirms backend health and required capabilities             |   |
|   |  * Guaranteed Cleanup: Teardown executed in finally block; flags CLEANUP_FAILED on error  |   |
|   +------------------------------------------------------------------------------------------+   |
+--------------------------------------------------------------------------------------------------+
```

### 1. Starter Scenario Catalog (Scenarios A — H)

Every scenario defines its category, required engine capabilities, default workload, expected observations, and explicit safety constraints:

| ID | Name | Category | Engine | Default Fault Injection | Workload Profile | Expected Observation | Safety Constraints |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`clean_baseline`** | Clean Baseline (Scenario A) | `latency` | `toxiproxy` | None (Zero-fault clean proxy pass-through) | 10 reqs • 5000ms TO • `/api/demo` | 100% HTTP 200, ~2-5ms median RTT, 0 socket errors. Establishes reference baseline. | Read-only probe; deterministic local target. |
| **`added_latency`** | Added Latency (Scenario B) | `latency` | `toxiproxy` | `latency` (+150ms downstream) | 10 reqs • 5000ms TO • `/api/demo` | Median latency increases by ~150ms compared to baseline. 100% success rate. | Bounded delay (max 30s); deterministic local target. |
| **`latency_near_deadline`** | Latency Near Deadline (Scenario C) | `timeout` | `toxiproxy` | `latency` (+450ms downstream vs 500ms client deadline) | 10 reqs • 500ms TO • `/api/demo` | Edge-case timeout behavior: probes either complete near 450ms or abort with client-side timeout errors. | Bounded request deadline; documents client timeout variance. |
| **`bounded_jitter`** | Bounded Jitter (Scenario D) | `jitter` | `toxiproxy` | `latency` (100ms base latency ± 40ms jitter) | 15 reqs • 5000ms TO • `/api/demo` | Latency distribution spans 60ms to 140ms. Interquartile range (IQR) captures jitter variability. | Bounded jitter limits ($\le 15$s); deterministic local target. |
| **`bandwidth_limit`** | Bandwidth Limitation (Scenario E) | `bandwidth` | `toxiproxy` | `bandwidth` (256 kbps downstream rate limit) | 5 reqs • 10000ms TO • `/api/large?sizeKb=64` | Transfer duration increases proportionally to 64KB payload (~2000ms). | Bounded 64KB payload; prevents memory pressure or connection exhaustion. |
| **`connection_reset`** | Connection Reset (Scenario F) | `reset` | `toxiproxy` | `reset_peer` (abrupt TCP connection teardown) | 10 reqs • 5000ms TO • `/api/demo` | Probes fail with explicit connection reset signatures (`ECONNRESET`, socket hangup). | Safe deterministic target; reports probabilistic socket reset behavior. |
| **`compound_latency_bandwidth`** | Compound Failure (Scenario G) | `compound` | `toxiproxy` | `latency` (+100ms) + `bandwidth` (512 kbps throttle) | 8 reqs • 8000ms TO • `/api/large?sizeKb=32` | Both faults apply concurrently: transfer experiences 100ms base delay + ~500ms data transfer time. | Bounded 32KB payload; each fault configured and verified separately. |
| **`reproducible_minimization`** | Reproducible Failure Minimization (Scenario H) | `minimization` | `toxiproxy` | `latency` (+350ms, reproducing failure) + `bandwidth` (1024 kbps, redundant) | 8 reqs • 250ms TO • `/api/large?sizeKb=16` | Reproduces 100% timeout failure. Delta-debugging isolates the 350ms latency fault as minimal culprit. | Bounded 16KB payload; never claims global minimum unless proven by delta-debugging. |

### 2. Validated Parameter Ranges & Units

Scenario parameters are verified against strict schema bounds. Any override outside allowable ranges is rejected with HTTP 400 or CLI exit code 2:

| Parameter | Unit | Range | Default | Constraints |
| :--- | :---: | :---: | :---: | :--- |
| `latencyMs` | Milliseconds | $0 \dots 30,000$ | Scenario-specific | Available on scenarios declaring latency faults |
| `jitterMs` | Milliseconds | $0 \dots 15,000$ | Scenario-specific | Cannot exceed configured base latency |
| `rateKbps` | Kilobits/second | $1 \dots 1,000,000$ | Scenario-specific | Minimum 1 kbps; maximum 1 Gbps |
| `requestCount` | Probes | $1 \dots 100$ | $5 \dots 15$ | Prevents local resource exhaustion |
| `requestTimeoutMs` | Milliseconds | $100 \dots 30,000$ | $500 \dots 10,000$ | Client socket timeout ceiling |
| `targetPath` | URL Path | Relative (`/.*`) | `/api/demo` | Must start with `/`; schemes (`http://`, `://`) and IP addresses forbidden (anti-SSRF) |

### 3. Immutability & Safe Customization (Profile Bridge)

- **Immutable Built-Ins**: Built-in scenario records are frozen in application memory. Modifications never mutate built-in defaults.
- **Resolved Configuration Snapshots**: Validating or running a scenario produces a self-contained `ConfigSnapshot` capturing the resolved target, faults, timeout, engine, and version.
- **Historical Replay Independence**: Replaying an experiment uses the exact snapshot recorded at run time. Subsequent changes to built-in scenario defaults do not affect historical replays.
- **Save as User Profile**: The UI and API support cloning any scenario (with optional parameter overrides) into a persistent, user-owned `Profile` record (`POST /api/v1/scenarios/:id/save-profile`), seamlessly reusing the existing Profile management subsystem.

### 4. REST API Contract (`/api/v1/scenarios`)

| Method | Endpoint | Description | Status Codes |
| :--- | :--- | :--- | :---: |
| `GET` | `/api/v1/scenarios` | Lists all scenarios (filterable by `?category=...`, `?tag=...`, `?engine=...`) | `200 OK` |
| `GET` | `/api/v1/scenarios/:id` | Retrieves a scenario definition by ID with real-time engine health | `200 OK`, `404 Not Found` |
| `POST` | `/api/v1/scenarios/:id/validate` | Validates parameter overrides and verifies engine capability support | `200 OK`, `400 Bad Request`, `404 Not Found` |
| `POST` | `/api/v1/scenarios/:id/runs` | Enqueues scenario experiment via the existing `experimentRunner` | `202 Accepted`, `400 Bad Request`, `404 Not Found`, `409 Conflict` |
| `POST` | `/api/v1/scenarios/:id/save-profile` | Clones scenario into a persistent, user-owned `Profile` | `201 Created`, `400 Bad Request`, `404 Not Found` |

### 5. Web Dashboard Integration (`/scenarios`)

The NetReplay dashboard includes a dedicated **Scenario Library** page accessible via the sidebar navigation:
- **Search & Category Filters**: Interactive category pills (`All`, `Latency`, `Jitter`, `Bandwidth`, `Timeout`, `Reset`, `Compound`, `Minimization`) and full-text keyword search across titles, descriptions, and tags.
- **Scenario Cards**: Displays scenario metadata, category badge, version badge, real-time engine availability indicator, workload profile, fault configuration, expected observation, and safety constraints.
- **Interactive Configuration Drawer**: Modal dialog allowing engineers to tweak editable parameters, preview real-time validation against engine capabilities, and inspect the resolved JSON configuration.
- **One-Click Run & Progress Tracking**: Directly triggers real Toxiproxy execution and transitions immediately to the live experiment run telemetry view.
- **Save as Profile**: Seamless modal to persist customized scenario parameters into the user's Profile collection.

### 6. Command-Line Interface (`netreplay scenarios`)

The production CLI provides full scriptable scenario lifecycle management:

```powershell
# 1. Discover available scenarios
npm run cli -- scenarios list

# Filter scenarios by category or tag
npm run cli -- scenarios list --category latency --json

# 2. Inspect scenario specification and capabilities
npm run cli -- scenarios get added_latency

# 3. Validate parameter overrides from a JSON file
npm run cli -- scenarios validate added_latency --file overrides.json

# 4. Execute scenario experiment and follow live progress
npm run cli -- scenarios run added_latency

# Execute scenario asynchronously without waiting (returns run ID)
npm run cli -- scenarios run added_latency --no-wait --json
```


---

## Step 13: Experiment Comparison & Regression Detection

Step 13 introduces a **statistically sound, evidence-based experiment comparison and regression-detection subsystem**. It allows engineers, SREs, and CI/CD pipelines to compare recorded experiment runs, compute variances across latency and failure telemetry, evaluate configurable regression rules, conduct non-parametric hypothesis testing, and distinguish observed telemetry differences from proven root causes.

```
+--------------------------------------------------------------------------------------------------+
|                            EXPERIMENT COMPARISON & REGRESSION ENGINE                             |
|                                                                                                  |
|   [ Reference Run (Immutable) ]                     [ Candidate Run (Immutable) ]                |
|     * Telemetry Samples (Round-trip ms)               * Telemetry Samples (Round-trip ms)        |
|     * Outcomes (Status, Errors, Timeouts)             * Outcomes (Status, Errors, Timeouts)      |
|     * Configuration Snapshot & Faults                 * Configuration Snapshot & Faults          |
|                                   \                 /                                            |
|                                    v               v                                             |
|   +------------------------------------------------------------------------------------------+   |
|   |                       Compatibility Validation & Mode Verification                       |   |
|   |  * Modes: baseline_vs_faulted, before_vs_after, original_vs_replay, minimization,        |   |
|   |           benchmark_regression                                                           |   |
|   |  * Invariant: Requires recorded measurements (N >= 1) and matching HTTP method/path      |   |
|   |  * Best-Effort Mode: Permits cross-target comparisons with documented limitations        |   |
|   +---------------------------------------------+--------------------------------------------+   |
|                                                 |                                                |
|                                                 v                                                |
|   +------------------------------------------------------------------------------------------+   |
|   |                     Deterministic Statistical Metric Engine (R-7)                        |   |
|   |  * P50 (Median), Mean, P90, P95, Max Latency via Linear Interpolation: R = 1 + P*(N-1)   |   |
|   |  * Absolute Delta: Δ = Cand - Ref | Relative Delta: ((Cand - Ref) / Ref) * 100%          |   |
|   |  * Safe Zero Denominator & Missing Value Guard (Never substitutes zero for missing data) |   |
|   +---------------------------------------------+--------------------------------------------+   |
|                                                 |                                                |
|                         +-----------------------+-----------------------+                        |
|                         |                                               |                        |
|                         v                                               v                        |
|   +-----------------------------------------+   +--------------------------------------------+   |
|   | Configurable Regression Rule Engine     |   | Inferential Statistical Hypothesis Tests   |   |
|   | * Latency Regression (Abs & Rel)        |   | * Mann-Whitney U Test (Wilcoxon Rank-Sum)  |   |
|   | * Error-Rate & Timeout-Rate Thresholds  |   |   (Continuity & mid-rank tie corrected)    |   |
|   | * Replay-Fidelity Verification          |   | * Two-Proportion Z-Test (Pooled variance)  |   |
|   | * Minimization Fault-Reduction Check    |   | * Explicit Assumption Logging & Alpha Gating|  |
|   | * Classifications: improved, regressed, |   | * Sample Size Gate (N >= 3 per group)      |   |
|   |   unchanged, inconclusive               |   |                                            |   |
|   +---------------------+-------------------+   +---------------------+----------------------+   |
|                         |                                             |                          |
|                         +-----------------------+---------------------+                          |
|                                                 |                                                |
|                                                 v                                                |
|   +------------------------------------------------------------------------------------------+   |
|   |                      Persisted Comparison Record (Prisma SQLite)                         |   |
|   |  * Comparison ID, Metric Differences, Triggered Findings, Statistical Test Output        |   |
|   |  * Scientific Causal Analysis & Disclaimer (Correlation does not equal proven causation)  |   |
|   |  * Multi-format Export: Structured JSON & Comprehensive Markdown Reports                 |   |
|   +------------------------------------------------------------------------------------------+   |
+--------------------------------------------------------------------------------------------------+
```

### 1. Five Comparison Modes

NetReplay evaluates pairs of runs under five distinct operational objectives:

| Mode ID | Name | Reference Role | Candidate Role | Primary Evaluation Objective |
| :--- | :--- | :--- | :--- | :--- |
| `baseline_vs_faulted` | Baseline vs Faulted | Clean baseline run (0 faults) | Fault-injected run ($\ge 1$ faults) | Measures the exact empirical degradation (latency increase, error surge) induced by the network fault. |
| `before_vs_after` | Before vs After | Prior software version or config | Updated software version or config | Verifies whether a code change or architecture revision caused a performance regression. |
| `original_vs_replay` | Original vs Replay | Original historical experiment | Replayed experiment (`replayedFromId`) | Measures replay fidelity and validates whether network failure symptoms reproduce consistently. |
| `minimization` | Minimization | Original compound experiment | Minimized candidate configuration | Verifies that delta-debugging achieved fault component reduction while preserving failure reproduction. |
| `benchmark_regression` | Benchmark Regression | Historical benchmark run | Repeated benchmark run | Tracks proxy overhead drift and timing variance across repeated benchmark suites. |

### 2. Compatibility Rules & Validation Boundaries

Before executing comparison algorithms, NetReplay enforces strict compatibility gates:
1. **Recorded Measurements Required**: Both runs must be completed with $N \ge 1$ recorded request results. Empty, in-progress, or aborted runs without measurements are rejected.
2. **Target Matching**: Unless explicitly requested via `bestEffort: true`, the target HTTP method and relative path must match exactly (e.g. `GET /api/demo`).
3. **Mode Preconditions**:
   - `baseline_vs_faulted`: The reference run must have 0 faults configured; the candidate must have $\ge 1$ faults.
   - `original_vs_replay`: The candidate must declare `replayedFromId === reference.id`.
   - `minimization`: The candidate run must have fewer fault components than the reference run.
4. **Best-Effort Comparison**: When `bestEffort: true` is supplied, comparisons between divergent targets or profiles are permitted, but NetReplay injects explicit compatibility warnings in API responses, reports, and UI banners.

### 3. Metric Definitions & Statistical Summaries

Metrics are computed directly from raw telemetry samples (`RequestResult`):
- **Percentile Interpolation**: P50 (median), P90, and P95 use NumPy/R-7 linear interpolation on sorted measured latencies:
  $$R = 1 + P \times (N - 1)$$
- **Dispersion Metrics**: Sample standard deviation incorporates Bessel's correction ($N - 1$). Interquartile range (IQR) is calculated as $P_{75} - P_{25}$.
- **Variance Calculations**:
  $$\text{Absolute Delta } (\Delta) = \text{Value}_{\text{candidate}} - \text{Value}_{\text{reference}}$$
  $$\text{Relative Delta } (\%) = \left(\frac{\text{Value}_{\text{candidate}} - \text{Value}_{\text{reference}}}{\text{Value}_{\text{reference}}}\right) \times 100\%$$
- **Division-by-Zero Handling**: If $\text{Value}_{\text{reference}} = 0$, relative percentage is explicitly marked `undefined` or omitted, preventing `NaN` or `Infinity`.
- **Missing Telemetry Guard**: Missing measurements are never treated as `0`. They are reported as `null` with explicit `meaningful: false` flags.

### 4. Configurable Regression Rules & Classifications

Comparisons are classified into four mutually exclusive states:
- `regressed`: Candidate violated one or more configured regression thresholds.
- `improved`: Candidate demonstrated desirable performance improvement (e.g. latency drop) without error regressions.
- `unchanged`: Candidate stayed within all tolerance bands.
- `inconclusive`: Sample size was insufficient ($N < 3$) or data was too sparse to draw reliable conclusions.

Supported evaluation rules:
- **Latency Regression**: Triggered when candidate median latency exceeds reference by $\ge \text{latencyThresholdMs}$ (default $50\text{ms}$) **AND** relative increase $\ge \text{latencyThresholdPercent}$ (default $20\%$).
- **Error-Rate Regression**: Triggered when candidate error rate increases by $\ge \text{errorRateThreshold}$ (default $5\%$).
- **Timeout-Rate Regression**: Triggered when candidate timeout frequency increases by $\ge \text{timeoutRateThreshold}$ (default $5\%$).
- **Replay Fidelity Verification**: Evaluates whether replay outcomes match the original within configured tolerance ($\pm 10\%$).
- **Minimization Fault Reduction**: Verifies whether candidate achieved component reduction without dropping failure reproduction.

### 5. Inferential Statistical Hypothesis Tests

When sample sizes permit ($N \ge 3$ per group), NetReplay executes formal non-parametric and proportion hypothesis tests:

#### A. Mann-Whitney U Test (Wilcoxon Rank-Sum)
- **Application**: Round-trip latency distributions between reference and candidate runs.
- **Assumptions**: Independent random observations between runs; continuous ordinal measurement scale (ms).
- **Implementation**: Computes rank sums with mid-rank tie correction:
  $$\sigma_U = \sqrt{\frac{n_1 n_2 (n_1 + n_2 + 1)}{12} - \frac{n_1 n_2 \sum (t_k^3 - t_k)}{12 (N)(N - 1)}}$$
  Continuity-corrected standard score $Z$ and Abramowitz-Stegun error function approximation evaluate two-tailed p-values against $\alpha = 0.05$.

#### B. Two-Proportion Z-Test
- **Application**: Failure rates and timeout proportions between reference and candidate runs.
- **Assumptions**: Independent Bernoulli trials with binary success/failure outcomes.
- **Implementation**: Computes pooled proportion $p_{\text{pool}}$ and standard error with continuity correction.

### 6. Causal Analysis & Scientific Disclaimer

> [!IMPORTANT]
> **Correlation Does Not Equal Proven Causation**: A statistically significant difference ($p < 0.05$) or threshold-based regression confirms an empirical difference between recorded telemetry streams. However, without controlled baseline ablation, single-variable fault isolation, and repeated trial validation, NetReplay does not claim single-cause attribution. External environmental jitter, target GC pauses, or host CPU starvation can contribute to observed variances.

### 7. REST API Endpoints (`/api/v1/comparisons`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/comparisons` | Creates and persists a comparison between two completed runs. |
| `GET` | `/api/v1/comparisons` | Lists historical comparisons with pagination and run ID filters. |
| `GET` | `/api/v1/comparisons/:id` | Retrieves comparison result with metric table, findings, and tests. |
| `GET` | `/api/v1/comparisons/:id/report` | Exports report in `markdown` (default) or `json` format (`?format=...`). |
| `GET` | `/api/v1/runs/:id/comparisons` | Lists all comparisons involving a specific run as reference or candidate. |

#### Example: Create Comparison via REST API
```bash
curl -X POST http://127.0.0.1:3100/api/v1/comparisons \
  -H "Content-Type: application/json" \
  -d '{
    "referenceRunId": "run_baseline_123",
    "candidateRunId": "run_faulted_456",
    "mode": "baseline_vs_faulted",
    "thresholds": {
      "latencyThresholdMs": 50,
      "latencyThresholdPercent": 20,
      "errorRateThreshold": 0.05
    }
  }'
```

### 8. Web Dashboard Integration (`/comparison`)

The React Web Dashboard includes a full comparison and regression workflow:
- **Interactive Run Selectors**: Dropdown selection displaying profile names, run IDs, recorded medians, and sample counts ($N$).
- **Mode & Threshold Configuration**: Collapsible drawer with sliders for absolute/relative latency, error rate, timeout rate, and best-effort toggles.
- **Side-by-Side Metric Table**: Visual breakdown of reference, candidate, absolute $\Delta$, relative $\%$, and status badge (`regressed`, `improved`, `unchanged`).
- **Regression Findings Card**: Visual breakdown of triggered rules, observed differences, and threshold violations.
- **Statistical Hypothesis Test Card**: Reports test name, $Z$ / $U$ statistic, p-value, significance badge, and explicit assumptions.
- **Export Options**: One-click download for Markdown audit reports (`.md`) and raw data (`.json`).

### 9. Production CLI Commands (`netreplay compare`)

```powershell
# 1. Compare two runs and inspect tabular variance
netreplay compare <reference-run-id> <candidate-run-id>

# 2. Compare in specific mode with custom latency threshold
netreplay compare <ref-id> <cand-id> --mode baseline_vs_faulted --latency-ms 40

# 3. Use in CI/CD pipeline (exits with code 1 if regression is detected)
netreplay compare <ref-id> <cand-id> --exit-on-regression

# 4. Export comparison report directly to Markdown file
netreplay compare <ref-id> <cand-id> --export report.md

# 5. Output pure machine-readable JSON for scripting
netreplay compare <ref-id> <cand-id> --json
```

---

## Step 14: CI/CD Integration & Automated Failure Testing

Step 14 implements a production-grade CI/CD integration workflow that allows developers to run validated network-failure scenarios in automated pipelines and fail builds when explicitly configured regression criteria or reliability thresholds are violated.

```
+--------------------------------------------------------------------------------------------------+
|                            NETREPLAY CI/CD AUTOMATED FAILURE TESTING                             |
|                                                                                                  |
|   [ CI Runner Pipeline (GitHub Actions / GitLab / Local CLI) ]                                   |
|     * Invokes: netreplay ci run --config netreplay-ci.json                                       |
|     * Deterministic, zero-dependency preflight configuration & anti-SSRF validation             |
|                                   |                                                              |
|                                   v                                                              |
|   +------------------------------------------------------------------------------------------+   |
|   |                      Preflight Readiness & Capability Assertion                          |   |
|   |  * NetReplay API & Health check (http://127.0.0.1:3100/health)                           |   |
|   |  * Pluggable Engine Catalog verification (Toxiproxy, TcNetem)                            |   |
|   |  * Scenario Catalog presence check (Rejects unknown scenario IDs with code 2)            |   |
|   |  * Engine capability verification (Rejects missing required backends with code 3)        |   |
|   +---------------------------------------------+--------------------------------------------+   |
|                                                 |                                                |
|                                                 v                                                |
|   +------------------------------------------------------------------------------------------+   |
|   |                      Baseline Resolution & First-Run Policy Engine                       |   |
|   |  * Explicit baseline runId OR automated historical baseline discovery                   |   |
|   |  * First-Run Policies: record_only (pass and record), fail_if_missing (gate build)        |   |
|   +---------------------------------------------+--------------------------------------------+   |
|                                                 |                                                |
|                                                 v                                                |
|   +------------------------------------------------------------------------------------------+   |
|   |                        Sequential Bounded Scenario Execution                             |   |
|   |  * Enforces maximum overall runtime (maxTotalRuntimeSeconds) & per-scenario timeouts     |   |
|   |  * Idempotent safe retry policy (records every attempt, never masks transient flakiness) |   |
|   |  * Cancellation handling (SIGINT/SIGTERM cleanly cancels active runs & restores engine)  |   |
|   +---------------------------------------------+--------------------------------------------+   |
|                                                 |                                                |
|                                                 v                                                |
|   +------------------------------------------------------------------------------------------+   |
|   |                        Scenario-Level Policy & Regression Gate                           |   |
|   |  * Latency ceiling (maxMedianLatencyMs, latencyIncreaseLimitMs)                          |   |
|   |  * Error rate threshold (maxErrorRate) vs Expected Failure Reproduction (minErrorRate)   |   |
|   |  * Timeout rate threshold (maxTimeoutRate) & Minimum sample size (minSampleSize)        |   |
|   |  * Guaranteed Engine Cleanup verification (cleanupStatus !== 'cleanup_failed')           |   |
|   |  * Blocking vs Informational (non-blocking) scenario policies                            |   |
|   +---------------------------------------------+--------------------------------------------+   |
|                                                 |                                                |
|                                                 v                                                |
|   +------------------------------------------------------------------------------------------+   |
|   |                         Audit-Ready Multi-Format Report Export                           |   |
|   |  * Structured JSON Report (Machine-readable for downstream pipeline parsing)             |   |
|   |  * Formatted GitHub Markdown Report (Summary tables, status badges, causal disclaimer)   |   |
|   |  * Deterministic Exit Codes (0: Success, 1: Regression, 2: Config, 3: Engine, 4: Timeout)  |   |
|   +------------------------------------------------------------------------------------------+   |
+--------------------------------------------------------------------------------------------------+
```

### 1. Two Complementary Integration Models

1. **NetReplay's Own CI**:
   - Strictly validates the core repository itself: installs dependencies with `npm ci`, runs unit tests, executes strict TypeScript typechecking across all workspaces (`api`, `web`, `cli`), verifies Docker Compose configurations, boots isolated test-target and Toxiproxy containers, executes API tests, live integration tests, and the fault smoke test.
2. **Consumer Application CI**:
   - Enables any external service or microservice repository to run a bounded network failure regression suite against its local test environment without installing heavy global tooling. Starts the target service and NetReplay engine, runs `netreplay ci run --config netreplay-ci.json`, asserts latency/failure reproduction policies, exports artifacts, and cleanly tears down containers.

### 2. The `netreplay ci` Command Suite

The NetReplay CLI provides three dedicated subcommands for CI workflows:

```powershell
# 1. Initialize a starter configuration template (netreplay-ci.json)
netreplay ci init [--output <path>]

# 2. Validate configuration syntax, scenario IDs, and anti-SSRF target restrictions offline
netreplay ci validate [--config <path>]

# 3. Execute scenario regression suite against a local or containerized NetReplay API
netreplay ci run [--config <path>] [--api-url <url>] [--json] [--quiet]
```

### 3. CI Configuration Schema (`netreplay-ci.json`)

Configuration files are structured, validated JSON files that define the targets, execution bounds, baseline policies, and scenario criteria:

```json
{
  "version": "1.0",
  "name": "Standard Application Failure Regression Suite",
  "target": {
    "path": "/api/demo",
    "allowedPaths": ["/api/demo", "/ok", "/status/.*", "/slow", "/health"]
  },
  "execution": {
    "maxTotalRuntimeSeconds": 300,
    "defaultTimeoutMs": 15000,
    "stopOnFirstFailure": false,
    "retryCount": 1
  },
  "baseline": {
    "scenarioId": "clean_baseline",
    "policy": "record_only",
    "latencyRegressionThresholdMs": 50,
    "latencyRegressionThresholdPercent": 20,
    "errorRateRegressionThreshold": 0.05
  },
  "scenarios": [
    {
      "scenarioId": "clean_baseline",
      "name": "Clean Proxy Baseline (Sanity Check)",
      "blocking": true,
      "trials": 10,
      "expectedOutcome": "success",
      "policy": {
        "maxErrorRate": 0.0,
        "maxMedianLatencyMs": 50,
        "requireCleanEnvironment": true
      }
    },
    {
      "scenarioId": "added_latency",
      "name": "Downstream Added Latency Resilience (+150ms)",
      "blocking": true,
      "trials": 10,
      "overrides": { "latencyMs": 150 },
      "expectedOutcome": "success",
      "policy": {
        "maxErrorRate": 0.0,
        "latencyIncreaseLimitMs": 250
      }
    },
    {
      "scenarioId": "connection_reset",
      "name": "TCP Connection Reset Reproduction",
      "blocking": true,
      "trials": 8,
      "expectedOutcome": "failure_reproduced",
      "policy": {
        "minErrorRate": 0.8
      }
    }
  ],
  "reporting": {
    "markdownPath": "reports/netreplay-ci-report.md",
    "jsonPath": "reports/netreplay-ci-report.json",
    "summaryTable": true
  }
}
```

### 4. Deterministic Exit Codes

NetReplay uses standard, deterministic exit codes so CI pipelines can immediately differentiate regressions from configuration errors, timeouts, or dependency crashes:

| Exit Code | Identifier | Description | Pipeline Action |
| :---: | :--- | :--- | :--- |
| `0` | `SUCCESS` | All required checks and scenario policies passed within thresholds. | Build passes. |
| `1` | `REGRESSION_DETECTED` | One or more blocking scenarios failed assertions, exceeded latency ceilings, or failed to reproduce an expected fault. | Build fails (code regression). |
| `2` | `INVALID_CONFIG` | Schema validation error, anti-SSRF boundary violation, or unknown scenario ID. | Build fails (fix configuration). |
| `3` | `DEPENDENCY_UNAVAILABLE` | NetReplay API is unreachable or a required engine capability is absent. | Build fails (infrastructure setup). |
| `4` | `TIMEOUT` | Overall suite deadline (`maxTotalRuntimeSeconds`) or per-scenario timeout exceeded. | Build fails (deadline slipped). |
| `5` | `EXECUTION_ERROR` | Fatal unhandled exception or engine execution crash. | Build fails (investigate logs). |
| `6` | `CANCELLED` | Pipeline aborted via `SIGINT` or `SIGTERM`. Active runs cancelled cleanly. | Build cancelled. |

### 5. Scenario-Level Policies & Expected Failure Semantics

In network failure reproduction, a scenario does **not** pass merely because HTTP requests returned `200 OK`. 

- **Success Scenarios (`expectedOutcome: "success"`)**:
  Used to verify resilience under mild degradation (e.g. `added_latency`). Asserts that the system stays healthy: `maxErrorRate: 0.0`, `maxMedianLatencyMs: 150`.
- **Expected Failure Scenarios (`expectedOutcome: "failure_reproduced"`)**:
  Used for chaos experiments (e.g. `connection_reset` or `deadline_exceeded`). Asserts that the failure mode is *faithfully reproduced*: `minErrorRate: 0.8`. If the application erroneously reports 100% success when TCP connections were severed, the test **fails** because reproduction failed!
- **Blocking vs Non-Blocking**:
  Scenarios with `blocking: false` report warnings in summaries and reports but do not fail the build.
- **Engine Cleanup Gating**:
  If a scenario executes but fails to clean up toxic rules (`cleanupStatus === "cleanup_failed"`), NetReplay gates the build immediately. Leftover toxics on the proxy would invalidate all subsequent tests.

### 6. Baseline Selection & First-Run Policies

NetReplay supports comparing current runs against historical baselines:
- **`record_only`**: Records empirical metrics and evaluates individual scenario thresholds. If no baseline run is found, generates a non-blocking warning without failing the pipeline. Recommended for newly initialized projects.
- **`fail_if_missing`**: Requires an existing compatible baseline run. If no baseline is present, exits with code `1` (Regression). Recommended for release branches.
- **`require_baseline`**: Fails preflight if a baseline cannot be established.

### 7. Cancellation, Retries, and Guaranteed Cleanup

- **Signal Interception**: On `SIGINT` or `SIGTERM`, the CI runner intercepts the signal, immediately sends a cancellation request to the active server-side run, and releases proxy toxics.
- **Controlled Retries**: Retries are only attempted on transient network creation errors. Retries **never** erase previous failed attempts; all attempts are logged in `report.scenarios[i].attempts` for full observability.
- **Server-Side Concurrency Locking**: NetReplay enforces mutual exclusion so concurrent CI jobs do not inject conflicting faults into the same proxy.

### 8. Reusable GitHub Actions Workflow Example

A complete GitHub Actions workflow for consumer projects is provided in [`examples/ci/github-actions-consumer.yml`](examples/ci/github-actions-consumer.yml):

```yaml
name: Network Failure Testing (NetReplay)

on:
  push:
    branches: [main, master]
  pull_request:
    branches: [main, master]

permissions:
  contents: read

jobs:
  network-failure-tests:
    name: Automated Network Failure & Regression Gating
    runs-on: ubuntu-latest
    timeout-minutes: 15

    steps:
      - name: Checkout Source Code
        uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: 'npm'

      - name: Start Isolated Toxiproxy Container
        run: |
          docker run -d \
            --name netreplay-toxiproxy \
            -p 127.0.0.1:8474:8474 \
            -p 127.0.0.1:8666:8666 \
            ghcr.io/shopify/toxiproxy:2.12.0

      - name: Start Target Application & NetReplay API
        run: |
          npm run start:app &
          npm run start:netreplay-api &

      - name: Await Service Readiness
        run: |
          for i in $(seq 1 30); do
            if curl -s http://127.0.0.1:3000/health > /dev/null && \
               curl -s http://127.0.0.1:8474/version > /dev/null && \
               curl -s http://127.0.0.1:3100/health > /dev/null; then
              echo "Services ready."
              exit 0
            fi
            sleep 1
          done
          exit 1

      - name: Validate NetReplay CI Configuration
        run: npx netreplay ci validate --config netreplay-ci.json

      - name: Execute Failure Regression Suite
        run: npx netreplay ci run --config netreplay-ci.json --api-url http://127.0.0.1:3100

      - name: Publish Markdown Summary
        if: always()
        run: |
          if [ -f "reports/netreplay-ci-report.md" ]; then
            cat reports/netreplay-ci-report.md >> $GITHUB_STEP_SUMMARY
          fi

      - name: Upload Test Reports
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: netreplay-ci-reports
          path: reports/netreplay-ci-report.*
          retention-days: 14

      - name: Guaranteed Cleanup
        if: always()
        run: docker stop netreplay-toxiproxy || true
```

### 9. Limitations and Prerequisites

- **Network Scope**: NetReplay tests traffic passing through its managed proxy listeners (`:8666`). It does not manipulate the CI host machine's physical network adapters unless explicitly configured with kernel engines like `tc_netem`.
- **Zero Cloud Dependencies**: The CI suite runs completely offline on standard GitHub Actions runners (`ubuntu-latest`), local development workstations, or air-gapped test nodes.

---

## The Complete User Journey

A new contributor or engineer follows this straightforward 10-step journey:

```
  1. Clone Repository        --> git clone https://github.com/MdKaifALam0000/netreplay.git
  2. Preflight Check         --> npm run check:setup
  3. Start Dependencies      --> npm run up (or docker compose up -d test-target toxiproxy)
  4. Initialize Database     --> npm run prisma:migrate
  5. Boot Application        --> npm run dev:api (Terminal 1) & npm run dev:web (Terminal 2)
  6. Confirm Engine Health   --> Open http://127.0.0.1:5173 (confirm Toxiproxy & API cards show Ready)
  7. Run Baseline & Fault    --> Select "Latency Profile (+500ms)" and click Run
  8. Compare & Replay        --> Inspect Latency Timeline chart; click "Replay Snapshot"
  9. Inspect Report          --> Download Markdown or JSON experiment report
 10. Safe Teardown           --> docker compose down
```

---

## First Experiment Tutorial (Step-by-Step)

### Step 1: Preflight Verification
Verify your local environment is ready:
```powershell
npm run check:setup
```
*Expected output: All checks passed (Node LTS, database, and background services confirmed).*

### Step 2: Direct Baseline vs Faulted Proxy Inspection
Run the automated live smoke test to observe fault injection in real-time:
```powershell
npm run test:smoke
```

#### Actual Observed Smoke Test Output:
```text
================================================================
        NetReplay Smoke Test (Powered by ToxiproxyAdapter)      
================================================================
Target Direct URL : http://127.0.0.1:3000
Toxiproxy Listener: http://127.0.0.1:8666
Toxiproxy Control : http://127.0.0.1:8474
Sample Count      : 10 requests per phase
Target Fault      : +500ms downstream latency
----------------------------------------------------------------
[*] Checking readiness for Test Target Server... [READY]
[*] Checking readiness for Toxiproxy Engine... [READY] (v2.12.0)
[+] Proxy 'netreplay-demo' is verified: [::]:8666 -> test-target:3000

Phase                         Success          Min        Median         Mean          Max
------------------------------------------------------------------------------------------
1. Direct Baseline              10/10        3.2 ms         3.7 ms        4.0 ms        6.5 ms
2. Proxy Baseline (Clean)       10/10        3.5 ms         4.0 ms        5.0 ms       10.4 ms
3. Proxy With Injected Fault    10/10      504.0 ms       505.0 ms      508.1 ms      534.6 ms
------------------------------------------------------------------------------------------
Proxy Baseline Median      : 4.00 ms
Fault-Injected Median      : 505.03 ms
Observed Median Delta (Δ)  : +501.03 ms (Threshold: >= 300 ms)
----------------------------------------------------------------
  >>> RESULT: PASS - Network Fault Injection Confirmed! <<<
[*] Cleaning up environment: removing latency toxic via adapter...
[+] Latency toxic removed successfully. Environment restored to clean state.
```

### Step 3: Run the Full 14-Stage E2E Validation Journey
```powershell
npm run test:e2e
```
*Validates the full application stack (adapter, Fastify API, Prisma SQLite, Swagger OpenAPI, snapshot replays, 409 mutex locks, cancellation cleanup, markdown reports, and failure minimization).*

---

## Deterministic Local Test Target

Located in `services/test-target/server.js`, built exclusively using Node.js built-in modules (`node:http`):

| Endpoint | HTTP Method | Parameters | Behavior & Verification |
| :--- | :--- | :--- | :--- |
| `/health` | `GET`, `HEAD` | None | Returns HTTP 200 `{ status: "ok", service: "test-target", uptimeSeconds: ... }`. Used by container healthchecks. |
| `/ok` or `/api/demo` | `GET`, `HEAD` | `?requestId=...` | Returns deterministic HTTP 200 JSON payload with request ID reflection. |
| `/slow` or `/api/slow` | `GET`, `HEAD` | `?ms=150` or `?delay=150` | Simulates internal application processing delay (validated integer, 0-5000 ms). Demonstrates application latency distinct from network latency. |
| `/status/:code` | `GET`, `HEAD` | Route param or `?code=...` | Returns the specified HTTP status code (strictly validated between 200 and 599). |
| `/large` or `/api/large` | `GET`, `HEAD` | `?sizeKb=64` | Returns a deterministic repeated payload of specified size (1-1024 KB). Useful for throughput and bandwidth throttle testing. |

---

## Security Architecture & Defensive Boundaries (Step 16)

NetReplay implements a comprehensive, defense-in-depth security model designed for safe workstation and controlled CI execution:

1. **Loopback Binding (`127.0.0.1`)**: All exposed Docker and local service ports (`3000`, `3100`, `5173`, `8474`, `8666`) bind strictly to `127.0.0.1`. Neither Toxiproxy nor the API is exposed on `0.0.0.0` or public network adapters.
2. **Private Control Boundary**: Port `8474` (Toxiproxy Management) is kept internal. The browser dashboard interacts exclusively with the Fastify REST API (`/api/v1/*`), which validates and mediates all proxy mutations. Direct client configuration of Toxiproxy is blocked.
3. **Server-Side Anti-SSRF Defense (`TargetValidator`)**:
   - Target paths must be relative paths starting with a single forward slash (`/`).
   - Protocol-relative URLs (`//`), Windows UNC paths (`/\`), absolute schemes (`://`), userinfo (`@`), directory traversal (`..`), null bytes (`%00`, `\0`), and CRLF characters are rejected immediately.
   - Cloud metadata IP addresses (`169.254.169.254`, `169.254.170.2`) and their alternate representations (hex, octal, decimal, IPv6-mapped) are blocked.
   - All HTTP probe requests enforce `redirect: 'manual'` preventing redirect-based SSRF hops.
4. **In-Memory Sliding-Window Rate Limiter**:
   - General API routes: 300 requests/minute per client IP.
   - Expensive experiment routes (Runs, Replays, Minimizations, Benchmarks, Comparisons): 30 requests/minute per client IP.
   - Emits standard `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `Retry-After` headers; returns HTTP 429 `TOO_MANY_REQUESTS` on violation.
5. **Comprehensive Browser Security Headers**:
   - API and Nginx web server set defensive headers: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, and `Cross-Origin-Resource-Policy: same-origin`.
6. **Crash Recovery & Stale Resource Detection (`RecoveryService`)**:
   - Before listening, the API checks queued and running jobs, including runs in preparation or collection. It checks for stale faults even with no interrupted rows.
   - Normal cleanup checks the engine-owned IDs. Recovery removes only reserved `nr-<UUIDv4>` faults. Interrupted work receives `INTERRUPTED_BY_CRASH` after verification or `CLEANUP_FAILED` if cleanup fails.
   - Inspect `GET /api/v1/system/recovery`. Retry with `POST /api/v1/system/recovery` when idle. Failed recovery blocks job submission with HTTP 503. Active jobs block recovery with HTTP 409.
7. **Historical Snapshot Immutability**:
   - Experiment replays (`POST /api/v1/runs/:id/replay`) create new independent `Run` records with `replayedFromId` set, preserving original baseline runs and snapshots unaltered.
   - Comparisons and diagnoses operate read-only over historical records.
8. **Logging & Report Redaction**:
   - Fastify Pino logger redacts `authorization`, `cookie`, `x-api-key`, `password`, `secret`, `token`, and `databaseUrl`.
   - Report exports (`reportService`) recursively sanitize snapshots and request details before rendering Markdown or JSON.
9. **Request Size & Connection Limits**: Fastify enforces `bodyLimit: 1048576` (1MB payload cap, returning HTTP 413 `PAYLOAD_TOO_LARGE`) and `connectionTimeout: 30000` (30s).
10. **Concurrency Mutex**: Strict 1-active-experiment lock per proxy. Concurrent execution attempts return HTTP 409 `CONFLICT`.
11. **Container hardening** — Compose publishes ports on loopback, enables `no-new-privileges` and limits each service to 100 processes. The API and test target run as `node`.
12. **Security Documentation**:
    - [SECURITY.md](SECURITY.md): Vulnerability reporting policy & defensive summary.
    - [docs/security/THREAT_MODEL.md](docs/security/THREAT_MODEL.md): Full threat model, asset classification, and attack vector analysis.
    - [docs/security/SECURITY_REVIEW.md](docs/security/SECURITY_REVIEW.md): Detailed vulnerability matrix and remediation verification.

---

## Reliable Fault Cleanup & Recovery

1. **Guaranteed `finally` Blocks**: All experiment runs, benchmark trials, and minimization iterations execute fault cleanup in `finally` blocks.
2. The experiment deadline is `min(120000, requestCount * (requestTimeoutMs + 50) + 10000)` milliseconds.
3. **Cancellation Protection**: In-flight runs cancelled via UI or API abort network requests and trigger immediate fault removal.
4. **Visibility of Cleanup Failures**: If cleanup throws, the run or minimization is **explicitly marked as `failed`** with `errorCode: 'CLEANUP_FAILED'`, and a recovery recommendation is shown. It is **never** silently marked as successful.
5. Stop workers before using emergency cleanup. It preserves unrelated names. See [residual risks](SECURITY.md#residual-risks-and-deployment-assumptions) for single-worker and trusted-network assumptions.
   ```powershell
   npm run clean:faults
   ```

---

## Docker Compose & Container Deployment

NetReplay provides a complete multi-container stack orchestrated via `docker-compose.yml`:

| Service | Container Name | Image / Base | Host Binding | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `test-target` | `netreplay-test-target` | `node:22-alpine` | `127.0.0.1:3000:3000` | Deterministic local HTTP target |
| `toxiproxy` | `netreplay-toxiproxy` | `ghcr.io/shopify/toxiproxy:2.12.0` | `127.0.0.1:8474:8474`<br>`127.0.0.1:8666:8666` | L4/L7 TCP fault proxy engine |
| `api` | `netreplay-api` | `node:22-alpine` (multi-stage) | `127.0.0.1:3100:3100` | Fastify REST API & SQLite persistence |
| `web` | `netreplay-web` | `nginx:1.27-alpine` (multi-stage) | `127.0.0.1:5173:5173` | React Dashboard & SPA web server |

### Local Docker Workflow Commands

```powershell
# 1. Validate Docker Compose configuration
docker compose config

# 2. Build multi-stage container images reproducibly from lockfile
docker compose build

# 3. Start all services in the background
docker compose up -d

# 4. Check container health status
docker compose ps

# 5. Inspect application logs
docker compose logs -f --tail 100

# 6. Stop and remove containers cleanly
docker compose down
```

---

## GitHub Actions CI/CD Pipeline

The continuous integration pipeline ([.github/workflows/ci.yml](.github/workflows/ci.yml)) executes on every push and pull request to `main`:

- **Job 1: Typecheck & Schema Validation**: `npx prisma validate`, `npm run prisma:generate`, `npm run typecheck:api`, `npm run typecheck:web`.
- **Job 2: Toxiproxy Unit Tests**: `npm run test:unit` (37 pure tests).
- **Job 3: Integration, API & Smoke Tests**: Starts Docker services, runs `npm run check:setup`, `npm run test:api` (52 tests), `npm run test:web` (19 tests), `npm run test:integration` (6 tests), `npm run test:smoke` (+500ms delta), `npm run test:e2e` (14 stages), emergency cleanup, and teardown.
- **Job 4: Production Builds & Docker Packaging**: `npm run build:api`, `npm run build:web`, `docker compose config`, `docker compose build`.

---

## Dashboard Pages & Features

| Route | Component | Key Capabilities |
| :--- | :--- | :--- |
| `/` | `OverviewPage` | Live Toxiproxy (:8474) & Fastify (:3100) health cards, total profiles/runs stats, recent runs audit table, one-click quick profile launch, topology and emergency recovery reference. |
| `/profiles` | `ProfilesPage` | Searchable profile grid, tag filtering, profile creation/edit dialogs, delete confirmation with active-run safety checks, quick launch buttons. |
| `/experiments/new` | `ExperimentCreatePage` | Fault composer (latency, timeout, bandwidth, TCP reset), target whitelist selector, live pre-run summary preview, and immediate run scheduler. |
| `/runs` | `RunsPage` | Paginated historical runs table, status filtering (`queued`, `running`, `completed`, `failed`, `cancelled`), bounded polling, one-click snapshot replays, report downloads. |
| `/runs/:id` | `RunDetailsPage` | Live run status badge, median/mean/min/max metrics strip, Recharts latency timeline & distribution charts, request measurement table, lifecycle event log, snapshot inspector, cancel button with confirmation, failure & cleanup failure banner (`CLEANUP_FAILED`), and **"Minimize Failure"** launch button. |
| `/minimizations/:id` | `MinimizationPage` | Progress tracking, status badge, attempts used / budget, elapsed time, side-by-side original vs minimized fault configurations, reduction explanations (removed components, reduced numeric parameters), empirical disclaimer, and complete chronological attempts audit log with cancellation support. |
| `/compare` | `RunComparisonPage` | Side-by-side run picker, automated baseline detection, latency delta calculations ($\Delta$ Median, $\Delta$ Mean), comparative metric variance table, overlaid line chart. |

---

## REST API Contract (`/api/v1`)

- **Health & Engines**: `GET /health`, `GET /api/v1/health`, `GET /api/v1/engines`, `GET /api/v1/engines/toxiproxy`
- **Profiles**: `GET /api/v1/profiles`, `POST /api/v1/profiles`, `GET /api/v1/profiles/:id`, `PATCH /api/v1/profiles/:id`, `DELETE /api/v1/profiles/:id`
- **Runs**: `POST /api/v1/runs`, `GET /api/v1/runs`, `GET /api/v1/runs/:id`, `GET /api/v1/runs/:id/events`, `GET /api/v1/runs/:id/requests`, `POST /api/v1/runs/:id/replay`, `POST /api/v1/runs/:id/cancel`
- **Automatic Failure Minimization**: `POST /api/v1/runs/:id/minimize`, `GET /api/v1/minimizations/:id`, `GET /api/v1/minimizations/:id/attempts`, `POST /api/v1/minimizations/:id/cancel`
- **Failure Diagnosis & Root-Cause Analysis**: `POST /api/v1/runs/:id/diagnose`, `GET /api/v1/runs/:id/diagnosis`, `GET /api/v1/runs/:id/diagnoses`
- **Reports**: `GET /api/v1/runs/:id/report?format=json`, `GET /api/v1/runs/:id/report?format=markdown`
- **Interactive Documentation**: Swagger UI live at `http://127.0.0.1:3100/docs`

---

## Environment Configuration & Secrets Management

Configuration is handled via `.env.example` templates with safe defaults for local development:

```env
# Node Environment
NODE_ENV=development

# Host Port Bindings
TEST_TARGET_PORT=3000
TOXIPROXY_CONTROL_PORT=8474
TOXIPROXY_LISTEN_PORT=8666
API_PORT=3100
API_HOST=127.0.0.1
WEB_PORT=5173

# Database
DATABASE_URL="file:../prisma/dev.db"

# Internal Engine URLs
TOXIPROXY_CONTROL_URL=http://127.0.0.1:8474
TOXIPROXY_PROXY_NAME=netreplay-demo
TEST_TARGET_DIRECT_URL=http://127.0.0.1:3000
TEST_TARGET_PROXY_URL=http://127.0.0.1:8666

# Security & Request Limits
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
REQUEST_BODY_LIMIT_BYTES=1048576
CONNECTION_TIMEOUT_MS=30000
LOG_LEVEL=info

# Frontend Client Public Base URL (never put secrets here)
VITE_API_BASE_URL=http://127.0.0.1:3100
```

---

## Quickstart & PowerShell Commands

### Local Development Setup

```powershell
# 1. Run Preflight Setup Diagnostic Check
npm run check:setup

# 2. Start background infrastructure (test target & Toxiproxy)
npm run up

# 3. Run database migrations
npm run prisma:generate
npm run prisma:migrate

# 4. Start Fastify API (Terminal 1)
npm run dev:api
# Listens on http://127.0.0.1:3100 (Swagger docs at http://127.0.0.1:3100/docs)

# 5. Start React Web Dashboard (Terminal 2)
npm run dev:web
# Listens on http://127.0.0.1:5173

# 6. Emergency fault reset (if an experiment is interrupted)
npm run clean:faults
```

Open your browser to: **`http://127.0.0.1:5173`**

---

## Running Automated Verification & Tests

NetReplay features a comprehensive automated verification suite:

```powershell
# 1. Preflight environment diagnostic check
npm run check:setup

# 2. Complete combined test suite (151 tests across all packages)
npm test

# 3. Toxiproxy Engine Unit Tests (37 tests)
npm run test:unit

# 4. Fastify REST API, Engines & Security Test Suite (93 tests across 9 test suites)
npm run test:api

# 5. React Dashboard Component & Client Suite (21 tests, including benchmark page)
npm run test:web

# 6. Live Integration Suite (6 tests)
npm run test:integration

# 7. Live Network Fault Injection Smoke Test (+500ms delta check)
npm run test:smoke

# 8. Complete 14-Stage End-to-End User Journey
npm run test:e2e

# 9. Research-Grade Benchmark & Evaluation Suite (6 deterministic scenarios)
npm run benchmark

# 10. TypeScript Typechecking
npm run typecheck:api
npm run typecheck:web

# 11. Production Builds
npm run build:api
npm run build:web
```

---

## Dependency & Code Quality Audit

A security audit (`npm audit`) was performed across all workspaces:

- **Audit Findings**:
  - `tinypool` / `@vitest/mocker`: Dev-dependencies used strictly by Vitest for local test execution. Upgrading would require `vitest@5`, which introduces breaking changes to the test suite.
  - `braces` / `postcss-selector-parser`: Dev-dependencies in Tailwind CSS v3 build chain. Resolving requires Tailwind v4, which deprecates existing CSS `@tailwind` configurations.
  - `react-router-dom`: Router v6 dev dependency. Resolving requires React Router v7, which rewrites route definitions.
  - `@fastify/static`: Nested inside `@fastify/swagger-ui`. Resolving requires a major version upgrade.
- **Decision & Rationale**:
  - In accordance with production stability best practices, breaking major upgrades were **not forced**.
  - All application dependencies used in runtime production builds were verified.
  - Development tools are isolated to local testing environments and omitted from production container stages (`npm ci --omit=dev`).

---

## Contributing & Release Hygiene

We welcome contributions to NetReplay! Please read our [CONTRIBUTING.md](CONTRIBUTING.md) guide before submitting pull requests.

- **Issue Templates**: Bug reports and feature requests can be filed using GitHub templates in `.github/ISSUE_TEMPLATE/`.
- **Pull Request Template**: Pull requests should adhere to [.github/pull_request_template.md](.github/pull_request_template.md).
- **Editor Consistency**: Maintained through [.editorconfig](.editorconfig).
- **Clean Git Status**: Zero credentials, `.env` files, or SQLite databases committed.

---

## Troubleshooting & Emergency Recovery Guide

### 1. Lingering Network Faults or Stuck Latency
If an experiment was interrupted abruptly (e.g. process kill) and latency persists:
```powershell
npm run clean:faults
```
*Inspects `netreplay-demo` on Toxiproxy and deletes any active toxics.*

### 2. "Preflight Check Reports Test Target Offline"
- Start the Docker container:
  ```powershell
  docker compose up -d test-target
  ```
- Or run locally:
  ```powershell
  npm run target:start
  ```

### 3. "Toxiproxy Engine Status Shows Offline"
- Check that the Toxiproxy container is running:
  ```powershell
  docker compose ps
  ```
- Verify port 8474 responds:
  ```powershell
  curl.exe http://127.0.0.1:8474/version
  ```
- If stopped, restart:
  ```powershell
  docker compose up -d toxiproxy
  ```

### 4. "Unable to connect to NetReplay API"
- Verify the Fastify API process is running on port 3100 (`npm run dev:api`).
- Verify `VITE_API_BASE_URL` in `apps/web/.env` is set to `http://127.0.0.1:3100`.

### 5. "CORS Error: Origin not allowed"
- The API restricts access to `http://localhost:5173` and `http://127.0.0.1:5173`.
- If accessing from a custom host or port, add it to `CORS_ORIGINS` in your `.env`.

---

## License

NetReplay is open-source software licensed under the [MIT License](LICENSE).
Shopify Toxiproxy is licensed under the MIT License ([Shopify/toxiproxy](https://github.com/Shopify/toxiproxy)).
