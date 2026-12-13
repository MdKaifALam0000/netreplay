# NetReplay Security Review Document

This document records the findings identified during the security review of NetReplay (Step 16: Security Hardening & Production Readiness). Each finding details the severity, affected component, reproduction conditions, recommended fix, and verification method.

> [!NOTE]
> NetReplay is designed for safe local developer workstations and controlled staging/CI environments. This document reflects engineering security hardening and threat mitigation, not a commercial third-party compliance certification.

---

## Findings Matrix

| ID | Finding | Severity | Component | Status |
|---|---|---|---|---|
| **SEC-01** | Arbitrary path traversal & SSRF vector via target path overrides | **High** | `TargetConfigDetailsSchema`, `validateTargetPath` | **Resolved** |
| **SEC-02** | Cloud metadata / loopback bypass via alternate IP representations | **High** | `apps/api/src/services/target-validator.ts` | **Resolved** |
| **SEC-03** | Blind HTTP redirect-following in probe execution | **Medium** | `apps/api/src/services/experiment-runner.ts` | **Resolved** |
| **SEC-04** | Dangling network faults and toxic state after process crash | **High** | `apps/api/src/services/recovery-service.ts` | **Resolved** |
| **SEC-05** | API resource exhaustion via unconstrained concurrent experiment dispatch | **Medium** | `apps/api/src/plugins/rate-limit.ts` | **Resolved** |
| **SEC-06** | Potential credential & authorization token leakage in reports and logs | **Medium** | `apps/api/src/services/report-service.ts`, `app.ts` | **Resolved** |
| **SEC-07** | Toxiproxy control-plane exposed outside loopback boundary | **High** | `docker-compose.yml`, `apps/api/src/config.ts` | **Resolved** |
| **SEC-08** | Missing browser defensive headers on API and Web frontends | **Low** | `apps/api/src/app.ts`, `apps/web/nginx.conf` | **Resolved** |
| **SEC-09** | Unbounded experiment execution time under heavy fault latency | **Medium** | `apps/api/src/services/experiment-runner.ts` | **Resolved** |
| **SEC-10** | Database state mutation during historical run replay | **Medium** | `apps/api/src/services/run-service.ts` | **Resolved** |

---

## Detailed Findings

### SEC-01: Arbitrary Path Traversal & SSRF Vector via Target Path
- **Severity**: High
- **Affected Component**: `apps/api/src/schemas/profile.ts`, `apps/api/src/schemas/scenario.ts`, `apps/api/src/services/target-validator.ts`
- **Reproduction Conditions**:
  Submitting a profile, scenario, or benchmark targeting `//169.254.169.254/latest/meta-data`, `/\internal-router`, `../../etc/passwd`, or userinfo `@malicious-host`.
- **Recommended Fix**:
  Implement a strict `validateTargetPath` function validating that target paths:
  1. Start with a single forward slash `/`.
  2. Reject protocol-relative (`//`) and backslash (`/\` or `\\`) characters.
  3. Reject userinfo `@` characters.
  4. Reject directory traversal sequences (`..`).
  5. Reject null bytes (`\0`, `%00`) and control characters (`\r`, `\n`).
  6. Enforce a maximum path length of 200 characters.
- **Verification Method**:
  Run unit test suite `apps/api/test/security-hardening.test.ts` (Anti-SSRF Target Validation tests).

---

### SEC-02: Cloud Metadata & Private Network Bypass via Alternate IP Formats
- **Severity**: High
- **Affected Component**: `apps/api/src/services/target-validator.ts`
- **Reproduction Conditions**:
  Submitting URLs or paths attempting to reach cloud metadata (AWS/GCP/Azure) or internal IPs using decimal (`2852039166`), hexadecimal (`0xa9fe0000`), octal, or IPv6-mapped IPv4 representations (`::ffff:169.254.169.254`).
- **Recommended Fix**:
  Add regex detection patterns in `validateTargetPath` and `isApprovedDestination` rejecting alternate IP representations and canonical cloud metadata CIDR blocks (`169.254.169.254`, `169.254.170.2`).
- **Verification Method**:
  Run `Anti-SSRF Target Validation > rejects alternate representations of cloud metadata addresses` in `test/security-hardening.test.ts`.

---

### SEC-03: Blind HTTP Redirect-Following in Probe Execution
- **Severity**: Medium
- **Affected Component**: `apps/api/src/services/experiment-runner.ts`, `minimization-evaluator.ts`, `benchmark-runner.ts`
- **Reproduction Conditions**:
  A test target endpoint returns HTTP 301/302 pointing to an unapproved internal address (e.g. `http://169.254.169.254/`). Node.js 20+ `fetch` defaults to following redirects automatically.
- **Recommended Fix**:
  Explicitly configure `redirect: 'manual'` on all HTTP probe `fetch()` calls. If a redirect status (301, 302, 307, 308) is received, record it as a redirect response without following the `Location` header to external destinations.
- **Verification Method**:
  Code review and automated execution in `test/security-hardening.test.ts`.

---

### SEC-04: Dangling Network Faults and Toxic State After Process Crash
- **Severity**: High
- **Affected Component**: `apps/api/src/services/recovery-service.ts`, `apps/api/src/server.ts`
- **Reproduction Conditions**:
  The API process terminates abruptly (SIGKILL, container crash, host power event) during an active experiment with injected 2000ms latency or connection resets. On restart, the proxy retains active faults, degrading downstream tests.
- **Recommended Fix**:
  1. Implement `RecoveryService.performStartupRecovery()`.
  2. Before listening, check queued and active jobs, including preparation and collection.
  3. Check Toxiproxy even when there are no jobs. Remove reserved UUID faults and verify the remaining list.
  4. Transition interrupted experiments to `status: failed`, `errorCode: INTERRUPTED_BY_CRASH`.
  5. If cleanup fails or the engine is unavailable, record `CLEANUP_FAILED`. Readiness and job submission return 503 until an idle recovery succeeds.
  6. Expose recovery status via `GET /api/v1/system/recovery` and manual trigger via `POST /api/v1/system/recovery`.
- **Verification Method**:
  Run `Crash Recovery & Stale Resource Detection` tests in `test/security-hardening.test.ts`.

---

### SEC-05: API Resource Exhaustion via Unconstrained Concurrent Requests
- **Severity**: Medium
- **Affected Component**: `apps/api/src/plugins/rate-limit.ts`, `apps/api/src/app.ts`
- **Reproduction Conditions**:
  A script sends hundreds of rapid requests to `/api/v1/runs`, `/replay`, or `/minimize`, causing memory exhaustion, SQLite locks, or proxy mutex thrashing.
- **Recommended Fix**:
  Implement an in-memory sliding-window rate limiter plugin with:
  1. General API limit: 300 requests/minute.
  2. Expensive operations limit: 30 requests/minute for experiment dispatches.
  3. Automatic emitting of `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `Retry-After` headers.
  4. Return HTTP 429 `TOO_MANY_REQUESTS` on violation.
- **Verification Method**:
  Run `Rate Limiting & Abuse Prevention` tests in `test/security-hardening.test.ts`.

---

### SEC-06: Potential Credential Leakage in Reports and Structured Logs
- **Severity**: Medium
- **Affected Component**: `apps/api/src/services/report-service.ts`, `apps/api/src/app.ts`
- **Reproduction Conditions**:
  A profile or request contains authentication tokens in headers (`Authorization`, `x-api-key`, `Cookie`). When exporting Markdown or JSON reports, secrets are displayed in plaintext.
- **Recommended Fix**:
  1. Apply `redact` to nested JSON output and report data. Mask recognized secret keys, query credentials, URL credentials and common authentication patterns before rendering.
  2. Configure Pino logger redaction paths in `apps/api/src/app.ts` covering request/response headers and configuration fields.
- **Verification Method**:
  Run `Sensitive Data Redaction in Reports` tests in `test/security-hardening.test.ts`.

---

### SEC-07: Toxiproxy Control-Plane Exposed Outside Loopback Boundary
- **Severity**: High
- **Affected Component**: `docker-compose.yml`, `apps/api/src/config.ts`
- **Reproduction Conditions**:
  Binding Docker ports `8474:8474` and `3100:3100` to `0.0.0.0` allows any host on the local network or untrusted containers to alter proxy rules or trigger toxic injection.
- **Recommended Fix**:
  1. In `docker-compose.yml`, strictly bind all host ports to loopback (`127.0.0.1:8474:8474`, `127.0.0.1:3100:3100`, `127.0.0.1:5173:80`, `127.0.0.1:3000:3000`).
  2. In `apps/api/src/config.ts`, default `API_HOST` to `127.0.0.1`.
  3. Apply `security_opt: [ "no-new-privileges:true" ]` and `pids_limit: 100` on all compose services.
- **Verification Method**:
  Inspect `docker-compose.yml` and run `npm run check:setup`.

---

### SEC-08: Missing Defensive Browser Headers on API and Web Frontends
- **Severity**: Low
- **Affected Component**: `apps/api/src/app.ts`, `apps/web/nginx.conf`
- **Reproduction Conditions**:
  Responses from the API or Nginx lack security headers, leaving clients susceptible to clickjacking, MIME sniffing, or cross-origin embedding.
- **Recommended Fix**:
  Add defensive security headers across API (`@fastify/cors` + custom headers hook) and Web (`nginx.conf`):
  - `Content-Security-Policy: default-src 'self'; ...`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
  - `Cross-Origin-Opener-Policy: same-origin`
  - `Cross-Origin-Resource-Policy: same-origin`
- **Verification Method**:
  Run `Enhanced Security Headers` in `test/security-hardening.test.ts` and inspect `nginx.conf`.

---

### SEC-09: Unbounded Experiment Execution Time Under Heavy Latency
- **Severity**: Medium
- **Affected Component**: `apps/api/src/services/experiment-runner.ts`
- **Reproduction Conditions**:
  An experiment is configured with 100 requests and high latency/timeouts, causing the runner to hang indefinitely if the backend or proxy stops responding.
- **Recommended Fix**:
  1. Calculate dynamic execution deadline based on `(requestCount * requestTimeoutMs) + 15,000ms`, capped at a hard maximum of 120,000ms.
  2. Use an overall deadline timer that cancels remaining requests and triggers emergency toxic cleanup in a `finally` block.
- **Verification Method**:
  Code review and integration tests.

---

### SEC-10: Database State Mutation During Historical Run Replay
- **Severity**: Medium
- **Affected Component**: `apps/api/src/services/run-service.ts`
- **Reproduction Conditions**:
  Replaying a past run (`POST /api/v1/runs/:id/replay`) inadvertently overwrites the source run record or its configuration snapshot.
- **Recommended Fix**:
  Replay creates a completely new `Run` record with `replayedFromId` set to the original ID, leaving the original run row and its `configSnapshot` untouched.
- **Verification Method**:
  Run `Source Run Immutability` test in `test/security-hardening.test.ts`.

## Local verification on 2026-12-13

The results apply to the single-worker Docker Compose deployment described in [SECURITY.md](../../SECURITY.md#residual-risks-and-deployment-assumptions).

| Requirement | Check and result |
|---|---|
| API binding | Host publishes 3100 on IPv4 loopback. The container listens on its bridge interface. |
| Approved targets | Profile validation tests and live rejection of an absolute target passed. The proxy upstream was `test-target:3000`. |
| Private control plane | Docker published 8474 on IPv4 loopback. Trusted bridge peers retain access. |
| Resource limits | Validation, rate limits, request bounds and concurrency tests passed. Overlapping live work returned 409. |
| Ownership | A restart preserved an unrelated test fault and cleared one reserved UUID fault with no pending jobs. The test removed its own remaining fixture. |
| Redaction | Nested values, encoded query keys, URL credentials, report headers and diagnostic strings passed regression tests. |
| Interruptions | Automated tests covered interrupted and queued jobs, failed cleanup and retry. Manual recovery during a live run returned 409. |
| Docker isolation | All four services had a PID cap of 100, no-new-privileges enabled and privileged mode disabled. |
| Tests | 39 adapter and validation tests, 178 API tests, 29 web tests, 70 CLI tests and six integration results passed. Smoke measured +501.17 ms against a +300 ms minimum. All 14 end-to-end stages passed locally and over live HTTP. |
| Residual risks | The policy and threat model document local trust, naming conventions, raw SQLite records and unavailable dependencies. |

### Upgrade and verification

1. Wait for all jobs to finish. The previous version could clear all faults on shutdown. Do not upgrade a proxy shared with other workloads.
2. Back up persistent data. Run `docker compose up -d --build --wait`. Migration `20261213000000_complete_experiment_schema` creates missing benchmark, trial, diagnosis and comparison tables and indexes. It preserves existing rows and does not rewrite existing table definitions. A fresh migration had no Prisma schema differences. The existing volume retained all 40 runs across the upgrade.
3. Verify `GET /api/v1/health` and `GET /api/v1/system/recovery`. If the sweep failed, restore connectivity and retry `POST /api/v1/system/recovery` while idle.
4. For repeatable tests, select a disposable SQLite database through `DATABASE_URL`, deploy Prisma migrations, then run `npm run build:api`, `npm test`, `npm run test:integration`, `npm run test:smoke` and `npm run test:e2e` sequentially against an idle local proxy. The end-to-end command builds its own Fastify instance. A separate live HTTP check exercised the deployed API.
