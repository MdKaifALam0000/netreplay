# NetReplay 1.0.0 release candidate

Local validation build. No registry publication or GitHub release is implied.

- Features include replayable HTTP probes, failure minimization, rule-based diagnosis, comparisons, benchmarks and CLI automation.
- Fixes include complete SQLite migrations and a final dashboard telemetry read.
- Security improvements include scoped fault cleanup, recovery checks and credential masking.
- Compatibility changes include a required production DATABASE_URL, local HTTP endpoint validation, Compose-managed container names and same-origin dashboard routing. Use service names with Docker Compose.
- Install from the source tree with `docker compose up -d --build --wait`. For the CLI, install the accompanying tgz with npm and run `netreplay doctor`.
- Before upgrading, stop active work and back up the SQLite database. Keep the same volume and run the installation command to apply committed migrations.
- Limitations include one worker per proxy, trusted local clients, timing variability and Linux-only conditional tc-netem. Consult docs/COMPATIBILITY.md and docs/RELEASE.md for tested environments and dependency risks.
