# Failure discovery

Run a bounded search for checkout outcomes in the private synthetic lab. Each candidate is a validated checkout specification, never a URL or a script. The main dashboard is [Failure Discovery](http://localhost:5173/discovery). The discovery API lives with the checkout data on loopback port 13100. The default experiment API remains independent.

## PowerShell quick start

Use Docker Desktop with Linux containers and Node 22.24+ or 24. From the repository root, build the two dashboards and the CLI. Keep the machine idle for timing measurements.

```powershell
npm.cmd ci
npm.cmd ci --prefix apps/api
npm.cmd run build:cli
docker compose up -d --build --wait
npm.cmd run demo:up
npm.cmd run demo:health
$env:NETREPLAY_API_URL = 'http://127.0.0.1:13100'
$env:NETREPLAY_DISCOVERY_TOKEN = [guid]::NewGuid().ToString()
$cli = 'packages/cli/bin/netreplay.js'
node $cli discovery strategies
node $cli discovery estimate examples/discovery.json
$s = node $cli discovery create examples/discovery.json --json | ConvertFrom-Json
node $cli discovery start $s.id
node $cli discovery watch $s.id
$j = node $cli discovery show $s.id --json | ConvertFrom-Json
$j.coverage
$j.rows | Format-Table phase,id,outcome,cleanup
$f = @($j.corpus.psobject.Properties.Name)[0]
node $cli discovery promote $s.id $f
node $cli discovery library --json
```

Use a private UUID and retain it for future changes. The browser uses a per-session UUID in session storage. A list or report does not grant ownership. The local service allows reading synthetic reports without authentication. Do not use customer information, credentials or secrets in names. Closing the original tab can lose its management capability. Use a trusted local workstation.

During a longer campaign, use these in the originating shell, one at a time. Wait for paused before resuming. Ctrl+C ends CLI monitoring only.

```powershell
node $cli discovery pause $s.id
node $cli discovery show $s.id
node $cli discovery resume $s.id
node $cli discovery cancel $s.id
```

The engine confirms and reduces eligible failures automatically. The following optional operations require a completed session with remaining budget. Reproduce replays the original and records another observation. Minimize tests a further halving twice if the numeric scenario and remaining reduction allowance permit it. Neither operation resets the counters.

```powershell
node $cli discovery reproduce $s.id $f
node $cli discovery watch $s.id
node $cli discovery minimize $s.id $f
node $cli discovery watch $s.id
```

## Search configuration

Edit [the fixture](../../examples/discovery.json) or the JSON editor. Estimate before creating, then explicitly start. The six presets cover the payment deadline, compound failures, transaction invariants, retry pressure, recovery and a small CI control. Unspecified values are filled by the [validated schema](../../apps/api/src/discovery/space.ts).

| Field | Meaning |
| --- | --- |
| connections | One to four distinct [checkout links](../distributed-testing/README.md) |
| types | latency or timeout downstream, reset upstream. Only these TCP semantics are enabled in the checkout adapter. |
| values | 1–20 distinct integer milliseconds from 1 to 2000, or an inclusive min/max/step object producing at most 20 values. Reset is parameterless. Zero is rejected. |
| maxFaults | 1 or 2 independent links, one fault per link. No fault is reserved for controls. |
| count, concurrency | 1–4 orders, distinct worker counts from 1 to min(count,3). Each worker count has its own clean control. |
| mode, recovery | basic or resilient. True adds a clean post-removal recovery request. |
| predicates, logic | any or all of failed, timeout, slow, invariant, duplicate, retained, pending, retry, notification, recovery. Recovery requires the recovery flag. |
| threshold, slowMs, retryFactor | HTTP failure or timeout fraction strictly above threshold (default 0), P95 above slowMs (500), primary downstream attempts per initial attempt above retryFactor (1). Other checks use the ledger, undelivered receipts or unsuccessful recovery. |
| seed | Optional 31-bit integer. An omitted seed is generated and stored. |
| budget, maxCandidates | At most 60 trial artifacts per session including controls, repeats and reductions. At most 60 exploration steps. |
| maxRequests, seconds, trialSeconds | At most 240 gateway submissions, 5–600 active seconds and 5–30 seconds per trial. Internal retries and compensations are bounded by checkout policy and excluded from this gateway count. |
| confirmations, requiredRate, minimize | 0–4 extra trials per new fingerprint. Eligibility requires a complete set and the required matching fraction (0.5–1). Reduction uses up to 12 additional trials per session in pairs. |
| highRate, failureWeight | HTTP failure fraction for high severity and the adaptive parent's failure bonus. |

A session moves from created to running and then completed, exhausted, paused, cancelled or failed. Pause drains the current trial. Cancel signals it and waits for cleanup. Manual resume continues the saved queue, history and remaining counters. Restart turns unclean active checkpoints into interrupted records, with no automatic reinjection. Start a fresh session after inspecting the linked checkout artifact. One active campaign is admitted per API process. Other starts receive 409 rather than queueing. A time limit stops dispatch, with additional time possible for bounded in-flight work, observation and cleanup. Keep a single API replica.

## Algorithms and accounting

Let L be the number of links, D the number of enabled fault settings per link and W the number of worker counts. Exact size is W × (LD + C(L,2)D²) for two-link mode, or WLD for single-link mode. The maximum accepted size is 4096, with exhaustive default 128 and configurable ceiling 256. Space construction indexes settings and link pairs. Each candidate is decoded by mixed-radix arithmetic. Independent faults are sorted by connection before validation and hashing with their checkout spec, engine and schema version. Object keys are sorted for SHA-256. A session checkpoint stores executed indexes, scenario hashes and feedback.

- Exhaustive visits unused indexes in ascending order.
- Random streams a score per unused index from a 32-bit LCG with multiplier 1664525 and increment 1013904223. Each step initializes from seed + 7919 × completed count. Highest score wins. The seed fixes candidate order for a fixed version and configuration.
- Boundary prioritizes configured extremes then values near the 260 ms service deadline. The report shows adjacent tested transitions for one-link latency with matching workers. No untested values are classified.
- Pairwise greedily maximizes unseen worker/link-setting and link-setting/link-setting pairs. The denominator includes only valid active pairs. The API returns up to 100 uncovered examples. Pairwise coverage says nothing about application source coverage.
- Adaptive ranks earlier observations by failureWeight × failure plus fingerprint novelty, capped P95/slowMs and timeout fraction. Every third step favors unexplored pairs with seeded variation. Other steps prioritize one-setting mutations, neighboring delays and unseen pairs. Legal mutations can add, replace or remove a fault or change workers. Exact ties use first index. Adaptive order also requires identical feedback. This score is a heuristic.

With S valid settings, H completed candidates and P distinct pairs, scoring one step takes O(S + H log H) time with fixed-size candidates and O(H + P) temporary storage including coverage. Coverage scans S lazily and stores P labels. No candidate product array is allocated. Duplicate indexes use a set, with a second hash check against history. A bounded FIFO holds confirmation and reduction tasks. Array shift costs O(queue length). Serial checkpoint writes scale with report size. There is no global disk retention cap.

An unsuccessful control or pre-existing predicate stops the session. Infrastructure errors, interruption and cancellation are separate from application failures. Only completed exploration candidates count toward configuration coverage. Matching symptom hashes group observations within one session. The hash includes version, mode, triggered predicates, failed invariant IDs, downstream error classes by service and HTTP status classes represented by exact codes. It omits timestamps, request IDs and numeric delay. Similar symptoms can have different causes. Only first exploration occurrences initiate confirmation. All trial evidence remains addressable by checkout ID.

Confirmation rate divides identical symptom matches by attempted confirmation trials. Partial or inconclusive sets do not establish confirmation. Mixed observations remain intermittent even if eligible. Verified reductions use the existing subset generator and one-parameter halvings. Two matching observations are required. Fewer faults win, then lower summed durations. The best tested result is local to the search and budget. Duplicate charges or invariant violations are critical, unresolved transactions or the high-rate threshold are high, other matched symptoms are medium. These labels apply only to the fixture.

## Persistence, regression and verification

The demo API owns a separate SQLite file at data/discovery.db in its existing data volume. Additive v1 initialization creates campaign rows keyed by UUID with a creation index and a regression table keyed by promotion hash with a campaign foreign key. Each atomic JSON checkpoint includes session configuration, counters, in-flight reservation, queue, history, observations and the corpus keyed by fingerprint. Promotion updates both tables in one transaction. Checkout details remain in their existing artifacts.

The REST prefix is /api/v1/checkout/discovery/sessions. GET lists 20 sessions per offset. POST /estimate previews a config. POST the collection with config and token. GET /{id} exports JSON. POST /{id}/{action} with token and optional fingerprint for the CLI actions. GET /library/list lists promoted checkout scenarios. POST /library/{promotion-id}/run with token creates a fresh regression session. Start that session explicitly. Expect a passing control and a passing replay. An observed failure is a regression signal even though the experiment completed. No CI workflow is edited. Reports and the first 20 library entries are available via the CLI. Use the API offset for older pages.

```powershell
npm.cmd run test:discovery
npm.cmd run verify:discovery
npm.cmd run benchmark:discovery
npm.cmd run release:check
```

The verifier starts the demo and runs scripts/discovery.mjs. It deliberately promotes a synthetic fixture, replays it and checks for the known failure. The benchmark expects a healthy, idle lab. Generated JSON files live under release/. See the [measurements](../research/failure-discovery-evaluation.md). Keep discovery separate from Docker builds and other heavy workloads where possible.
