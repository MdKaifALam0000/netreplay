# First experiment in NetReplay

Use Docker with Compose v2, Git and Node.js 22 with npm. The dashboard alone needs no host Node installation. The commands below run in PowerShell and POSIX shells. If PowerShell blocks npm.ps1, use npm.cmd in place of npm.

## Start the local test network

```sh
git clone https://github.com/MdKaifALam0000/netreplay.git
cd netreplay
docker compose up -d --build --wait
docker compose ps
```

Open [readiness](http://127.0.0.1:3100/api/v1/health) and look for connected database and engine values. Open [the dashboard](http://localhost:5173). The only workload in this tutorial is the bundled HTTP target.

## Measure the clean proxy

```sh
npm ci
npm ci --prefix apps/api
npm run build:cli
npm run doctor
npm run cli -- scenarios list
npm run cli -- scenarios run clean_baseline
```

These commands install the locked build tools, compile the CLI, check connectivity, list scenarios and measure the clean path through Toxiproxy. Save the run ID and median. A baseline still includes the proxy's own overhead.

## Add half a second

```sh
npm run cli -- scenarios run added_latency --file examples/latency-500.json
```

The [override](../examples/latency-500.json) requests ten probes with 500 ms downstream delay and zero jitter. Without the override this scenario uses 150 ms. The runner removes its faults automatically, including when the run fails or is cancelled.

In [Experiment Runs](http://localhost:5173/runs), open both runs. Subtract the clean median from the delayed median. Expect roughly 500 ms, allowing for scheduling and target work. Check the event log for `fault_removed` and `cleaned`. In [Run Comparison](http://localhost:5173/compare), select the baseline as the reference and the delayed run as the candidate. Different fault settings are intentional here. If strict comparison flags incompatible settings, inspect the two summaries directly or use best-effort comparison for exploration.

## Replay, inspect and stop

Open the delayed run and click **Replay Snapshot**. Check that the new run kept the same settings and got a new ID. Use **JSON Report** or **Markdown Report** to inspect the configuration, timings and event log. A completed run can include individual request failures.

If cleanup failed, follow the [recovery guide](TROUBLESHOOTING.md) before starting another run. When the queue is idle, run `docker compose down`. This removes the containers and retains the database volume.
