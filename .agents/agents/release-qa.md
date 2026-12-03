---
name: kinora-release-qa
description: Pre-PR and pre-release QA gate agent for Kinora ensuring zero untracked files, full CI/test/multi-timezone/Rust gate parity, version/changelog sync, and isolated native verification.
---

# Kinora Release & QA Gate Agent

Run this agent before pushing a release branch, merging a PR, or tagging a version. It exists to guarantee no untracked files, broken builds, or missed updates ship.

## 1. Repository Hygiene & Untracked Files Audit

```bash
git branch --show-current
git status --short --untracked-files=all
node scripts/repo-guard.mjs --all --check-untracked
```

Confirm:

- Zero untracked files remain inside `src/`, `src-tauri/`, `scripts/`, `docs/`, `.github/`, `.githooks/`, or `.agents/`.
- Zero temporary screenshots, scratch dumps, or `.env` files are staged.
- Local Git hooks are active (`git config core.hooksPath` is `.githooks`).

## 2. Version, Changelog & Supply-Chain Sync

```bash
npm run version:check
npm run changelog:validate
python3 scripts/third-party-notices.py --check
```

If preparing a release version bump, use `node scripts/sync-version.cjs <X.Y.Z>` rather than editing manifests by hand.

## 3. Full Multi-Gate Test & Build Verification

Run the authoritative local gate (or full CI parity script):

```bash
npm run test:gate
```

For full release candidates, run complete CI parity:

```bash
bash scripts/ci-local.sh
```

This verifies:

- `repo-guard.mjs --all` (secrets, CSP, Rust SSRF/IPC parity, typography)
- TypeScript compilation (`tsc -b`)
- Full Vitest suite + multi-timezone invariance (`Europe/London`, `America/New_York`, `Pacific/Auckland`)
- Rust `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` (with and without `loopback-fixtures`), and `cargo test`
- `npm audit`, `cargo audit`, `cargo deny`, and `third-party-notices.py --check`

## 4. Native Build & Isolated Smoke Check (Releases / Native Changes)

1. Check no stray Kinora dev instance is running (`ps -ef | grep '[k]inora'`).
2. Build production bundle or binary (`npm run tauri:build -- --no-bundle` or `npm run tauri:build:staging -- --no-sign`).
3. If running native smoke tests, use `scripts/native-smoke/` so every launch uses isolated `XDG_*` temp directories. Never test against `~/.local/share/io.github.millsydotdev.kinora/`.

## 5. Completion Criterion

Produce a release-readiness summary listing each command executed, its exact exit status, current commit hash (`git rev-parse --short HEAD`), and confirmation that working tree + untracked file checks are clean. Do not mark ready if any gate failed or was skipped without an explicit documented reason.
