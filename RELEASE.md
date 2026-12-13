# Kinora Release Guide

This document specifies the authoritative release gate criteria, packaging matrices, signing standards, and distribution procedures for Kinora releases.

For the developer and staging workflows, see [DEVELOPMENT-AND-RELEASE-WORKFLOW.md](docs/DEVELOPMENT-AND-RELEASE-WORKFLOW.md) and [STAGING.md](STAGING.md).

---

## 1. Release Philosophy and Versioning

Kinora strictly follows [Semantic Versioning (SemVer 2.0.0)](https://semver.org/):

- **MAJOR (`X.0.0`)**: Incompatible API, architecture, or storage breaking changes.
- **MINOR (`0.X.0`)**: Backwards-compatible feature additions, layout redesigns, and new capabilities.
- **PATCH (`0.0.X`)**: Backwards-compatible bug fixes and security remediations.

The single authoritative source of truth for the project version is `package.json`. Version synchronization across `src-tauri/Cargo.toml` and documentation is maintained via:

```bash
node scripts/sync-version.cjs <new-version>
node scripts/validate-version.cjs
```

---

## 2. Release Gates

A release build must pass all automated quality gates before tag creation:

```text
[ Gate 0: Version Check ] -> [ Gate 1: TypeScript ] -> [ Gate 2: Vitest 476 Tests ]
                                                                   |
[ Gate 5: Supply Chain ]  <- [ Gate 4: Rust Engine ] <- [ Gate 3: Multi-Timezone ]
```

1. **Gate 0: Version Consistency**
   - Validates that `package.json`, `Cargo.toml`, and `Cargo.lock` agree on the authoritative version.
   - Command: `npm run version:check`

2. **Gate 1: Static Typecheck**
   - Full TypeScript compilation with strict mode.
   - Command: `npm run typecheck`

3. **Gate 2: Vitest Application Suite**
   - 49 test files covering screens, UI components, themes, state persistence, and IPC boundaries.
   - Command: `npm test`

4. **Gate 3: Multi-Timezone Schedule Invariance**
   - Executes guide schedule tests across `Europe/London`, `America/New_York`, and `Pacific/Auckland`.
   - Guarantees daylight-saving transitions never disrupt programme air times or duration calculations.

5. **Gate 4: Rust Engine and Security Verification**
   - Rust formatting check (`cargo fmt --check`).
   - Clippy compiler lints with zero warnings (`cargo clippy --all-targets -- -D warnings`).
   - 176 native unit and integration tests covering M3U parsing, XMLTV validation, HLS rewriter, fetch security, and stream handles.
   - Command: `npm run test:rust`

6. **Gate 5: Supply Chain and Dependency Audit**
   - Dependencies vetted via `npm audit` and `cargo audit`.
   - Licensing compliance verified via `cargo deny check`.

Run the full gate suite locally with a single command:

```bash
npm run test:gate
```

---

## 3. Cross-Platform Packaging Matrix

Production packages are built for the following target architectures:

| Platform | Target Identifier | Package Formats | Notes |
|---|---|---|---|
| **Linux (x64)** | `x86_64-unknown-linux-gnu` | `.rpm`, `.deb`, `.AppImage` | WebKitGTK 4.1 runtime |
| **Windows (x64)** | `x86_64-pc-windows-msvc` | `.exe` (NSIS), `.msi` | WebView2 runtime |
| **macOS (Apple Silicon)** | `aarch64-apple-darwin` | `.dmg`, `.app` bundle | Hardened runtime, notarized |
| **macOS (Intel)** | `x86_64-apple-darwin` | `.dmg`, `.app` bundle | Hardened runtime, notarized |

---

## 4. Cryptographic Signing and Verification

1. **Tauri Updater Signatures:**
   - Every release archive (`.tar.gz`, `.zip`) is cryptographically signed using a Minisign private key (`TAURI_SIGNING_PRIVATE_KEY`).
   - Signature files (`.sig`) are validated against the public key embedded in `src-tauri/tauri.conf.json`.

2. **Checksum Manifest (`SHA256SUMS.txt`):**
   - Every release generates a consolidated SHA-256 checksum file covering all built packages.
   - Users can verify package integrity with `sha256sum -c SHA256SUMS.txt`.

3. **Updater Manifest (`latest.json`):**
   - Generated dynamically by `scripts/generate-updater-manifest.cjs`.
   - Contains version metadata, release notes, platform URLs, and Minisign signatures.

---

## 5. Production release approval

A completed local or staging walkthrough does not authorize publication. First establish exact approved SHA, the relevant [staging readout](STAGING.md#6-staging-build-identification-and-verification), [release readiness](docs/RELEASE-READINESS.md) and owned artefacts and receipts. Use the normal gated review and independently verified hosted configuration, with explicit owner sign-off on target, audience, timing, release data and rollback. The [release workflow](.github/workflows/release.yml) has separate build and publication controls; do not trigger its tag/dispatch paths just to test a local change. An unsigned install, archived staging artifact or checked-in workflow never certifies a signed release.

---

## 6. Rollback procedures

Keep the previous known compatible signed artifact, checksum, manifest and isolated recovery evidence. Assess whether the problem requires a scoped hold, update rollback or a separately approved corrective release; use verified exact artifacts and check data safety in an isolated profile before any hosted action. Do not edit a live updater feed, publish an older manifest, retag, or promise universal downgrade compatibility on the strength of a versioned JSON format. Any action requires fresh owner approval and the actual protected rollback procedure.
