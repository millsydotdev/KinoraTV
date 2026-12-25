# Kinora Release Guide

This document specifies the authoritative release gate criteria, packaging matrices, signing standards, and distribution procedures for Kinora releases.

For the developer and staging workflows, see [DEVELOPMENT-AND-RELEASE-WORKFLOW.md](docs/DEVELOPMENT-AND-RELEASE-WORKFLOW.md) and [STAGING.md](STAGING.md).

---

## 1. Release Philosophy and Versioning

Kinora strictly follows [Semantic Versioning (SemVer 2.0.0)](https://semver.org/):

- **MAJOR (`X.0.0`)**: Incompatible API, architecture, or storage breaking changes.
- **MINOR (`0.X.0`)**: Backwards-compatible feature additions, layout redesigns, and new capabilities.
- **PATCH (`0.0.X`)**: Backwards-compatible bug fixes and security remediations.

The single authoritative source of truth for the project version is `package.json`. The current `v0.7.0` development target is unreleased. Root package, npm lock root, Cargo package/lock and Tauri version pointer must agree. Only change the version on the approved development branch when requested; validate the current version without a bump:

```bash
npm run version:check
npm run changelog:validate
# When separately approved: npm run version:sync NEW_VERSION
```

---

## 2. Release Gates

An exact release candidate must pass the current quality gates and applicable hosted release checks before publication. Record the commit SHA, version, command, platform, actual test totals and exit status. A historical test count is not a current acceptance threshold.

1. **Gate 0: Version Consistency**
   - Validates the authoritative version, Rust package and lockfile, npm lockfile root, Tauri version reference and matching CI tag when applicable. Includes repository guard, Markdown, changelog and version regression checks, including Android version authority.
   - Command: `npm run version:check`

2. **Gate 1: Static Typecheck**
   - Full TypeScript compilation and the performance-budget/native-smoke harness checks in the quality gate.
   - Command: `npm run typecheck`

3. **Gate 2: Vitest Application Suite**
   - The complete current frontend test partition, covering screens, components, themes, state persistence and IPC. Record actual files, passed/failed/skipped tests and any exclusions.
   - Command: `npm test`

4. **Gate 3: Multi-Timezone Schedule Invariance**
   - Executes guide schedule tests across `Europe/London`, `America/New_York`, and `Pacific/Auckland`.
   - Verifies covered programme-time and duration cases across those zones; it is not a universal guarantee.

5. **Gate 4: Rust Engine and Security Verification**
   - Rust formatting check (`cargo fmt --check`).
   - Clippy compiler lints with zero warnings (`cargo clippy --locked --all-targets -- -D warnings`).
   - Run the complete current locked native test suite and retain actual totals and relevant ignored-test reasons.
   - Command: `npm run test:rust -- --locked`. The fuller `npm run ci` also checks fixture-feature Rust builds, audits and third-party notices; fixture features must never enter release packaging.

6. **Gate 5: Isolated Native Smoke**
   - Requires the native debug executable, drivers and fixture servers described in [native-smoke](scripts/native-smoke/README.md). A missing prerequisite is NOT RUN, not a pass.
   - Set `KINORA_REQUIRE_NATIVE_SMOKE=1` when this local gate is mandatory. Retain startup, import and security evidence.

7. **Separate hosted and release acceptance**
   - Run the applicable [CI workflow](.github/workflows/ci.yml), dependency and licence audits, secret scanning and [Security & CodeQL workflow](.github/workflows/security.yml) against the exact candidate. Document any advisory exceptions.
   - Verify exact packaged binaries, signatures, checksums, SBOM, install/upgrade/rollback and supported platform/device acceptance.
   - Keep release and distribution approval separate from green CI. Gated owner approval is still required; no automatic publication.

Run the full gate suite locally with a single command:

```bash
npm run test:gate
```

---

## 3. Cross-Platform Packaging Matrix

The production workflow configures these build targets. Actual signed artifacts, install/upgrade, device verification and distribution are independent requirements:

| Platform | Target Identifier | Package Formats | Notes |
|---|---|---|---|
| **Linux (x64)** | `x86_64-unknown-linux-gnu` | `.rpm`, `.deb`, `.AppImage` | WebKitGTK 4.1 runtime |
| **Linux (arm64)** | `aarch64-unknown-linux-gnu` | `.rpm`, `.deb`, `.AppImage` | ARM64 runner |
| **Windows (x64)** | `x86_64-pc-windows-msvc` | `.exe` (NSIS), `.msi` | WebView2 runtime |
| **Windows (arm64)** | `aarch64-pc-windows-msvc` | `.exe` (NSIS), `.msi` | ARM64 runner |
| **macOS (Apple Silicon)** | `aarch64-apple-darwin` | `.dmg`, `.app` bundle | Hardened runtime, notarized |
| **macOS (Intel)** | `x86_64-apple-darwin` | `.dmg`, `.app` bundle | Hardened runtime, notarized |
| **Android KinoraTV** | `io.github.millsydotdev.kinora` | APK, AAB | Independent signing and metadata |
| **Android Kinora Remote** | `io.github.millsydotdev.kinora.remote` | APK, AAB | Independent signing and metadata |

Android 0.7.0 candidate codes are TV 7000 and Remote 700 under the existing separate formulas. Exact APK/AAB metadata, signing, historic published code floors and device checks remain mandatory before production. Prerelease Android codes need a separately reviewed monotone policy.

---

## 4. Cryptographic Signing and Verification

1. **Tauri Updater Signatures:**
   - Production updater payloads require Minisign signatures and signed-version binding. Unsigned local, CI or staging builds are not signed-release receipts; Android signing and package metadata are separately verified.
   - Signature files (`.sig`) are validated against the public key embedded in `src-tauri/tauri.conf.json`.

2. **Checksum Manifest (`SHA256SUMS.txt`):**
   - Every release generates a consolidated SHA-256 checksum file covering all built packages.
   - Users can verify package integrity with `sha256sum -c SHA256SUMS.txt`.

3. **Updater Manifest (`latest.json`):**
   - Generated dynamically by `scripts/generate-updater-manifest.cjs`.
   - Contains version metadata, release notes, platform URLs, and Minisign signatures.

---

## 5. Production release approval

A completed local or staging walkthrough does not authorize publication. First establish exact approved SHA, the relevant [staging readout](STAGING.md#6-staging-build-identification-and-verification), [release readiness](docs/RELEASE-READINESS.md) and owned artefacts and receipts. Use the normal gated review and independently verified hosted configuration, with explicit owner sign-off on target, audience, timing, release data and rollback. The [release workflow](.github/workflows/release.yml) has separate build and publication controls. Its same-tag asset upload can replace files referenced by an existing manifest, and HTTP reachability does not establish remote byte identity. Require exact tag/commit provenance and remote checksum readback before approving production; do not silently retry over existing releases. Do not trigger its tag/dispatch paths just to test a local change. An unsigned install, archived staging artifact or checked-in workflow never certifies a signed release.

---

## 6. Rollback procedures

Keep the previous known compatible signed artifact, checksum, manifest and isolated recovery evidence. Assess whether the problem requires a scoped hold, update rollback or a separately approved corrective release; use verified exact artifacts and check data safety in an isolated profile before any hosted action. Do not edit a live updater feed, publish an older manifest, retag, or promise universal downgrade compatibility on the strength of a versioned JSON format. Any action requires fresh owner approval and the actual protected rollback procedure.
