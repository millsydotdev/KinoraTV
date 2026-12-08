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

### Exact Git Commands for Developers

#### Step 1: Create a feature branch

```bash
git checkout staging
git pull origin staging
git checkout -b feature/stream-buffer-optimization
```

#### Step 2: Implement and verify locally

```bash
# Verify code quality gates locally
npm run test:gate

# Build local staging package to test native behavior
npm run tauri:build:staging -- --no-sign
```

#### Step 3: Commit using conventional commits

```bash
git add .
git commit -m "feat(playback): optimize hls stream buffer threshold"
git push -u origin feature/stream-buffer-optimization
```

#### Step 4: Open a Pull Request

Open a pull request on GitHub:

- Base branch: `staging`
- Compare branch: `feature/stream-buffer-optimization`
- Ensure all automated PR status checks pass.

#### Step 5: Merge into staging branch

Once approved:

```bash
git checkout staging
git pull origin staging
git merge --ff-only feature/stream-buffer-optimization
git push origin staging
```

Pushing to `staging` automatically triggers `.github/workflows/staging.yml`.

#### Step 6: QA Validation of the Staging Build

Download the staging package from the `staging-latest` release on GitHub or inspect the build artifact. Test in an isolated environment as described in Section 6.

#### Step 7: Promotion to Production

Staging success is not production approval. Promote only after explicit owner approval, using the repository's verified protected pull-request and release process. Do not directly merge or push to `main`, create/move a release tag, or publish a production release from this checklist. If the protected promotion path and its required checks have not been verified in the repository, stop and resolve that gap before promotion.

---

## 6. Staging Build Identification and Verification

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
