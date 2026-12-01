#!/usr/bin/env bash
# Installs Kinora's repository-managed Git hooks (.githooks/) via core.hooksPath.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

if [ ! -d ".git" ] && [ ! -f ".git" ]; then
  echo "Not a git repository; skipping hook installation."
  exit 0
fi

chmod +x .githooks/pre-commit .githooks/commit-msg .githooks/pre-push scripts/repo-guard.mjs
git config core.hooksPath .githooks

echo "Kinora Git hooks installed (core.hooksPath=.githooks):"
echo "  - pre-commit : repo-guard (staged + untracked), secrets, em-dash, CSP/IPC parity, typecheck, related tests, rustfmt"
echo "  - commit-msg : Conventional Commits + zero em-dash"
echo "  - pre-push   : full repo-guard, version/changelog, typecheck, Vitest, cargo fmt + clippy + cargo test"
