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
| **Updater Endpoint** | Debug/configuration-dependent; do not exercise live updates in local smoke | Disabled (`endpoints: []`); no staging update feed | `.../releases/latest/download/latest.json` |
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
- `plugins.updater.endpoints`: `[]`; staging update discovery stays disabled until explicitly enabled in a separately reviewed change.

---

## 4. Automated Staging CI/CD Deployment

Automated staging builds and distributions are managed by `.github/workflows/staging.yml`.

### Triggers and signing

The checked-in workflow builds on pushes to `staging`, tags matching `staging-*` or `v*-staging*`, and manual dispatch. Pushes and manual dry runs use `--no-sign`. Manual dispatch defaults to `dry_run: true`. Only an explicitly authorized manual dispatch with `dry_run: false` selects the signed build and requires a signing key. It cannot fall back to an unsigned release.

Do not push a branch or tag to test this workflow. Check the exact revision and obtain separate approval before a hosted run. Never inspect or copy private signing values into a receipt.

### Stages and evidence

1. On Ubuntu 24.04, `quality-gate` installs Node 22 and stable Rust with rustfmt and Clippy, verifies the staging artifact operator and runs `bash scripts/quality-gate.sh`. Record unavailable native smoke separately.
2. The four `build-staging` jobs read `src-tauri/target/<target>/release/bundle` and collect packages in `staging-platform/`.

   | Platform | Target | Required packages |
   |---|---|---|
   | linux-x64 | x86_64-unknown-linux-gnu | deb, rpm, AppImage |
   | windows-x64 | x86_64-pc-windows-msvc | MSI, NSIS |
   | macos-arm64 | aarch64-apple-darwin | DMG |
   | macos-x64 | x86_64-apple-darwin | DMG |

3. `verify-staging` requires all four platform artifacts for the same run, attempt and commit. Compare the package paths, architecture, counts, byte sizes and SHA-256 values in each `staging-platform.json` with the downloaded files. Each required family must be present. Record extra packages and updater sidecars separately. Consolidation creates `staging-dist/staging-build-receipts.json` and the final hash step writes `SHA256SUMS-staging.txt` in that directory.
4. Only the authorized non-dry manual run can enter `publish-staging` after successful verification. It checks version and reviewed release metadata. The current 0.7.0 development record does not satisfy that publication guard. Preserve the guard.
5. The publication job consolidates signed packages and regenerates final hashes before uploading `staging-dist/*` to the prerelease. It does not generate or publish an updater `latest.json` feed while staging endpoints are disabled. Signed updater package pairs remain package artifacts; without the manifest and a configured endpoint, the staging app cannot discover or apply an update. The publication can replace prior staging assets. A package signature alone does not establish approval to publish or a successful upgrade.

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
3. In GitHub Actions, inspect an approved Staging Deployment run. Record its URL, ID, attempt, exact head SHA, ref, variant and successful target jobs. Download the four retained artifacts named `kinora-staging-<run-id>-<run-attempt>-<platform>` using the platform names in Section 4. Retention is 14 days. Record package names, versions and checksums. If an artifact is absent or expired, report it unavailable. Do not substitute a release or start another run without approval.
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
