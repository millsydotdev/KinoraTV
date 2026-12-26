#!/usr/bin/env bash
# Required authored Music/Voice browser acceptance, separate from the larger
# visual gate so its existing deadlines and upload allowance are unchanged.
set -euo pipefail
: "${KINORA_VISUAL_ROOT:?}" "${KINORA_VISUAL_EVIDENCE:?}" "${KINORA_EXPECTED_SHA:?}" "${VISUAL_NODE:?}" "${KINORA_CHROMIUM:?}" "${PW_REQUIRE:?}"
test "$(id -u)" -ne 0
awk '/^NoNewPrivs:/ {n=$2} /^CapEff:/ {e=$2} /^CapBnd:/ {b=$2} END {exit !(n==1&&e~/^0+$/&&b~/^0+$/)}' /proc/self/status
{ id; grep -E '^(NoNewPrivs|CapEff|CapBnd):' /proc/self/status; } > "$KINORA_VISUAL_EVIDENCE/isolation.txt"
links=$(ip -o link show)
[[ "$links" != *$'\n'* && "$links" =~ ^[0-9]+:\ lo: ]]
test -z "$(ip route show default)"
test -z "$(ip -6 route show default)"
cd "$KINORA_VISUAL_ROOT"
test "$(git rev-parse HEAD)" = "$KINORA_EXPECTED_SHA"
test -x "$VISUAL_NODE"
test -x "$KINORA_CHROMIUM"
test -f "$PW_REQUIRE"
bash scripts/e2e/media-dist-inventory.sh > "$KINORA_VISUAL_EVIDENCE/dist-inventory-before-checkers.txt"
cmp "$KINORA_VISUAL_EVIDENCE/dist-inventory.txt" "$KINORA_VISUAL_EVIDENCE/dist-inventory-before-checkers.txt"
printf 'checker\twidth\texit\treceipt\n' > "$KINORA_VISUAL_EVIDENCE/checker-status.txt"
"$VISUAL_NODE" node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4213 --strictPort > "$KINORA_VISUAL_EVIDENCE/vite.txt" 2>&1 &
server=$!
cleanup() {
  if jobs -pr | grep -Fxq "$server"; then kill "$server" 2>/dev/null || true; fi
  wait "$server" 2>/dev/null || true
}
trap cleanup EXIT
ready=0
for attempt in $(seq 1 100); do
  if curl --fail --silent --noproxy '*' http://127.0.0.1:4213/ > /dev/null; then ready=1; break; fi
  kill -0 "$server" 2>/dev/null || break
  sleep .1
done
if [[ "$ready" != 1 ]]; then
  echo 'Required compiled media application unavailable' >&2
  exit 1
fi
status=0
for checker in music-243 voice-205; do
  for width in 1440 390; do
    out="$KINORA_VISUAL_EVIDENCE/$checker/$width"
    mkdir -p "$out"
    if [[ "$checker" = music-243 ]]; then
      script=scripts/e2e/local-smart-music-playlists.browser.mjs
      receipt="$out/243-smart-playlists-receipt.json"
      args=(KINORA_243_WIDTH="$width" KINORA_243_SMART_RED=0)
    else
      script=scripts/e2e/search-voice-offline-205.browser.mjs
      receipt="$out/205-search-voice-receipt.json"
      args=(KINORA_205_WIDTH="$width")
    fi
    # Distinct process/context per width, no skipped/synthetic success.
    rc=0
    env "${args[@]}" KINORA_E2E_ORIGIN=http://127.0.0.1:4213/ \
      KINORA_E2E_EVIDENCE_DIR="$out" KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" \
      timeout --kill-after=10s 180 "$VISUAL_NODE" "$script" > "$out/operator.txt" 2>&1 || rc=$?
    receipt_status=missing
    if [[ "$rc" = 0 && -s "$receipt" ]]; then
      if "$VISUAL_NODE" --input-type=module -e '
        import assert from "node:assert/strict";import fs from "node:fs";
        const [file,sha,width,kind]=process.argv.slice(1),r=JSON.parse(fs.readFileSync(file,"utf8"));
        assert.equal(r.revision,sha);
        if(kind==="music-243"){
          assert.equal(r.baseline,false);assert.equal(r.observations.length,1);
          const o=r.observations[0];assert.equal(o.width,Number(width));
          assert.equal(o.manualStalePlayAndEditRefused,true);assert.equal(o.manualUnknownCatalogueBlocked,true);
          assert.equal(o.manualReloadedExactOrder,true);assert.ok(o.manualFirstDecode?.bytes>0&&o.manualSecondDecode?.bytes>0);
        }else{
          assert.equal(r.observed.length,5);
          assert.deepEqual(r.observed.map(o=>o.mode).sort(),["android-unavailable","browser","browser-optout","offline","unavailable"]);
          assert.ok(r.observed.every(o=>o.width===Number(width)&&Array.isArray(o.unexpected)&&o.unexpected.length===0));
          const byMode=Object.fromEntries(r.observed.map(o=>[o.mode,o]));
          assert.equal(byMode.browser.browserStarts,8);assert.equal(byMode["browser-optout"].browserStarts,0);
          assert.equal(byMode.offline.browserStarts,0);assert.equal(byMode.unavailable.browserStarts,0);
          assert.equal(byMode["android-unavailable"].browserStarts,0);assert.equal(byMode["android-unavailable"].browserConstructs,0);
          assert.equal(byMode["android-unavailable"].supports,0);assert.deepEqual(byMode["android-unavailable"].nativeRequests,[]);
          assert.equal(byMode.browser.remoteBackKeys.length,3);
          assert.ok(byMode.browser.remoteBackKeys.every(key=>key.key==="BrowserBack"&&key.code==="BrowserBack"&&key.trusted===true&&key.prevented===true));
          assert.ok(r.observed.filter(o=>o.mode!=="browser").every(o=>Array.isArray(o.remoteBackKeys)&&o.remoteBackKeys.length===0));
          assert.equal(byMode.offline.nativeRequests.length,2);assert.equal(byMode.offline.nativeCancels.length,1);
        }
      ' "$receipt" "$KINORA_EXPECTED_SHA" "$width" "$checker" >> "$out/operator.txt" 2>&1; then
        receipt_status=verified
      else
        receipt_status=invalid
      fi
    fi
    printf '%s\t%s\t%s\t%s\n' "$checker" "$width" "$rc" "$receipt_status" >> "$KINORA_VISUAL_EVIDENCE/checker-status.txt"
    if [[ "$rc" != 0 || "$receipt_status" != verified ]]; then
      echo "Required media visual check failed: $checker/$width (exit $rc, receipt $receipt_status)" >&2
      status=1
    fi
  done
done
bash scripts/e2e/media-dist-inventory.sh > "$KINORA_VISUAL_EVIDENCE/dist-inventory-after-checkers.txt"
cmp "$KINORA_VISUAL_EVIDENCE/dist-inventory.txt" "$KINORA_VISUAL_EVIDENCE/dist-inventory-after-checkers.txt"
exit "$status"
