# NetReplay Threat Model & Attack Surface Analysis

## 1. System Overview & Deployment Model

NetReplay is an open-source network failure reproduction and chaos testing platform. It injects controlled network faults (latency, packet loss, bandwidth limits, TCP resets, timeouts) into simulated test traffic using Shopify Toxiproxy and Linux `tc-netem` engines.

### Deployment Assumptions & Target Environment
- **Primary Deployment Mode**: Local developer workstation (Docker Compose, loopback-only binding).
- **Secondary Deployment Mode**: Dedicated, isolated Staging/CI test runner environment.
- **Explicit Anti-Goal**: NetReplay is **not** a multi-tenant public cloud SaaS. It is not intended to be exposed directly to the public Internet without VPN/SSO and network perimeter controls.

---

## 2. Asset Classification

| Asset | Description | Sensitivity / Impact |
|---|---|---|
| **Host Operating System** | Workstation or CI runner executing Docker containers and Node processes | **Critical**: Host takeover or unauthorized file modification |
| **Engine Control Plane** | Shopify Toxiproxy HTTP REST API (`:8474`) | **Critical**: Arbitrary proxy manipulation or port listening |
| **Internal Network / Services** | Local network, Docker bridge (`172.x`), cloud metadata services (`169.254.169.254`) | **Critical**: SSRF, metadata token theft, pivot to private services |
| **Experiment Database** | Local SQLite (`dev.db`) storing profiles, scenarios, runs, events, diagnoses | **High**: Data tampering, test report spoofing, history deletion |
| **Application Logs & Reports** | Pino structured logs, Markdown and JSON test summary exports | **Medium**: Accidental credential, auth token, or cookie exposure |
| **Proxy Traffic Pipe** | Proxied application port (`:8666`) | **Medium**: Traffic inspection or denial of service on test targets |

---

## 3. Trust Boundaries & Entry Points

```
+-----------------------------------------------------------------------------------------+
|                                  UNTRUSTED / EXTERNAL BOUNDARY                           |
|  - Malicious CI pull request definitions                                                |
|  - Malformed HTTP payloads / oversized requests                                          |
|  - Untrusted URLs / SSRF payloads                                                        |
+-----------------------------------------------------------------------------------------+
                                           |
                                           v
+-----------------------------------------------------------------------------------------+
| TRUST BOUNDARY 1: Web & API Ingress (127.0.0.1:3100, 127.0.0.1:5173)                    |
| - Bound to loopback interface only                                                      |
| - Fastify Zod schema validation & body length capping (1MB)                             |
| - In-memory sliding window rate limiter (300 req/min general, 30 req/min expensive)     |
| - Strict CORS policy & hardened defensive headers (CSP, COOP, CORP, Permissions-Policy) |
+-----------------------------------------------------------------------------------------+
                                           |
                                           v
+-----------------------------------------------------------------------------------------+
| TRUST BOUNDARY 2: Target Validation & Anti-SSRF (TargetValidator)                       |
| - Rejects non-relative paths, protocol-relative (//), UNC (/\), scheme (://)            |
| - Rejects userinfo (@), directory traversal (..), null bytes (%00), CRLF                |
| - Rejects cloud metadata (169.254.169.254, hex, octal, decimal, IPv6-mapped)            |
| - Enforces redirect: 'manual' on all HTTP test probes                                    |
+-----------------------------------------------------------------------------------------+
                                           |
                                           v
+-----------------------------------------------------------------------------------------+
| TRUST BOUNDARY 3: Fault Engine & Toxiproxy Control Plane (127.0.0.1:8474)                |
| - Isolated to local loopback; never exposed to public interface                         |
| - Concurrency Mutex: strictly 1 experiment at a time per proxy target                    |
| - Normal cleanup uses issued IDs. Recovery matches reserved UUIDs on a dedicated proxy. |
| - Runners attempt cleanup in finally blocks. Startup recovery verifies the result.      |
+-----------------------------------------------------------------------------------------+
                                           |
                                           v
+-----------------------------------------------------------------------------------------+
| TRUST BOUNDARY 4: Persistence Layer (SQLite / Prisma)                                   |
| - WAL journal mode, parameterized queries via Prisma ORM                                |
| - Historical run immutability: Replays & comparisons create new isolated records        |
| - Foreign key constraints & indexed queries                                              |
+-----------------------------------------------------------------------------------------+
```

---

## 4. Threat Scenarios & Mitigations

### Threat 1: Server-Side Request Forgery (SSRF) & Internal Network Scanning
- **Threat Actor**: User submitting an experiment with a maliciously crafted target configuration.
- **Attack Vector**: Specifying targets such as `http://169.254.169.254/latest/meta-data/iam/security-credentials/`, `http://192.168.1.1/admin`, or using decimal IP notation (`http://2852039166/`).
- **Impact**: Exfiltration of cloud provider IAM tokens, scanning of private network services, or unauthorized internal administrative actions.
- **Mitigation in NetReplay**:
  - `validateTargetPath` enforces that target paths must be relative paths starting with a single `/`.
  - Protocol-relative URLs (`//`), Windows UNC paths (`/\`), absolute schemes (`://`), userinfo `@`, directory traversal (`..`), and null bytes (`%00`, `\0`) are rejected immediately.
  - Alternate representations of cloud metadata addresses (decimal, hex, octal, IPv6-mapped) are explicitly matched and rejected.
  - Probe requests enforce `redirect: 'manual'` preventing redirect-based SSRF hops.
  - Traffic is routed strictly through approved proxy/direct test targets (`127.0.0.1:8666` / `127.0.0.1:3000`).

---

### Threat 2: Command Injection & Arbitrary Code Execution
- **Threat Actor**: Attacker attempting to exploit engine commands or shell execution.
- **Attack Vector**: Injecting shell metacharacters (`;`, `&&`, `|`, `` ` ``) into engine parameters, proxy names, or scenario overrides.
- **Impact**: Remote code execution on the host runner.
- **Mitigation in NetReplay**:
  - Zero shell execution in HTTP probe flows and Toxiproxy engine communications. All Toxiproxy operations use typed HTTP REST calls via standard HTTP clients.
  - The `tc-netem` engine (where used) strictly parameterizes all arguments and passes arrays to `execFile` without shell interpolation (`shell: false`).
  - Strict Zod schema typing: numeric parameters (`latencyMs`, `rateKbps`, `lossPercentage`) are coerced and validated as bounded integers/floats.

---

### Threat 3: Unauthorized Toxiproxy Control-Plane Access
- **Threat Actor**: External network entity or untrusted process on the host.
- **Attack Vector**: Directly communicating with Toxiproxy's administrative control port `:8474` to create unauthorized listening proxies or disrupt networking.
- **Impact**: Uncontrolled port listening, traffic redirection, host-wide network disruption.
- **Mitigation in NetReplay**:
  - In `docker-compose.yml`, Toxiproxy port `8474` is bound strictly to `127.0.0.1:8474:8474` (not `0.0.0.0:8474`).
  - Toxiproxy control-plane endpoints are never exposed or proxied through the public Fastify API.
  - Containers run with `security_opt: [ "no-new-privileges:true" ]` and `pids_limit: 100`.

---

### Threat 4: Dangling Faults & Stale Proxy State Across Crashes
- **Threat Actor**: Ungraceful termination (SIGKILL, host reboot, unhandled exception).
- **Attack Vector**: Experiments leave toxic faults (e.g. 5000ms latency or connection reset) active in Toxiproxy after the runner dies, corrupting subsequent developer or CI tests.
- **Impact**: Cascading test failures across other pipelines, confusion, and loss of test reliability.
- **Mitigation in NetReplay**:
  - `RecoveryService` executes on API startup before accepting incoming traffic.
  - Recovery checks queued and active jobs, sweeps the reserved UUID namespace even when the queue is empty, and verifies removal. Failed recovery blocks new jobs until an idle retry succeeds.
  - Experiment, benchmark and minimization runners attempt cleanup before releasing their active slots.
  - Stop all workers before using `npm run clean:faults`. Other names are left untouched.

---

### Threat 5: Resource Exhaustion & Denial of Service (DoS)
- **Threat Actor**: Malicious or misconfigured automated client bombarding the API.
- **Attack Vector**: Flooding `/api/v1/runs`, `/replay`, or `/minimize` with requests, spawning thousands of concurrent proxy operations or consuming unlimited memory with huge payloads.
- **Impact**: Node.js event-loop starvation, SQLite lock contention, or memory crash.
- **Mitigation in NetReplay**:
  - In-memory sliding-window rate limiter:
    - General routes: 300 requests/minute per client IP.
    - Expensive operations: 30 requests/minute per client IP.
    - Emits `Retry-After`, `X-RateLimit-Limit`, and `X-RateLimit-Remaining` headers.
  - Request body size limit enforced at 1MB (`REQUEST_BODY_LIMIT_BYTES`).
  - Concurrency Mutex: strictly 1 active experiment, minimization, or benchmark is permitted at a time. Simultaneous attempts receive HTTP 409 `CONFLICT`.
  - Execution Deadline Timer: bounded execution based on `(requestCount * timeoutMs) + 15,000ms`, capped at 120s max.

---

### Threat 6: Information Disclosure in Logs and Exported Reports
- **Threat Actor**: Unauthorized observer viewing application logs, CI artifacts, or downloaded reports.
- **Attack Vector**: User includes sensitive headers (`Authorization: Bearer <token>`, `Cookie: session=<id>`, `x-api-key: <key>`) in profile definitions or request bodies.
- **Impact**: Credential exposure to unauthorized developers or public CI logs.
- **Mitigation in NetReplay**:
  - Pino structured logger uses custom redaction rules covering `headers.authorization`, `headers.cookie`, `headers['x-api-key']`, `password`, `secret`, `token`, and `databaseUrl`.
  - `ReportService` implements `sanitizeSnapshot` and `sanitizeDetails` recursively stripping credentials from generated JSON and Markdown reports.

---

### Threat 7: Historical Experiment State Tampering
- **Threat Actor**: Inadvertent code path or user modifying completed experiment data.
- **Attack Vector**: Replaying an experiment mutates the original baseline run, invalidating historical trend comparisons or diagnosis reports.
- **Impact**: Invalid audit trails and false regression diagnoses.
- **Mitigation in NetReplay**:
  - Historical run snapshots are immutable.
  - Replay endpoints (`POST /api/v1/runs/:id/replay`) create new `Run` records with `replayedFromId` set, preserving the original run record and its `configSnapshot` unaltered.
  - Comparison and Diagnosis engines operate read-only over historical records.

---

## 5. Security Architecture Summary

```
+-----------------------------------------------------------------------------+
| Layer                  | Defense Mechanism                                  |
|------------------------|----------------------------------------------------|
| Network Layer          | Loopback-only binding (127.0.0.1)                  |
| Container Layer        | no-new-privileges:true, pids_limit: 100, non-root  |
| Transport & Headers    | CSP, COOP, CORP, Permissions-Policy, nosniff, DENY |
| HTTP & API Gateway     | 1MB body limit, Fastify Zod parsing, Rate Limiting |
| Anti-SSRF              | Strict relative path enforcement, IP/scheme blocks |
| Engine Safety          | Mutex locking, scoped teardown, startup recovery   |
| Data & Reporting       | Secret redaction, WAL SQLite, immutable replays   |
+-----------------------------------------------------------------------------+
```

## Trust assumptions for recovery and exports

A single API process controls a dedicated proxy. On restart, reserved IDs stand in for the lost in-memory ownership set. Any process with control-plane access can interfere with that convention. Use trusted host accounts and network peers only.

Treat raw database records and backups as private. The service masks recognized credentials at output time, but cannot recognize arbitrary secrets in prose. See [residual risks](../../SECURITY.md#residual-risks-and-deployment-assumptions).
