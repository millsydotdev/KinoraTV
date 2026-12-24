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
printf 'PASS: fresh, playback and Guide checks on %s\n' "$GITHUB_SHA" | tee "$E/receipt.txt"
