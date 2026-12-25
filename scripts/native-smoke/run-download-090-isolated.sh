#!/bin/bash
# Enter a bounded loopback-only network namespace, then drop privileges before
# running the real native app, fixture server or Vite. Existing display/D-Bus
# sockets remain the qualified native runtime; no user app/profile is touched.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd)
cd "$REPO"
: "${KINORA_SMOKE_DIR:?Disposable smoke workspace required}"
: "${GITHUB_SHA:?Exact candidate SHA required}"
: "${KINORA_NATIVE_DRIVER_BIN:?Qualified native driver path required}"
test -x "$KINORA_NATIVE_DRIVER_BIN"
test "$(command -v tauri-driver)" = "$KINORA_NATIVE_DRIVER_BIN"
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
D=$(realpath "$KINORA_SMOKE_DIR")
E="$D/evidence"
test -d "$E"

if [ "${1:-}" = --inner ]; then
  test "${KINORA_090_ISOLATED:-}" = 1
  test "$(id -u)" -ne 0
  test "$(ip -o link show | wc -l)" -eq 1
  test -z "$(ip route show default)"
  test -z "$(ip -6 route show default)"
  awk '/^NoNewPrivs:/ {n=$2} /^CapEff:/ {e=$2} /^CapBnd:/ {b=$2} END {exit !(n==1&&e~/^0+$/&&b~/^0+$/)}' /proc/self/status
  { id; grep -E '^(NoNewPrivs|CapEff|CapBnd):' /proc/self/status; } > "$E/download-090-isolation.txt"
  # Only authored disposable local fixtures. Server log is separate from the
  # earlier native phases and starts empty.
  test ! -e "$D/download-090-fixture.log"
  touch "$D/download-090-fixture.log"
  fixture_pid=
  vite_lifecycle="$E/download-090-vite-lifecycle.txt"
  test ! -e "$vite_lifecycle"
  source scripts/native-smoke/vite-owned-session.sh
  cleanup() {
    local rc=$?
    trap - EXIT
    if ! stop_owned_vite isolated-cleanup; then rc=1; fi
    [ -z "$fixture_pid" ] || kill "$fixture_pid" 2>/dev/null || true
    exit "$rc"
  }
  trap cleanup EXIT
  trap 'exit 143' TERM
  trap 'exit 130' INT
  python3 scripts/native-smoke/server.py "$D/fx" 18765 "$D/download-090-fixture.log" > "$E/download-090-server.log" 2>&1 &
  fixture_pid=$!
  start_owned_vite "$E/download-090-vite.log" isolated-before-chain
  status=0
  bash scripts/native-smoke/run-download-090.sh host || status=$?
  if ! stop_owned_vite isolated-after-chain; then status=1; fi
  exit "$status"
fi

test "$#" -eq 0
: "${DISPLAY:?Qualified Xvfb display required}"
: "${XAUTHORITY:?Qualified Xvfb auth file required}"
: "${DBUS_SESSION_BUS_ADDRESS:?Qualified D-Bus session required}"
: "${XDG_RUNTIME_DIR:?Disposable native runtime directory required}"
test -f "$XAUTHORITY"
test ! -e "$D/download-090-home"
mkdir -m 700 "$D/download-090-home"
uid=$(id -u)
gid=$(id -g)
test "$uid" -ne 0
# A dedicated network namespace does not have any external interface or
# route. Use exactly the qualified runtime PATH and X11/D-Bus socket details.
# No inherited GitHub environment, tokens, credentials or user HOME.
timeout --kill-after=10s 900s sudo unshare --net -- bash -c '
  set -euo pipefail
  ip link set lo up
  test "$(ip -o link show | wc -l)" -eq 1
  test -z "$(ip route show default)"
  test -z "$(ip -6 route show default)"
  { ip -o link show; ip route show; ip -6 route show; } > "$3/evidence/download-090-network.txt"
  exec setpriv --reuid "$1" --regid "$2" --clear-groups --no-new-privs \
    --inh-caps=-all --ambient-caps=-all --bounding-set=-all env -i \
    PATH="$4" HOME="$3/download-090-home" TMPDIR="$3/download-090-home" \
    DISPLAY="$5" XAUTHORITY="$6" DBUS_SESSION_BUS_ADDRESS="$7" XDG_RUNTIME_DIR="$8" \
    KINORA_SMOKE_DIR="$3" GITHUB_SHA="$9" KINORA_NATIVE_DRIVER_BIN="${10}" KINORA_090_ISOLATED=1 \
    bash scripts/native-smoke/run-download-090-isolated.sh --inner
' _ "$uid" "$gid" "$D" "$PATH" "$DISPLAY" "$XAUTHORITY" "$DBUS_SESSION_BUS_ADDRESS" "$XDG_RUNTIME_DIR" "$GITHUB_SHA" "$KINORA_NATIVE_DRIVER_BIN"
