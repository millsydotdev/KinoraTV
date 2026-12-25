#!/usr/bin/env bash
# Inherit the established credential-free, loopback-only hosted visual namespace.
set -euo pipefail
: "${KINORA_VISUAL_ROOT:?}" "${KINORA_VISUAL_EVIDENCE:?}" "${KINORA_EXPECTED_SHA:?}" "${VISUAL_NODE:?}" "${KINORA_CHROMIUM:?}" "${PW_REQUIRE:?}"
test "$(id -u)" -ne 0
awk '/^NoNewPrivs:/ {n=$2} /^CapEff:/ {e=$2} /^CapBnd:/ {b=$2} END {exit !(n==1&&e~/^0+$/&&b~/^0+$/)}' /proc/self/status
test "$(ip -o link show | wc -l)" -eq 1
test -z "$(ip route show default)"
test -z "$(ip -6 route show default)"
cd "$KINORA_VISUAL_ROOT"
test "$(git rev-parse HEAD)" = "$KINORA_EXPECTED_SHA"
test -z "$(git status --porcelain --untracked-files=no)"
command -v ffmpeg >/dev/null
command -v ffprobe >/dev/null
command -v python3 >/dev/null
test -x "$VISUAL_NODE"
test -x "$KINORA_CHROMIUM"
test -f "$PW_REQUIRE"
tools="$(dirname "$PW_REQUIRE")/node_modules"
test -f "$tools/playwright-core/package.json"
out="$KINORA_VISUAL_EVIDENCE/sleep-091"
mkdir -p "$out"/{1920,390}
run="$(mktemp -d "${TMPDIR:-/tmp}/kinora-091-hosted.XXXXXX")"
trap 'rm -rf -- "$run"' EXIT
mkdir -p "$run/fixtures" "$run/hls"
cp scripts/e2e/fixtures/browser-fullscreen-ipc.mjs "$run/fixtures/"
python3 -B scripts/e2e/player-sleep-clock.operator.py "$KINORA_VISUAL_ROOT" "$KINORA_EXPECTED_SHA" > "$run/player-sleep.mjs"
"$VISUAL_NODE" --check "$run/player-sleep.mjs"
sha256sum "$run/player-sleep.mjs" > "$out/operator-sha256.txt"
# Existing authored fixture defaults remain unchanged for other operators.
KINORA_066_FIXTURE_SECONDS=90 timeout --kill-after=10 120 bash scripts/e2e/fixtures/author-playback-track-attempt.sh "$run/hls" > "$out/fixture-encoding.log" 2>&1
(cd "$run/hls" && find . -maxdepth 1 -type f -print0 | sort -z | xargs -0 -r sha256sum) > "$out/fixture-SHA256SUMS.txt"
test -s "$out/fixture-SHA256SUMS.txt"
status=0
for width in 1920 390; do
  KINORA_APP_ROOT="$KINORA_VISUAL_ROOT" KINORA_BROWSER_TOOLS="$tools" \
    KINORA_E2E_EXPECTED_SHA="$KINORA_EXPECTED_SHA" KINORA_E2E_EVIDENCE_DIR="$out/$width" \
    KINORA_066_HLS_DIR="$run/hls" KINORA_GUIDE_E2E_WIDTH="$width" KINORA_091_RESUME=1 \
    KINORA_091_EXPECT_STALL=0 KINORA_091_RESUME_BASELINE=0 \
    timeout --kill-after=10 180 "$VISUAL_NODE" "$run/player-sleep.mjs" > "$out/$width/execution.log" 2>&1 || status=1
  # No empty viewport list or omitted scoped receipt counts as a pass.
  "$VISUAL_NODE" --input-type=commonjs - "$out/$width/receipt.json" "$width" "$KINORA_EXPECTED_SHA" <<'JS' || status=1
const fs=require('node:fs'),assert=require('node:assert/strict')
const [file,width,sha]=process.argv.slice(2)
const report=JSON.parse(fs.readFileSync(file,'utf8'))
assert.equal(report.revision,sha)
assert.deepEqual(report.failures,[])
assert.equal(report.runs.length,1)
const run=report.runs[0]
assert.equal(run.width,Number(width))
assert.equal(run.terminal.paused,true)
assert.equal(run.terminal.ended,false)
assert.equal(run.quiet.ratio,12)
assert.equal(run.restored.ratio,1)
assert.deepEqual(run.readability.enlarged,{size:'175%',visible:true})
assert.equal(run.readability.restored,true)
assert.equal(run.readability.removed,true)
assert.equal(run.resumeReceipt.baselineResume,false)
assert.equal(run.resumeReceipt.held.paused,false)
assert.equal(run.resumeReceipt.returned.hold,true)
assert.ok(run.resumeReceipt.held.life.registered>=1 && run.resumeReceipt.held.life.skipped>10)
JS
done
exit "$status"
