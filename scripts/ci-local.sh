#!/bin/bash
# The same checks as .github/workflows/ci.yml, for a machine with the prerequisites in README.md.
set -euo pipefail
cd "$(dirname "$0")/.."
resource_guard() {
  if [[ "${KINORA_LOCAL_CI_RESOURCE_GUARDS:-0}" == 1 ]]; then
    node scripts/local-ci.mjs --check-resources
  fi
}
resource_guard
node scripts/repo-guard.mjs --all
npm run lint:markdown
npm run version:check
npm run changelog:validate
node --test scripts/version-guard.node-test.cjs
node --test scripts/release-publication-guard.node-test.cjs
node --test scripts/android-version.node-test.cjs
node --test scripts/pre-push-order.node-test.mjs
node --test scripts/pre-push-dev.node-test.mjs
resource_guard
operator_args=(--all)
if [[ -n "${KINORA_OPERATOR_RECEIPT:-}" ]]; then
  operator_args+=(--receipt "$KINORA_OPERATOR_RECEIPT")
fi
node scripts/operator-preflight.mjs "${operator_args[@]}"
resource_guard
npm run typecheck
npm run test:perf-budget
node --test scripts/native-smoke/profile-fixture.test.mjs scripts/native-smoke/cli.test.mjs scripts/native-smoke/reader-258-role.test.mjs
resource_guard
npm test
for tz in Europe/London Pacific/Auckland America/New_York; do
  TZ=$tz npx vitest run src/screens/GuideFlows.test.tsx src/lib/time.test.ts src/data/days.test.ts --reporter=dot
done
resource_guard
(cd src-tauri && cargo fmt --check)
(cd src-tauri && cargo clippy --locked --all-targets -- -D warnings)
(cd src-tauri && cargo clippy --locked --all-targets --features loopback-fixtures -- -D warnings)
npm run test:rust -- --locked
(cd src-tauri && cargo test --locked --features loopback-fixtures)
npm audit
cargo audit --file src-tauri/Cargo.lock --ignore RUSTSEC-2024-0429 --ignore RUSTSEC-2024-0370 --ignore RUSTSEC-2026-0486
cargo deny --manifest-path src-tauri/Cargo.toml check advisories licenses bans sources
python3 scripts/third-party-notices.py --check
echo "ci-local: all checks passed"
