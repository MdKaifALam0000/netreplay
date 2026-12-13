# Security Policy

## Supported Versions

NetReplay is actively developed and maintained. Security patches are applied to the active development branch (`main`).

| Version | Supported          |
| ------- | ------------------ |
| 1.0.x   | :white_check_mark: |
| < 1.0.0 | :x:                |

---

## Reporting a Vulnerability

We take the security and safety of NetReplay seriously. Because NetReplay operates network chaos tools (Shopify Toxiproxy, Linux `tc-netem`) capable of manipulating traffic, defensive boundaries are strictly enforced.

If you believe you have discovered a security vulnerability in NetReplay, please report it responsibly:

1. **Do not** report security vulnerabilities via public GitHub issues, discussions, or pull requests.
2. Submit a private vulnerability report via GitHub Security Advisories or email the maintainers directly at `security@netreplay.local`.
3. Include the following details in your report:
   - Component affected (API, Web, CLI, Toxiproxy Adapter, Runner)
   - Step-by-step reproduction instructions or proof-of-concept
   - Potential impact and severity assessment
   - Suggested remediation (if known)
4. We acknowledge reports within 48 hours and coordinate a coordinated disclosure timeline.

---

## Security Architecture & Defensive Controls (Step 16)

NetReplay incorporates multi-layered defensive security controls designed for safe workstation and CI execution:

### 1. Loopback-Only Network Binding
Compose publishes these host ports on loopback. Inside Docker the API listens on all container interfaces. The standalone API defaults to loopback.
- API Server: `127.0.0.1:3100`
- Web Dashboard: `127.0.0.1:5173`
- Toxiproxy Control API: `127.0.0.1:8474`
- Toxiproxy Traffic Proxy: `127.0.0.1:8666`
- Mock Test Target: `127.0.0.1:3000`

The API does not forward the control plane. Host processes and Compose network peers can reach it. Only attach trusted containers.

### 2. Server-Side Anti-SSRF & Target Validation
To prevent NetReplay from becoming an open proxy or internal network scanner:
- Targets must be relative paths starting with a forward slash (`/`).
- Protocol-relative URLs (`//`), Windows UNC paths (`/\`), and explicit schemes (`://`) are rejected.
- Directory traversal sequences (`..`), userinfo spoofing (`@`), control characters, and null bytes (`%00`) are blocked.
- Cloud metadata IP addresses (`169.254.169.254`, `169.254.170.2`) and their alternate representations (hex, octal, decimal, IPv6-mapped) are detected and blocked.
- All HTTP probe requests enforce `redirect: 'manual'` preventing redirect-based SSRF hops.

### 3. Fault-Engine Isolation & Concurrency Locking
- **Strict Concurrency Mutex**: Only **1** experiment, failure minimization, or benchmark may execute simultaneously per proxy target. Conflicting operations receive HTTP 409 `CONFLICT`.
- The API chooses a random `nr-<UUIDv4>` name for each fault. Normal cleanup removes only IDs recorded by the engine and checks the proxy again. Foreign faults stay in place.
- Runners attempt cleanup in `finally`. Failed cleanup marks the job failed. A hard process stop requires recovery.

### 4. Crash Recovery & Stale Resource Detection
In the event of an ungraceful API termination (SIGKILL, container crash, host reboot):
- Before listening, the API checks queued and running jobs, including runs in preparation or collection. It checks the proxy even if no interrupted jobs exist.
- Recovery removes only reserved `nr-<UUIDv4>` faults. After verification, interrupted jobs receive `INTERRUPTED_BY_CRASH`. If cleanup cannot be verified, they receive `CLEANUP_FAILED` and new submissions return HTTP 503 until recovery succeeds.
- Status is inspectable via `GET /api/v1/system/recovery` and manually triggerable via `POST /api/v1/system/recovery`.

### 5. In-Memory Rate Limiting & Abuse Prevention
An in-memory sliding-window rate limiter prevents event-loop starvation and resource exhaustion:
- General API requests: Capped at **300 requests/minute** per IP.
- Expensive operations (Runs, Replays, Minimizations, Benchmarks, Comparisons): Capped at **30 requests/minute** per IP.
- Standard `Retry-After`, `X-RateLimit-Limit`, and `X-RateLimit-Remaining` headers are included on all responses.

### 6. Sensitive Data Protection & Redaction
- Pino structured logger redacts authorization headers, bearer tokens, cookies, passwords, and database connection strings.
- JSON responses and experiment reports recursively mask recognized credential fields, common query credentials, URL userinfo and authorization patterns. Request logs use route templates.

### 7. Container Hardening
- Compose enables `no-new-privileges` for all services. The API and test target use the Node user. This option prevents privilege gain and does not change the starting UID.
- Containers are restricted with `pids_limit: 100` to prevent fork bomb denial of service.
- Base images use official, LTS Node.js and Alpine runtimes.

---

## Safe Operation Guidelines

1. **Keep Ports on Loopback**: Do not bind `docker-compose.yml` ports to `0.0.0.0` unless deployed in an isolated test subnet behind mutual TLS or VPN.
2. **Dedicated Test Networks**: Run chaos tests exclusively against designated test containers and staging APIs, never production databases or payment gateways.
3. If recovery fails, check `GET /api/v1/system/recovery`, restore connectivity and issue `POST /api/v1/system/recovery` while idle. Active jobs return 409. Verify `outcome.engineHealthy` and readiness. If the API is offline, stop workers before using the reset command.
   ```bash
   npm run clean:faults
   ```

## Residual risks and deployment assumptions

- Use one API process per dedicated proxy. Locks, ownership tracking and rate limits are process-local. Separate CLI tools and other replicas do not share these locks.
- The control service trusts local callers. The reserved name identifies ownership during restart by convention without cryptographic authentication. Never reuse it for other tools. Older unmarked faults require manual inspection. Unrelated faults can affect measurements.
- Keep configuration, the Docker network and SQLite storage private. Loopback binding does not isolate other local users. Shared networks require authenticated access controls.
- Redaction protects presentation. Replay data persists in SQLite. Arbitrary free text, unusual encodings and unknown credential names can evade masking. Use synthetic data only and protect backups and exported files.
- A hard stop, unavailable proxy or database error may delay cleanup. Check recovery status before resuming. The sweep covers the configured Toxiproxy instance only.
