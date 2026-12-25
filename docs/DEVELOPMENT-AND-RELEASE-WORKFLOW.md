# Kinora Development, Staging and Release Workflow

This document establishes the authoritative standard for developing, testing, staging, and releasing the Kinora desktop media application.

---

## 1. Architecture and Component Model

Kinora combines a high-performance web frontend with a memory-safe, network-guarded desktop shell.

```text
+-------------------------------------------------------------+
|                React 19 + TypeScript (src/)                 |
|   Screens, UI components, state management, client routing   |
+-------------------------------------------------------------+
                             |
             IPC Boundary via `src/lib/native.ts`
           (Typed invoke() wrappers, runtime checks)
                             |
+-------------------------------------------------------------+
|                Rust + Tauri 2 (src-tauri/)                  |
|   Window lifecycle, guarded HTTP fetcher, HLS rewriter,     |
|   local stream server, EPG parser, isolated JSON stores     |
+-------------------------------------------------------------+
```

### Core Architecture Rules

1. **Clear Division of Responsibility**:
   - **React** owns the user interface, routing, component hierarchy, themes, animations, and in-memory UI preferences.
   - **Rust (`src-tauri/`)** owns native operating system capabilities, network fetch policies, stream session routing, file persistence, XMLTV/M3U parsing, and DVR operations.
   - Keep business logic in its owning layer; review duplicated or leaky boundaries explicitly.

2. **IPC Boundary Discipline**:
   - `src/lib/native.ts` is the single authoritative bridge between React and Rust.
   - Every IPC command payload and response is validated at runtime rather than trusted implicitly.
   - In a non-Tauri browser environment (Vitest, Vite dev), native commands return `null` or safe fallback objects.

3. **Network Security & Privacy Guarantees**:
   - Native external source/stream traffic uses guarded Rust fetching in `src-tauri/src/fetch.rs`. Local device/server paths and browser preview fixtures have distinct authority. Verify actual network and error paths.
   - Proxies are disabled by default (`no_proxy()`) to prevent destination validation bypasses.
   - Native production fetches refuse private, loopback, link-local, CGNAT and multicast addresses. Deliberate loopback fixture access is dev-only; the feature is refused in release.
   - Hostnames are resolved through a guarded resolver; every redirect hop is re-checked against policy.
   - Keep private URLs, tokens, queries and sensitive server paths out of errors; verify actual redaction rather than asserting universal coverage.

---

## 2. Environment Separation

To ensure stability and protect user data, Kinora defines four distinct environments:

| Environment | Purpose | Build Target / Mode | Data Isolation Scope |
|---|---|---|---|
| **Development** | Feature coding, prototyping, rapid HMR | `npm run dev -- --host 127.0.0.1` (browser) or `npm run tauri:dev` | Disposable browser or OS user/profile; native default identifier is shared with production |
| **Integration** | Automated testing, linting, format validation, type checking | `npm run test:gate` / `bash scripts/ci-local.sh` | Isolated temp folders (`scripts/native-smoke/`) |
| **Staging** | Production-equivalent desktop release testing | `npm run tauri:build:staging -- --no-sign` | `io.github.millsydotdev.kinora.staging` |
| **Production** | Live end-user desktop release packages | `npm run tauri:build -- --no-sign` for local package validation | `io.github.millsydotdev.kinora` |

### Configured staging isolation (verify actual packages)

- **Separate Bundle Identifier**: Staging builds use `io.github.millsydotdev.kinora.staging` specified in `src-tauri/tauri.staging.conf.json`.
- **Isolated Data Directory**: Operating system application data directories are keyed by bundle identifier. On Linux:
  - Production data: `~/.local/share/io.github.millsydotdev.kinora/`
  - Staging data: `~/.local/share/io.github.millsydotdev.kinora.staging/`
- **Visual Disambiguation**: Staging window titles display `Kinora [Staging]`.
- **Independent Update Feeds**: Staging builds target the staging release channel (`staging-latest`), providing a separate configured feed. Verify actual identity and updater behavior independently.

---

## 3. Configuration and Secrets Management

1. **Environment Variables**:
   - Template file: `.env.example` provides non-secret optional Compose defaults and host CA path; it is not exhaustive.
   - Local variables: copy `.env.example` to `.env` only if needed and absent in a disposable checkout. Do not add credentials. APP_ENV in the template does not select Vite mode.
   - Build-time flags: `__APP_VERSION__`, `__APP_NAME__`, and `__APP_ENV__` are injected by Vite at build time based on `package.json` and build mode.

2. **Zero Credentials in Source Control**:
   - No API tokens, personal keys, private stream URLs, or signing keys may ever be committed.
   - CI/CD signing keys (`TAURI_SIGNING_PRIVATE_KEY`, `APPLE_CERTIFICATE`, etc.) are injected through GitHub Actions encrypted repository secrets.

3. **Data Migrations & Schema Versioning**:
   - Store files (`sources.json`, `guides.json`, etc.) maintain explicit schema versions (source `SCHEMA_VERSION = 4`). Saved playlist/guide addresses are authenticated encrypted values at rest.
   - The Rust engine executes migrations on startup in `Store::read`.
   - Malformed data can be moved aside as `.corrupt-<timestamp>` when possible; unreadable or newer schemas make the store read-only. Verify actual migration and recovery.

---

## 4. UI Architecture and Layout Standards

### Conceptual Hierarchy

Mockup images represent visual targets and state compositions, not instructions to render every element as permanent on-screen fixtures. The application distinguishes clearly between:

1. **Global Navigation (`Sidebar.tsx`)**:
   - The primary application shell navigation.
   - Collapsible to compact icon mode (76px width) on desktop.
   - Off-canvas drawer sliding in from the left on mobile viewports (<= 760px).
   - Never duplicated inside individual screens.

2. **Page Header (`PageHeader.tsx`)**:
   - Global search pill (Ctrl+K shortcut trigger).
   - Navigation history buttons (< and >).
   - Status indicators: Background Task Center, Notifications, Cast, Help, Household Profile Menu, Clock.
   - Gutter alignment: horizontally aligned to `var(--gutter, 24px)`.

3. **Main Page Content**:
   - Screen-specific content area filling 100% of the available main stage.
   - Uniform horizontal padding: `padding: 0 var(--gutter, 24px) calc(76px + var(--audio-bar-height, 0px))`.
   - Grid systems (`.grid-posters`, `.grid-cards`, `.grid-4`, `.grid-6`, `.grid-7`) reflow responsively.

4. **Contextual Panels, Overlays and Drawers**:
   - Secondary details (such as Live TV Programme Details or Movie Quick Look) must operate as contextual overlay drawers with a translucent backdrop (`position: fixed; right: 0; z-index: 100;`).
   - Secondary panels must NEVER squeeze or shift the main page content into an asymmetric split column.
   - Closing a drawer (via Escape key, backdrop click, or close button) returns the view to full width with zero layout shift.

### Responsive Breakpoints

- **Desktop (Expanded)**: > 1100px width. Full sidebar (`--side-w`), multi-column grids.
- **Desktop / Tablet (Compact)**: 761px to 1100px width. Sidebar collapses to 76px icon rail. Gutter narrows gracefully.
- **Mobile / Narrow Window**: <= 760px width. Shell switches to single column (`minmax(0, 1fr)`). Sidebar becomes off-canvas drawer with hamburger menu button in the header.

---

## 5. Quality Assurance and Testing Pipeline

Kinora enforces a strict multi-gate validation pipeline:

### Automated Gates

1. **Gate 0: Version Consistency**:
   - Validates package.json, npm root lock, Cargo package and lock, Tauri pointer, changelog and version regression checks including Android metadata policy.
   - Command: `npm run version:check`

2. **Gate 1: TypeScript Static Typecheck**:
   - Full compiler verification with strict mode enabled.
   - Command: `npm run typecheck`

3. **Gate 2: Vitest Frontend Suite**:
   - Complete current test partitions cover screens, state, theme contrast, navigation and IPC. Record exact observed counts, failures and exclusions; historical counts are not acceptance thresholds.
   - Command: `npm test`

4. **Gate 3: Multi-Timezone Invariance**:
   - Executes guide and schedule tests across `Europe/London`, `America/New_York`, and `Pacific/Auckland`.
   - Verifies covered programme-time and duration cases in these zones, not universal DST correctness.

5. **Gate 4: Rust Engine and Security**:
   - Rust formatting (`cargo fmt --check`).
   - Clippy lints with zero warnings (`cargo clippy --locked --all-targets -- -D warnings`).
   - Current locked Cargo suite verifying M3U parsing, XMLTV validation, HLS rewriter, fetch security, and stream handles.
   - Command: `npm run test:rust -- --locked`

6. **Gate 5: Isolated native smoke**:
   - Requires exact native debug binary, drivers, fixture server and Vite; missing prerequisites mean NOT RUN. Use `KINORA_REQUIRE_NATIVE_SMOKE=1` when required and [native smoke](../scripts/native-smoke/README.md) for fixture setup.

7. **Additional local CI security and supply-chain audits** (`npm run ci`):
   - Separate normal and fixture-feature Rust checks; the fixture feature is development-only.
   - NPM vulnerability audit: `npm audit`
   - Cargo vulnerability advisory scan: `cargo audit`
   - Cargo licensing and dependency policy checks: `cargo deny check`
   - Third-party notices validation: `python3 scripts/third-party-notices.py --check`

### Local Quality Gate Runner

Run the full gate suite locally before committing:

```bash
npm run test:gate
# or local core CI script (hosted platform jobs are separate):
npm run ci
```

---

## 6. Release Management and Deployment

### Versioning Rules

- All releases follow strict Semantic Versioning (`MAJOR.MINOR.PATCH`).
- Pre-releases append channel tags: e.g. `0.6.0-rc.1`, `0.6.0-beta.2`.
- Version updates are executed via `node scripts/sync-version.cjs <new-version>` only when the owner approves a new version. Verify synchronized package/locks/Cargo/Tauri and reviewed changelog separately; do not change the current unreleased 0.7.0 target for ordinary work.

### Developer Staging Workflow

Prepare a local checkout using the [contributor walkthrough](../CONTRIBUTING.md#credential-free-local-checkout-and-staging-preparation). Run the ordinary quality gate and the unsigned staging build for the approved candidate. This confirms local results only.

Use the approved pull request procedure when remote integration is separately authorized. A staging tag or push can publish a prerelease; it is not a harmless test. The checked-in [staging workflow](../.github/workflows/staging.yml) defines four build targets and a dispatch input that defaults to a dry run. Exact hosted results, environment permissions and installed package acceptance are separate evidence. See [Staging](../STAGING.md#6-staging-build-identification-and-verification).

### Staging Verification Procedure

1. Create staging build:

   ```bash
   npm run build:staging
   npm run tauri:build:staging -- --no-sign
   ```

2. Verify the exact package installation on an authorized compatible native host using a disposable OS user/profile. A container without a working native display cannot establish installed-app acceptance.
3. Validate that existing production data in `~/.local/share/io.github.millsydotdev.kinora/` is untouched.
4. Verify authorized legal test media, channel tuning and XMLTV matching on the actual build. Fixture-enabled debug builds can use the local fixture path; release builds must refuse loopback.
5. Verify About screen displays `Kinora Staging`, version, build profile, commit hash, and isolated data directory.

### Production Release Procedure

1. Record the exact candidate SHA and the intended release version. Review [release readiness](RELEASE-READINESS.md), the [protected promotion audit](release/PROTECTED-PROMOTION-WORKFLOW-AUDIT.md) and the [release owner-approval boundary](../RELEASE.md#5-production-release-approval). Keep the candidate and previous known-compatible signed artifacts, checksums, manifest and recovery evidence distinct. Local checks do not establish live protection, publication or rollback readiness.
2. The current promotion readiness workflow is manually dispatched with source branch and full exact SHA; it is read-only and does not create or merge a PR. If separately authorized, the owner may use the protected pull request. Verify the effective branch and environment rules read-only and require the actual candidate's checks and review. Do not push or force-push directly to `main`, create or move tags, change automation switches, sign, or dispatch publication as part of this preflight.
3. Inspect the [release workflow](../.github/workflows/release.yml) against the approved candidate: it verifies local packages, SHA-256 coverage, signed updater payloads and the manifest before upload; uploads artifacts first; checks remote reachability; writes the updater manifest last. A successful reachability check is not a readback hash. Before authorizing publication, require proof that downloaded candidate bytes match the verified checksums, and take the correct stop path if the target already exists. The current in-place upload can replace artifacts that an existing same-tag manifest still references, so do not treat it as a safe retry or as proof that prior assets are preserved. Container and store publication are separate approval scopes.

### Rollback Procedures

Hold publication or updates through the approved route if integrity, compatibility or a hosted readback is uncertain. Preserve the previous verified package, signatures, checksum manifest, updater manifest and release references without overwriting or retagging. Validate the proposed recovery on a disposable profile with backup, restart and actual data readback before seeking fresh approval. Do not publish an older manifest, assume downgrade compatibility or claim a rollback succeeded from a checked-in procedure. Use the [canonical rollback requirements](../RELEASE.md#6-rollback-procedures).

---

## 7. Developer Quickstart

### Prerequisites

- Node 22+ and npm 10+; Rust 1.92+ with rustfmt and Clippy for native checks.
- Python 3 for notices and fixtures; Bash for local shell scripts.
- Native system libraries and OS-specific requirements in [DEVELOPMENT.md](../DEVELOPMENT.md). Linux x64 native wrapper also needs CMake and checksum-pinned speech assets. Use authorized capped host resources.
- See [CONTRIBUTING.md](../CONTRIBUTING.md#credential-free-local-checkout-and-staging-preparation) for exact approved checkout, credential-free fixture setup, bug report and PR process. See [STAGING.md](../STAGING.md#5-developer-staging-workflow) for existing authorized run artifacts.

### Common Commands

```bash
npm ci
npm run doctor
npm run version:check
npm run changelog:validate
npm run dev -- --host 127.0.0.1
# Separate terminal and checks as applicable:
npm run typecheck
npm test
# Authorized compatible native host and disposable OS user/profile:
npm run tauri:dev
npm run test:rust -- --locked
npm run test:gate
npm run ci
npm run build
npm run tauri:build -- --no-sign
```
