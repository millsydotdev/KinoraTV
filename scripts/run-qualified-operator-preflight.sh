#!/usr/bin/env bash
# Explicitly qualified disposable runner only. Ordinary hooks never launch a
# privileged native or browser runner unless the owner selected the mode.
set -euo pipefail
mode="${1:?mode required}"; expected="${2:?exact revision required}"; shift 2
root="$(git rev-parse --show-toplevel)"
cd "$root"
[[ "$(uname -s)" == Linux && "$(id -u)" != 0 && "$expected" =~ ^[a-f0-9]{40}$ ]]
[[ "$(git rev-parse HEAD)" == "$expected" && -z "$(git status --porcelain=v1 --untracked-files=all)" ]]
: "${KINORA_OPERATOR_EVIDENCE_ROOT:?Choose a new private disposable external evidence directory}"
evidence="$KINORA_OPERATOR_EVIDENCE_ROOT"
[[ "$evidence" = "$(realpath "$evidence")" && -d "$evidence" && -O "$evidence" ]]
[[ "$(stat -c %a "$evidence")" == 700 ]]
case "$evidence/" in "$root/"*) echo 'Evidence must be outside the candidate checkout' >&2; exit 1;; esac
umask 077
if [[ "$mode" == browser ]]; then
  # The ordinary CI process needs network access for audits and native setup.
  # Enter the isolated network namespace only for the real browser operator.
  if ! awk '/^NoNewPrivs:/ {n=$2} /^CapEff:/ {e=$2} /^CapBnd:/ {b=$2} END {exit !(n==1&&e~/^0+$/&&b~/^0+$/)}' /proc/self/status || [[ "$(ip -o link show | wc -l)" != 1 || -n "$(ip route show default)" || -n "$(ip -6 route show default)" ]] || ! ip -o link show | grep -Eq '^1: lo:'; then
    [[ "${KINORA_BROWSER_NAMESPACE_ENTERED:-0}" == 0 ]] || { echo 'Chromium namespace or capability isolation failed' >&2; exit 1; }
    : "${KINORA_CHROMIUM:?Qualified real Chromium binary required}"
    : "${PW_REQUIRE:?Exact qualified Playwright package manifest required}"
    browser_launch_env=("PATH=$PATH" "HOME=$evidence" "TMPDIR=$evidence" "LANG=C.UTF-8"
      "KINORA_OPERATOR_EVIDENCE_ROOT=$evidence" "KINORA_CHROMIUM=$KINORA_CHROMIUM" "PW_REQUIRE=$PW_REQUIRE" "KINORA_BROWSER_NAMESPACE_ENTERED=1")
    for name in FONTCONFIG_FILE FONTCONFIG_PATH; do
      if [[ -n "${!name:-}" ]]; then browser_launch_env+=("$name=${!name}"); fi
    done
    /usr/bin/sudo -n /usr/bin/unshare --net -- /usr/bin/env -u BASH_ENV -u ENV /bin/bash -p -c 'set -e; uid="${SUDO_UID:?}"; gid="${SUDO_GID:?}"; [[ "$uid" =~ ^[1-9][0-9]*$ && "$gid" =~ ^[1-9][0-9]*$ && "$uid" == "$1" && "$gid" == "$2" ]]; shift 2; /usr/sbin/ip link set lo up; exec /usr/bin/setpriv --reuid "$uid" --regid "$gid" --clear-groups --no-new-privs --bounding-set=-all --inh-caps=-all --ambient-caps=-all /usr/bin/env -i "$@"' kinora-browser "$(/usr/bin/id -u)" "$(/usr/bin/id -g)" "${browser_launch_env[@]}" /bin/bash "$root/scripts/run-qualified-operator-preflight.sh" "$mode" "$expected" "$@"
    exit $?
  fi
fi
run="$evidence/$mode-$expected"
mkdir "$run" # exact fresh path, never overwrite another run
case "$mode" in
 browser)
  : "${KINORA_CHROMIUM:?Qualified real Chromium binary required}"
  : "${PW_REQUIRE:?Exact qualified Playwright package manifest required}"
  [[ -x "$KINORA_CHROMIUM" && -f "$PW_REQUIRE" ]]
  # The existing hosted visual gate is already loopback-only. Do not use
  # ordinary desktop browsers or bypass a failed namespace qualification.
  awk '/^NoNewPrivs:/ {n=$2} /^CapEff:/ {e=$2} /^CapBnd:/ {b=$2} END {exit !(n==1&&e~/^0+$/&&b~/^0+$/)}' /proc/self/status
  [[ "$(ip -o link show | wc -l)" == 1 && -z "$(ip route show default)" && -z "$(ip -6 route show default)" ]]
  ip -o link show | grep -Eq '^1: lo:'
  # Preserve only the explicitly selected disposable browser inputs; app
  # fixtures and an owned preview use no existing browser profile.
  mkdir "$run/home"
  # Chromium creates Unix sockets below TMPDIR; the evidence path embeds a full SHA.
  # Use a fresh private short scratch path without changing evidence or HOME.
  browser_tmp="$(/usr/bin/mktemp -d /tmp/kinora-browser.XXXXXXXX)"
  trap '/usr/bin/rm -rf -- "$browser_tmp"' EXIT
  node_bin="$(command -v node)"
  # No inherited scene/width/mode/fixture selectors, credentials, Node
  # preload hooks, user browser profile or external app configuration.
  browser_env=("PATH=$PATH" "HOME=$run/home" "TMPDIR=$browser_tmp" "LANG=C.UTF-8"
    "KINORA_CHROMIUM=$KINORA_CHROMIUM" "PW_REQUIRE=$PW_REQUIRE"
    "KINORA_E2E_EXPECTED_SHA=$expected" "KINORA_APP_ROOT=$root"
    "KINORA_BROWSER_TOOLS=$(dirname "$PW_REQUIRE")/node_modules"
    "VISUAL_NODE=$node_bin" "KINORA_VISUAL_ROOT=$root" "KINORA_EXPECTED_SHA=$expected")
  # Explicitly qualified font configuration (used by the isolated renderer)
  # may be carried, but no other inherited environment is passed.
  for name in FONTCONFIG_FILE FONTCONFIG_PATH; do
    if [[ -n "${!name:-}" ]]; then browser_env+=("$name=${!name}"); fi
  done
  run_browser(){ env -i "${browser_env[@]}" "$@"; }
  # Browser mode must have the candidate's actual built frontend. Rebuild
  # in this qualified checkout and retain exact input/output identities.
  run_browser npm run build
  sha256sum dist/index.html > "$run/dist-index.sha256"
  # Match hosted CI: bind the entire compiled dist before any browser runs.
  if [[ " $* " == *' hosted-ui '* ]]; then
    mkdir "$run/hosted-ui"
    find dist -type f -print0 | sort -z | xargs -0 -r sha256sum > "$run/hosted-ui/dist-SHA256SUMS.txt"
    test -s "$run/hosted-ui/dist-SHA256SUMS.txt"
  fi
  printf '%s\n' "$expected" > "$run/commit.txt"
  for selected in "$@"; do
   case "$selected" in
    guide)
     for scene in guide guide-unused-dates-062; do
      run_browser KINORA_GUIDE_E2E_SCENE="$scene" KINORA_062_GUIDE_STATUS=1 \
        KINORA_E2E_EVIDENCE_DIR="$run/$scene" timeout 420 "$node_bin" scripts/e2e/guide-catch-up.browser.mjs
      run_browser "$node_bin" --input-type=module - "$run/$scene/receipt.json" "$expected" "$scene" <<'NODE'
import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const r=JSON.parse(readFileSync(process.argv[2]));assert.equal(r.revision,process.argv[3]);assert.equal(r.failures.length,0);
assert.deepEqual(r.runs.map(x=>[x.scene,x.width]),[1440,390,320].map(w=>[process.argv[4],w]));
NODE
     done
     run_browser KINORA_GUIDE_E2E_SCENE=guide KINORA_062_GUIDE_COUNT_SCOPE=10000 \
       KINORA_E2E_EVIDENCE_DIR="$run/guide-10000" timeout 420 "$node_bin" scripts/e2e/guide-catch-up.browser.mjs
     run_browser "$node_bin" --input-type=module - "$run/guide-10000/receipt.json" "$expected" <<'NODE'
import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const r=JSON.parse(readFileSync(process.argv[2]));assert.equal(r.revision,process.argv[3]);assert.equal(r.failures.length,0);
assert.deepEqual(r.runs.map(x=>[x.scene,x.width]),[1440,390,320].map(w=>['guide',w]));
NODE
     ;;
    appearance|downloads|hosted-ui) : ;;
    *) echo 'Unrecognized selected browser operator' >&2; exit 2;;
   esac
  done
  # Fixed preview port in the explicitly isolated loopback namespace.
  if [[ " $* " == *' appearance '* || " $* " == *' downloads '* ]]; then
   env -i "${browser_env[@]}" "$node_bin" node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4217 --strictPort >"$run/vite.log" 2>&1 &
   server=$!
   trap 'kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true; /usr/bin/rm -rf -- "$browser_tmp"' EXIT
   ready=0
   for attempt in $(seq 1 100); do
    kill -0 "$server" 2>/dev/null || break
    if curl --fail --silent --noproxy '*' http://127.0.0.1:4217/ >/dev/null; then ready=1; break; fi
    sleep .1
   done
   [[ "$ready" == 1 ]]
   browser_env+=("KINORA_ORIGIN=http://127.0.0.1:4217/")
   if [[ " $* " == *' appearance '* ]]; then
    for width in 1440 390 320; do
     run_browser KINORA_216_WIDTH="$width" KINORA_E2E_EVIDENCE_DIR="$run/appearance-$width" timeout 240 "$node_bin" scripts/e2e/appearance-colour-role-reset.browser.mjs
     run_browser "$node_bin" --input-type=module - "$run/appearance-$width/$width-216-colour-role-reset.json" "$expected" "$width" <<'NODE'
import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const r=JSON.parse(readFileSync(process.argv[2]));assert.equal(r.revision,process.argv[3]);assert.equal(r.width,Number(process.argv[4]));
assert.equal(r.failure,null);assert.equal(r.saved.coldReload,true);assert.equal(r.saved.peerUnchanged,true);
NODE
    done
   fi
   if [[ " $* " == *' downloads '* ]]; then
    run_browser KINORA_E2E_EVIDENCE_DIR="$run/downloads" timeout 420 "$node_bin" scripts/e2e/download-cleanup-090-current.browser.mjs
    run_browser "$node_bin" --input-type=module - "$run/downloads/a090-current.json" "$expected" <<'NODE'
import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const r=JSON.parse(readFileSync(process.argv[2]));assert.equal(r.head,process.argv[3]);assert.equal(r.failures.length,0);
assert.deepEqual(r.observations.map(x=>[x.width,x.mode]),[1440,390].flatMap(w=>['resolved-pending','rejected-pending','plain-browser'].map(m=>[w,m])));
NODE
   fi
   kill "$server"; wait "$server" || true; trap '/usr/bin/rm -rf -- "$browser_tmp"' EXIT
  fi
  if [[ " $* " == *' hosted-ui '* ]]; then
   run_browser KINORA_VISUAL_EVIDENCE="$run/hosted-ui" bash scripts/e2e/run-hosted-visual.sh
   # CI runs the P01 route operator as a separate required step after the
   # visual matrix. Keep that same mounted production-route witness in the
   # explicit local qualified path, using only the HLS fixture authored above.
   mkdir "$run/p01-route-mount"
   run_browser KINORA_VISUAL_EVIDENCE="$run" \
     KINORA_226_HLS_DIR="$run/home/kinora-cast-203-hls" \
     bash scripts/e2e/run-p01-production-route-mount.sh
  fi
  if [[ " $* " == *' hosted-ui '* ]]; then
    sha256sum --check --quiet "$run/hosted-ui/dist-SHA256SUMS.txt"
  fi
  sha256sum --check "$run/dist-index.sha256"
  ;;
 native)
  [[ "$#" == 0 ]]
  if [[ "${KINORA_LOCAL_CI_RESOURCE_GUARDS:-0}" == 1 ]]; then
   node scripts/local-ci.mjs --check-resources
  fi
  # Exactly the existing hosted fixture-only runtime chain on a dedicated
  # Linux runner. The operator must explicitly supply the verified driver and
  # already-authorized passwordless namespace prerequisites; no sudo setup.
  : "${KINORA_NATIVE_DRIVER_BIN:?Qualified pinned native driver path required}"
  : "${KINORA_DISPOSABLE_NATIVE_RUNNER:?Explicit dedicated disposable runner marker required}"
  [[ "$KINORA_DISPOSABLE_NATIVE_RUNNER" == 1 && -x "$KINORA_NATIVE_DRIVER_BIN" ]]
  for tool in cargo rustc node dbus-run-session xvfb-run xauth WebKitWebDriver ffmpeg ffprobe gst-inspect-1.0 gst-launch-1.0 pulseaudio pactl dpkg-query ip sudo unshare setpriv timeout; do command -v "$tool" >/dev/null; done
  # This is an explicit qualified-host action only. Refuse rather than prompt
  # or try to install/escalate if the existing namespace authority is absent.
  sudo -n unshare --net -- true
  export PATH="${KINORA_NATIVE_DRIVER_BIN%/*}:$PATH"
  [[ "$(command -v tauri-driver)" == "$KINORA_NATIVE_DRIVER_BIN" ]]
  cargo build --offline --locked --manifest-path src-tauri/Cargo.toml --features loopback-fixtures --bin kinora
  mkdir "$run/home"
  # The actual fixture runner starts its own display and private runtime.
  # No user HOME, auth/provider credentials, or ambient fixture options.
  env -i PATH="$PATH" HOME="$run/home" TMPDIR="$run/home" LANG=C.UTF-8 \
    RUNNER_TEMP="$run" GITHUB_SHA="$expected" KINORA_NATIVE_DRIVER_BIN="$KINORA_NATIVE_DRIVER_BIN" \
    dbus-run-session -- xvfb-run -a -s '-screen 0 1600x960x24' bash scripts/native-smoke/ci.sh
  grep -Fx "PASS: fresh, playback, Guide, podcast-credit-251, sleep-night-091, reader-258, download-090 and dvr-075 native checks on $expected" "$run/kinora-native-smoke/evidence/receipt.txt"
  ;;
 *) exit 2;;
esac
[[ "$(git rev-parse HEAD)" == "$expected" && -z "$(git status --porcelain=v1 --untracked-files=all)" ]]
printf 'Qualified %s operator exit=0, exact revision %s; evidence %s\n' "$mode" "$expected" "$run"
