# Four hypothetical uses of the checkout lab

These examples use local synthetic orders. They describe possible engineering uses and make no claims about company adoption or regulatory compliance. Follow the [setup guide](../distributed-testing/README.md) before running the commands. The [evaluation](../research/distributed-system-evaluation.md) lists all three repetitions per configuration.

## A. E-commerce checkout

A shopper is told the order failed. Should the store release stock? Run `npm.cmd run cli -- checkout compare inventory --json` and then `npm.cmd run cli -- checkout compare response-loss --json`. The first preset interrupts reservation traffic. The second suppresses payment responses after a reservation.

In the measured basic runs, both conditions returned three errors. Only the second left three reservations and three unmatched charges. Check the inventory attempts, payment ledger and compensation history before deciding how to reconcile a failed order. The fixture has one SKU and no fulfillment queue.

## B. Financial transaction reliability

A payment client retries a missing acknowledgement. Use `npm.cmd run cli -- checkout run response-loss --json`. Compare the charge attempts against the payment ID, order key and final status. The three resilient trials recorded nine charge attempts and three successful simulated charges. Each charge was refunded, but the caller still lacked confirmation of compensation.

This distinguishes replay of a logical operation from a second debit. The ledger only handles synthetic cents in a single local process. It cannot demonstrate settlement guarantees or the correctness of a real provider.

## C. SaaS dependencies

Suppose a synchronous API depends on another service with a tight response deadline. Run `npm.cmd run cli -- checkout compare concurrent --json` and `npm.cmd run cli -- checkout compare recovery --json`. The first adds 160 ms to payment responses with three workers. The second interrupts inventory, removes the fault and submits a new order.

Basic completed 15 of 18 concurrent requests. Resilient completed all 18 with one successful retry. During the inventory outage the resilient breaker rejected nine attempts across three trials. All three subsequent half-open probes succeeded. The result illustrates a trade-off between waiting and limiting calls during persistent faults. Single-machine timing cannot predict a hosted service's capacity.

## D. CI resilience regression testing

A release should preserve payment idempotency, isolate receipt failures and leave the test environment clean. On a dedicated runner execute `npm.cmd run demo:up`, `npm.cmd run verify:distributed` and finally `npm.cmd run demo:down`. The Linux job in the release workflow uses the same sequence. Run the API unit suite as part of release validation.

The local verifier caught a cancellation credential lost to response redaction and a breaker that opened before concurrent retries. The corrected version passed both assertions. The receipt test also checks that an interrupted notification leaves resilient checkout successful and the delivery rate at zero. The CLI reports successful experiment execution even when orders fail, so use explicit business assertions as release gates. Hosted Actions was not executed for this evaluation.
