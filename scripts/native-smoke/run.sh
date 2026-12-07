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
D=${KINORA_SMOKE_DIR:-/tmp/kinora-smoke}; E=$D/env-$ENV; mkdir -p $E/data $E/cache $E/config
BIN=$REPO/src-tauri/target/debug/kinora
[ "$KIND" = release ] && BIN=$D/pkg/usr/bin/kinora
echo "running before: $(ps -eo comm | grep -cE '^(kinora|tauri-driver|WebKitWebDrive)$')"
if [ -n "${DISPLAY:-}" ]; then unset WAYLAND_DISPLAY; else export WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-wayland-0}; fi
export XDG_RUNTIME_DIR=/run/user/$(id -u) DISPLAY=${DISPLAY:-:0} DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$(id -u)/bus
export XDG_DATA_HOME=$E/data XDG_CACHE_HOME=$E/cache XDG_CONFIG_HOME=$E/config
[ -n "$TZV" ] && export TZ=$TZV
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
  [ "$PHASE" != offline-all ] && [ "$PHASE" != release-offline ] && until curl -s -o /dev/null http://127.0.0.1:18765/channels.m3u; do sleep 0.5; done
  [ "$KIND" = dev ] && until curl -s -o /dev/null http://localhost:5199/; do sleep 0.5; done
  tauri-driver --port 4444 > $D/tauri-driver.log 2>&1 & DRV=$!; sleep 2
  SMOKE_TIMEOUT=${KINORA_SMOKE_TIMEOUT_S:-600}
  if [ "$PHASE" = soak ] && [ -z "${KINORA_SMOKE_TIMEOUT_S:-}" ]; then
    # Allow time for app startup, source import, and playback before the requested soak duration.
    SMOKE_TIMEOUT=$((${KINORA_SOAK_S:-60} + 120))
  fi
  KINORA_SMOKE_DIR=$D timeout "$SMOKE_TIMEOUT" node $HERE/smoke.mjs "$BIN" "$PHASE" "$KIND"
  cleanup_inner
  trap - EXIT
}
if [ "$NS" = ns ]; then export -f inner; export NS KIND PHASE BIN D REPO HERE; unshare -rn bash -euo pipefail -c inner; else inner; fi
ps -eo pid,comm | awk '$2 ~ /^(kinora|tauri-driver|WebKitWebDrive)$/'; echo "process check done"
