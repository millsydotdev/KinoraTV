# Kinora Staging Guide (v0.6.2)

This document specifies the architecture, data isolation guarantees, build commands, automated CI/CD pipeline, developer workflow, and validation procedures for the Kinora staging environment.

For the comprehensive engineering workflow, see [DEVELOPMENT-AND-RELEASE-WORKFLOW.md](docs/DEVELOPMENT-AND-RELEASE-WORKFLOW.md).

---

## 1. Overview and Purpose

The staging environment provides a production-equivalent desktop runtime for testing release candidate packages before public distribution.

Staging guarantees that release testing:

1. Never modifies or corrupts the user's real media library, playlists, or settings.
2. Accurately tests native packaging, code signing, IPC boundaries, and updater policies.
3. Operates under explicit visual and environmental disambiguation.
4. Validates cross-platform package generation across Linux, Windows, and macOS.

---

## 2. Isolation Guarantees

Staging is isolated from production across the entire desktop stack:

| Parameter | Development | Staging | Production |
|---|---|---|---|
| **Bundle Identifier** | `io.github.millsydotdev.kinora` | `io.github.millsydotdev.kinora.staging` | `io.github.millsydotdev.kinora` |
| **Product Name** | `Kinora Dev` | `Kinora Staging` | `Kinora` |
| **Window Title** | `Kinora` | `Kinora [Staging]` | `Kinora` |
| **Data Directory (Linux)** | `~/.local/share/io.github.millsydotdev.kinora/` or browser storage | `~/.local/share/io.github.millsydotdev.kinora.staging/` | `~/.local/share/io.github.millsydotdev.kinora/` |
| **Data Directory (macOS)** | `~/Library/Application Support/io.github.millsydotdev.kinora/` | `~/Library/Application Support/io.github.millsydotdev.kinora.staging/` | `~/Library/Application Support/io.github.millsydotdev.kinora/` |
| **Data Directory (Windows)** | `%APPDATA%\io.github.millsydotdev.kinora\` | `%APPDATA%\io.github.millsydotdev.kinora.staging\` | `%APPDATA%\io.github.millsydotdev.kinora\` |
| **Updater Endpoint** | Disabled | `.../releases/download/staging-latest/latest.json` | `.../releases/latest/download/latest.json` |
| **Build Mode (`__APP_ENV__`)** | `development` | `staging` | `production` |

---

## 3. Staging Build Commands

Run staging commands directly from the repository root:

```bash
# 1. Compile web frontend for staging (inlines __APP_ENV__ = "staging")
npm run build:staging

# 2. Run staging desktop app in development mode with staging configuration
npm run tauri:dev:staging

# 3. Build native staging distribution packages (.rpm, .deb, AppImage on Linux)
npm run tauri:build:staging

# 4. Build unsigned staging packages (for local validation without signing keys)
npm run tauri:build:staging -- --no-sign
```

### Staging Configuration File

Staging configuration is defined in `src-tauri/tauri.staging.conf.json`. It inherits base security, CSP, and window properties from `tauri.conf.json`, overriding:

- `productName`: "Kinora Staging"
- `identifier`: "io.github.millsydotdev.kinora.staging"
- `build.beforeBuildCommand`: "npm run build:staging"
- `app.windows[0].title`: "Kinora [Staging]"
- `plugins.updater.endpoints`: `["https://github.com/millsydotdev/KinoraTV/releases/download/staging-latest/latest.json"]`

---

## 4. Automated Staging CI/CD Deployment

Automated staging builds and distributions are managed by `.github/workflows/staging.yml`.

### Workflow Triggers

1. **Push to `staging` branch**: Triggered whenever changes are merged into the staging integration branch.
2. **Push to staging tags**: Triggered by tags matching `staging-*` or `v*-staging*`.
3. **Manual Dispatch**: Triggered from GitHub Actions UI with an optional `dry_run` toggle.

### Pipeline Stages

1. **Quality Gate (`quality-gate`)**:
   - Executes `bash scripts/quality-gate.sh` on Ubuntu 24.04.
   - Enforces version check, TypeScript typecheck, Vitest frontend tests, multi-timezone invariance, and Rust engine tests.
2. **Matrix Staging Build (`build-staging`)**:
   - `linux-x64` (Ubuntu 24.04): produces `.deb`, `.rpm`, and `.AppImage`.
   - `windows-x64` (Windows Latest): produces `.exe` (NSIS) and `.msi`.
   - `macos-arm64` (macOS Latest): produces Apple Silicon `.dmg`.
   - `macos-x64` (macOS Latest): produces Intel x86_64 `.dmg`.
   - Signs binaries when `TAURI_SIGNING_PRIVATE_KEY` is available; builds with `--no-sign` otherwise.
   - Generates SHA-256 checksums per platform.
3. **Publish Staging Release (`publish-staging`)**:
   - Consolidates all platform packages and checksums into `staging-dist/`.
   - When signed `.sig` payloads are present, generates `staging-dist/latest.json` targeting tag `staging-latest` via `scripts/generate-updater-manifest.cjs --dist-dir staging-dist --tag staging-latest`; unsigned `--no-sign` runs omit `latest.json` cleanly.
   - Publishes to GitHub Releases targeting tag `staging-latest`.
   - Marks the release as a Pre-release.
   - Never overwrites or interferes with production releases or tags.

---

## 5. Developer Staging Workflow

Developers follow this structured promotion path:

```text
Developer Feature Branch
        |
        v
   Pull Request (against staging)
        |
        v
   CI Validation (Quality Gate)
        |
        v
  Integration Branch (staging)
        |
        v
 Automated Staging Deployment (.github/workflows/staging.yml)
        |
        v
   QA Validation and Sign-off
        |
        v
 Production Release (main branch tag)
```

### Local staging work and owner review

1. Use the [isolated, credential-free walkthrough](CONTRIBUTING.md#credential-free-local-checkout-and-staging-preparation) and the exact approved revision. Prepare only named changes, keep ordinary gates, and note any environmental blocker.
2. Build the Web staging bundle for a browser distinction only. For installed behavior, on an authorized native host use the unsigned local command from Section 3. In the staged configuration the wrapper supplies the native override, and the configured `beforeBuildCommand` runs the staging Web build. Do not infer the dev server's mode from the override alone.
3. For verification from CI, use approved run artifacts of the exact SHA/variant. The existing workflow can publish on a staging branch/tag trigger; do not push or dispatch it as a dry run. Artifact existence or a `staging-latest` name is not proof of identity, live update support or protected release permission.
4. Inspect matching version/build provenance and hashes, then run the isolated verification below. Keep test and failure notes with the actual package. Review/promotion is a separate owner decision under the existing protected workflow, not a direct merge or tag push.

---

## 6. Staging Build Identification and Verification

Local documentation checkpoint: at `270cc512c7ce6df0f70e55708720f72f6741c299` the package/Cargo/Tauri version resolved to 0.6.2, the Web doctor check passed, and `npm run build:staging` served the byte-identical built index over loopback (SHA-256 `92e3d1cd821ea128a0d2b10b5dba2cd9b9a8141ad4ca2197cbd323150411552d`).

The isolated offline `npm ci` could not fetch a missing cache entry; the Web-only run reused compatible existing dependencies. Fresh dependency installation, the full quality gate, Compose fixtures and native package/migration checks were not verified in that environment.

Every staging build provides transparent identification to prevent confusion with production builds:

1. **Window Title**: Displays `Kinora [Staging]`.
2. **Settings > About Screen**:
   - Product heading displays `Kinora Staging (KinoraTV)`.
   - Build row displays `Kinora Staging` with `v0.6.2 [Staging]`.
   - Environment indicator displays `Environment: staging`.
   - Active data directory displays `~/.local/share/io.github.millsydotdev.kinora.staging/`.
3. **Desktop Entry**:
   - The Linux desktop launcher is named `Kinora Staging.desktop` with `Name=Kinora Staging`.

### Runtime Verification in Isolated Environment

To verify a staging package locally without affecting user files:

```bash
# 1. Create temporary isolated XDG directories
mkdir -p /tmp/kinora-staging-test/{data,config,cache,state}

# 2. Run the staging binary under isolated environment
XDG_DATA_HOME=/tmp/kinora-staging-test/data \
XDG_CONFIG_HOME=/tmp/kinora-staging-test/config \
XDG_CACHE_HOME=/tmp/kinora-staging-test/cache \
XDG_STATE_HOME=/tmp/kinora-staging-test/state \
src-tauri/target/release/kinora

# 3. Verify that data was written strictly to the staging directory:
ls -la /tmp/kinora-staging-test/data/io.github.millsydotdev.kinora.staging/

# 4. Verify that production directory was never touched:
ls -la ~/.local/share/io.github.millsydotdev.kinora/
```

### Staging Verification Checklist

- [ ] **Quality gate:** Run `npm run test:gate` and record the command, commit, and result.
- [ ] **Native staging package:** Run `npm run tauri:build:staging -- --no-sign` on a host with Tauri prerequisites; retain the package path and build result. A web bundle or passing frontend tests do not establish native packaging readiness.
- [ ] **Installed-package data isolation:** Install and launch that package using fresh temporary OS data/config directories. Verify the staging identifier is used and production data remains unchanged; record the tested OS and evidence.
- [ ] **Staging identity:** Inspect the installed app's window title and Settings/About build/environment/data-directory rows.
- [ ] **Navigation and overlays:** Exercise the current route inventory and Live TV/Movies detail drawers in the installed app; record any exclusions or failures.
- [ ] **Native network security:** Exercise private/loopback destination rejection and error redaction through the native fetch path, not a frontend mock; record test evidence.
- [ ] **Automated staging workflow:** Verify a real workflow run and artifact set before claiming cross-platform staging CI is operational. A workflow file existing in the checkout is not evidence that it ran successfully.

**Status rule (2026-12-07):** This checklist is intentionally unchecked until each item is re-verified against the current `v0.6.2` checkout and its evidence is recorded. Previous checkmarks were historical assertions from the older v0.6.0 baseline and are not proof of current native or staging readiness. Do not report native-package, installed-app, or remote CI readiness based only on a frontend build, source configuration, or workflow definition.
