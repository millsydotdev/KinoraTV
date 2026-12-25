# Contributing to Kinora

Kinora is open-source software licensed under the [MIT License](LICENSE), and contributions from the community are welcome.

Whether you want to report a bug, fix a UI issue, improve documentation, test packaging on Windows/macOS/Linux, or build a new feature, this guide covers how the repository works and what checks pull requests need to pass.

---

## 1. Ways to Contribute

- **Report bugs:** Use the [Bug Report template](.github/ISSUE_TEMPLATE/bug_report.yml) and scrub any private playlist URLs, stream tokens, or credentials before posting.
- **Suggest features:** Open a [Feature Request](.github/ISSUE_TEMPLATE/feature_request.yml) before starting large changes so we can agree on scope and architecture boundaries up front.
- **Submit fixes and improvements:** Pick an open issue (or open one first for larger work), fork the repository, and submit a pull request.
- **Improve docs and platform support:** Clearer setup notes, codec troubleshooting, accessibility fixes, and cross-platform packaging tests are always useful.

All participants agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md). To report a security vulnerability, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

---

## 2. Local Setup (Fork and Clone)

1. Fork [millsydotdev/KinoraTV](https://github.com/millsydotdev/KinoraTV) on GitHub.
2. Clone your fork and add the upstream remote:

   ```bash
   git clone https://github.com/YOUR_GITHUB_USERNAME/KinoraTV.git
   cd KinoraTV
   git remote add upstream https://github.com/millsydotdev/KinoraTV.git
   git fetch upstream
   git switch --create fix/my-change upstream/v0.7.0
   git rev-parse HEAD
   git status --short
   ```

   Replace YOUR_GITHUB_USERNAME with your actual fork. A read-only public clone does not need signing credentials. The current target is `v0.7.0`; if the task identifies another approved exact SHA, use it instead. Do not change a live checkout.

3. Install locked dependencies and check the toolchain:

   ```bash
   npm ci
   npm run doctor
   npm run version:check
   ```

   `npm ci` activates Git hooks through prepare. Use Node 22+, npm 10+, and Rust 1.92+ for native checks. See [DEVELOPMENT.md](DEVELOPMENT.md). The older `npm run setup` performs installation and environment creation, rather than just diagnostics.

### Credential-free local checkout and staging preparation

Use an isolated checkout of the exact approved revision; do not switch, reset or write over an existing worktree. From an already authorized local repository:

```bash
git worktree add --detach /path/to/disposable-kinora-worktree APPROVED_SHA
cd /path/to/disposable-kinora-worktree
git rev-parse HEAD
git status --short
npm ci
npm run doctor
npm run lint:markdown
npm run version:check
npm run changelog:validate
npm run typecheck
npm test
npm run build:staging
```

Replace the path and revision with the real isolated path and approved SHA. Use the documented [development prerequisites](DEVELOPMENT.md); dependency/cache availability is a separate precondition. The checked-in [example environment](.env.example) is only for local overrides and does not require real accounts or secrets. If needed, copy its non-secret defaults into the disposable checkout only. Use [loopback-only synthetic fixtures](DOCKER.md#5-common-docker-commands) and the browser entry `npm run dev -- --host 127.0.0.1`. The Compose test service requires a separate full clone rather than a linked worktree. Alternatively, start the stdlib fixture source in a separate terminal:

```bash
FIXTURE_HOST=127.0.0.1 FIXTURE_PORT=18765 PUBLIC_URL=http://127.0.0.1:18765 python3 docker/fixtures/server.py
```

Check `curl -fsS http://127.0.0.1:18765/health` from another terminal. Mock health does not establish decoder acceptance; only the specifically compiled [development fixture build](scripts/native-smoke/README.md) permits designated native local fixture paths. Never enable this feature in release. A Web staging build is not an installed test; use the [staging guide](STAGING.md#6-staging-build-identification-and-verification) to build an unsigned package and verify launch/persistence only on an authorized compatible native host. Do not use a real profile or private provider URL to demonstrate the flow.

For a reproducible bug, use the Bug Report form above with the exact SHA, build type, fixture and shortest observed steps, expected/actual result, and safe screenshot/log. Security reports use the private path in [SECURITY.md](SECURITY.md). Prepare review as an ordinary PR or local owner handoff according to the [contribution review](#4-submitting-a-pull-request) and current owner authorization; this walkthrough performs no push, PR, dispatch or publishing. Obtain authorized staging artifacts only through the exact approved run/version and real release gate as described in [STAGING.md](STAGING.md#5-developer-staging-workflow). See [RELEASE.md](RELEASE.md#6-rollback-procedures) for the rollback decision path.

Run the full `npm run test:gate` on a host with the project’s Rust toolchain and other required checks. The doctor reports missing native tools separately from Web readiness. A successful Web build does not run the Rust gates or an installed smoke test.

### Common Commands

| Task | Command | Description |
|---|---|---|
| Check local development readiness | `npm run doctor` | Read-only Node/npm/dependency check; reports optional Rust, Docker, and Linux WebKitGTK tools |
| Install Git hooks | `npm run hooks:install` | Activates `.githooks/` locally |
| Repo security & hygiene guard | `npm run guard` | Checks secrets, em-dashes, CSP, Rust SSRF rules, and IPC parity |
| Browser web mode | `npm run dev -- --host 127.0.0.1` | Runs the React UI at `http://localhost:5199` (no Rust rebuild needed) |
| Full native desktop app | `npm run tauri:dev` | Runs the native Tauri 2 desktop window with hot reload |
| TypeScript check | `npm run typecheck` | Runs `tsc -b` with no emit |
| Frontend tests | `npm test` | Runs the Vitest suite |
| Rust tests | `npm run test:rust -- --locked` | Runs Cargo unit and integration tests in `src-tauri/` |
| Full quality gate | `npm run test:gate` | Runs the multi-gate local verification pipeline |
| Security & licence audits | `make audit` | Runs `npm audit`, `cargo audit`, and `cargo deny` |
| Mock IPTV / EPG fixtures | [Loopback fixture procedure](DOCKER.md#5-common-docker-commands) | Starts synthetic fixture server without real sources |

Use `npm run doctor` for a quick preflight, `npm run test:gate` on a host with the required native toolchain before claiming the full gate, and `npm run ci` when you need the fuller local CI parity run. See [native prerequisites](DEVELOPMENT.md). The doctor is read-only; it does not install software or probe real stream addresses.

---

## 3. Core Architecture and Security Rules

Before editing code, read [AGENTS.md](AGENTS.md) for the full technical specification. The key boundaries are:

1. **Clear React / Rust ownership:**
   - React (`src/`) owns UI screens, routing, themes, and client-side view state.
   - Rust (`src-tauri/`) owns native OS integration, atomic storage, outbound HTTP requests, M3U/XMLTV parsing, and the `kstream://` media proxy.
   - Do not duplicate business logic across both layers.

2. **Single IPC bridge:**
   - `src/lib/native.ts` is the only React-to-Rust bridge. Keep browser dev mode and Vitest working when running outside Tauri.
   - Any new Rust Tauri command must be registered in `src-tauri/src/lib.rs`, declared in `src-tauri/build.rs`, granted in `src-tauri/capabilities/default.json`, and typed/validated in `src/lib/native.ts`.

3. **Network and credential safety:**
   - Native external source/stream requests use `src-tauri/src/fetch.rs` with `no_proxy()`, guarded DNS resolution, and private/loopback SSRF blocks.
   - Never expose upstream stream URLs, credentials, or tokens in the DOM, plain-text storage, error messages, or logs.
   - Native guarded HLS, MPEG-DASH, direct media and MPEG-TS playback uses opaque `kstream://localhost/<handle>` (Linux/macOS) or `http://kstream.localhost/<handle>` (Windows/Android WebViews). Browser-only preview and local device paths are separate. Unsupported DRM/RTMP/RTSP/UDP paths are refused by the native stream boundary.
   - Keep the Content Security Policy in `src-tauri/tauri.conf.json` strict.

4. **UI, styling, and typography:**
   - Use theme tokens from `src/styles/global.css` instead of hard-coding colours in screen CSS.
   - Em-dashes are prohibited across code, comments, documentation, and UI text. Use hyphens (`-`), colons (`:`), or parentheses (`()`) instead.

---

## 4. Submitting a Pull Request

1. **Create a focused branch** from the approved development target `v0.7.0` (or an exact alternate target expressly requested by the owner):

   ```bash
   git fetch upstream
   git switch --create fix/my-change upstream/v0.7.0
   ```

2. **Write tests for your change:**
   - Add or update Vitest tests (`src/**/*.test.ts(x)`) or Cargo tests (`src-tauri/src/*.rs`).
   - Tests must never make live network requests.
3. **Use Conventional Commits:**
   - Prefix commit messages with `feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`, `perf:`, or `ci:`.
4. **Run verification locally before opening your PR:**

   ```bash
   npm run guard
   npm run lint:markdown
   npm run version:check
   npm run changelog:validate
   npm run typecheck
   npm test
   ```

   If you modified anything under `src-tauri/`, also run:

   ```bash
   (cd src-tauri && cargo fmt --check && cargo clippy --locked --all-targets -- -D warnings)
   npm run test:rust -- --locked
   ```

5. **Keep working files clean:**
   - Keep temporary screenshots, notes, or debug artefacts inside `.local/` (gitignored). Verify `git status --short` has no unintended untracked files.
6. **Open the pull request:**
   - Fill out the [Pull Request template](.github/PULL_REQUEST_TEMPLATE.md), link any related issue, record exact candidate SHA, version, tested platform, actual results/exclusions and screenshots for visible UI changes. Require applicable local gates and full hosted CI/security. Owner-controlled integration, main, staging and release are independent decisions; no auto promotion, direct main push or tag/dispatch is implied.

---

## 5. Contributing with AI Coding Agents

Kinora includes portable, tool-agnostic contributor checklists in `.agents/` wired into `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, and `.github/copilot-instructions.md`:

- `.agents/agents/contributor.md` - feature, refactor, and bug-fix workflow
- `.agents/agents/security-auditor.md` - Rust/CSP/IPC/credential/dependency security audit
- `.agents/agents/ui-ux-reviewer.md` - UI, Player, dock/z-index, theme, and accessibility review
- `.agents/agents/release-qa.md` - pre-push and release readiness verification

See [.agents/README.md](.agents/README.md) for usage details. You remain responsible for reviewing, testing, and understanding every line you submit.

---

## 6. Licensing of Contributions

By submitting a pull request or other contribution to Kinora, you agree that your contributions are licensed under the project's [MIT License](LICENSE).
