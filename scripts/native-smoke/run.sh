#!/bin/bash
# One app launch: run.sh <env-name> <dev|release> <phase> [ns] [TZ]   (see README.md)
# The app's data, cache and config live under $KINORA_SMOKE_DIR/env-<name> (XDG_*), never in the
# user's real folders. "ns" runs Vite, the fixture server, the driver and the app in a network
# namespace with only loopback (no internet). Only processes started here are stopped.
set -euo pipefail
if [ "$#" -lt 3 ]; then
  echo "Usage: run.sh <env-name> <dev|release> <phase> [ns] [TZ]" >&2
  exit 2
fi
ENV=$1; KIND=$2; PHASE=$3; NS=${4:-host}; TZV=${5:-}
REPO=$(cd "$(dirname "$0")/../.." && pwd); HERE=$REPO/scripts/native-smoke
node "$HERE/smoke.mjs" --check-phase "$PHASE" "$KIND"
if [ "$PHASE" = podcast-seek-250 ]; then
  test "$ENV" = ci-podcast-seek-250 && test "$KIND" = dev
  test "${KINORA_250_DISPOSABLE:-}" = 1
  test "${KINORA_251_FIXTURE_MODE:-}" = generated-ci
  test ! -e "${KINORA_SMOKE_DIR:?Explicit disposable smoke root required}/env-$ENV"
  test ! -L "$KINORA_SMOKE_DIR/env-$ENV"
fi
if [ "$PHASE" = reader-258 ]; then
  test "$ENV" = ci-reader-258 || { echo 'FAIL: reader-258 requires ci-reader-258 owner' >&2; exit 1; }
  test "$KIND" = dev || { echo 'FAIL: reader-258 requires development binary' >&2; exit 1; }
  test "${KINORA_258_DISPOSABLE:-}" = 1 || { echo 'FAIL: reader-258 requires explicit disposable admission' >&2; exit 1; }
  test ! -e "${KINORA_SMOKE_DIR:?Explicit disposable smoke root required}/env-$ENV" || { echo 'FAIL: reader-258 refuses retained owner directory' >&2; exit 1; }
  test ! -L "$KINORA_SMOKE_DIR/env-$ENV" || { echo 'FAIL: reader-258 refuses retained owner directory' >&2; exit 1; }
fi
READY_TIMEOUT=${KINORA_SMOKE_READY_TIMEOUT_S:-30}
if [[ ! "$READY_TIMEOUT" =~ ^(0|[1-9][0-9]{0,3})$ ]]; then
  echo "KINORA_SMOKE_READY_TIMEOUT_S must be an integer between 0 and 9999." >&2
  exit 2
fi
D=${KINORA_SMOKE_DIR:-/tmp/kinora-smoke}; E=$D/env-$ENV
BIN=$REPO/src-tauri/target/debug/kinora
[ "$KIND" = release ] && BIN=$D/pkg/usr/bin/kinora
if [ ! -x "$BIN" ]; then
  printf 'FAIL: native executable not found at %s; native smoke was not run.\n' "$BIN" >&2
  exit 1
fi
for tool in tauri-driver WebKitWebDriver; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    printf "FAIL: required native smoke tool '%s' not found; native smoke was not run.\n" "$tool" >&2
    exit 1
  fi
done
mkdir -p "$E/data" "$E/cache" "$E/config"
echo "running before: $(ps -eo comm | grep -cE '^(kinora|tauri-driver|WebKitWebDrive)$')"
if [ -n "${DISPLAY:-}" ]; then unset WAYLAND_DISPLAY; else export WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-wayland-0}; fi
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)} DISPLAY=${DISPLAY:-:0}
export DBUS_SESSION_BUS_ADDRESS=${DBUS_SESSION_BUS_ADDRESS:-unix:path=/run/user/$(id -u)/bus}
export XDG_DATA_HOME=$E/data XDG_CACHE_HOME=$E/cache XDG_CONFIG_HOME=$E/config
[ -n "$TZV" ] && export TZ=$TZV
wait_for_http() {
  local address=$1 name=$2 deadline=$((SECONDS + READY_TIMEOUT))
  until curl -fsS --max-time 1 -o /dev/null "$address" 2>/dev/null; do
    if (( SECONDS >= deadline )); then
      printf 'FAIL: %s was not ready at %s within %s seconds. Native driver not started.\n' "$name" "$address" "$READY_TIMEOUT" >&2
      return 1
    fi
    sleep 0.5
  done
}
inner() {
  cd $REPO
  VG= FX= DRV=
  cleanup_inner() {
    [ -z "$DRV" ] || kill "$DRV" 2>/dev/null || true
    [ -z "$VG" ] || kill -- -$VG 2>/dev/null || true
    [ -z "$FX" ] || kill "$FX" 2>/dev/null || true
  }
  trap cleanup_inner EXIT
  if [ "$NS" = ns ]; then
    ip link set lo up
    if [ "$KIND" = dev ]; then setsid npm run dev > $D/vite-ns.log 2>&1 & VG=$!; fi
    [ "$PHASE" != offline-all ] && [ "$PHASE" != release-offline ] && { python3 $HERE/server.py $D/fx 18765 $D/fixture.log & FX=$!; }
  fi
  if [ "$PHASE" != offline-all ] && [ "$PHASE" != release-offline ]; then
    wait_for_http http://127.0.0.1:18765/channels.m3u "Fixture server"
  fi
  if [ "$KIND" = dev ]; then
    wait_for_http http://localhost:5199/ "Vite"
  fi
  tauri-driver --port 4444 > $D/tauri-driver.log 2>&1 & DRV=$!; sleep 2
  SMOKE_TIMEOUT=${KINORA_SMOKE_TIMEOUT_S:-600}
  if [ "$PHASE" = soak ] && [ -z "${KINORA_SMOKE_TIMEOUT_S:-}" ]; then
    # Allow time for app startup, source import, and playback before the requested soak duration.
    SMOKE_TIMEOUT=$((${KINORA_SOAK_S:-60} + 120))
  fi
  DRIVER_STARTTIME=$(sed 's/^.*) //' "/proc/$DRV/stat" | awk '{print $20}')
  if [[ ! "$DRIVER_STARTTIME" =~ ^[0-9]+$ ]]; then
    printf 'FAIL: tauri-driver process identity could not be captured; native smoke was not run.\n' >&2
    return 1
  fi
  KINORA_SMOKE_DIR=$D KINORA_NATIVE_DRIVER_PID=$DRV KINORA_NATIVE_DRIVER_STARTTIME=$DRIVER_STARTTIME timeout "$SMOKE_TIMEOUT" node $HERE/smoke.mjs "$BIN" "$PHASE" "$KIND"
  cleanup_inner
  trap - EXIT
}
if [ "$NS" = ns ]; then export -f inner wait_for_http; export NS KIND PHASE BIN D REPO HERE READY_TIMEOUT; unshare -rn bash -euo pipefail -c inner; else inner; fi
ps -eo pid,comm | awk '$2 ~ /^(kinora|tauri-driver|WebKitWebDrive)$/'; echo "process check done"
