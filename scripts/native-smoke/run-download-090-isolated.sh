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

validate_private_audio() {
  local audio_dir="$KINORA_SMOKE_DIR/runtime/audio-251"
  local socket socket_dir cookie client dir_meta socket_owner cookie_meta client_meta
  : "${PULSE_SERVER:?Run-owned private PulseAudio socket required}"
  : "${PULSE_COOKIE:?Run-owned private PulseAudio cookie required}"
  : "${PULSE_CLIENTCONFIG:?Run-owned no-autospawn PulseAudio config required}"
  case "$PULSE_SERVER" in
    unix:/tmp/kinora-pulse-*/native) ;;
    *) return 1 ;;
  esac
  socket="${PULSE_SERVER#unix:}"
  socket_dir="${socket%/native}"
  cookie="$audio_dir/cookie"
  client="$audio_dir/client.conf"
  [ "$PULSE_COOKIE" = "$cookie" ] || return 1
  [ "$PULSE_CLIENTCONFIG" = "$client" ] || return 1
  [[ "$socket" =~ ^/tmp/kinora-pulse-[[:alnum:]]+/native$ ]] || return 1
  [ "${#socket}" -lt 104 ] || return 1
  [ -d "$socket_dir" ] && [ ! -L "$socket_dir" ] && [ -O "$socket_dir" ] || return 1
  [ -S "$socket" ] && [ ! -L "$socket" ] || return 1
  dir_meta=$(stat -c '%a:%u' "$socket_dir") || return 1
  socket_owner=$(stat -c '%u' "$socket") || return 1
  cookie_meta=$(stat -c '%a:%u' "$cookie") || return 1
  client_meta=$(stat -c '%a:%u' "$client") || return 1
  [ "$dir_meta" = "700:$(id -u)" ] || return 1
  [ "$socket_owner" = "$(id -u)" ] || return 1
  [ "$cookie_meta" = "600:$(id -u)" ] || return 1
  [ "$client_meta" = "600:$(id -u)" ] || return 1
  [ ! -L "$cookie" ] && [ ! -L "$client" ] || return 1
  printf 'autospawn = no\ndefault-server = unix:%s\ncookie-file = %s\n' "$socket" "$cookie" | cmp -s - "$client" || return 1
}
validate_private_audio || { printf '%s\n' 'FAIL: run-owned private PulseAudio configuration is invalid' >&2; exit 1; }

if [ "${1:-}" = --inner ]; then
  test "${KINORA_090_ISOLATED:-}" = 1
  test "$(id -u)" -ne 0
  test "$(ip -o link show | wc -l)" -eq 1
  test -z "$(ip route show default)"
  test -z "$(ip -6 route show default)"
  awk '/^NoNewPrivs:/ {n=$2} /^CapEff:/ {e=$2} /^CapBnd:/ {b=$2} END {exit !(n==1&&e~/^0+$/&&b~/^0+$/)}' /proc/self/status
  { id; grep -E '^(NoNewPrivs|CapEff|CapBnd):' /proc/self/status; } > "$E/download-090-isolation.txt"
  if ! timeout 5s pactl info >/dev/null 2>&1; then
    printf '%s\n' 'FAIL: private PulseAudio socket unavailable inside isolated download runtime' > "$E/download-090-audio-prerequisite.txt"
    exit 1
  fi
  sinks=$(timeout 5s pactl list short sinks) || { printf '%s\n' 'FAIL: private PulseAudio sink query failed inside isolated download runtime' > "$E/download-090-audio-prerequisite.txt"; exit 1; }
  [ "$(timeout 5s pactl get-default-sink)" = kinora_native_probe ] || { printf '%s\n' 'FAIL: exact private native probe sink is not the default inside isolated download runtime' > "$E/download-090-audio-prerequisite.txt"; exit 1; }
  printf '%s\n' "$sinks" | awk 'NF {total++} $2=="kinora_native_probe" {found++} END {exit !(total==1&&found==1)}' || { printf '%s\n' 'FAIL: unexpected private PulseAudio sink inventory inside isolated download runtime' > "$E/download-090-audio-prerequisite.txt"; exit 1; }
  printf '%s\n' 'PASS: isolated download runtime reached the run-owned private PulseAudio socket and exact default sink' > "$E/download-090-audio-prerequisite.txt"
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
: "${PULSE_SERVER:?Run-owned private PulseAudio socket required}"
: "${PULSE_COOKIE:?Run-owned private PulseAudio cookie required}"
: "${PULSE_CLIENTCONFIG:?Run-owned no-autospawn PulseAudio config required}"
validate_private_audio || { printf '%s\n' 'FAIL: run-owned private PulseAudio configuration is invalid before namespace entry' >&2; exit 1; }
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
    PULSE_SERVER="${11}" PULSE_COOKIE="${12}" PULSE_CLIENTCONFIG="${13}" \
    KINORA_SMOKE_DIR="$3" GITHUB_SHA="$9" KINORA_NATIVE_DRIVER_BIN="${10}" KINORA_090_ISOLATED=1 \
    bash scripts/native-smoke/run-download-090-isolated.sh --inner
' _ "$uid" "$gid" "$D" "$PATH" "$DISPLAY" "$XAUTHORITY" "$DBUS_SESSION_BUS_ADDRESS" "$XDG_RUNTIME_DIR" "$GITHUB_SHA" "$KINORA_NATIVE_DRIVER_BIN" "$PULSE_SERVER" "$PULSE_COOKIE" "$PULSE_CLIENTCONFIG"
