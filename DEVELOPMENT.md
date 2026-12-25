# Kinora Developer Guide (0.7.0 development target)

Welcome to Kinora development.

Kinora is a desktop media platform built using React 19, TypeScript, and CSS design tokens inside a security-hardened Rust + Tauri 2 native desktop shell.

This guide provides everything needed to onboard, configure, develop, test, and package Kinora efficiently.

---

## 1. Quickstart Onboarding

Set up an isolated checkout of the approved development target. These commands do not establish native or production readiness:

```bash
# 1. Clone the repository
git clone --branch v0.7.0 https://github.com/millsydotdev/KinoraTV.git
cd KinoraTV

# 2. Record actual revision and check required tool versions
git rev-parse HEAD
git status --short
node --version
npm --version

# 3. Install locked dependencies and Git hooks; then check tools
npm ci
npm run doctor
npm run version:check
npm run changelog:validate
```

`npm run doctor` is a read-only preflight for Node.js, npm, frontend dependencies, and optional Rust/Linux native-build tools. It does not contact media sources or install anything. `npm run setup` is the older onboarding script and performs setup actions, including dependency installation and `.env` creation; review it before use if you only want diagnostics.

---

## 2. Prerequisites

### Supported Platforms

- **Linux:** Ubuntu 22.04 / 24.04, Fedora 39 / 40+, Debian 12+, Arch Linux.
- **macOS:** macOS 13 (Ventura), macOS 14 (Sonoma), macOS 15+ (Apple Silicon and Intel).
- **Windows:** Windows 10 / 11 (64-bit) with WebView2 runtime.

### Toolchains

- **Node.js:** Version 22 LTS or newer (with npm 10+).
- **Rust Toolchain:** Version 1.92+ stable (`rustup default stable`).
- **Rust components:** rustfmt and Clippy; Python 3 for notices and fixtures, Bash for shell scripts.
- **Docker & Docker Compose:** Version 24+ (optional for native host builds; required for containerized services).

### Operating System Build Libraries

#### Ubuntu / Debian

```bash
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev libpulse-dev patchelf rpm build-essential pkg-config curl cmake
```

#### Fedora / RHEL

```bash
sudo dnf install -y webkit2gtk4.1-devel libayatana-appindicator-gtk3-devel librsvg2-devel openssl-devel pulseaudio-libs-devel patchelf rpm-build gcc-c++ make cmake pkgconf-pkg-config
```

#### macOS

```bash
xcode-select --install
```

#### Windows

Install Visual Studio 2022 C++ Build Tools with the "Desktop development with C++" workload, WebView2 and native Windows Perl for vendored OpenSSL as required by current CI. Check compatible platform prerequisites rather than assuming the doctor proves packaging. Linux x64 Tauri wrapper also fetches checksum-pinned speech assets and requires CMake; use approved network/cache and capped host resources.

---

## 3. Environment Configuration (`.env`)

Kinora uses `.env` for local configuration overrides. Copy `.env.example`:

```bash
test -e .env || cp .env.example .env
```

| Key | Default | Description |
|---|---|---|
| `WEB_PORT` | `5199` | Local host port for React frontend server |
| `FIXTURE_PORT` | `18765` | Local host port for mock streaming and EPG server |
| `APP_ENV` | `development` | Legacy local example; Vite build/dev command selects its actual mode |
| `RUNNER_CA_CERT` | `/etc/ssl/certs/ca-certificates.crt` | Public host CA bundle for container builder |

> **Security Rule:** Never commit `.env` or personal API tokens to git.
Metadata provider keys are entered in Settings. The browser keeps them in memory for the current session; desktop builds store them in the native credential vault.

---

## 4. Running the Application

### Option A: Full Native Desktop Application (Recommended)

Runs the Tauri desktop window with native capabilities, Rust fetch engine, HLS stream proxy and hot reload. Ordinary development shares production's default bundle identity; use only an authorized disposable OS account/profile. Do not load real provider credentials for this walkthrough:

```bash
make dev
# Equivalent to: npm run tauri:dev
```

### Option B: Browser Web Mode (Rapid UI Prototyping)

Runs only the React frontend in your web browser with mock native bridges:

```bash
npm run dev -- --host 127.0.0.1
# Open in browser: http://localhost:5199
```

### Option C: Docker Supporting Services

Use the [loopback-only Docker procedure](DOCKER.md#5-common-docker-commands), which explicitly binds published ports and documents the CA-bundle and full-clone prerequisites. Default numeric port mappings bind all interfaces. No real credentials are needed.

After starting the fixture service, check:

```bash
curl -fsS http://127.0.0.1:18765/health
```

For native media tests, use [native smoke](scripts/native-smoke/README.md) with authored local media and the development-only fixture feature. Mock health is not native playback. The stock Docker builder lacks CMake required by the speech wrapper; use a compatible authorized native host for packaging, record missing prerequisites and never claim an unrun build passed.

---

## 5. Testing and Quality Gates

Kinora requires all tests and quality checks to pass before pull requests are approved.

Start with `npm run doctor` to check local readiness. Use `npm run test:gate` for the local quality pipeline and `npm run ci` for the local core CI checks (hosted platform jobs are separate). `npm run guard` checks repository security and hygiene rules. The frontend and Rust suites can also be run separately with `npm test` and `npm run test:rust -- --locked`. `scripts/native-smoke/` provides isolated native launches; never use the real Kinora data folder for smoke tests.

```bash
# 1. Run frontend unit and component tests (Vitest)
make test
# Equivalent to: npm test

# 2. Run native Rust unit and integration tests (Cargo)
npm run test:rust -- --locked

# 3. Run static TypeScript compilation check
make typecheck
# Equivalent to: npm run typecheck

# 4. Run the local multi-gate verification pipeline
make gate
# Equivalent to: bash scripts/quality-gate.sh

# 5. Run security, vulnerability, and license audits
make audit
# Includes npm audit, cargo audit, cargo deny and third-party notices
```

---

## 6. Building Desktop Packages

Build unsigned native distribution bundles only on an authorized compatible native host with the prerequisites and resource limits:

```bash
npm run tauri:build -- --no-sign
# Separate staging configuration:
npm run tauri:build:staging -- --no-sign
```

Record the actual target bundle path, filename, exact SHA and command result; output paths can differ by target. Development packages do not establish signed release acceptance, and production signing is owner-controlled.

---

## 7. Development Guidelines and Code Style

1. **Responsibility Boundary:**
   - React owns UI, routing, and client view state.
   - Rust (`src-tauri/`) owns native OS, stream proxying, and atomic filesystem storage.
   - Never duplicate logic across both layers.
2. **IPC Authoritative Bridge:**
   - All communication between frontend and native shell flows strictly through `src/lib/native.ts`.
3. **Network Security:**
   - Native external source/stream requests use guarded Rust fetching in `src-tauri/src/fetch.rs`; local device paths have separate authority.
   - Native guarded playback uses opaque handles (`kstream://localhost/<handle>` on Linux/macOS, `http://kstream.localhost/<handle>` on Windows/Android). Browser preview and local device paths have separate authority; do not expose upstream private addresses or tokens in DOM, plaintext stores or logs. Native source schema 4 encrypts saved playlist/guide addresses at rest.
4. **Zero Em-Dash Rule:**
   - Em-dashes are strictly prohibited across all code, comments, documentation, and UI text. Use hyphens (-), colons (:), or parentheses () instead.
5. **Theme Tokens:**
   - Colors must use theme CSS variables declared in `src/styles/global.css`. Never hard-code hex colors in component CSS.

---

## 8. Local Development Artefacts and Image Asset Policy

Kinora separates permanent tracked assets from local development reports, screenshots, mockups, and artwork experiments.

### Local-Only Workspace (Ignored by Git and Docker)

Store local development artefacts under `.local/` so they remain available on disk without cluttering Git status or Docker build contexts:

- `.local/reports/` - Local audit reports, investigation summaries, test logs, and one-off checklists.
- `.local/screenshots/` - Temporary UI captures, visual inspection screenshots, and comparison images.
- `.local/images/` - Experimental artwork, AI-generated concepts, logo mockups, and design references.
- `.local/evidence/` - Packaged local evidence bundles and archives.
- `.local/scripts/` - One-off local capture or inspection scripts.

Top-level `/reports/`, `/screenshots/`, `/tmp/`, `/coverage/`, `/playwright-report/`, and `/test-results/` directories are also ignored, along with clearly temporary image naming patterns (`*.tmp.*`, `*.scratch.*`, `*.debug.*`, `screenshot-*.png`, `capture-*.png`, `debug-*.png`, `tmp-*.png`, `mockup-*.png`, `mockup-*.jpg`, `concept-*.png`, `concept-*.svg`, `*-comparison.png`, `*-fullpage.png`, `*-screenshot.png`).

Blanket rules such as `*.png`, `*.jpg`, `*.webp`, or `*.svg` are intentionally avoided so legitimate application artwork is never hidden.

### Adding a Permanent Image Asset to Kinora

When an image is ready to become a permanent tracked asset rather than a local experiment:

1. Place it in the appropriate permanent asset directory:
   - Application icons and installer graphics: `src-tauri/icons/` and `src-tauri/app-icon.svg`
   - Web and UI static assets (badges, favicon): `public/assets/` and `public/favicon.svg`
   - Genre and runtime artwork referenced by the app: `public/art/genres/` or `public/art/`
   - Deliberately maintained README and documentation screenshots: `docs/images/` and `docs/images/screenshots/`
2. Use a clean, descriptive filename that does not match a temporary pattern (avoid prefixes such as `tmp-`, `debug-`, `screenshot-`, `concept-`, or `mockup-`).
3. Reference the asset explicitly in application code, configuration, or documentation (and add/update tests such as `src/data/genre-art.test.ts` where applicable).
4. Verify Git tracks the file cleanly with `git status` and `git check-ignore -v <path>` (confirming it is not ignored) before committing.

---

## 9. Common Troubleshooting

### Port 5199 or 18765 in Use

If the port is already bound by an existing process:

```bash
# Check what is using port 5199:
ss -tulpn | grep 5199
# For Compose web only, set the host mapping explicitly and inspect config:
WEB_PORT=127.0.0.1:5200 docker compose config
# Vite/Tauri development uses port 5199; do not change it only in .env.
```

### Missing Native WebKitGTK Libraries

If you encounter `pkg-config` or `webkit2gtk-4.1` errors on Linux:

```bash
# On Ubuntu/Debian:
sudo apt-get install -y libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev
# On Fedora:
sudo dnf install -y webkit2gtk4.1-devel libayatana-appindicator-gtk3-devel librsvg2-devel openssl-devel
```

### Staging and Production Data Isolation

Use the [staging verification procedure](STAGING.md#6-staging-build-identification-and-verification) in a disposable OS user/profile with the exact verified package. Check actual About identity and isolated data path; production data isolation requires authorized before/after evidence, not directory listings. Do not inspect or modify real media libraries merely to test staging.
