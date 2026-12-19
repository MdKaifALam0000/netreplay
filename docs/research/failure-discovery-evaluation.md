# Controlled checkout discovery evaluation

The question was whether a small budget could expose service-level symptoms in a known synthetic application. All sessions used the same Windows 11 host with Docker Desktop, Toxiproxy 2.12.0 and Node 22 containers. Follow the [setup guide](../discovery/README.md) and run `npm.cmd run benchmark:discovery`. The [measurements](discovery-benchmark.json) include the local session IDs, symptom hashes, trial outcomes and confirmation fractions.

## Experimental design

Each run selected payment and inventory, 40 and 420 ms downstream latency, one or two active links, one order, one worker, basic mode, any HTTP failure or terminal invariant violation, one extra confirmation per first fingerprint, and no reduction. This yields four single-link and four paired configurations. The seven-trial limit includes one control. Seeds 19 and 73 were applied to every strategy in fixed order. Exhaustive and boundary ignore the seed. No application fixture was altered to favor a strategy. Reported failures reflect intentionally simulated disruptions.

First and confirmed columns measure active milliseconds from start to the first failure observation and the first completed confirmation. Total includes the control and cleanup. Duplicates include matching confirmations. Coverage divides distinct completed exploration configurations by eight. Pair coverage includes worker-to-link-setting and link-setting-to-link-setting pairs. A seven-trial cap prevents complete exhaustive traversal here. The separate two-configuration verifier tests exhaustive completion.

| Strategy | Seed | Trials | Groups | Confirmed | First ms | Confirmed ms | Total ms | Coverage | Pairs | Duplicates |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| exhaustive | 19 | 7 | 2 | 2 | 1188 | 1685 | 3100 | 50% | 4/8 | 2 |
| random | 19 | 7 | 2 | 1 | 1262 | 1902 | 3509 | 62.5% | 7/8 | 2 |
| boundary | 19 | 7 | 2 | 2 | 1186 | 1906 | 3636 | 50% | 4/8 | 2 |
| pairwise | 19 | 7 | 2 | 2 | 1089 | 1601 | 9769 | 50% | 8/8 | 3 |
| adaptive | 19 | 7 | 2 | 2 | 1704 | 2343 | 5121 | 50% | 8/8 | 3 |
| exhaustive | 73 | 7 | 2 | 2 | 1786 | 2363 | 3609 | 50% | 4/8 | 2 |
| random | 73 | 7 | 2 | 2 | 692 | 1211 | 3272 | 50% | 7/8 | 3 |
| boundary | 73 | 7 | 2 | 2 | 1481 | 2100 | 3371 | 50% | 4/8 | 2 |
| pairwise | 73 | 7 | 2 | 2 | 1213 | 1670 | 3222 | 50% | 8/8 | 3 |
| adaptive | 73 | 7 | 2 | 2 | 913 | 1443 | 3879 | 50% | 8/8 | 3 |

## Interpretation

1. **Beyond fixed presets.** The search tried combinations absent from the built-in library, including 420 ms delays. The observed symptoms are known checkout behaviors. This comparison does not establish that a fixed library would miss a class of bugs.
2. **Yield.** Every campaign grouped its observations into the same two fingerprints. Nine confirmed both groups. Random seed 19 consumed the remaining budget before confirming the second group. The missing confirmation is not evidence of a failed replay.
3. **Grouping.** Across the ten sessions, 25 repeat observations attached to existing groups. These include intentional repeats. Neither saved investigation time nor root-cause equivalence was measured.
4. **Repeatability.** Nineteen benchmark confirmations matched in nineteen attempts. Each group had at most one extra observation per session. In the separate payment fixture the original reproduced twice out of two confirmation attempts. These samples do not establish a production failure probability.
5. **Reduction.** The separate timeout fixture covered both configured values (600 and 700 ms). Two tests at 300 ms reproduced the original 600 ms symptom fingerprint. The promoted 300 ms regression reproduced it again. This is a smaller configuration in the tested neighborhood. A TCP timeout setting does not imply the client waited that many milliseconds.
6. **Adaptive versus random.** Adaptive covered eight pairs in each run and random covered seven. Random reached its first finding earlier in both paired runs. No strategy won on all metrics.
7. **Cost.** Covering pairs and covering complete configurations differ. Pairwise covered all defined pairs with half the configurations. Pairwise elapsed time varied from 3,222 to 9,769 ms. With two runs per strategy, shared workstation activity, fixed execution order and no independent replication, these results support engineering comparisons only. Release setup activity overlapped some measurements.

## Reproduction record

Verification campaign `fc7ca0e8-c86b-42d8-aacc-62962f1c1578` used the [example configuration](../../examples/discovery.json). The linked [session export](discovery-example.json) retains the original, reductions, control, attempts, coverage and checkout identifiers. IDs refer to the local lab. It used seven of ten trials, observed the first failure at 1,019 ms and confirmed it at 1,768 ms. All seven cleanup checks passed. The fingerprint was `afc87f28e87c084d9128115aac638aa689e69c7f50f24a393ba6860cde086cb2`. Severity refers to the simulated ledger only.
