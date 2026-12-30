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
# Bind #204 to the independently built full manifest before any browser
# operator launches. Missing/invalid manifest fails every added mode without
# shortening or skipping any of the preceding required acceptance.
overlay_manifest="$KINORA_VISUAL_EVIDENCE/dist-SHA256SUMS.txt"
overlay_manifest_sha=''
if [[ -s "$overlay_manifest" ]] && overlay_manifest_line="$(sha256sum -- "$overlay_manifest")"; then
  candidate_digest="${overlay_manifest_line%% *}"
  if [[ "$candidate_digest" =~ ^[0-9a-f]{64}$ ]]; then
    overlay_manifest_sha="$candidate_digest"
  fi
fi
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
  # Real browser DOMParser CDATA into compiled OPDS/Podcast UI and owned cache.
  # The product parser is not mocked; only authored XML feed IPC is emulated.
  syndication_dir="$KINORA_VISUAL_EVIDENCE/reader-258/syndication"
  mkdir -p "$syndication_dir"
  syndication_status=0
  KINORA_ORIGIN=http://127.0.0.1:4213/ \
    KINORA_E2E_EVIDENCE_DIR="$syndication_dir" \
    KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
    KINORA_258_SYNDICATION_DIST_MANIFEST="$KINORA_VISUAL_EVIDENCE/dist-SHA256SUMS.txt" \
    timeout --kill-after=10 110 "$VISUAL_NODE" scripts/e2e/syndication-258.browser.mjs \
    > "$syndication_dir/operation.txt" 2>&1 || syndication_status=$?
  printf '\ncap_seconds=110 kill_after_seconds=10 exit_status=%s\n' "$syndication_status" >> "$syndication_dir/operation.txt" || status=1
  if (( syndication_status != 0 )); then status=1; fi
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
# #204: six required exact production overlay modes. Reuse the already
# qualified loopback preview and pre-browser manifest; mode-specific RED,
# historical/fixture overrides are never inherited by this green gate.
# Run receipt validation inside each unchanged proposed process envelope.
run_overlay_mode() {
  local mode="$1" cap="$2" operator="$3"
  shift 3
  local mode_dir="$KINORA_VISUAL_EVIDENCE/overlay-204/$mode"
  local mode_log="$mode_dir/operator.txt" mode_status=0 mode_result=failed
  if ! mkdir -p "$mode_dir"; then
    echo "Required overlay evidence directory unavailable: $mode" >&2
    status=1
    return 0
  fi
  if [[ "$ready" != 1 ]]; then
    mode_status=125
    mode_result=blocked-preview
    printf 'Required compiled preview unavailable; mode not launched.\n' > "$mode_log" || status=1
  elif [[ -z "$overlay_manifest_sha" ]]; then
    mode_status=125
    mode_result=blocked-manifest
    printf 'Required pre-browser dist manifest unavailable; mode not launched.\n' > "$mode_log" || status=1
  else
    env -u KINORA_096_OLD -u KINORA_096_PRIORITY_OLD -u KINORA_096_HOVER_OLD \
      -u KINORA_096_NATIVE_NESTED -u KINORA_189_SUBMENU -u KINORA_098_ENRICH \
      -u KINORA_204_EXPECT_DUPLICATE -u KINORA_204_NOTICE_BACKDROP_RED \
      -u KINORA_204_NOTICE_OWNER_ABA_RED -u KINORA_204_PRODUCT_DELTA \
      -u KINORA_096_DIST_INDEX -u KINORA_APP_DIST -u KINORA_204_WIDTH \
      KINORA_ORIGIN=http://127.0.0.1:4213/ KINORA_E2E_ORIGIN=http://127.0.0.1:4213/ \
      KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" KINORA_204_EXACT_HOSTED=1 \
      KINORA_E2E_DIST_MANIFEST="$overlay_manifest" KINORA_E2E_DIST_MANIFEST_SHA256="$overlay_manifest_sha" \
      KINORA_E2E_EVIDENCE_DIR="$mode_dir" "$@" \
      timeout --kill-after=10 "$cap" bash -c '
        operator_status=0
        "$VISUAL_NODE" "$1" || operator_status=$?
        printf "operator_exit_status=%s\n" "$operator_status"
        if (( operator_status != 0 )); then exit "$operator_status"; fi
        receipt_status=0
        "$VISUAL_NODE" scripts/e2e/verify-hosted-overlay-204-receipt.mjs "$2" || receipt_status=$?
        printf "receipt_exit_status=%s\n" "$receipt_status"
        exit "$receipt_status"
      ' _ "$operator" "$mode" > "$mode_log" 2>&1 || mode_status=$?
    case "$mode_status" in
      0) mode_result=success ;;
      124) mode_result=timeout ;;
      137) mode_result=killed-or-timeout ;;
    esac
  fi
  printf '\nmode=%s cap_seconds=%s kill_after_seconds=10 exit_status=%s result=%s\n' \
    "$mode" "$cap" "$mode_status" "$mode_result" >> "$mode_log" || status=1
  if (( mode_status != 0 )); then status=1; fi
  return 0
}
run_overlay_mode priority 240 scripts/e2e/overlay-context-priority.browser.mjs KINORA_096_NATIVE_NESTED=1
run_overlay_mode resize 240 scripts/e2e/overlay-context-resize.browser.mjs
run_overlay_mode material 300 scripts/e2e/overlay-context-resize.browser.mjs KINORA_189_SUBMENU=verify
run_overlay_mode gesture 360 scripts/e2e/overlay-backdrop-touch-204.browser.mjs
run_overlay_mode notice-1440 180 scripts/e2e/notification-undo-priority.browser.mjs KINORA_204_WIDTH=1440
run_overlay_mode notice-390 180 scripts/e2e/notification-undo-priority.browser.mjs KINORA_204_WIDTH=390
# Extend the same exact-source matrix with the existing real Player drawer and
# Appearance tour operators. They reuse their production routes and each emit
# an independent receipt; no synthetic replacement UI is introduced.
matrix_status=0
matrix_dir="$KINORA_VISUAL_EVIDENCE/overlay-204/family-matrix"
if ! mkdir -p "$matrix_dir"; then
  matrix_status=1
  status=1
fi
KINORA_VISUAL_EVIDENCE="$KINORA_VISUAL_EVIDENCE" \
  KINORA_E2E_ORIGIN=http://127.0.0.1:4213/ \
  KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
  KINORA_E2E_DIST_MANIFEST="$overlay_manifest" \
  KINORA_E2E_DIST_MANIFEST_SHA256="$overlay_manifest_sha" \
  KINORA_E2E_EVIDENCE_DIR="$matrix_dir" \
  KINORA_BROWSER_TOOLS="$(dirname "$PW_REQUIRE")/node_modules" \
  KINORA_CHROMIUM="$KINORA_CHROMIUM" VISUAL_NODE="$VISUAL_NODE" \
  KINORA_204_EXACT_HOSTED=1 \
  timeout --kill-after=10 1100 "$VISUAL_NODE" scripts/e2e/overlay-204-family-matrix.browser.mjs \
  > "$matrix_dir/operator.txt" 2>&1 || matrix_status=$?
printf '\ncap_seconds=1100 kill_after_seconds=10 exit_status=%s\n' "$matrix_status" \
  >> "$matrix_dir/operator.txt" || status=1
if (( matrix_status != 0 )); then status=1; fi
exit "$status"
