# Kinora Deployment and CI/CD Guide

This document describes the checked-in CI/CD, signing and packaging configuration. It does not authorize deployment or establish a successful production release.

For the developer workflow and release gates, see [DEVELOPMENT-AND-RELEASE-WORKFLOW.md](docs/DEVELOPMENT-AND-RELEASE-WORKFLOW.md) and [RELEASE.md](RELEASE.md).

---

## 1. CI/CD Architecture Overview

The current target is unreleased 0.7.0 on `v0.7.0`.

```text
Approved development SHA -> full CI/security -> owner review
  -> authorized staging artifact and installed QA
  -> protected main PR and exact-main checks
  -> separately approved release and recovery review
```

The current promotion readiness workflow is manually dispatched, read-only, and takes a source branch and exact full SHA. It neither creates nor merges a PR. CI success provides evidence, not release authority.

---

## 2. Workflows

### Continuous Integration (`.github/workflows/ci.yml`)

- Push and PR targets: `main`, `staging`, `v*`, `release/**`; manual workflow dispatch is also available.
- Uses Node 22 and Rust stable (project minimum Rust 1.92), npm ci, version/changelog, security guard, Markdown, regression and frontend checks. `npm run ci` runs the local core including locked normal and fixture-feature Rust suites, dependency audits, and third-party notices. Hosted CI additionally includes native smoke and platform jobs.
- Linux Ubuntu 24.04 unsigned RPM/DEB/AppImage builds use `npm run tauri:build -- --no-sign` and upload `kinora-packages-ci` (7-day retention).
- Configured other native builds: Windows x64 (windows-latest), macOS Apple Silicon (macos-15), Intel (macos-15-intel); separate KinoraTV and Remote debug APK validation, Docker and secret scanning.
- Security & CodeQL workflow checks main and versioned `v*` branches on push/PR, plus scheduled and manual runs. Green CI is not proof of physical devices, distribution or a signed release.

### Staging (`.github/workflows/staging.yml`)

- Trigger paths: staging branch, staging tags and manual dispatch, whose dry run defaults to true. Branch/tag triggers can enter publication. Do not use them as tests.
- Configured matrix: Linux x64 (Ubuntu 24.04), Windows x64 (windows-latest), Apple Silicon (macos-15) and Intel (macos-15-intel). Platform builds use staging Tauri configuration, signed only when authorized signing inputs are present, otherwise unsigned.
- Each platform uploads `kinora-staging-<platform>` with checksums (14 days).
- Only a successful build with dry_run not true and reviewed non-development changelog metadata can reach the existing publication job. It may replace existing staging-latest assets; separate approval/recovery is required. See [STAGING.md](STAGING.md#5-developer-staging-workflow) for exact authorized artifact retrieval.

### Production (`.github/workflows/release.yml`)

- Versioned tag commit must already be on main; manual production publication requires main, publish_release true, dry_run false. These are configured triggers, not authorization.
- Exact main CI/security success, dependency readiness, locked audits and reviewed release metadata precede production builds.
- Configured desktop release targets: Linux x64 Ubuntu 24.04 and arm64 Ubuntu 24.04-arm; Windows x64 windows-latest and arm64 windows-11-arm; macOS arm64 macos-15 and x64 macos-15-intel. Separate KinoraTV and Kinora Remote signed APK/AAB jobs.
- Desktop updater payloads require valid signed-version signatures; Android package identities and signing are separate. Verify checksums, SBOM and exact artifacts before publication. Existing same-tag asset replacement and remote reachability-only checking remain recovery/provenance concerns, not atomic proof.
- Follow [release approval](RELEASE.md#5-production-release-approval) and [rollback](RELEASE.md#6-rollback-procedures). Do not trigger these workflows, change secrets/protection, promote to main, or publish stores just to test development.

---

## 3. Environment Variables and Secrets Reference

### Protected signing inputs

Workflow input names are not evidence that credentials are configured. Ordinary local development and unsigned CI need no real accounts or signing inputs.

| Input | Purpose |
|---|---|
| TAURI_SIGNING_PRIVATE_KEY | Protected updater bundle signing |
| TAURI_SIGNING_PRIVATE_KEY_PASSWORD | Key password; workflow also supports TAURI_SIGNING_KEY_PASSWORD |
| APPLE_CERTIFICATE, APPLE_CERTIFICATE_PASSWORD | macOS certificate input |
| APPLE_SIGNING_IDENTITY, APPLE_ID, APPLE_PASSWORD, APPLE_TEAM_ID | macOS signing/notarization inputs |
| `ANDROID_TV_KEYSTORE_*` and `ANDROID_REMOTE_KEYSTORE_*` | Separate protected Android release signing; inspect exact required names in release workflow, never values |

### Local environment

Only if needed, in a disposable checkout:

```bash
test -e .env || cp .env.example .env
```

Do not commit private provider URLs, tokens, secrets or signing material.

---

## 4. Local Build Procedures

On an authorized compatible native host with [prerequisites](DEVELOPMENT.md), use unsigned packaging. Linux x64 additionally prepares checksum-pinned speech assets using CMake and its C/C++ toolchain.

```bash
npm ci
npm run doctor
npm run version:check
npm run tauri:build -- --no-sign
# Separate staging configuration:
npm run tauri:build:staging -- --no-sign
```

Run one build at a time under approved resource limits. Record actual package path, target and exact SHA; target-specific paths differ. A Web `npm run build` is not a native package. Only a separately approved signing runner can use protected signing inputs.

---

## 5. Post-Deployment Verification

Following separately approved installation in a disposable test profile:

1. Verify the exact artifact against its supplied checksums (Linux `sha256sum -c SHA256SUMS.txt` or `sha256sum -c SHA256SUMS-staging.txt` from the corresponding checksum directory; macOS `shasum -a 256 -c` with the corresponding manifest; Windows `Get-FileHash` for each exact file).
2. In Settings > About compare installed version against the root version of the exact approved SHA (0.7.0 development), actual native profile, build mode, release maturity, commit and isolated data directory. Production identifier defaults to `io.github.millsydotdev.kinora`, staging to `io.github.millsydotdev.kinora.staging`. Do not infer user-data isolation solely from config.
3. Verify updater feed and signed payload only in a separately authorized isolated updater acceptance test. A digest, reachability or completed local build does not certify live publication.
4. Record run ID, platform, package, checksum, actual installed checks and blocker evidence. Use [private reporting](SECURITY.md) for security findings and [bug report](.github/ISSUE_TEMPLATE/bug_report.yml) for non-security reproducible defects.
