# Step 17 implementation and validation report

## Repository assessment

At the start, root metadata was 0.1.0 and all five component packages were 1.0.0. There were no Git release tags. The API and Vite app already had independent npm lockfiles, strict TypeScript builds and Docker build stages. The API uses Fastify, Prisma, SQLite and the shared JavaScript adapter. The dashboard uses React, TanStack Query and Recharts. The HTTP target and adapter need only Node at runtime. The CLI used Node built-ins but needed the API workspace's compiler and type definitions. It had no archive allowlist. Installation required navigating multiple directories, root npm ci had no lockfile, the host database example was ambiguous, and a clean checkout could invoke compiled code before building it.

Existing scenarios, replay, minimization, comparison, diagnosis, benchmarking, CLI automation and cleanup were preserved. No new fault engine was added. The default engine is Toxiproxy. The optional Linux adapter remains disabled. The existing MIT license is unchanged.

## Distribution and operations

- Compose builds a static Vite dashboard served by non-root Nginx, a compiled Node API and a local HTTP target. Nginx forwards API and documentation routes to the API service. Host port overrides do not change container DNS or internal ports.
- The API waits for the proxy, deploys committed Prisma migrations and runs the server as the container's main process. SQLite uses a named volume. The API manages faults over the private control plane and sends probes through Toxiproxy to test-target:3000. A standalone CLI connects to the API over HTTP.
- Source setup installs locked dependencies in each app, initializes configuration and SQLite and starts only the target and proxy. The CLI compiles against the API toolchain but installs offline without a workspace link. Root manifest version 1.0.0 is the candidate version. No publication, cloud deployment, Git commit or push was performed.

## Installation commands

On Windows 11 PowerShell, Linux or macOS, start in a checkout containing these files. Until changes are committed, a new clone of the remote alone will lack Step 17. Git, Docker Compose v2 and Linux containers are needed for the stack. Source builds need Node.js and npm.

| Task | Windows PowerShell | Linux and macOS |
| --- | --- | --- |
| Obtain source after merge | `git clone https://github.com/MdKaifALam0000/netreplay.git` then `cd netreplay` | Same |
| Start full stack | `docker compose up -d --build --wait` | Same |
| Inspect and stop | `docker compose ps`, `docker compose logs --tail 50`, `docker compose down` | Same |
| Developer setup on free ports | `npm.cmd ci` then `npm.cmd run setup` | `npm ci && npm run setup` |
| Development servers, separate terminals | `npm.cmd run dev:api` and `npm.cmd run dev:web` | `npm run dev:api` and `npm run dev:web` |
| Build and run compiled API | `npm.cmd run build` then `npm.cmd start` | `npm run build && npm start` |
| Pack after setup | `npm.cmd run release:pack` | `npm run release:pack` |
| Install local package | `npm.cmd install --global ./release/netreplay-1.0.0-cli.tgz` | `npm install --global ./release/netreplay-1.0.0-cli.tgz` |
| Inspect | `netreplay.cmd --version`, `netreplay.cmd doctor` | `netreplay --version`, `netreplay doctor` |
| Validate | `npm.cmd run release:check` | `npm run release:check` |

See [installation](INSTALLATION.md) for production settings, storage and restoration, [the tutorial](QUICKSTART.md) for the baseline and 500 ms experiment, and [configuration](CONFIGURATION.md) for environment variables.

## File inventory

All paths below are relative to the repository root. The README rewrite already existed locally and was retained.

### New files

| File | Purpose |
| --- | --- |
| package-lock.json | Locked root installation |
| .github/workflows/release-check.yml | Linux full and Windows/macOS portable checks with artifact upload |
| CHANGELOG.md | Unreleased changes without invented release history |
| apps/api/wait-proxy.mjs | Bounded Docker dependency readiness probe |
| services/test-target/.dockerignore | Dedicated target build context allowlist |
| packages/cli/LICENSE | Copy of the repository MIT license |
| packages/cli/README.md | Instructions included inside the archive |
| packages/cli/integration/commands.test.ts | Live doctor, profile, engine, run and benchmark coverage moved from unit tests |
| packages/cli/integration/ci-live.test.ts | Live CI scenario suite using selected API and temporary reports |
| scripts/tools.mjs | Portable subprocess, port and HTTP helpers |
| scripts/setup.mjs | Locked source setup and non-destructive migrations |
| scripts/lint.mjs | JavaScript syntax, version and image-tag checks |
| scripts/pack.mjs | Build, pack, inspect, install and checksum the CLI |
| scripts/release-check.mjs | Full and portable validation entry point |
| examples/latency-500.json | Tested tutorial override |
| docs/INSTALLATION.md | Docker, source, backup and restore |
| docs/CONFIGURATION.md | Environment defaults and safety boundaries |
| docs/QUICKSTART.md | First experiment |
| docs/CLI.md | Global and local npm installation |
| docs/COMPATIBILITY.md | Host and engine limitations |
| docs/TROUBLESHOOTING.md | Symptoms, diagnostics and safe recovery |
| docs/RELEASE.md | SemVer policy, checks, artifact review and release template |
| docs/RELEASE-NOTES.md | Candidate notes copied into release output |
| docs/STEP-17-REPORT.md | This assessment and evidence |

### Modified files

| File(s) | Change |
| --- | --- |
| package.json | Root version, license, setup, build, lint, typecheck, doctor, test and release commands |
| .gitignore, .dockerignore | Ignore local configuration and archives, narrow the Docker context |
| .env.example, apps/api/.env.example | Separate Compose and host settings, fix relative SQLite path |
| .github/workflows/ci.yml | Explicit database configuration, CLI and API build order, live API startup and volume-preserving teardown |
| CONTRIBUTING.md, README.md | Source setup and distribution guidance |
| docker-compose.yml | Versioned local images, isolated project overrides, same-origin routing and readiness |
| apps/api/package.json, apps/api/package-lock.json | Explicit runtime migration dependency and refreshed lock metadata |
| apps/api/Dockerfile | Pinned base, writable data directory, readiness, local migrations and signal forwarding |
| apps/api/src/config.ts | Startup validation and package version |
| apps/api/src/plugins/swagger.ts, apps/api/src/routes/health.ts | Versioned OpenAPI and health metadata |
| apps/api/src/server.ts | Invoke graceful shutdown over a private child-process IPC channel on Windows |
| apps/api/src/services/experiment-runner.ts, apps/api/test/runs.test.ts | Publish the terminal status and audit event together, assert the saved completion event |
| apps/api/test/engines.test.ts | Verify configured traffic origin on non-default ports |
| apps/web/Dockerfile, apps/web/nginx.conf | Pinned non-root Nginx, writable PID, same-origin API and documentation proxy |
| apps/web/src/api/client.ts, apps/web/src/pages/RunsPage.tsx, apps/web/src/pages/RunDetailsPage.tsx | Shared API base for normal requests and report downloads |
| apps/web/src/components/layout/Header.tsx, apps/web/src/components/layout/Sidebar.tsx, apps/web/src/pages/OverviewPage.tsx | Remove fixed API-port labels, derive docs link and version |
| apps/web/src/vite-env.d.ts, apps/web/vite.config.ts | Typed version injection and explicit dev port |
| packages/cli/package.json, packages/cli/src/index.ts | Distribution metadata, file allowlist, prepack build, package-derived version and offline scenario help |
| packages/cli/test/ci.test.ts, packages/cli/test/cli.test.ts | Separate portable checks from live workloads |
| services/test-target/Dockerfile, services/test-target/server.js | Pinned base and loopback standalone default |

## Verification

The host was Windows 11 x64 (build 26300), Node.js 24.22.1, npm 11.19.1, Docker Desktop with Linux amd64 containers and Compose 5.8.1. Container Node was 22.24.0. The local GitHub Actions workflow definitions have not run on hosted workers.

- A separate copy without local app environments or databases ran npm ci, npm run setup and npm run build. The generated configuration, compiled API, Vite listener and CLI doctor were checked together. Doctor returned READY and the API closed cleanly. Alternate loopback ports prevented conflicts with the original stack.
- The first full check passed but its inherited CLI tests used the old fixed API address before isolation. This created four run records and benchmark activity in the original local stack. The two tracked sample reports were restored. Existing database records were left in place. The revised live suite now runs after isolated service startup and writes reports to a temporary directory.
- On a separate Compose installation the installed CLI ran clean_baseline and added_latency with examples/latency-500.json. Median times were 4.7 and 506.0 ms. Replay returned 505.9 ms and ten successes. Markdown export recorded the 500 ms override. The scenario title retains the catalog default of 150 ms, so inspect the saved fault parameters. No toxics remained, and the delayed run was readable through Nginx after restarting the API.
- The first non-root Nginx test failed on /run/nginx.pid. The corrected image uses /tmp/nginx.pid, started successfully and served the API and dashboard on the same origin.

- The offline suite initially caught a bare `netreplay scenarios` request contacting a live service. It now prints help without requiring the server. Use `scenarios list` for a live list. The JSON list behavior is preserved.
- In a repeated live run, CLI CI attempted the second experiment while the first still held its lock for an asynchronous event write. The runner now writes the final state and audit event together in a nested Prisma transaction. The single-job guard remains enabled.

## Dependency audit and remaining risks

The commands were `npm --prefix apps/api audit --json` and `npm --prefix apps/web audit --json`, each repeated with `--omit=dev`. The registry returned the following counts by dependency tree. These counts include transitive paths and can overlap across packages.

| Installation | Moderate | High | Critical | Total |
| --- | ---: | ---: | ---: | ---: |
| API, all | 4 | 7 | 2 | 13 |
| API, runtime | 3 | 7 | 0 | 10 |
| Web, all | 4 | 3 | 2 | 9 |
| Web, runtime | 1 | 2 | 0 | 3 |

Runtime high findings involve @fastify/static, @prisma/config, deepmerge-ts, effect, fastify-type-provider-zod, prisma, zod and react-router. Both development trees flagged Vitest and tinypool at critical severity. No forced major upgrades were applied. This validation is for local packaging, not approval to distribute publicly. Review compatibility and the advisory paths before publishing. No container OS vulnerability scan was performed. Vite also warns about a JavaScript chunk over 500 kB.

The release check uses a temporary database, a private Compose project and unique loopback ports. It retains its named volume on shutdown. The regular developer setup can migrate the selected database, so follow the backup procedure before upgrading. Test suites that explicitly target a running API create data in that API's history. Use a dedicated test installation.

## Local artifacts

| Path | Content |
| --- | --- |
| release/netreplay-1.0.0-cli.tgz | npm tarball with launcher, JavaScript, declarations, README, license and metadata |
| release/netreplay-1.0.0-dependencies.json | Lockfile inventory with platform-optional and development entries |
| release/netreplay-1.0.0-notes.md | Candidate changes, install and upgrade notes |
| release/SHA256SUMS.txt | SHA-256 for the three files above |

The archive was installed offline with scripts disabled into an isolated temporary prefix. Inspection compared its entire file list to the expected compiled files and read back the installed content. There were no workspace links, raw environment files, databases, logs, reports or Git directories. The Docker contexts use allowlists. Source is distributed through the repository. No archive of the developer working directory was created.

## Commands and evidence

| Check | Result |
| --- | --- |
| npm ci, npm run setup, npm run build in a fresh source copy | PASS. Missing app env files were created. Three migrations applied. The API, web and CLI compiled. |
| npm run release:check -- --portable | PASS. No live API was available to the CLI. The command explicitly skipped Docker, production server, live CLI and API integration checks. |
| npm run release:pack -- --live | PASS. Verified package contents, offline prefix install, CLI help, version, invalid command exit 2, doctor, engines list and scenarios list. |
| npm pack --dry-run and npm pack | PASS via the packaging script. Both used the explicitly compiled output with lifecycle scripts disabled. |
| npm run lint and npm run typecheck | PASS. Syntax and version checks, then all three TypeScript projects. |
| Repeated live CLI test | PASS. Three consecutive executions of packages/cli/integration/ci-live.test.ts exercised clean_baseline, added_latency and connection_reset after the transaction fix. No toxics remained. Swagger JSON returned 200 through the dashboard. |
| API startup configuration tests | PASS. Malformed port, missing production database URL, invalid log level and embedded URL credentials failed without exposing the test marker. Production readiness, metadata and graceful IPC shutdown passed. |
| npm audit with and without --omit=dev | FAIL for a clean security audit. Findings remain as listed above. |
| git diff --check, documentation links and workflow YAML parsing | PASS locally. Hosted jobs were not triggered. |

## Compatibility and scope

| Environment | Status |
| --- | --- |
| Windows 11 x64 with Node 24 and Docker Desktop | PASS for the installation and validation paths above |
| Linux amd64 images on Docker Desktop | PASS for target, API, proxy, web, SQLite and local CLI connectivity |
| Native Windows 10, Linux host, macOS Intel, macOS Apple Silicon | NOT TESTED |
| Linux tc-netem | NOT TESTED live. Requires an isolated Linux namespace, a disposable interface, tc and network administration permissions. Disabled by default. |
| Hosted Actions, complete backup restoration drill and other Node versions on the host | NOT TESTED |

The CLI archive SHA-256 is `c6c764566d7b82b0b5e5c1fd695a15113d3b83188573ff45b8216c36bcd81c78`. The standalone pack and portable build produced identical hashes for the CLI, notes and inventory.


## Final clean run

`npm run release:check` exited 0 with `RELEASE VALIDATION: PASSED` in a fresh source copy. The runners reported 39 adapter, 30 dashboard, 178 API, 70 CLI and 6 integration passes (including the integration parent suite). All 14 end-to-end stages passed. The smoke test measured +500.79 ms. The separate release probe measured +501.16 ms for a 500 ms fault, confirmed cleanup and verified the saved SQLite summary after restart. Archive installation and checksum checks passed. The temporary stack stopped and retained its validation volume. The existing default stack was left on its previous build.

## Acceptance criteria

Results apply to the tested Windows 11 host and Linux containers. The compatibility table records the limits of that evidence.

| Criterion | Status | Evidence |
| --- | --- | --- |
| New developer installation | PASS | Fresh source copy, locked install, setup and build |
| Docker installation | PASS | Compose build, startup and health checks |
| Backend production build | PASS | Compiled API started in production mode |
| Frontend production build | PASS | Vite assets served through Nginx |
| Local npm installation | PASS | Offline prefix install from the generated tarball |
| CLI outside the repository | PASS | Installed executable ran from a temporary directory |
| Database initialization documented and tested | PASS | Installation guide and fresh migration run |
| Existing data survives restart | PASS | Saved run summary matched after restarting the API |
| Network failure functionality | PASS | Default Toxiproxy scenarios, including connection reset |
| Baseline and latency smoke tests | PASS | Measured delay recorded above |
| Fault cleanup | PASS | Empty toxic list after experiments |
| Release validation commands | PASS | Full and portable checks completed |
| No sensitive local files in artifacts | PASS | Inspected archive contents and generated companion files |
| Installation documentation accurate | PASS | Checked against the local setup, Compose and packaged CLI paths. Global npm installation was simulated with an isolated prefix. |
| Platform limitations documented | PASS | Compatibility guide and test matrix distinguish host and container coverage |
| No external publication | PASS | Artifacts stayed local. No registry upload, GitHub release or push. |
