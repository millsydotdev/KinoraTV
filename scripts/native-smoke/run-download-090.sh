#!/bin/bash
# New independent three-process #090 path; call only with an expressly
# qualified disposable native fixture runner and the existing server/tools.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd)
cd "$REPO"
: "${KINORA_SMOKE_DIR:?Disposable smoke workspace required}"
: "${GITHUB_SHA:?Exact candidate SHA required}"
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
mode=${1:?Explicit isolated host mode required}
test "$mode" = host
test "${KINORA_090_ISOLATED:-}" = 1
test "$(id -u)" -ne 0
test "$(ip -o link show | wc -l)" -eq 1
test -z "$(ip route show default)"
test -z "$(ip -6 route show default)"
awk '/^NoNewPrivs:/ {n=$2} /^CapEff:/ {e=$2} /^CapBnd:/ {b=$2} END {exit !(n==1&&e~/^0+$/&&b~/^0+$/)}' /proc/self/status
D=$(realpath "$KINORA_SMOKE_DIR")
E="$D/evidence"
test -d "$E"
test ! -e "$D/env-download-090"
test ! -e "$E/download-090-stages.json"
# Bind this operator and the precise server recipe independently of its
# generated media; the parent gate already records the exact native binary.
sha256sum scripts/native-smoke/download-090.mjs scripts/native-smoke/download-capacity-receipt.mjs scripts/native-smoke/download-capacity-receipt.test.mjs src/lib/downloader.ts scripts/native-smoke/server.py scripts/native-smoke/run-download-090.sh scripts/native-smoke/run-download-090-isolated.sh scripts/native-smoke/vite-owned-session.sh > "$E/download-090-operator-SHA256SUMS.txt"
node --test scripts/native-smoke/download-capacity-receipt.test.mjs > "$E/download-090-capacity-policy.log" 2>&1
test -x src-tauri/target/debug/kinora
test -s "$E/identity.txt"
export KINORA_090_NATIVE_BINARY="$(realpath src-tauri/target/debug/kinora)"
export KINORA_090_NATIVE_BINARY_SHA256="$(sha256sum "$KINORA_090_NATIVE_BINARY" | cut -d ' ' -f1)"
export KINORA_090_FIXTURE_LOG="$D/download-090-fixture.log"
test -f "$KINORA_090_FIXTURE_LOG"
grep -Fx "Commit: $GITHUB_SHA" "$E/identity.txt"
grep -Fx "$KINORA_090_NATIVE_BINARY_SHA256  src-tauri/target/debug/kinora" "$E/identity.txt"
phases=(download-090-start download-090-resume download-090-offline)
chain_status=0
for phase in "${phases[@]}"; do
  if [ "$chain_status" -ne 0 ]; then
    printf '%s NOT RUN (prior dependent Downloads phase failed)\n' "$phase" | tee -a "$E/download-090-status.txt"
    continue
  fi
  # A previous driver must not still own a Kinora process. Allow its ordinary
  # shutdown briefly; never kill or use a pre-existing/local user's instance.
  # Native driver/webview process names are the same ones reported by run.sh.
  native_idle=false
  for attempt in 1 2 3 4 5; do
    names=$(ps -eo comm=)
    if ! grep -Fx -e kinora -e tauri-driver -e WebKitWebDrive >/dev/null <<< "$names"; then
      native_idle=true
      break
    fi
    sleep 1
  done
  if [ "$native_idle" != true ]; then
    printf '%s NOT RUN (prior or unrelated native process still active)\n' "$phase" | tee -a "$E/download-090-status.txt"
    chain_status=1
    continue
  fi
  rm -f -- "$D/tauri-driver.log"
  status=0
  # The existing runner has separate service startup and smoke bounds.
  # An outer process deadline also bounds a failed launcher/cleanup.
  KINORA_SMOKE_READY_TIMEOUT_S=30 KINORA_SMOKE_TIMEOUT_S=180 timeout --kill-after=10s 270s bash scripts/native-smoke/run.sh download-090 dev "$phase" "$mode" Europe/London | tee "$E/$phase.log" || status=$?
  if [ -f "$D/tauri-driver.log" ]; then
    cp "$D/tauri-driver.log" "$E/driver-$phase.log"
  else
    status=1
  fi
  awk '/^[0-9]+\/[0-9]+ checks passed$/ { split($1,n,"/"); if (n[1]==n[2] && n[1]>0) ok=1 } END {exit !ok}' "$E/$phase.log" || status=1
  # The just-completed operator records the actual process before any UI
  # action. Verify its exit (not a global kill) before launching another.
  if [ "$status" -eq 0 ]; then
    identity="$E/$phase-native-identity.json"
    if test -s "$identity"; then
      pid=$(node -e 'const p=require(process.argv[1]);if(!Number.isInteger(p.pid)||p.pid<=1)process.exit(1);process.stdout.write(String(p.pid))' "$identity") || status=1
      if [ "$status" -eq 0 ]; then
        exited=false
        for attempt in 1 2 3 4 5; do
          if [ ! -e "/proc/$pid" ]; then exited=true; break; fi
          sleep 1
        done
        if [ "$exited" = true ]; then
          printf '%s pid=%s exited=verified\n' "$phase" "$pid" | tee -a "$E/download-090-process-exits.txt"
        else
          printf '%s pid=%s still present; no next launch or broad kill\n' "$phase" "$pid" | tee -a "$E/download-090-process-exits.txt"
          status=1
        fi
      fi
    else
      status=1
    fi
  fi
  printf '%s exit=%s\n' "$phase" "$status" | tee -a "$E/download-090-status.txt"
  if [ "$status" -ne 0 ]; then chain_status=1; fi
done
# Only retain scoped authored endpoint logs, not unrelated fixture requests,
# user paths, raw media files or a whole app data directory.
if [ -f "$KINORA_090_FIXTURE_LOG" ]; then
  grep -E '^090-WAV /download-090-(resume|cancel|retained|retry)\.wav |^[0-9.]+ GET /download-090-(resume|cancel|retained|retry)\.wav ' "$KINORA_090_FIXTURE_LOG" > "$E/download-090-media-requests.txt" || true
fi
test "$chain_status" -eq 0
test -s "$E/download-090-media-requests.txt"
node -e 'const p=require(process.argv[1]);if(p.stages.map(s=>s.phase).join(",")!=="download-090-start,download-090-resume,download-090-offline"||new Set(p.stages.map(s=>s.identity.pid)).size!==3||p.stages.some(s=>s.identity.commitHash!==process.env.GITHUB_SHA.slice(0,8)||s.identity.binarySha256!==process.env.KINORA_090_NATIVE_BINARY_SHA256))process.exit(1)' "$E/download-090-stages.json"
test "$(wc -l < "$E/download-090-process-exits.txt")" -eq 3
printf 'PASS: actual three-process #090 authored native lifecycle on %s (%s; no physical/device certification)\n' "$GITHUB_SHA" "$mode" | tee "$E/download-090-receipt.txt"
