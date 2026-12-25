#!/bin/bash
# Required native Linux fixture-backed runtime gate, not packaged or physical-device proof.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd)
cd "$REPO"
: "${RUNNER_TEMP:?RUNNER_TEMP must identify the disposable CI workspace}"
: "${GITHUB_SHA:?GITHUB_SHA must identify the checked-out CI revision}"
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
export KINORA_SMOKE_DIR="$RUNNER_TEMP/kinora-native-smoke"
test ! -e "$KINORA_SMOKE_DIR"
mkdir -p "$KINORA_SMOKE_DIR/evidence" "$KINORA_SMOKE_DIR/runtime"
chmod 700 "$KINORA_SMOKE_DIR/runtime"
export XDG_RUNTIME_DIR="$KINORA_SMOKE_DIR/runtime"
E="$KINORA_SMOKE_DIR/evidence"
test -x src-tauri/target/debug/kinora
{
  printf 'Commit: %s\n' "$GITHUB_SHA"
  printf 'Scope: Linux WebKitGTK native development binary, local fixtures only\n'
  sha256sum src-tauri/target/debug/kinora src-tauri/Cargo.lock package-lock.json
  rustc --version
  node --version
  dpkg-query -W webkit2gtk-driver libwebkit2gtk-4.1-0
} > "$E/identity.txt"
bash scripts/native-smoke/make-fixtures.sh > "$E/fixture-build.log" 2>&1
python3 scripts/native-smoke/server.py "$KINORA_SMOKE_DIR/fx" 18765 "$KINORA_SMOKE_DIR/fixture.log" > "$E/server.log" 2>&1 &
fixture_pid=$!
npm run dev -- --host localhost > "$E/vite.log" 2>&1 &
vite_pid=$!
cleanup() {
  kill "$fixture_pid" "$vite_pid" 2>/dev/null || true
  if [ -d "$KINORA_SMOKE_DIR/screenshots" ]; then
    cp -r "$KINORA_SMOKE_DIR/screenshots" "$E/"
  fi
}
trap cleanup EXIT
for phase in fresh playback guide; do
  kill -0 "$fixture_pid"
  kill -0 "$vite_pid"
  bash scripts/native-smoke/run.sh ci dev "$phase" host Europe/London | tee "$E/$phase.log"
  # A zero exit with no asserted checks is not runtime evidence.
  awk '/^[0-9]+\/[0-9]+ checks passed$/ { split($1,n,"/"); if (n[1]==n[2] && n[1]>0) ok=1 } END {exit !ok}' "$E/$phase.log"
  cp "$KINORA_SMOKE_DIR/tauri-driver.log" "$E/driver-$phase.log"
done
# Both product-specific phases are mandatory. Preserve each independent
# terminal evidence even if the other fails; any failure fails the native job.
new_status=0
# Run existing required phases first; a fixture-generation problem is a new
# explicit failed prerequisite, not a reason to suppress their prior receipts.
fixture_251_status=0
bash scripts/native-smoke/make-podcast-251-fixture.sh > "$E/podcast-251-fixture-build.log" 2>&1 || fixture_251_status=$?
export KINORA_251_FIXTURE_MODE=generated-ci
export KINORA_250_AUTHORED_MEDIA="$KINORA_SMOKE_DIR/fx/podcast-251-ci.m4a"
for phase in podcast-credit-251 sleep-night-091; do
  if [ "$phase" = podcast-credit-251 ] && [ "$fixture_251_status" -ne 0 ]; then
    printf '%s NOT RUN (encoded fixture prerequisite failed: exit=%s)\n' "$phase" "$fixture_251_status" | tee -a "$E/product-phase-status.txt"
    new_status=1
    continue
  fi
  kill -0 "$fixture_pid"
  kill -0 "$vite_pid"
  # This is this run's disposable log only; never attribute a prior launch to this phase.
  rm -f -- "$KINORA_SMOKE_DIR/tauri-driver.log"
  phase_status=0
  phase_env=ci
  if [ "$phase" = sleep-night-091 ]; then
    # The preceding native Guide stress test intentionally imported 10,000
    # channels. The #091 acceptance owns a separate fresh playback profile.
    phase_env=ci-sleep-night-091
    if [ -e "$KINORA_SMOKE_DIR/env-$phase_env" ] || [ -L "$KINORA_SMOKE_DIR/env-$phase_env" ]; then
      printf '%s NOT RUN (fresh disposable profile unavailable)\n' "$phase" | tee "$E/$phase.log"
      printf '%s exit=1\n' "$phase" | tee -a "$E/product-phase-status.txt"
      new_status=1
      continue
    fi
  fi
  bash scripts/native-smoke/run.sh "$phase_env" dev "$phase" host Europe/London | tee "$E/$phase.log" || phase_status=$?
  if [ -f "$KINORA_SMOKE_DIR/tauri-driver.log" ]; then
    cp "$KINORA_SMOKE_DIR/tauri-driver.log" "$E/driver-$phase.log"
  else
    printf 'FAIL: no fresh native driver log for %s\n' "$phase" >&2
    phase_status=1
  fi
  awk '/^[0-9]+\/[0-9]+ checks passed$/ { split($1,n,"/"); if (n[1]==n[2] && n[1]>0) ok=1 } END {exit !ok}' "$E/$phase.log" || phase_status=1
  printf '%s exit=%s\n' "$phase" "$phase_status" | tee -a "$E/product-phase-status.txt"
  if [ "$phase_status" -ne 0 ]; then new_status=1; fi
done
test "$new_status" -eq 0
printf 'PASS: fresh, playback, Guide, podcast-credit-251 and sleep-night-091 checks on %s\n' "$GITHUB_SHA" | tee "$E/receipt.txt"
