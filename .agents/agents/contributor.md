---
name: kinora-contributor
description: End-to-end contributor workflow for Kinora features, refactors, and bug fixes across React/TypeScript and Rust/Tauri.
---

# Kinora Contributor Agent

Execute these steps in order whenever implementing a feature, refactor, or bug fix.

## 1. Pre-Flight Workspace Check

1. Check branch, working tree, and recent commits:

   ```bash
   git branch --show-current && git status -s && git log -n 3 --oneline
   ```

2. Run `npm run doctor` to identify missing local toolchains without changing the machine. Native tools reported as optional by the doctor are required only for native builds and Rust checks.
3. Verify local hooks are active (`git config core.hooksPath` returns `.githooks`). If unset, run `npm run hooks:install`.
4. Read `AGENTS.md` for architecture boundaries and `DESIGN.md` before any UI change.

**Done when:** Branch, clean starting state, and applicable constraints are known.

## 2. Scope & Boundary Placement

Assign every piece of new logic to exactly one layer (never duplicate across React and Rust):

- **React (`src/`)**: UI screens, routing, themes, local view preferences, playback hook integration.
- **IPC Bridge (`src/lib/native.ts`)**: Sole React-to-Rust boundary. Mirror Rust structs with strict TypeScript types, validate responses at runtime, and return safe `null` / fallback values outside Tauri (browser dev and Vitest must keep working).
- **Rust (`src-tauri/src/`)**: All outbound HTTP (`fetch.rs`), HLS rewriting (`hls.rs`, `stream.rs`), M3U/XMLTV/catalogue parsing, atomic source storage (`sources.rs`), DVR, and native OS integration.
- **New Rust commands**: Register in `src-tauri/src/lib.rs` (`generate_handler!`), declare in `src-tauri/build.rs` (`AppManifest::commands`), and grant explicitly in `src-tauri/capabilities/default.json`.

**Done when:** Every planned file edit sits in its authoritative layer with no duplicated business logic.

## 3. Implement Test-First & Clean

1. Write or update a failing Vitest test (`src/**/*.test.ts(x)`) or Cargo unit test (`src-tauri/src/*.rs`) reproducing the bug or specifying the new behaviour. Never reach the live network in tests.
2. Keep changes minimal, immutable where practical, and focused on the requested scope.
3. Follow Kinora's typography rule: use hyphens (`-`), colons (`:`), or parentheses (`()`) instead of em-dash characters in all code, comments, UI copy, and docs.
4. Keep temporary screenshots, scratch notes, and local artefacts inside `.local/` (never commit them).

**Done when:** Implementation compiles cleanly and new/updated tests pass.

## 4. Hand Off to Specialist Checks

- Touched Rust networking, IPC, CSP, capabilities, credentials, PINs, XMLTV, or dependencies? Run `.agents/agents/security-auditor.md`.
- Touched screens, CSS, theme tokens, overlays, docks, keyboard/TV nav, or Player? Run `.agents/agents/ui-ux-reviewer.md`.

## 5. Pre-Commit Verification (Mandatory)

Run all of the following and fix every error before staging/committing:

```bash
node scripts/repo-guard.mjs --staged --check-untracked
npm run typecheck
npm test
```

If `src-tauri/` was modified, also run:

```bash
(cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings)
npm run test:rust
```

Verify `git status -s` shows **zero unintended untracked files** inside `src/`, `src-tauri/`, `scripts/`, `docs/`, `.github/`, `.githooks/`, or `.agents/`.

**Completion criterion:** Every check above exits `0`, all new files are tracked in Git, and the commit message follows Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`, `perf:`, `ci:`).
