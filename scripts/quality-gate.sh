#!/bin/bash
# Kinora Application-Wide Quality Gate
# Enforces strict quality, compilation, multi-timezone testing, Rust engine integrity,
# and safe native environment validation before acceptance.
set -euo pipefail

REPO=$(cd "$(dirname "$0")/.." && pwd)
cd "$REPO"

echo "=========================================================="
echo "           KINORA MASTER APPLICATION QUALITY GATE         "
echo "=========================================================="
echo "Repository: $REPO"
echo "Git Branch: $(git branch --show-current)"
echo "HEAD Hash:  $(git rev-parse HEAD)"
echo "Timestamp:  $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo "=========================================================="

# Gate 0: Repo Guard, Version Consistency, Changelog Integrity and SemVer Check
echo ""
echo "=== GATE 0: REPO GUARD, VERSION CONSISTENCY & CHANGELOG INTEGRITY ==="
node scripts/repo-guard.mjs --all
npm run lint:markdown
npm run version:check
npm run changelog:validate
node --test scripts/version-guard.node-test.cjs
node --test scripts/release-publication-guard.node-test.cjs
node --test scripts/android-version.node-test.cjs
echo "PASS: Security/IPC/CSP guard, authoritative version, and changelog are valid."

# Gate 1: TypeScript Static Typecheck
echo ""
echo "=== GATE 1: TYPESCRIPT STATIC TYPECHECK (tsc -b) ==="
npm run typecheck
npm run test:perf-budget
node --test scripts/native-smoke/profile-fixture.test.mjs
node --test scripts/native-smoke/cli.test.mjs
node --test scripts/native-smoke/reader-258-role.test.mjs
echo "PASS: TypeScript static compilation passed with 0 errors."

# Gate 2: Frontend Unit, Component and Integration Suite (Vitest)
echo ""
echo "=== GATE 2: VITEST APPLICATION SUITE ==="
npm test
echo "PASS: Vitest frontend application suite passed."

# Gate 3: Multi-Timezone Schedule and Daylight-Saving Invariance
echo ""
echo "=== GATE 3: MULTI-TIMEZONE EPISODE & SCHEDULE VALIDATION ==="
for tz in Europe/London America/New_York Pacific/Auckland; do
  echo "Testing timezone invariant: TZ=$tz"
  TZ=$tz npx vitest run src/screens/GuideFlows.test.tsx src/lib/time.test.ts src/data/days.test.ts --reporter=dot
done
echo "PASS: Guide and time schedules invariant across London, New York and Auckland."

# Gate 4: Rust Engine, Network Ingest & Stream Security Suite (Cargo)
echo ""
echo "=== GATE 4: RUST ENGINE & SECURITY VERIFICATION (src-tauri) ==="
(cd "$REPO/src-tauri" && cargo fmt --check)
(cd "$REPO/src-tauri" && cargo clippy --locked --all-targets -- -D warnings)
npm run test:rust -- --locked
echo "PASS: Rust engine, formatting, clippy lints, network policies, and XMLTV/M3U parsers passed."

# Gate 5: Isolated Native Smoke Verification
echo ""
echo "=== GATE 5: ISOLATED NATIVE SMOKE VERIFICATION ==="
if [ -x "$REPO/src-tauri/target/debug/kinora" ] &&
   command -v tauri-driver >/dev/null && command -v WebKitWebDriver >/dev/null &&
   curl -fsS -m 1 http://127.0.0.1:18765/channels.m3u >/dev/null 2>&1 &&
   curl -fsS -m 1 http://localhost:5199/ >/dev/null 2>&1; then
  smoke_dir=$(mktemp -d)
  echo "NOTE: Native smoke profile and driver log: $smoke_dir"
  if KINORA_SMOKE_DIR="$smoke_dir" bash "$REPO/scripts/native-smoke/run.sh" gate dev fresh; then
    echo "PASS: Native Tauri startup, fresh M3U import and CSP checks passed."
  else
    native_status=$?
    echo "FAIL: Native Tauri fresh smoke did not pass (exit $native_status)." >&2
    exit "$native_status"
  fi
  summary="ALL KINORA QUALITY GATES PASSED"
else
  echo "NOT RUN: Native smoke needs the debug binary, drivers, Vite and fixture server. See scripts/native-smoke/README.md."
  if [ "${KINORA_REQUIRE_NATIVE_SMOKE:-0}" = 1 ]; then
    echo "FAIL: Native Gate 5 is required and prerequisites are unavailable." >&2
    exit 1
  fi
  summary="KINORA GATES 0-4 PASSED; NATIVE GATE 5 NOT RUN"
fi

echo ""
echo "=========================================================="
echo "     $summary"
echo "=========================================================="
