#!/bin/bash
# One app launch: run.sh <env-name> <dev|release|staging> <phase> [ns] [TZ]   (see README.md)
# The app's data, cache and config live under $KINORA_SMOKE_DIR/env-<name> (XDG_*), never in the
# user's real folders. "ns" runs Vite, the fixture server, the driver and the app in a network
# namespace with only loopback (no internet). Only processes started here are stopped.
set -euo pipefail
if [ "$#" -lt 3 ]; then
  echo "Usage: run.sh <env-name> <dev|release|staging> <phase> [ns] [TZ]" >&2
  exit 2
fi
ENV=$1; KIND=$2; PHASE=$3; NS=${4:-host}; TZV=${5:-}
REPO=$(cd "$(dirname "$0")/../.." && pwd); HERE=$REPO/scripts/native-smoke
D=${KINORA_SMOKE_DIR:-/tmp/kinora-smoke}; E=$D/env-$ENV
node "$HERE/smoke.mjs" --check-phase "$PHASE" "$KIND"
if [ "$PHASE" = staging-fixture ]; then
  test "$ENV" = ci-staging-fixture || { echo 'FAIL: staging-fixture requires ci-staging-fixture owner' >&2; exit 1; }
  test "$KIND" = staging || { echo 'FAIL: staging-fixture requires staging package kind' >&2; exit 1; }
  test "$NS" = ns || { echo 'FAIL: staging-fixture requires loopback namespace' >&2; exit 1; }
  test "${KINORA_051_DISPOSABLE:-}" = 1 || { echo 'FAIL: staging-fixture requires explicit disposable admission' >&2; exit 1; }
  [[ "${KINORA_051_EXPECTED_SHA:-}" =~ ^[a-f0-9]{40}$ ]] || { echo 'FAIL: exact source SHA required' >&2; exit 1; }
  test "$(git -C "$REPO" rev-parse HEAD)" = "$KINORA_051_EXPECTED_SHA" || { echo 'FAIL: staging-fixture source SHA mismatch' >&2; exit 1; }
  case "$D" in /tmp/kinora-051-*) ;; *) echo 'FAIL: staging-fixture requires a dedicated /tmp/kinora-051-* root' >&2; exit 1 ;; esac
  test -d "$D" && test ! -L "$D" && test "$(realpath -- "$D")" = "$D" || { echo 'FAIL: staging-fixture root must be an existing canonical directory' >&2; exit 1; }
  test "$(stat -c %u -- "$D")" = "$(id -u)" || { echo 'FAIL: staging-fixture root must be owned by the invoking user' >&2; exit 1; }
  test "$(( 8#$(stat -c %a -- "$D") & 8#077 ))" -eq 0 || { echo 'FAIL: staging-fixture root must be private to the invoking user' >&2; exit 1; }
  [[ "${KINORA_051_STAGE_PACKAGE_SHA256:-}" =~ ^[a-f0-9]{64}$ ]] || { echo 'FAIL: exact staging package SHA256 required' >&2; exit 1; }
  [[ "${KINORA_051_STAGE_BINARY_SHA256:-}" =~ ^[a-f0-9]{64}$ ]] || { echo 'FAIL: exact staging executable SHA256 required' >&2; exit 1; }
  for tool in dpkg-deb dpkg sha256sum; do command -v "$tool" >/dev/null 2>&1 || { echo "FAIL: required staging package verifier '$tool' not found" >&2; exit 1; }; done
  test -f "${KINORA_051_STAGE_DEB:-}" && test ! -L "$KINORA_051_STAGE_DEB" || { echo 'FAIL: a regular extracted staging package input is required' >&2; exit 1; }
  case "$(realpath -- "$KINORA_051_STAGE_DEB")" in "$D"/*) ;; *) echo 'FAIL: staging package input must be inside the disposable root' >&2; exit 1 ;; esac
  test "$(sha256sum -- "$KINORA_051_STAGE_DEB" | awk '{print $1}')" = "$KINORA_051_STAGE_PACKAGE_SHA256" || { echo 'FAIL: staging package SHA256 mismatch' >&2; exit 1; }
  test "$(dpkg-deb --field "$KINORA_051_STAGE_DEB" Package)" = kinora-staging || { echo 'FAIL: staging package identity mismatch' >&2; exit 1; }
  test "$(dpkg-deb --field "$KINORA_051_STAGE_DEB" Version)" = "$(node -p "require('$REPO/package.json').version")" || { echo 'FAIL: staging package version mismatch' >&2; exit 1; }
  test "$(dpkg-deb --field "$KINORA_051_STAGE_DEB" Architecture)" = "$(dpkg --print-architecture)" || { echo 'FAIL: staging package architecture mismatch' >&2; exit 1; }
  STAGE_ROOT=$D/package-staging
  test ! -e "$STAGE_ROOT" && test ! -L "$STAGE_ROOT" || { echo 'FAIL: staging package extraction root must be fresh' >&2; exit 1; }
  mkdir -m 700 -p "$D"
  mkdir -m 700 "$STAGE_ROOT"
  dpkg-deb --extract "$KINORA_051_STAGE_DEB" "$STAGE_ROOT"
  BIN=$STAGE_ROOT/usr/bin/kinora-staging
  test -f "$BIN" && test ! -L "$BIN" && test -x "$BIN" || { echo 'FAIL: extracted staging executable is missing or unsafe' >&2; exit 1; }
  test "$(realpath -- "$BIN")" = "$BIN" || { echo 'FAIL: staging executable path is not canonical' >&2; exit 1; }
  test "$(sha256sum -- "$BIN" | awk '{print $1}')" = "$KINORA_051_STAGE_BINARY_SHA256" || { echo 'FAIL: extracted staging executable SHA256 mismatch' >&2; exit 1; }
  for relative in fx/channels.m3u fx/master.m3u8 fx/hls/index.m3u8; do
    test -f "$D/$relative" && test ! -L "$D/$relative" || { echo 'FAIL: authored synthetic playback fixture is missing' >&2; exit 1; }
  done
  test ! -e "$E" && test ! -L "$E" || { echo 'FAIL: staging-fixture refuses a retained owner directory' >&2; exit 1; }
  mkdir -m 700 -p "$E/data" "$E/cache" "$E/config"
  WRAPPER=$E/kinora-staging-log-wrapper
  if [ -e "$WRAPPER" ] || [ -L "$WRAPPER" ]; then echo 'FAIL: native log wrapper path is already occupied' >&2; exit 1; fi
  printf -v qout '%q' "$E/app.stdout.log"
  printf -v qerr '%q' "$E/app.stderr.log"
  printf -v qpid '%q' "$E/app.pid"
  printf -v qbin '%q' "$BIN"
  {
    printf '#!/bin/bash\nset -eu\numask 077\nprintf "%%s\\n" "$$" > %s\nexec > %s 2> %s\nexec %s "$@"\n' "$qpid" "$qout" "$qerr" "$qbin"
  } > "$WRAPPER"
  chmod 700 "$WRAPPER"
  export KINORA_NATIVE_APP_LOG_CAPTURE=1 KINORA_NATIVE_APP_LOG_DIR="$E" KINORA_NATIVE_APP_LAUNCH="$WRAPPER" KINORA_NATIVE_FRESH_HISTORY=real
else
  BIN=$REPO/src-tauri/target/debug/kinora
  [ "$KIND" = release ] && BIN=$D/pkg/usr/bin/kinora
fi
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
echo "running before: $(ps -eo comm | grep -cE '^(kinora(-staging)?|tauri-driver|WebKitWebDrive)$')"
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
  if [ "$PHASE" = staging-fixture ] && [ -z "${KINORA_SMOKE_TIMEOUT_S:-}" ]; then SMOKE_TIMEOUT=240; fi
  if [ "$PHASE" = soak ] && [ -z "${KINORA_SMOKE_TIMEOUT_S:-}" ]; then
    # Allow time for app startup, source import, and playback before the requested soak duration.
    SMOKE_TIMEOUT=$((${KINORA_SOAK_S:-60} + 120))
  fi
  DRIVER_STARTTIME=$(sed 's/^.*) //' "/proc/$DRV/stat" | awk '{print $20}')
  if [[ ! "$DRIVER_STARTTIME" =~ ^[0-9]+$ ]]; then
    printf 'FAIL: tauri-driver process identity could not be captured; native smoke was not run.\n' >&2
    return 1
  fi
  local smoke_status=0
  KINORA_SMOKE_DIR=$D KINORA_NATIVE_DRIVER_PID=$DRV KINORA_NATIVE_DRIVER_STARTTIME=$DRIVER_STARTTIME \
    KINORA_051_EXPECTED_SHA=${KINORA_051_EXPECTED_SHA:-} timeout --kill-after=10s "$SMOKE_TIMEOUT" node "$HERE/smoke.mjs" "$BIN" "$PHASE" "$KIND" 2>&1 || smoke_status=$?
  if [ "$smoke_status" -ne 0 ]; then
    printf 'FAIL: native smoke phase %s exited %s (124/137 indicates timeout or forced termination); preserve incomplete evidence.\n' "$PHASE" "$smoke_status"
  fi
  cleanup_inner
  trap - EXIT
  if [ "$smoke_status" -ne 0 ]; then return "$smoke_status"; fi
  if [ "$PHASE" = staging-fixture ]; then
    test -f "$E/app.pid" && test ! -L "$E/app.pid" || { echo 'FAIL: native app process capture receipt missing' >&2; return 1; }
    test -f "$E/app.stdout.log" && test ! -L "$E/app.stdout.log" || { echo 'FAIL: native app stdout capture missing' >&2; return 1; }
    test -f "$E/app.stderr.log" && test ! -L "$E/app.stderr.log" || { echo 'FAIL: native app stderr capture missing' >&2; return 1; }
    node "$HERE/fixture-log-redaction.mjs" "$E/app.stdout.log" "$E/app.stderr.log" > "$E/app-log-redaction.json"
    chmod 600 "$E/app-log-redaction.json"
    printf 'PASS  [staging:staging-fixture] actual native stdout/stderr redaction receipt saved\n'
  fi
}
if [ "$NS" = ns ]; then export -f inner wait_for_http; export NS KIND PHASE BIN D E REPO HERE READY_TIMEOUT; unshare -rn bash -euo pipefail -c inner; else inner; fi
ps -eo pid,comm | awk '$2 ~ /^(kinora|tauri-driver|WebKitWebDrive)$/'; echo "process check done"
