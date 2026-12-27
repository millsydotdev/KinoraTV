# Kinora Staging Guide (0.7.0 development target)

This document specifies the architecture, configured isolation, build commands, CI/CD pipeline, developer workflow, and validation procedures for the Kinora staging environment.

For the comprehensive engineering workflow, see [DEVELOPMENT-AND-RELEASE-WORKFLOW.md](docs/DEVELOPMENT-AND-RELEASE-WORKFLOW.md).

---

## 1. Overview and Purpose

The staging environment provides a production-equivalent desktop runtime for testing release candidate packages before public distribution.

The staging configuration is designed to separate the desktop bundle identifier, title and updater endpoint. These are configuration facts, not proof that a particular package, profile or platform passed. Use a disposable OS account/profile and exact approved package. Ordinary development and production use the same default identifier; do not launch a native development build in a real user's live profile. Verify installed behavior, signing, data isolation and platform acceptance independently.

---

## 2. Configured environment separation

The configured defaults differ as follows. Verify actual runtime paths and mode on the selected host:

| Parameter | Development | Staging | Production |
|---|---|---|---|
| **Bundle Identifier** | `io.github.millsydotdev.kinora` | `io.github.millsydotdev.kinora.staging` | `io.github.millsydotdev.kinora` |
| **Product Name** | `Kinora` | `Kinora Staging` | `Kinora` |
| **Packaged main executable basename** | Not an installed package | `kinora-staging` | `kinora` |
| **Window Title** | `Kinora` | `Kinora [Staging]` | `Kinora` |
| **Data Directory (Linux)** | `~/.local/share/io.github.millsydotdev.kinora/` or browser storage | `~/.local/share/io.github.millsydotdev.kinora.staging/` | `~/.local/share/io.github.millsydotdev.kinora/` |
| **Data Directory (macOS)** | `~/Library/Application Support/io.github.millsydotdev.kinora/` | `~/Library/Application Support/io.github.millsydotdev.kinora.staging/` | `~/Library/Application Support/io.github.millsydotdev.kinora/` |
| **Data Directory (Windows)** | `%APPDATA%\io.github.millsydotdev.kinora\` | `%APPDATA%\io.github.millsydotdev.kinora.staging\` | `%APPDATA%\io.github.millsydotdev.kinora\` |
| **Updater Endpoint** | Debug/configuration-dependent; do not exercise live updates in local smoke | `.../releases/download/staging-latest/latest.json` | `.../releases/latest/download/latest.json` |
| **Build Mode (`__APP_ENV__`)** | `development` | `staging` for packaged Web bundle; verify dev mode separately | `production` |

---

## 3. Staging Build Commands

Run staging commands directly from an isolated repository root after `npm ci` and the [development prerequisites](DEVELOPMENT.md). Use an authorized compatible native host and capped build resources.

```bash
# Compile the Web staging bundle.
npm run build:staging

# Native hot reload using the staging configuration; verify actual Vite mode.
npm run tauri:dev:staging

# Local unsigned native packaging without signing keys.
npm run tauri:build:staging -- --no-sign
```

Only an authorized signing runner may omit `--no-sign`. The staging overlay changes both `beforeBuildCommand` and `beforeDevCommand`, explicitly selecting Vite staging mode. The actual native hot-reload mode still requires runtime verification. The Linux x64 wrapper prepares checksum-pinned speech assets using curl, tar, CMake and a C/C++ toolchain; missing dependencies or cache/network access are blockers.

### Staging Configuration File

Staging configuration is defined in `src-tauri/tauri.staging.conf.json`. It inherits base security, CSP, and window properties from `tauri.conf.json`, overriding:

- `productName`: "Kinora Staging"
- `mainBinaryName`: "kinora-staging" (packaged main binary; the Cargo target remains `kinora`)
- `identifier`: "io.github.millsydotdev.kinora.staging"
- `build.beforeDevCommand`: "npm run dev -- --mode staging"
- `build.beforeBuildCommand`: "npm run build:staging"
- `app.windows[0].title`: "Kinora [Staging]"
- `plugins.updater.endpoints`: `["https://github.com/millsydotdev/KinoraTV/releases/download/staging-latest/latest.json"]`

---

## 4. Automated Staging CI/CD Deployment

Automated staging builds and distributions are managed by `.github/workflows/staging.yml`.

### Workflow Triggers

1. **Push to `staging` branch**: Triggered whenever changes are merged into the staging integration branch.
2. **Push to staging tags**: Triggered by tags matching `staging-*` or `v*-staging*`.
3. **Manual Dispatch**: Triggered from GitHub Actions UI with `dry_run` defaulting to true. Branch and tag pushes can enter publication; do not use them as tests.

### Pipeline Stages

1. **Quality Gate (`quality-gate`)**:
   - Executes `bash scripts/quality-gate.sh` on Ubuntu 24.04.
   - Enforces version check, TypeScript typecheck, Vitest frontend tests, multi-timezone invariance, and Rust engine tests.
2. **Matrix Staging Build (`build-staging`)**:
   - `linux-x64` (Ubuntu 24.04): produces `.deb`, `.rpm`, and `.AppImage`.
   - `windows-x64` (Windows Latest): produces `.exe` (NSIS) and `.msi`.
   - `macos-arm64` (macos-15): produces Apple Silicon `.dmg`.
   - `macos-x64` (macos-15-intel): produces Intel x86_64 `.dmg`.
   - Signs binaries when `TAURI_SIGNING_PRIVATE_KEY` is available; builds with `--no-sign` otherwise.
   - Generates SHA-256 checksums per platform.
3. **Artifact retrieval and separately authorized publication (`publish-staging`)**:
   - Build jobs upload `kinora-staging-<platform>` artifacts with checksums (14-day retention). Publication consolidates packages into `staging-dist/`.
   - When signed `.sig` payloads are present, generates `staging-dist/latest.json` targeting tag `staging-latest` via `scripts/generate-updater-manifest.cjs --dist-dir staging-dist --tag staging-latest`; unsigned `--no-sign` runs omit `latest.json` cleanly.
   - Publication requires a successful build, `dry_run` not true, and reviewed non-development changelog metadata; the current 0.7.0 development record does not satisfy publication. Do not change this guard to test a build.
   - An authorized publication can update the `staging-latest` prerelease, including replacing prior staging assets. This is a separate release action, not proof of a safe retry, owner approval or production readiness.

---

## 5. Developer Staging Workflow

The active development target is `v0.7.0`. The owner-controlled path is:

```text
Approved development SHA
  -> focused branch or PR, applicable local checks and full hosted CI/security
  -> owner review
  -> separately authorized staging build or exact existing artifact retrieval
  -> independent installed QA
  -> owner decision on protected PR to main
  -> exact-main release and rollback review
```

The checked-in promotion readiness workflow is manually dispatched and read-only, using a source branch and full exact SHA. It does not create or merge a PR. Do not push directly to main, push staging tags, or dispatch release publication as part of this walkthrough.

### Local staging work and owner review

1. Use the [isolated, credential-free walkthrough](CONTRIBUTING.md#credential-free-local-checkout-and-staging-preparation) and the exact approved revision. Prepare only named changes, keep ordinary gates, and note any environmental blocker.
2. Build the Web staging bundle for a browser distinction only. For installed behavior, on an authorized native host use the unsigned local command from Section 3. In the staged configuration the wrapper supplies the native override, and the configured `beforeBuildCommand` runs the staging Web build. Do not infer the dev server's mode from the override alone.
3. For verification from CI, use approved run artifacts of the exact SHA/variant. The existing workflow can publish on a staging branch/tag trigger; do not push or dispatch it as a dry run. Artifact existence or a `staging-latest` name is not proof of identity, live update support or protected release permission. In GitHub Actions, open Staging Deployment, select the approved run with its exact head SHA/ref and successful target job, then download only its `kinora-staging-linux-x64`, `kinora-staging-windows-x64`, `kinora-staging-macos-arm64` or `kinora-staging-macos-x64` artifact while retained. Record the run URL/ID, SHA, version, variant, package filename and checksum. If missing or expired, report unavailable; do not substitute a release or start a new run without approval.
4. Inspect matching version/build provenance and hashes, then run the isolated verification below. Keep test and failure notes with the actual package. Review/promotion is a separate owner decision under the existing protected workflow, not a direct merge or tag push.

---

## 6. Staging Build Identification and Verification

Historical evidence only (not 0.7.0 readiness). Local documentation checkpoint: at `270cc512c7ce6df0f70e55708720f72f6741c299` the package/Cargo/Tauri version resolved to 0.6.2, the Web doctor check passed, and `npm run build:staging` served the byte-identical built index over loopback (SHA-256 `92e3d1cd821ea128a0d2b10b5dba2cd9b9a8141ad4ca2197cbd323150411552d`).

The isolated offline `npm ci` could not fetch a missing cache entry; the Web-only run reused compatible existing dependencies. Fresh dependency installation, the full quality gate, Compose fixtures and native package/migration checks were not verified in that environment.

Verify the following expected staging identity against the actual package:

1. **Window Title**: Displays `Kinora [Staging]`.
2. **Settings > About Screen**:
   - Product heading displays `Kinora Staging`.
   - Build row shows actual version (0.7.0 for the current development candidate), native profile and staging build mode. Release maturity remains Development until reviewed release metadata establishes otherwise.
   - Verify actual build mode is Staging; do not infer it from the bundle ID.
   - Active data directory displays `~/.local/share/io.github.millsydotdev.kinora.staging/`.
3. **Desktop Entry**:
   - The Linux desktop launcher must have `Name=Kinora Staging` and target the packaged `kinora-staging` executable, not production’s `kinora`. Inspect the real launcher filename, Exec and Icon from the package. Distinct main executables do not prove all package paths can coexist; installed coexistence and upgrade behavior remain separate runtime checks.

### Runtime Verification in Isolated Environment

On a compatible authorized Linux host, install or unpack the exact checksum-verified staging package into a disposable OS user/profile. Record package provenance and the actual executable. Do not use a generic release target path or your live profile. For an unpacked executable in a disposable user:

```bash
# Replace with the actual verified staging executable path.
STAGING_BINARY=/absolute/path/to/verified/staging/executable
test -x "$STAGING_BINARY"
profile=$(mktemp -d "${TMPDIR:-/tmp}/kinora-staging.XXXXXXXX")
mkdir -p "$profile/data" "$profile/config" "$profile/cache" "$profile/state"
XDG_DATA_HOME="$profile/data" XDG_CONFIG_HOME="$profile/config" \
XDG_CACHE_HOME="$profile/cache" XDG_STATE_HOME="$profile/state" "$STAGING_BINARY"
```

Record actual title, version, About data path and disposable profile changes. Production data isolation requires independent authorized before/after evidence, not a directory listing. Keep the test directory for QA/recovery; never delete another profile. Windows/macOS require their own disposable test account and package verification rather than assuming XDG variables apply.

### Staging Verification Checklist

- [ ] **Quality gate:** Run `npm run test:gate` and record the command, commit, and result.
- [ ] **Native staging package:** Run `npm run tauri:build:staging -- --no-sign` on a host with Tauri prerequisites; retain the package path and build result. A web bundle or passing frontend tests do not establish native packaging readiness.
- [ ] **Installed-package data isolation:** Install and launch that package using fresh temporary OS data/config directories. Verify the staging identifier is used and production data remains unchanged; record the tested OS and evidence.
- [ ] **Staging identity:** Inspect the installed app's window title and Settings/About build/environment/data-directory rows.
- [ ] **Navigation and overlays:** Exercise the current route inventory and Live TV/Movies detail drawers in the installed app; record any exclusions or failures.
- [ ] **Native network security:** Exercise private/loopback destination rejection and error redaction through the native fetch path, not a frontend mock; record test evidence.
- [ ] **Automated staging workflow:** Verify a real workflow run and artifact set before claiming cross-platform staging CI is operational. A workflow file existing in the checkout is not evidence that it ran successfully.

**Status rule:** This checklist is intentionally unchecked until each item is verified against the exact current `v0.7.0` candidate and recorded. Previous v0.6.0 and v0.6.2 evidence is historical and are not proof of current native or staging readiness. Do not report native-package, installed-app, or remote CI readiness based only on a frontend build, source configuration, or workflow definition.
