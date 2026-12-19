# Install the CLI from a local archive

Node.js 20 or later is required. There are no runtime npm dependencies. The package name is local metadata. No npm registry name or public release is assumed.

From a checkout with Node.js 22 and npm, use the following steps in either PowerShell or a POSIX shell. If you already have the archive, start at the install line.

```sh
npm ci
npm ci --prefix apps/api
npm run release:pack
npm install --global ./release/netreplay-1.0.0-cli.tgz
netreplay --help
netreplay --version
```

For a project-local installation, run `npm install --prefix ./tools ./release/netreplay-1.0.0-cli.tgz`. Invoke `./tools/node_modules/.bin/netreplay` on Linux/macOS or `.\tools\node_modules\.bin\netreplay.cmd` in PowerShell. Prefer a user-writable prefix over elevation. Use an empty tools directory outside the source checkout.

Start the [local stack](INSTALLATION.md) before querying live services.

```sh
netreplay doctor
netreplay engines list
netreplay scenarios list
netreplay scenarios run clean_baseline
netreplay runs list --json
```

Point the CLI at another local port with `netreplay --api-url http://127.0.0.1:23100 doctor` or set NETREPLAY_API_URL. The doctor also probes TEST_TARGET_URL independently. A warning may be nonfatal, so read the individual checks.

Use an actual run ID in place of RUN_ID.

```sh
netreplay runs get RUN_ID
netreplay runs replay RUN_ID
netreplay runs diagnose RUN_ID
netreplay runs report RUN_ID --format markdown -o report.md
```

Exit codes are 0 for success, 1 for a failed operation or regression, 2 for invalid input, 3 for an unavailable dependency, 4 for timeout, 5 for execution error and 6 for cancellation. See [the implementation](../packages/cli/src/exit-codes.ts).
