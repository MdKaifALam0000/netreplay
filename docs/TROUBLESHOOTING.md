# Troubleshooting

Run these checks from the repository root with default ports. Replace ports if you have customized the deployment. Keep data volumes and databases intact.

| Symptom | Likely cause | Diagnostic | Safe resolution | Expected result |
| --- | --- | --- | --- | --- |
| Cannot connect to Docker | Desktop or engine stopped | `docker info` | Start the daemon and select Linux containers | Server information appears |
| Address already in use | Second service or container | `docker compose ps`, Windows `Get-NetTCPConnection -LocalPort 3100`, Unix `lsof -i :3100` | Stop only your idle conflicting service or choose a free published port | Compose starts without a bind error |
| Engine version warning from npm | Old Node.js | `node -v` | Select Node.js 22 and reopen the terminal | Node prints v22.x |
| Dependency install fails | Registry unavailable or stale lockfile | `npm ping`, `npm cache verify` | Restore network access and use matching manifests and lockfiles. Retry npm ci in the affected package | Locked install exits zero |
| Migration fails | Wrong path, schema drift or incomplete migration | `docker compose logs --tail 100 api` | Back up first. Check the reported migration and storage path before retrying deploy | Committed migrations applied |
| SQLite read-only or cannot open | Parent missing or ownership mismatch | `docker compose exec api ls -ld /app/apps/api/data` | Check the selected volume. Restore write access for the service account on its data directory only | Database connected |
| CLI API connection refused | Wrong API port or stopped service | `docker compose ps api`, `netreplay doctor` | Correct NETREPLAY_API_URL or start the API | Readiness returns connected |
| Dashboard loads without data | Wrong public URL or stale web image | `curl http://127.0.0.1:5173/api/v1/health` | Rebuild the web image, verify API health and trusted CORS origins | JSON readiness instead of HTML or 502 |
| Engine disconnected | Control service unavailable | `curl http://127.0.0.1:8474/version` | Start toxiproxy and check the configured loopback port | Version returned |
| Proxy route missing or incorrect | First run pending or wrong upstream | `curl http://127.0.0.1:8474/proxies` | Confirm the test target is healthy. Start clean_baseline on an idle stack | Proxy points to test-target:3000 |
| CLI command missing | npm binary directory outside PATH | `npm prefix -g` | Reopen shell or use the local executable in [CLI.md](CLI.md) | Version printed |
| PowerShell refuses npm.ps1 | Script execution policy | `Get-Command npm.cmd` | Invoke npm.cmd and netreplay.cmd directly | Commands work without a policy change |
| No matching image manifest | Unsupported CPU architecture | `docker info`, `docker buildx imagetools inspect ghcr.io/shopify/toxiproxy:2.12.0` | Use a compatible Linux Docker host or supported emulation | All required images start |
| Run left queued after interruption | Worker exited | `curl http://127.0.0.1:3100/api/v1/system/recovery` | Wait for idle state and retry recovery using Swagger after restoring connectivity | Interrupted work recorded as failed |
| Cleanup failed or new jobs return 503 | Proxy or database unavailable | `docker compose logs --tail 100 api`, `netreplay doctor` | Restore dependencies and use POST /api/v1/system/recovery while idle. If API is offline, stop all workers before npm run clean:faults | Recovery reports engineHealthy true, no reserved faults remain |

In Windows PowerShell, use curl.exe for the curl examples. Recovery preserves unrelated names. Investigate legacy or foreign faults with their owner before resuming measurements.
