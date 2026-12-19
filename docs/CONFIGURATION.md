# Runtime configuration

Compose reads root .env for interpolation. The host API reads apps/api/.env. The Vite build reads apps/web/.env. Shell exports take precedence. Setup copies only missing app examples. Keep all real environment files out of Git. CLI commands read the process environment directly.

| Variable | Default | Required | Purpose and boundary |
| --- | --- | --- | --- |
| API_PORT | 3100 | No | Loopback host publication or host API listener, 1–65535. Compose API always listens internally on 3100. |
| WEB_PORT | 5173 | No | Dashboard host port in Compose. Vite uses a shell override or 5173. |
| TEST_TARGET_PORT | 3000 | No | Published test HTTP port only. |
| TOXIPROXY_CONTROL_PORT | 8474 | No | Private loopback control port. Never publish publicly. |
| TOXIPROXY_LISTEN_PORT | 8666 | No | Published traffic listener. Internal listener stays 8666. |
| NETREPLAY_VOLUME | netreplay-api-data | No | Existing SQLite volume name. Changing it selects different storage. |
| NETREPLAY_NETWORK | netreplay-network | No | Dedicated Compose bridge. Keep unrelated containers off it. |
| NODE_ENV | development | No | development, test or production. Compose uses production. |
| API_HOST | 127.0.0.1 | No | Host API bind. Compose binds internally to 0.0.0.0 and publishes only on loopback. |
| HOST, PORT | 127.0.0.1, 3000 on standalone target | No | Target listener and legacy API fallbacks. Prefer explicit API_HOST and API_PORT. |
| DATABASE_URL | file:./dev.db relative to Prisma schema | Yes for production and Prisma CLI | SQLite only. Setup supplies a local path. Compose supplies file:/app/apps/api/data/netreplay.db. Protect raw replay data. |
| TOXIPROXY_CONTROL_URL | http://127.0.0.1:8474 | No | API and tooling management origin. Compose uses http://toxiproxy:8474. |
| TOXIPROXY_PROXY_NAME | netreplay-demo | No | Dedicated proxy identifier. Keep the default for bundled tests. |
| TEST_TARGET_DIRECT_URL | http://127.0.0.1:3000 | No | Local direct origin for baselines. Compose uses http://test-target:3000. |
| TEST_TARGET_PROXY_URL | http://127.0.0.1:8666 | No | Proxied origin. Compose uses http://toxiproxy:8666. |
| CORS_ORIGINS | localhost and 127.0.0.1 over HTTP on 5173 | No | Comma-separated trusted local origins. Compose substitutes WEB_PORT. |
| LOG_LEVEL | info, silent in tests | No | Pino severity. Avoid verbose logs with private data. |
| REQUEST_BODY_LIMIT_BYTES | 1048576 | No | Positive API payload limit up to 1 MiB. |
| CONNECTION_TIMEOUT_MS | 30000 | No | Connection timeout from 1 to 120000 ms. |
| VITE_API_BASE_URL | http://127.0.0.1:3100 in source, / in Compose | No | Public build-time routing only. Never store credentials here. Rebuild after changes. |
| NETREPLAY_API_URL | http://127.0.0.1:3100 | No | CLI API origin, also selectable with --api-url. |
| TEST_TARGET_URL | http://127.0.0.1:3000/health | No | CLI doctor target check. Include the health path. |
| TARGET_URL, PROXY_URL, CONTROL_URL | loopback ports 3000, 8666, 8474 over HTTP | No | Smoke and integration overrides. Use only a dedicated test stack. |
| NETREPLAY_ENABLE_TC_NETEM | false | No | Linux-only opt-in. Never enable on a shared host interface. |
| NETREPLAY_TC_INTERFACE | veth-test | No | Disposable isolated Linux interface. |
| NO_COLOR, TERM | shell defaults | No | Terminal formatting. |
| GIT_COMMIT, GIT_BRANCH, GITHUB_SHA, GITHUB_REF_NAME | unset | No | Optional CI report metadata. Do not put credentials in branch names. |

Use default ports for the developer quick start. If changing published ports, update host clients, test scripts and host API origins together. Container DNS names work inside Compose only. Keep local secrets out of target paths and exported reports.
