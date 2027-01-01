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
node --test scripts/native-smoke/podcast-seek-250.test.mjs > "$E/podcast-250-receipt-validator.log" 2>&1
node --test scripts/native-smoke/initial-playback-trace.test.mjs > "$E/initial-playback-trace-operator-tests.log" 2>&1
node --test scripts/native-smoke/webdriver-transport.test.mjs > "$E/webdriver-transport-tests.log" 2>&1
node --test scripts/native-smoke/dvr-075-receipt.test.mjs > "$E/dvr-075-receipt-validator.log" 2>&1
node --test scripts/native-smoke/private-audio-config.test.mjs > "$E/private-audio-config-tests.log" 2>&1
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
pulse_pid=
pulse_socket_dir=
vite_lifecycle="$E/host-vite-lifecycle.txt"
source scripts/native-smoke/vite-owned-session.sh
cleanup() {
  if [ -n "$pulse_pid" ]; then
    kill "$pulse_pid" 2>/dev/null || true
    wait "$pulse_pid" 2>/dev/null || true
  fi
  if [[ "$pulse_socket_dir" == /tmp/kinora-pulse-* ]] && [ -d "$pulse_socket_dir" ] && [ -O "$pulse_socket_dir" ]; then
    rm -rf -- "$pulse_socket_dir"
  fi
  stop_owned_vite final-cleanup || true
  kill "$fixture_pid" 2>/dev/null || true
  if [ -f "$KINORA_SMOKE_DIR/fixture.log" ]; then
    # Retain only the four explicitly authored #251 route names, not headers,
    # credentials, or other source addresses.
    awk '$2=="GET" && $3~/^\/podcast-251-(rss|atom)-(known|unknown)\.(xml|m4a|mp3)$/ {print $2,$3}' "$KINORA_SMOKE_DIR/fixture.log" > "$E/podcast-251-fixture-routes.txt"
    awk '($2=="GET" || $2=="RESP") && $1~/^[0-9]+\.[0-9]+$/ && $3~/^\/podcast-250-rss-known\.(xml|m4a)$/ {if($2=="GET")print $1,$2,$3;else if($4~/^[0-9][0-9][0-9]$/)print $1,$2,$3,$4}' "$KINORA_SMOKE_DIR/fixture.log" > "$E/podcast-250-fixture-routes.txt"
    # Exact authored playback route requests and response statuses only. The
    # raw fixture log keeps query strings and headers private, including on failure.
    awk '($2=="GET" || $2=="RESP") && $1~/^[0-9]+\.[0-9]+$/ {split($3,p,"?"); if(p[1]~/^\/(master\.m3u8|progressive\.mp4|drm\.m3u8|(slow\/)?hls\/(index\.m3u8|seg[0-9]{2}\.ts)|aes\/(index\.m3u8|seg[0-9]{2}\.ts|key\.bin)|missing\/(index\.m3u8|seg[0-9]{2}\.ts))$/){if($2=="GET")print $1,$2,p[1];else if($4~/^[0-9][0-9][0-9]$/)print $1,$2,p[1],$4}}' "$KINORA_SMOKE_DIR/fixture.log" > "$E/playback-fixture-routes.txt"
  fi
  if [ -d "$KINORA_SMOKE_DIR/screenshots" ]; then
    cp -r "$KINORA_SMOKE_DIR/screenshots" "$E/"
  fi
}
trap cleanup EXIT
VITE_KINORA_NATIVE_SMOKE_PLATFORM_READ=1 start_owned_vite "$E/vite.log" initial-host-vite
for phase in fresh playback guide; do
  kill -0 "$fixture_pid"
  kill -0 "$vite_pid"
  rm -f -- "$KINORA_SMOKE_DIR/tauri-driver.log"
  phase_status=0
  bash scripts/native-smoke/run.sh ci dev "$phase" host Europe/London | tee "$E/$phase.log" || phase_status=$?
  # Preserve the actual driver's diagnostics even when a phase fails. A zero
  # exit with no asserted checks or fresh driver log is not runtime evidence.
  if [ -f "$KINORA_SMOKE_DIR/tauri-driver.log" ]; then
    cp "$KINORA_SMOKE_DIR/tauri-driver.log" "$E/driver-$phase.log"
  else
    printf 'FAIL: no fresh native driver log for %s\n' "$phase" >&2
    phase_status=1
  fi
  awk '/^[0-9]+\/[0-9]+ checks passed$/ { split($1,n,"/"); if (n[1]==n[2] && n[1]>0) ok=1 } END {exit !ok}' "$E/$phase.log" || phase_status=1
  test "$phase_status" -eq 0
done
# All product-specific phases are mandatory. Preserve each independent
# terminal evidence even if the other fails; any failure fails the native job.
new_status=0
# Run existing required phases first; a fixture-generation problem is a new
# explicit failed prerequisite, not a reason to suppress their prior receipts.
fixture_251_status=0
bash scripts/native-smoke/make-podcast-251-fixture.sh > "$E/podcast-251-fixture-build.log" 2>&1 || fixture_251_status=$?
export KINORA_251_FIXTURE_MODE=generated-ci
export KINORA_250_AUTHORED_MEDIA="$KINORA_SMOKE_DIR/fx/podcast-251-ci.m4a"
# Hosted Xvfb has no physical audio device. A private software sink provides a
# real audio output clock for WebKit/GStreamer without claiming audibility.
# Do not configure global audio, expose a TCP endpoint, or leave a daemon.
setup_251_audio() {
  local audio_dir="$KINORA_SMOKE_DIR/runtime/audio-251"
  local socket cookie client socket_mode socket_owner
  mkdir -m 700 "$audio_dir" || return 1
  mkdir -m 700 "$audio_dir"/{home,config,data,state,cache,runtime} || return 1
  # Linux sun_path is 108 bytes including NUL. Keep the Pulse socket under a
  # short, private, atomically-created /tmp directory instead of the deeply
  # nested evidence path. Cookie/config and XDG state stay under this run.
  pulse_socket_dir=$(mktemp -d /tmp/kinora-pulse-XXXXXXXX) || return 1
  socket="$pulse_socket_dir/native"
  cookie="$audio_dir/cookie"
  client="$audio_dir/client.conf"
  socket_mode=$(stat -c '%a' "$pulse_socket_dir") || return 1
  socket_owner=$(stat -c '%u' "$pulse_socket_dir") || return 1
  if [ "$socket_mode" != 700 ] || [ "$socket_owner" != "$(id -u)" ] || [ "${#socket}" -ge 104 ]; then
    printf 'FAIL: private Pulse socket directory or path validation failed\n' > "$E/audio-251-socket-preflight.txt"
    return 1
  fi
  printf 'private_directory_mode=%s\nprivate_directory_owner=effective-uid\nsocket_path_bytes=%s\n' "$socket_mode" "${#socket}" > "$E/audio-251-socket-preflight.txt"
  # The shared producer/consumer contract explicitly creates mode 0600 files;
  # redirection alone was observed to create mode 0646 despite umask 077.
  source scripts/native-smoke/private-audio-config.sh
  prepare_private_audio_config "$audio_dir" "$socket" || return 1
  local -a isolated=(
    "PATH=$PATH" "LANG=C" "LC_ALL=C"
    "HOME=$audio_dir/home" "XDG_CONFIG_HOME=$audio_dir/config"
    "XDG_DATA_HOME=$audio_dir/data" "XDG_CACHE_HOME=$audio_dir/cache"
    "XDG_RUNTIME_DIR=$audio_dir/runtime" "PULSE_RUNTIME_PATH=$audio_dir/runtime"
    "PULSE_STATE_PATH=$audio_dir/state" "PULSE_CLIENTCONFIG=$client"
    "PULSE_SERVER=unix:$socket" "PULSE_COOKIE=$cookie"
  )
  env -i "${isolated[@]}" pulseaudio -n --daemonize=no --exit-idle-time=-1 --use-pid-file=false \
    --disallow-exit --log-target=stderr \
    --load="module-native-protocol-unix socket=$socket auth-cookie=$cookie auth-anonymous=0" \
    --load="module-null-sink sink_name=kinora_native_probe rate=48000 channels=2" \
    > "$E/audio-251-daemon.log" 2>&1 &
  pulse_pid=$!
  local deadline=$((SECONDS + 15))
  while ! env -i "${isolated[@]}" timeout 2s pactl info >/dev/null 2>&1; do
    kill -0 "$pulse_pid" 2>/dev/null || return 1
    (( SECONDS < deadline )) || return 1
    sleep 0.25
  done
  test -S "$socket" || return 1
  kill -0 "$pulse_pid" 2>/dev/null || return 1
  env -i "${isolated[@]}" timeout 5s pactl list short sinks \
    > "$E/audio-251-sinks.txt" || return 1
  awk 'NF {total++} $2=="kinora_native_probe" {found++} END {exit !(found==1 && total==1)}' "$E/audio-251-sinks.txt" || return 1
  env -i "${isolated[@]}" timeout 5s pactl set-default-sink kinora_native_probe || return 1
  test "$(env -i "${isolated[@]}" timeout 5s pactl get-default-sink)" = kinora_native_probe || return 1
  env -i "${isolated[@]}" timeout 10s gst-inspect-1.0 pulsesink > "$E/audio-251-pulsesink.txt" 2>&1 || return 1
  # Prove a real bounded GStreamer pipeline can submit the synthetic PCM
  # sample to the private sink. This is only an environment prerequisite:
  # the product still has to decode the exact encoded AAC/MP3 itself.
  env -i "${isolated[@]}" timeout 10s \
    gst-launch-1.0 -q audiotestsrc num-buffers=12 ! audio/x-raw,rate=48000,channels=2 ! \
    audioconvert ! audioresample ! pulsesink device=kinora_native_probe \
    > "$E/audio-251-preflight.log" 2>&1 || return 1
  printf '%s\n' 'PASS: real GStreamer synthetic PCM reached the private PulseAudio sink (no acoustic claim)' >> "$E/audio-251-preflight.log"
  # Decode the exact qualified encoded fixture through the same private sink.
  # This is an environment/codec prerequisite, not Kinora playback proof.
  if [ "$fixture_251_status" -eq 0 ]; then
    local encoded_start=$SECONDS
    env -i "${isolated[@]}" timeout 45s \
      gst-launch-1.0 -q filesrc location="$KINORA_250_AUTHORED_MEDIA" ! decodebin ! \
      audioconvert ! audioresample ! pulsesink device=kinora_native_probe sync=true \
      > "$E/audio-251-encoded-preflight.log" 2>&1 || encoded_251_status=$?
    local encoded_elapsed=$((SECONDS - encoded_start))
    if (( encoded_251_status != 0 || encoded_elapsed < 25 || encoded_elapsed > 45 )); then
      encoded_251_status=1
      printf 'FAIL: encoded private sink prerequisite exit=%s elapsed=%ss\n' "$encoded_251_status" "$encoded_elapsed" >> "$E/audio-251-encoded-preflight.log"
    else
      printf 'PASS: qualified encoded fixture decoded to private sink in %ss (no acoustic or Kinora claim)\n' "$encoded_elapsed" >> "$E/audio-251-encoded-preflight.log"
    fi
  fi
  # WebKit sees the qualified server, cookie, and no-autospawn configuration.
  # Preserve its existing disposable app data/config/home ownership.
  export PULSE_SERVER="unix:$socket" PULSE_COOKIE="$cookie" PULSE_CLIENTCONFIG="$client"
}
audio_251_status=0
encoded_251_status=0
setup_251_audio || audio_251_status=$?
if [ "$audio_251_status" -ne 0 ] && [ -n "$pulse_pid" ]; then
  kill "$pulse_pid" 2>/dev/null || true
  wait "$pulse_pid" 2>/dev/null || true
  pulse_pid=
fi
for phase in podcast-credit-251 podcast-seek-250 sleep-night-091 reader-258; do
  if { [ "$phase" = podcast-credit-251 ] || [ "$phase" = podcast-seek-250 ]; } && { [ "$fixture_251_status" -ne 0 ] || [ "$audio_251_status" -ne 0 ] || [ "$encoded_251_status" -ne 0 ]; }; then
    printf '%s NOT RUN (encoded fixture exit=%s, private native audio prerequisite exit=%s, encoded decode prerequisite exit=%s)\n' "$phase" "$fixture_251_status" "$audio_251_status" "$encoded_251_status" | tee -a "$E/product-phase-status.txt"
    new_status=1
    continue
  fi
  kill -0 "$fixture_pid"
  kill -0 "$vite_pid"
  # This is this run's disposable log only; never attribute a prior launch to this phase.
  rm -f -- "$KINORA_SMOKE_DIR/tauri-driver.log"
  phase_status=0
  phase_env=ci
  if [ "$phase" = podcast-credit-251 ]; then
    phase_env=ci-podcast-credit-251
  elif [ "$phase" = podcast-seek-250 ]; then
    phase_env=ci-podcast-seek-250
  elif [ "$phase" = sleep-night-091 ]; then
    # The preceding native Guide stress test intentionally imported 10,000
    # channels. The #091 acceptance owns a separate fresh playback profile.
    phase_env=ci-sleep-night-091
  elif [ "$phase" = reader-258 ]; then
    phase_env=ci-reader-258
  fi
  if [ -e "$KINORA_SMOKE_DIR/env-$phase_env" ] || [ -L "$KINORA_SMOKE_DIR/env-$phase_env" ]; then
      printf '%s NOT RUN (fresh disposable profile unavailable)\n' "$phase" | tee "$E/$phase.log"
      printf '%s exit=1\n' "$phase" | tee -a "$E/product-phase-status.txt"
      new_status=1
      continue
  fi
  if [ "$phase" = podcast-seek-250 ]; then
    KINORA_250_DISPOSABLE=1 bash scripts/native-smoke/run.sh "$phase_env" dev "$phase" host Europe/London | tee "$E/$phase.log" || phase_status=$?
  elif [ "$phase" = reader-258 ]; then
    KINORA_258_DISPOSABLE=1 KINORA_SMOKE_TIMEOUT_S=240 \
      bash scripts/native-smoke/run.sh "$phase_env" dev "$phase" host Europe/London | tee "$E/$phase.log" || phase_status=$?
  else
    bash scripts/native-smoke/run.sh "$phase_env" dev "$phase" host Europe/London | tee "$E/$phase.log" || phase_status=$?
  fi
  if [ -f "$KINORA_SMOKE_DIR/tauri-driver.log" ]; then
    cp "$KINORA_SMOKE_DIR/tauri-driver.log" "$E/driver-$phase.log"
  else
    printf 'FAIL: no fresh native driver log for %s\n' "$phase" >&2
    phase_status=1
  fi
  awk '/^[0-9]+\/[0-9]+ checks passed$/ { split($1,n,"/"); if (n[1]==n[2] && n[1]>0) ok=1 } END {exit !ok}' "$E/$phase.log" || phase_status=1
  if [ "$phase" = reader-258 ]; then
    # Eight scoped Reader checks plus actual native startup and CSP.
    awk '/^PASS  \[dev:reader-258\] reader258 / {products++} /^10\/10 checks passed$/ {summary++} END {exit !(products==8 && summary==1)}' "$E/$phase.log" || phase_status=1
    test -s "$E/reader-258-native.json" || phase_status=1
  fi
  printf '%s exit=%s\n' "$phase" "$phase_status" | tee -a "$E/product-phase-status.txt"
  if [ "$phase_status" -ne 0 ]; then new_status=1; fi
done
# The three-phase Downloads chain owns a NEW disposable profile and can run
# independently of #251/#091. Do not mask either preceding failure or any
# Downloads prerequisite/phase failure. All use the original qualified driver,
# fixture-only binary and Xvfb/D-Bus session. Unlike the preceding host
# phases, this chain starts its own loopback services after entering a new
# network namespace and dropping all privilege. Never fall back to host
# networking if namespace prerequisites fail.
download_090_status=0
# Vite 8's project command lock is filesystem/process based, not network
# namespaced. Retire only our previous exact host session before the isolated
# Vite starts; its own normal shutdown releases the command lock.
if stop_owned_vite before-download-090; then
  if [ "$audio_251_status" -ne 0 ]; then
    download_090_status=1
    printf '%s\n' 'download-090 NOT RUN (private PulseAudio prerequisite failed)' | tee "$E/download-090-status.txt"
  else
    bash scripts/native-smoke/run-download-090-isolated.sh || download_090_status=$?
  fi
else
  download_090_status=1
  printf '%s\n' 'download-090 NOT RUN (owned host Vite session did not retire)' | tee "$E/download-090-status.txt"
fi
if [ "$download_090_status" -ne 0 ] && [ ! -e "$E/download-090-status.txt" ]; then
  printf '%s\n' 'download-090 NOT RUN (isolated runtime prerequisite failed)' | tee "$E/download-090-status.txt"
fi
printf 'download-090-chain exit=%s\n' "$download_090_status" | tee -a "$E/product-phase-status.txt"
if [ "$download_090_status" -ne 0 ]; then new_status=1; fi
# Separate mandatory DVR schedule-authority evidence. Use a new disposable
# native profile with exact admission and a bounded runtime; no disk filling,
# live user recording, or weakening of the preceding phase gates.
# The preceding host Vite is now retired. Re-establish a fresh owned
# host session irrespective of the independent Downloads result. The ordinary
# run.sh still enforces the real localhost readiness probe for DVR.
isolated_vite_retired=false
if [ ! -e "$E/download-090-vite-lifecycle.txt" ] || grep -Eq '^isolated-(after-chain|cleanup) pid=[0-9]+ session=[0-9]+ retired=verified$' "$E/download-090-vite-lifecycle.txt"; then
  isolated_vite_retired=true
fi
if [ -z "$vite_pid" ] && [ "$isolated_vite_retired" = true ] && start_owned_vite "$E/vite-after-download-090.log" before-dvr-075; then
  phase=dvr-075
  kill -0 "$fixture_pid"
  kill -0 "$vite_pid"
  test ! -e "$KINORA_SMOKE_DIR/env-ci-dvr-075"
  rm -f -- "$KINORA_SMOKE_DIR/tauri-driver.log"
  phase_status=0
  KINORA_DVR_075_DISPOSABLE=1 KINORA_SMOKE_TIMEOUT_S=600 \
    bash scripts/native-smoke/run.sh ci-dvr-075 dev "$phase" host Europe/London | tee "$E/$phase.log" || phase_status=$?
  if [ -f "$KINORA_SMOKE_DIR/tauri-driver.log" ]; then
    cp "$KINORA_SMOKE_DIR/tauri-driver.log" "$E/driver-$phase.log"
  else
    printf 'FAIL: no fresh native driver log for %s\n' "$phase" >&2
    phase_status=1
  fi
node scripts/native-smoke/validate-dvr-075-receipt.mjs "$E/$phase.log" || phase_status=1
  printf '%s exit=%s\n' "$phase" "$phase_status" | tee -a "$E/product-phase-status.txt"
  if [ "$phase_status" -ne 0 ]; then new_status=1; fi
  # A successful run must also be able to retire our fresh host session.
  if ! stop_owned_vite after-dvr-075; then new_status=1; fi
else
  printf '%s\n' 'dvr-075 NOT RUN (fresh owned host Vite session unavailable)' | tee -a "$E/product-phase-status.txt"
  new_status=1
fi
test "$new_status" -eq 0
printf 'PASS: fresh, playback, Guide, podcast-credit-251, sleep-night-091, reader-258, download-090 and dvr-075 native checks on %s\n' "$GITHUB_SHA" | tee "$E/receipt.txt"
