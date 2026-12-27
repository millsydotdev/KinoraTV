#!/usr/bin/env bash
# Executed inside a fresh loopback-only network namespace as the runner uid.
set -euo pipefail
: "${KINORA_VISUAL_ROOT:?}" "${KINORA_VISUAL_EVIDENCE:?}" "${KINORA_EXPECTED_SHA:?}" "${VISUAL_NODE:?}" "${KINORA_CHROMIUM:?}" "${PW_REQUIRE:?}"
test "$(id -u)" -ne 0
# Prevent permission regaining through setuid helpers or inherited groups.
awk '/^NoNewPrivs:/ {n=$2} /^CapEff:/ {e=$2} /^CapBnd:/ {b=$2} END {exit !(n==1&&e~/^0+$/&&b~/^0+$/)}' /proc/self/status
{ id; grep -E '^(NoNewPrivs|CapEff|CapBnd):' /proc/self/status; } > "$KINORA_VISUAL_EVIDENCE/isolation.txt"
test "$(ip -o link show | wc -l)" -eq 1
test -z "$(ip route show default)"
test -z "$(ip -6 route show default)"
cd "$KINORA_VISUAL_ROOT"
test "$(git rev-parse HEAD)" = "$KINORA_EXPECTED_SHA"
mkdir -p "$KINORA_VISUAL_EVIDENCE/settings" "$KINORA_VISUAL_EVIDENCE/setup" "$KINORA_VISUAL_EVIDENCE/task-083" "$KINORA_VISUAL_EVIDENCE/reader-258" "$KINORA_VISUAL_EVIDENCE/tour-179"
status=0
# All checkers run even if an earlier checker detects a real failure. The
# required job succeeds only when every checker passes, with original CI intact.
KINORA_202_ROOT="$KINORA_VISUAL_ROOT" KINORA_202_EVIDENCE="$KINORA_VISUAL_EVIDENCE/settings" \
  timeout 240 "$VISUAL_NODE" scripts/e2e/settings-search-visual.cdp.mjs || status=1
# #202 real ordered route ownership, subtitle persistence, and compact keyboard
# travel each qualify their own Chromium context/font/build. The existing CDP
# acceptance and other deadlines are unchanged; no missing mode counts as pass.
mkdir -p "$KINORA_VISUAL_EVIDENCE/settings/ownership"
for mode in groups subtitles compact-keys; do
  subtitle=''; compact=''; cap=240
  case "$mode" in
    subtitles) subtitle=candidate; cap=120 ;;
    compact-keys) compact=1; cap=90 ;;
  esac
  mode_log="$KINORA_VISUAL_EVIDENCE/settings/ownership/$mode.txt"
  mode_status=0
  KINORA_APP_ROOT="$KINORA_VISUAL_ROOT" KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
    KINORA_202_DIST_MANIFEST="$KINORA_VISUAL_EVIDENCE/dist-SHA256SUMS.txt" \
    KINORA_202_SUBTITLE_REGISTRY="$subtitle" KINORA_202_GROUP_SELECT_KEYS="$compact" \
    timeout --kill-after=10 "$cap" "$VISUAL_NODE" scripts/e2e/settings-category-ownership.browser.mjs \
    > "$mode_log" 2>&1 || mode_status=$?
  mode_result=failed
  case "$mode_status" in
    0) mode_result=success ;;
    124) mode_result=timeout ;;
    137) mode_result=killed-or-timeout ;;
  esac
  printf '\nmode=%s cap_seconds=%s kill_after_seconds=10 exit_status=%s result=%s\n' \
    "$mode" "$cap" "$mode_status" "$mode_result" >> "$mode_log" || status=1
  if (( mode_status != 0 )); then status=1; fi
done
"$VISUAL_NODE" node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4213 --strictPort &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
ready=0
for attempt in $(seq 1 100); do
  if curl --fail --silent --noproxy '*' http://127.0.0.1:4213/ > /dev/null; then ready=1; break; fi
  kill -0 "$server" 2>/dev/null || break
  sleep .1
done
if [[ "$ready" == 1 ]]; then
  # Thirty real Setup cases retain consecutive exact painted-frame evidence.
  # This overall cap does not extend per-interaction deadlines or pixel checks.
  REPO="$KINORA_VISUAL_ROOT" KINORA_ORIGIN=http://127.0.0.1:4213/ \
    KINORA_E2E_EVIDENCE_DIR="$KINORA_VISUAL_EVIDENCE/setup" \
    KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
    timeout 900 "$VISUAL_NODE" scripts/e2e/setup-ink-191.browser.mjs || status=1
  for width in 1440 390; do
    mkdir -p "$KINORA_VISUAL_EVIDENCE/task-083/$width"
    KINORA_ORIGIN=http://127.0.0.1:4213/ KINORA_083_WIDTH="$width" \
      KINORA_E2E_EVIDENCE_DIR="$KINORA_VISUAL_EVIDENCE/task-083/$width" \
      KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
      timeout 120 "$VISUAL_NODE" scripts/e2e/task-feedback-083.browser.mjs || status=1
  done
  for width in 1440 320 390 844; do
    mkdir -p "$KINORA_VISUAL_EVIDENCE/reader-258/$width"
    KINORA_ORIGIN=http://127.0.0.1:4213/ KINORA_258_WIDTH="$width" \
      KINORA_E2E_EVIDENCE_DIR="$KINORA_VISUAL_EVIDENCE/reader-258/$width" \
      KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
      timeout 120 "$VISUAL_NODE" scripts/e2e/reader-258.browser.mjs || status=1
  done
  mkdir -p "$KINORA_VISUAL_EVIDENCE/cast-203" "$KINORA_VISUAL_EVIDENCE/recording-089/tasks" "$KINORA_VISUAL_EVIDENCE/recording-089/consent"
  # Authored local media only. No URL ingestion or provider access. Fixture failure
  # is a required-check failure, but unrelated browser checks still run.
  hls_dir="$HOME/kinora-cast-203-hls"
  if command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null &&
    test ! -e "$hls_dir" &&
    timeout 120 bash scripts/e2e/fixtures/author-playback-track-attempt.sh "$hls_dir" > "$KINORA_VISUAL_EVIDENCE/cast-203/fixture-probe.txt" 2>&1; then
    (cd "$hls_dir" && find . -type f -print0 | sort -z | xargs -0 -r sha256sum) > "$KINORA_VISUAL_EVIDENCE/cast-203/fixture-SHA256SUMS.txt"
    KINORA_ORIGIN=http://127.0.0.1:4213/ KINORA_203_HLS_DIR="$hls_dir" \
      KINORA_E2E_EVIDENCE_DIR="$KINORA_VISUAL_EVIDENCE/cast-203" \
      KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
      timeout 240 "$VISUAL_NODE" scripts/e2e/cast-receiver-203.browser.mjs || status=1
  else
    echo 'Required authored receiver fixture not available' >&2
    status=1
  fi
  KINORA_E2E_ORIGIN=http://127.0.0.1:4213/ KINORA_089_RECORDING_EVIDENCE=1 \
    KINORA_E2E_EVIDENCE_DIR="$KINORA_VISUAL_EVIDENCE/recording-089/tasks" \
    KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
    timeout 180 "$VISUAL_NODE" scripts/e2e/recordings-dialog-focus.browser.mjs || status=1
  KINORA_E2E_ORIGIN=http://127.0.0.1:4213/ KINORA_RECORDING_CONSENT=green \
    KINORA_E2E_EVIDENCE_DIR="$KINORA_VISUAL_EVIDENCE/recording-089/consent" \
    KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
    timeout 180 "$VISUAL_NODE" scripts/e2e/recordings-dialog-focus.browser.mjs || status=1
  mkdir -p "$KINORA_VISUAL_EVIDENCE/icon-157"
  KINORA_ORIGIN=http://127.0.0.1:4213/ \
    KINORA_E2E_EVIDENCE_DIR="$KINORA_VISUAL_EVIDENCE/icon-157" \
    KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
    timeout 180 "$VISUAL_NODE" scripts/e2e/icon-157.browser.mjs || status=1
  REPO="$KINORA_VISUAL_ROOT" KINORA_ORIGIN=http://127.0.0.1:4213/ \
    KINORA_E2E_EVIDENCE_DIR="$KINORA_VISUAL_EVIDENCE/tour-179" \
    KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
    timeout 300 "$VISUAL_NODE" scripts/e2e/tour-measured-179.browser.mjs || status=1
else
  echo 'Required compiled application visual server unavailable' >&2
  status=1
fi
exit "$status"
