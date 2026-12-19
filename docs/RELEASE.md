# Local release procedure

The root package.json is the release version authority. The existing app and CLI packages were already at 1.0.0. The earlier root 0.1.0 was private development metadata. No historical release is inferred. Use MAJOR.MINOR.PATCH for breaking changes, compatible features and compatible fixes respectively.

1. Update the root, API, web, target, adapter and CLI manifests together. Regenerate the root, API and web lockfiles with npm install --package-lock-only in each directory. Align the three local Compose image tags and the version in the release notes and installation examples. Keep the CLI license copy identical to LICENSE.
2. Review [changes](../CHANGELOG.md), [compatibility](COMPATIBILITY.md) and [security](../SECURITY.md). Fill the notes from the template below. Check a clean checkout with Node.js 22, npm, Docker and Compose v2.
3. Run `npm run release:check`. This performs locked installs, creates a temporary SQLite database, checks JavaScript syntax and version agreement, typechecks and builds all three components, runs the test suites, builds local images and starts a unique Compose project on free loopback ports. It checks the compiled server, rejects bad configuration, runs real scenarios and verifies history after a restart. It shuts down its own containers and retains the validation volume. It never resets the developer database. Do not run simultaneous builds in the same checkout.
4. For a machine without Docker use `npm run release:check -- --portable`. It explicitly skips live dependencies and the API suite. A portable pass alone is insufficient for release. The [workflow](../.github/workflows/release-check.yml) uses full validation on Ubuntu and portable checks on Windows and macOS. Artifact visibility follows repository permissions. No registry or release is published.
5. For package-only work run `npm run release:pack` after installing the API build tools. The script compiles the CLI, compares npm pack --dry-run with the real archive allowlist, installs offline in a temporary prefix, checks the executable and commands, and computes SHA-256 digests. Keep only the candidate's listed files for distribution.

## Artifacts

- release/netreplay-1.0.0-cli.tgz contains the launcher, compiled JavaScript, declarations, metadata, README and MIT license.
- release/netreplay-1.0.0-dependencies.json inventories locked API and web packages, including optional and development entries, plus CLI runtime dependencies. This is not a complete container OS SBOM.
- release/netreplay-1.0.0-notes.md describes changes and upgrade requirements.
- release/SHA256SUMS.txt lists the three digests. Compare with `Get-FileHash release/* -Algorithm SHA256` in PowerShell, `sha256sum -c SHA256SUMS.txt` in release/ on Linux, or `shasum -a 256 -c SHA256SUMS.txt` there on macOS. Checksums detect changes but do not prove publisher identity.

## Dependency review

Run `npm --prefix apps/api audit` and `npm --prefix apps/web audit` again with and without `--omit=dev`. Review advisory paths and runtime exposure independently of functional validation. The initial review reported high severity findings in both runtime dependency trees and critical development findings involving Vitest and tinypool. Investigate before public distribution. Major upgrades need separate compatibility testing. Passing functional validation does not waive these findings.

## Release notes template

- Version and intended audience
- Major functionality and usage examples
- Bug fixes and regression coverage
- Security changes and open advisories
- Breaking changes and configuration differences
- Installation commands and checksum verification
- Tested platforms and known limitations
- Backup, upgrade, migration and rollback procedure

See the [candidate notes](RELEASE-NOTES.md).
