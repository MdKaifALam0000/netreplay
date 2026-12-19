# Compatibility

Verified means exercised locally. Expected means the implementation uses portable interfaces, but this configuration has not been run here. A CI matrix is not evidence of a passing run.

| Feature | Windows x64 with Docker Desktop | Linux | macOS Intel | macOS Apple Silicon |
| --- | --- | --- | --- | --- |
| CLI and npm archive | Verified | Expected | Expected | Expected |
| Node API and SQLite | Tested in validation | Expected | Expected | Expected |
| Dashboard and REST API in Docker | Linux amd64 containers | Expected | Expected | Needs compatible images |
| Toxiproxy | Docker | Docker | Docker | Check image manifests |
| tc-netem | No native support | Conditional | No native support | No native support |

The Windows 10/11 path needs Docker Desktop with Linux containers. Only the Windows host listed in the validation report was exercised. The Linux containers running there do not establish support for a separate Linux host. macOS needs Docker Desktop. Check each image's architecture before deployment. Node.js 22 is the CI baseline. Package metadata requires Node.js 20 or newer.

The default engine is Toxiproxy. The optional Linux tc-netem adapter needs the tc utility, an isolated network namespace, a disposable interface and appropriate network administration privileges. The default images do not grant these. Never enable it on a primary interface. There is no automatic engine substitution. Mock engines are for tests.
