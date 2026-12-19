# Distributed checkout lab

A caller sees a 502 after placing an order. Did the payment fail? Open the payment ledger and compare its timestamps with the order service's request spans. This lab makes that question reproducible without real transactions or outside dependencies.

## Run locally

Use Docker Desktop with Linux containers or a Docker engine with Compose 2.24.4+ supporting `!override`, and Node 22+ with npm. From the repository root in PowerShell, run the following commands. POSIX shells can use npm in place of npm.cmd.

```powershell
npm.cmd ci
npm.cmd ci --prefix apps/api
npm.cmd run build:cli
npm.cmd run demo:up
npm.cmd run demo:health
$env:NETREPLAY_API_URL = 'http://127.0.0.1:13100'
npm.cmd run cli -- checkout list
npm.cmd run cli -- checkout run baseline
npm.cmd run cli -- checkout run response-loss --json
npm.cmd run cli -- checkout compare notification
npm.cmd run cli -- checkout minimize compound --json
```

With the main dashboard running, open [Distributed checkout](http://localhost:5173/checkout). Select **Missing payment acknowledgement**, keep **resilient** and start the experiment. Expand the request timeline and the ledger. Match the trace ID and request IDs to the payment attempts. Compare the charge count, refund status, order history and cleanup events. A missing acknowledgement can leave the coordinator uncertain even if a refund reached the payment service.

Run these separately on an idle lab. Allow a minute between batches if you reach the API rate limit.

```powershell
npm.cmd --prefix apps/api test -- checkout
npm.cmd run verify:distributed
npm.cmd run benchmark:distributed
npm.cmd run release:check
```

The benchmark writes a timestamped JSON file in `release/`. A command that completes a faulted experiment successfully can still report failed orders. The verifier checks application outcomes and exits nonzero on unexpected results. To inspect a saved job use `npm.cmd run cli -- checkout show <id> --json`. To stop the demo use `npm.cmd run demo:down`. This retains both volumes. Close the PowerShell session or clear the temporary API URL before using the ordinary CLI again.

## Architecture and isolation

The separate project `nrcheckout` merges the standard Compose file with `compose.checkout.yml`. It publishes only the API and dashboard on loopback. The ordinary target and its separate Toxiproxy stay available inside the project. Default installations do not enable checkout routes. The main dashboard keeps checkout at /checkout on port 5173. Only checkout requests go directly to the demo API at 127.0.0.1:13100. Main dashboard health and ordinary runs use the main API. The standalone [demo dashboard](http://localhost:15173/checkout) uses its own Nginx proxy when the main stack is off. Never expose the API or the demo to an untrusted network.

| Connection | Listener on links | Proxy | Fixed upstream |
| --- | --- | --- | --- |
| gateway-to-order | 8701 | checkout-order | order:3000 |
| order-to-payment | 8702 | checkout-payment | payment:3000 |
| order-to-inventory | 8703 | checkout-inventory | inventory:3000 |
| order-to-notification | 8704 | checkout-notification | notification:3000 |

The gateway and order service occupy separate internal networks. Payment, inventory and notification share a third internal network. Only the proxy and NetReplay API join all three. Health checks and ledger reads are observation paths. Checkout calls, including refunds and releases, use the assigned TCP listeners. The proxy control interface has no published port. This trusts the demo containers, which share access to a SQLite volume. Use one API replica and one process per service. The file is an observation ledger with a single writer per service role. This is a local simulator, with no database or tenant isolation against a compromised container.

The API creates missing listeners and refuses conflicting mappings. It uses the engine registry for validation and one Toxiproxy engine per link. The runner records exact generated fault names before dispatch. A failed installation triggers cleanup of all attempted links. A surviving journal blocks new runs until startup recovery. Restart the demo API to retry recovery and inspect the resulting report. Never reset all proxies. Historical reports and synthetic state accumulate on disk.

## Transaction semantics

Each trial starts with a new UUID namespace, eight synthetic books and a fixed price of 4,200 simulated cents. The pair of namespace and order ID is also the idempotency key. Each HTTP attempt has its own request ID. A repeated order reads the stored state. Each service makes its local decision and commits synchronously before replying. No charge or notification leaves the lab.

- Gateway validates the input and propagates the trace. Its HTTP result represents the caller's experience.
- Order follows PENDING → INVENTORY_RESERVED → PAYMENT_PENDING → PAYMENT_COMPLETED → CONFIRMED. On reservation or payment failure, basic goes to FAILED. Resilient enters COMPENSATION_PENDING and can reach CANCELLED after the necessary refund and release acknowledgements. A call rejected before dispatch needs no compensation.
- Inventory reserves a single unit if available and records stock after each attempt. A released key cannot reserve again. Payment records attempts independently of successful charges. Refunding a missing charge voids that key. Notification records deliveries and duplicates. A connection failure before arrival appears only in caller spans.
- Basic uses one attempt. A failed receipt can produce a gateway error after confirmation. Resilient waits for notification attempts but isolates their failures from checkout success. It retries eligible operations at most twice with 20 and 40 ms base delays plus deterministic order-index jitter. Leaf calls time out at 260 ms, gateway-to-order at 4.2 seconds and the workload at 5 seconds per request. Compensation is single-attempt.
- Per-trial, per-dependency breakers open on four consecutive transport or service failures. Business rejection is a completed exchange. After 450 ms one HALF_OPEN probe may close the circuit on success. Other requests are rejected while open. Restarting the service loses in-memory breaker state.

## Scenarios and predicates

All presets use Toxiproxy TCP streams. Reset interrupts a connection. A downstream timeout suppresses response bytes and can surface as a disconnect when the server closes. These are not IP packet loss. Delays apply downstream unless specified.

| ID | Intervention | Orders / workers | Default test |
| --- | --- | --- | --- |
| baseline | Clean proxy path | 1 / 1 | Invariant violation |
| slow-payment | Payment +180 ms | 1 / 1 | P95 over 120 ms |
| response-loss | Payment timeout 700 ms | 1 / 1 | Any unconfirmed order |
| inventory | Inventory upstream reset | 1 / 1 | Any unconfirmed order |
| notification | Notification upstream reset | 1 / 1 | No receipts among confirmed orders |
| compound | Payment +500 ms, inventory +80 ms, notification upstream reset | 1 / 1 | Any unconfirmed order |
| retries | Payment timeout 700 ms | 4 / 2 | Downstream calls per logical order over 1 |
| recovery | Inventory upstream reset | 4 / 1 | Any unconfirmed order |
| payment-recovery | Payment timeout 700 ms | 4 / 1 | Any unconfirmed order |
| concurrent | Payment +160 ms | 6 / 3 | P95 over 120 ms |

Recovery presets remove faults, wait 500 ms and place a fresh order in the same namespace. The reported recovery duration includes this wait and the probe. The snapshot before recovery remains intact. The system does not silently repair pending orders. A second observation follows pending transactions after a bounded wait.

## API and evidence

See [OpenAPI](http://localhost:15173/docs). GET `/api/v1/checkout` lists service health, links, faults, presets and the latest 20 job IDs. POST the same path with JSON to start a job. GET `/api/v1/checkout/{id}` returns the bounded trial collection, traces, metrics and findings. For cancellation, generate a random UUID locally and include it as `token` in the original body. POST only that token to `/api/v1/checkout/{id}/cancel`. It is never returned or persisted. Losing it prevents cancellation from another session. Issued requests can finish before cleanup.

```json
{
  "scenario": "slow-payment",
  "mode": "resilient",
  "action": "compare",
  "workload": "checkout",
  "count": 3,
  "concurrency": 1,
  "predicate": "failed",
  "threshold": 0,
  "faults": [{"connection":"order-to-payment","type":"latency","ms":500,"stream":"downstream"}]
}
```

Actions are run, compare and minimize. Workloads include checkout, duplicate (repeat each key once) and decline. Count is 1–8, concurrency 1–3. Each of the four links takes at most one latency or timeout of 1–2,000 ms or a reset without a delay. No target or script input is accepted. The 90-second job budget stops further dispatch. In-flight operations and cleanup can take additional time.

The minimizer tries the original configuration twice, then up to eight subsets in increasing size, twice each. It stops at the first repeated match. An empty list means the control reproduced the predicate. Null means the original failed to reproduce consistently. A result only describes tested subsets. Delay magnitude is fixed. Candidate reports keep both runs, including unsuccessful candidates.

- Request success means HTTP 201. Order success divides confirmed orders by distinct requested keys. Throughput divides HTTP submissions by workload wall time. Latencies cover caller requests. Timeout rate counts requests with at least one timeout. Connection errors and timeouts count spans. Percentiles use linear interpolation. Empty latency samples return null. Very small samples give unstable tails.
- Amplification divides reserve, charge and notify attempts by logical orders. Even a clean order normally makes three calls. Retry factor divides those attempts by first attempts. Both exclude compensation and open-circuit rejections. Notification rate divides delivered receipts by confirmations. Relative comparison uses (resilient − basic) / basic and is null for zero denominators.
- Predicates include failed (unconfirmed fraction), slow (P95 ms), amplification, invariant, retained, duplicate and notification. The first three compare strictly above a threshold. Retained counts outstanding reservations including uncertain orders. Check pending IDs separately from terminal violations.
- Checks cover negative stock, repeated charges, confirmation prerequisites, retained inventory, unmatched payments, cancellation acknowledgements, receipt isolation and duplicate logical orders. Evidence links observed failures to trace IDs. Service rejection, scheduling and unrelated delays can also explain symptoms. A matching trace alone cannot prove causality.
