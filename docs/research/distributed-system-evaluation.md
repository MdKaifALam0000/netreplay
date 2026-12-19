# Evaluating distributed checkout failures

These are engineering observations from one Windows 11 x64 workstation running Docker Desktop Linux containers, Node 22 services and Toxiproxy 2.12.0. No production workload, customer data or remote payment provider was involved.

## Method

Use the [setup and preset table](../distributed-testing/README.md). Run `npm.cmd run benchmark:distributed` on a healthy demo. The driver performs three passes over seven scenarios, each time running basic before resilient with fresh namespaces, the same SKU, order sequence, timeout settings and proxy configuration. The fault stays active until the workload ends. Recovery adds an independent clean order in the same namespace after removal. Each run verifies cleanup. See the [42 recorded trials](checkout-trials.json). Job IDs are local references and do not resolve on a new installation.

### Observations

HTTP counts cover the fault phase or the clean control. Confirmed counts refer to durable order state. The three P95 values in each row are sorted, in milliseconds. Each is a single-trial statistic, often just one sample. Violations count failed invariant categories per trial summed over repeats. Pending reports unresolved orders separately.

| Scenario | Mode | HTTP 201 / submissions | Confirmed | Trial P95 (ms) | Retries | Violations | Pending |
| --- | --- | ---: | ---: | --- | ---: | ---: | ---: |
| baseline | basic | 3/3 | 3 | 115/127/389 | 0 | 0 | 0 |
| baseline | resilient | 3/3 | 3 | 115/120/236 | 0 | 0 | 0 |
| slow-payment | basic | 3/3 | 3 | 302/320/331 | 0 | 0 | 0 |
| slow-payment | resilient | 3/3 | 3 | 305/307/375 | 0 | 0 | 0 |
| inventory | basic | 0/3 | 0 | 43/47/48 | 0 | 0 | 0 |
| inventory | resilient | 0/3 | 0 | 147/157/158 | 6 | 0 | 3 |
| notification | basic | 0/3 | 3 | 107/108/184 | 0 | 0 | 0 |
| notification | resilient | 3/3 | 3 | 194/202/240 | 6 | 0 | 0 |
| response-loss | basic | 0/3 | 0 | 91/95/165 | 0 | 6 | 0 |
| response-loss | resilient | 0/3 | 0 | 234/264/267 | 6 | 0 | 3 |
| concurrent | basic | 15/18 | 15 | 511.75/526/776.5 | 0 | 2 | 0 |
| concurrent | resilient | 18/18 | 18 | 492.75/510/700 | 1 | 0 | 0 |
| recovery | basic | 0/12 | 0 | 44/53.1/64.2 | 0 | 0 | 0 |
| recovery | resilient | 0/12 | 0 | 127.65/135.75/175.75 | 6 | 0 | 6 |

## RQ1. Does the affected link matter?

The hypothesis was that a dependency required before confirmation would block checkout more often than a failed receipt. During the inventory reset all six orders failed before payment. During notification reset all six orders were confirmed. Basic returned three errors for those three confirmations. Resilient returned three successes. Service state explains the difference between perceived availability and business completion.

## RQ2. Can the application failure be reproduced?

The hypothesis was that suppressing the payment reply would leave a charge visible despite a failed checkout. All three basic response-loss trials had one charge, a failed order and retained inventory. Each of the three resilient trials recorded three attempts but only one charge, followed by a refund and release. The coordinator still lacked an acknowledgement, leaving three pending orders. TCP disconnects were observed here. A timeout toxic does not guarantee the client reports a timeout exception.

## RQ3. Can a smaller fault set reproduce the failure?

Run `npm.cmd run cli -- checkout minimize compound --json` with the demo API selected. The hypothesis was that missing receipts and inventory delay were unnecessary to prevent confirmation. In verification job `1797141242647-3927f12e-59f3-4a56-acef-22ae91d79611`, the three-link configuration failed twice (1,406 and 1,465 ms). The empty candidate confirmed twice (132 and 128 ms). Payment latency of 500 ms alone failed twice (1,271 and 1,407 ms). This was the smallest reproducing subset found. The search did not establish the lowest delay or uniqueness of the subset.

## RQ4. Do retries and isolation improve reliability?

The hypothesis was that a bounded retry could mask occasional slowness at the cost of extra attempts. Under concurrent latency basic completed 15 of 18 checkouts. Resilient completed 18 of 18, with one successful retry. Under persistent inventory interruption neither configuration completed an order. Resilient took longer and made six retries over three single-order trials. For inventory recovery, nine open-circuit rejections were logged across three resilient trials. Each probe after cooldown succeeded. The three basic probes took 606–636 ms and resilient probes 617–691 ms including the deliberate 500 ms wait. These measurements do not establish the earliest possible recovery time.

## RQ5. What can invariants reveal beyond HTTP?

The hypothesis was that identical gateway errors can represent different financial and stock outcomes. Across basic trials both inventory interruption and response loss yielded zero HTTP successes. The latter produced six failed invariant checks (retained reservations and unmatched charges), the former zero. Conversely, a pending reconciliation is a separate operational concern even when terminal checks are clear.

## Interpretation limits

Small samples, fixed mode order, a shared host and SQLite volume, cold starts, scheduling noise and concurrent local build activity limit generalization. Baseline latency reached 389 ms in one basic trial. Absolute latency thresholds can therefore match clean traffic. No statistical significance, capacity estimate or production reliability claim follows from these results. No kernel packet loss, actual external service outages or memory and CPU profiles were measured.
