# Changelog

## [Unreleased]

### Added

- Installable CLI archive, checksums, dependency inventory and offline installation tests.
- Locked root setup, portable checks and a full release workflow with isolated Docker services.
- Installation, compatibility, recovery and release guides.

### Changed

- Aligned the root metadata with the existing 1.0.0 packages. This is a candidate version, not a published release.
- The dashboard uses its own origin for API calls in Compose. Docker manages container names and the CLI reads its package version.
- The API requires an explicit SQLite URL in production and checks its environment before serving traffic.

### Fixed

- Corrected the API example database path and declared Prisma migrations as a runtime requirement.
- Forward shutdown signals to the compiled server after startup migrations.

### Security

- Restricted Docker build contexts, pinned the Node and Nginx images and switched the dashboard runtime to an unprivileged account.
- Kept published ports on loopback and restricted configured target origins to local services.
