# Installation and upgrades

Use Git and Docker with Compose v2 supporting `--wait`. Windows 10/11 and macOS use Docker Desktop with Linux containers. Linux uses Docker Engine and the Compose plugin. For development install Node.js 22 and npm. Run `node --version`, `npm --version`, `docker info` and `docker compose version` before starting. A missing executable must be installed before its checks can run.

## Windows PowerShell, Linux and macOS

The same commands work in all three shells. On Windows, substitute `npm.cmd` for `npm` if PowerShell blocks scripts.

```sh
git clone https://github.com/MdKaifALam0000/netreplay.git
cd netreplay
docker compose up -d --build --wait
docker compose ps
docker compose logs --tail 50
```

Open [NetReplay](http://localhost:5173) and check [readiness](http://127.0.0.1:3100/api/v1/health). No host npm installation is required for this path. Only the API uses the database volume. The dashboard proxies API requests and Swagger through Nginx.

Use `docker compose stop` to pause the stack or `docker compose down` to remove its containers and bridge network. Both preserve the named database volume. Removing volumes destroys stored profiles, runs, comparisons, diagnoses and benchmarks. Never remove them as a routine troubleshooting step.

## Source development

Use a checkout containing this change. Start with free loopback ports and stop any full stack in this checkout while idle. From the repository root:

```sh
npm ci
npm run setup
npm run build
npm run typecheck
```

The root is an orchestrator with a lockfile and no third-party dependencies. Setup runs npm ci separately for apps/api and apps/web, creates missing app environment files without replacing existing ones, initializes SQLite, applies migrations, builds the CLI and starts the target and proxy. The CLI shares the API TypeScript toolchain at build time. Run `npm run dev:api` and `npm run dev:web` in separate terminals, then `npm run doctor` in a third. Use `npm run setup -- --portable` for dependency and database preparation without Docker. This still applies migrations to the selected database.

For compiled execution, set NODE_ENV to production in apps/api/.env and supply DATABASE_URL there. Run `npm run start` instead of the development API. For a one-session override use `$env:NODE_ENV='production'; npm.cmd start` in PowerShell or `NODE_ENV=production npm start` in Linux/macOS shells. The API loads the shared adapter from packages/toxiproxy, so keep the tree intact. Use the Compose web service for the Nginx build.

## Back up and restore

The Compose database is /app/apps/api/data/netreplay.db in netreplay-api-data by default. The host development default is apps/api/prisma/dev.db. No seed step is needed. Scenarios ship as source data.

1. Wait for jobs to finish. Run `docker compose stop api`. For development, stop the host API too.
2. Copy the whole stopped data directory, including any SQLite sidecars, to a new private location outside Git. For example, from the repository root run `docker compose cp api:/app/apps/api/data ../netreplay-backup-01` with an unused destination. For a host database copy the database and existing sidecars together.
3. Verify the backup before upgrading. Keep the volume name unchanged, rebuild with `docker compose up -d --build --wait`, and check migration logs and a historical run. On the host use `npm run prisma:deploy --prefix apps/api`. Never use a schema reset for an upgrade.
4. To restore, keep the original volume. With services stopped, point NETREPLAY_VOLUME in the root .env at a new, unused volume. Run `docker compose create api`, then `docker compose cp ../netreplay-backup-01/. api:/app/apps/api/data/`. Confirm the files are writable by the container's node user. Start the stack, check logs and verify the restored history before resuming work. For host restore, copy into a fresh directory and set DATABASE_URL to the restored file. A failed migration needs investigation before any retry.
