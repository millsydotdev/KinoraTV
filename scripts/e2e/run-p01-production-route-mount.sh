#!/usr/bin/env bash
set -euo pipefail
: "${KINORA_VISUAL_ROOT:?}" "${KINORA_VISUAL_EVIDENCE:?}" "${KINORA_EXPECTED_SHA:?}" "${VISUAL_NODE:?}" "${KINORA_CHROMIUM:?}" "${PW_REQUIRE:?}"
test "$(id -u)" -ne 0
cd "$KINORA_VISUAL_ROOT"
test "$(git rev-parse HEAD)" = "$KINORA_EXPECTED_SHA"

evidence="$KINORA_VISUAL_EVIDENCE/p01-route-mount"
captures="$evidence/captures"
mkdir -p "$captures"
server_log="$evidence/preview.txt"
"$VISUAL_NODE" node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4214 --strictPort > "$server_log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
ready=0
for attempt in $(seq 1 100); do
  if curl --fail --silent --noproxy '*' http://127.0.0.1:4214/ > /dev/null; then ready=1; break; fi
  kill -0 "$server" 2>/dev/null || break
  sleep .1
done
if [[ "$ready" != 1 ]]; then
  printf 'P01 route witness blocked: exact production preview did not become ready.\n' > "$evidence/blocked.txt"
  exit 1
fi

report="$evidence/route-mount-receipt.json"
operator_log="$evidence/operator.txt"
status=0
specialist_dir="$evidence/education-language-226"
specialist_report="$specialist_dir/226-education-language.json"
mkdir -p "$specialist_dir"
fixture_dir="${KINORA_226_HLS_DIR:-}"
if [[ -n "$fixture_dir" && -s "$fixture_dir/A-master.m3u8" && -s "$fixture_dir/A-video.m3u8" && -s "$fixture_dir/A-video-00.m4s" ]]; then
  KINORA_ORIGIN=http://127.0.0.1:4214/ \
  KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
  KINORA_E2E_EVIDENCE_DIR="$specialist_dir" \
  KINORA_226_HLS_DIR="$fixture_dir" \
  KINORA_BROWSER_PACKAGE="$PW_REQUIRE" \
  KINORA_CHROMIUM="$KINORA_CHROMIUM" \
    timeout --kill-after=10 300 "$VISUAL_NODE" scripts/e2e/specialist-education-language.browser.mjs > "$specialist_dir/operator.txt" 2>&1 || status=1
else
  printf 'Blocked: reusable authored #226 HLS fixture was not retained by the existing hosted visual run.\n' > "$specialist_dir/blocked.txt"
  status=1
fi

route_env=(KINORA_E2E_ORIGIN=http://127.0.0.1:4214/ KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" KINORA_E2E_RESULT="$report" KINORA_E2E_EVIDENCE_DIR="$captures" KINORA_CHROMIUM="$KINORA_CHROMIUM" PW_REQUIRE="$PW_REQUIRE")
if [[ -s "$specialist_report" ]]; then route_env+=(KINORA_226_REPORT="$specialist_report"); fi
env "${route_env[@]}" timeout --kill-after=10 300 "$VISUAL_NODE" scripts/e2e/p01-production-route-mount.browser.mjs > "$operator_log" 2>&1 || status=1

if [[ -s "$report" ]]; then
  verify_status=0
  if [[ -s "$specialist_report" ]]; then
    "$VISUAL_NODE" scripts/e2e/verify-p01-production-route-mount.mjs "$report" "$specialist_report" > "$evidence/receipt-validation.json" || verify_status=$?
  else
    "$VISUAL_NODE" scripts/e2e/verify-p01-production-route-mount.mjs "$report" > "$evidence/receipt-validation.json" || verify_status=$?
  fi
  if (( verify_status == 0 )); then
    if [[ -s "$specialist_report" ]]; then
      "$VISUAL_NODE" scripts/p01-production-inventory.mjs --226-report "$specialist_report" --route-mount-report "$report" > "$evidence/inventory-with-runtime-evidence.json" || status=1
    else
      "$VISUAL_NODE" scripts/p01-production-inventory.mjs --route-mount-report "$report" > "$evidence/inventory-with-runtime-evidence.json" || status=1
    fi
  else
    status=1
  fi
fi
if (( status == 0 )); then
  printf 'P01 route witness verified for exact source SHA %s.\n' "$KINORA_EXPECTED_SHA" > "$evidence/complete.txt"
else
  printf 'P01 route witness or specialist #226 evidence failed or was blocked for exact source SHA %s.\n' "$KINORA_EXPECTED_SHA" > "$evidence/failed-or-blocked.txt"
fi
exit "$status"
