#!/usr/bin/env bash
# Source-only supplementary operator; never run a browser outside the isolated namespace.
set -euo pipefail
# Admission is based on the actual current shell process, not env claims.
# The root launcher provides only the expected original numeric identities.
[[ "$EXPECTED_UID" =~ ^[1-9][0-9]*$ && "$EXPECTED_GID" =~ ^[1-9][0-9]*$ ]]
test "$(/usr/bin/id -u)" = "$EXPECTED_UID"
test "$(/usr/bin/id -g)" = "$EXPECTED_GID"
test "$(/usr/bin/id -G)" = "$EXPECTED_GID"
/usr/bin/awk -v uid="$EXPECTED_UID" -v gid="$EXPECTED_GID" '
  $1=="Uid:" { u++; if(NF!=5||$2!=uid||$3!=uid||$4!=uid||$5!=uid) bad=1 }
  $1=="Gid:" { g++; if(NF!=5||$2!=gid||$3!=gid||$4!=gid||$5!=gid) bad=1 }
  $1=="Groups:" { groups++; if(NF!=1) bad=1 }
  $1=="NoNewPrivs:" { nnp++; if(NF!=2||$2!="1") bad=1 }
  $1~/^Cap(Inh|Prm|Eff|Bnd|Amb):$/ {
    caps[$1]++; if(NF!=2||$2!~/^0+$/) bad=1
  }
  END {
    if(bad||u!=1||g!=1||groups!=1||nnp!=1||
       caps["CapInh:"]!=1||caps["CapPrm:"]!=1||caps["CapEff:"]!=1||
       caps["CapBnd:"]!=1||caps["CapAmb:"]!=1) exit 1
  }
' "/proc/$$/status"
# No root-owned/shared-writable checkout or dependency authority. Package
# manager internal symlinks are expected, but the selected top-level roots
# must be exact ordinary directories belonging to the admitted runner.
workspace="$(pwd -P)"
test "$PLAYWRIGHT_BROWSERS_PATH" = "$RUNNER_TEMP/popover-chromium"
for entry in "$workspace" "$workspace/.comparison-reference" "$workspace/.comparison-fonts" \
  "$workspace/node_modules" "$workspace/.comparison-reference/node_modules" \
  "$RUNNER_TEMP" "$RUNNER_TEMP/popover-review" "$RUNNER_TEMP/popover-preflight" "$RUNNER_TEMP/popover-chromium"; do
  test -d "$entry" && test ! -L "$entry"
  test "$(/usr/bin/realpath -e -- "$entry")" = "$entry"
  test "$(/usr/bin/stat -c %u -- "$entry")" = "$EXPECTED_UID"
  mode="$(/usr/bin/stat -c %a -- "$entry")"
  (( (8#$mode & 0022) == 0 ))
done
test "$(/usr/bin/readlink /proc/self/ns/net)" != "$HOST_NET_NS"
test "$(/usr/sbin/ip -o link show | /usr/bin/cut -d: -f2 | /usr/bin/xargs)" = lo
test -z "$(/usr/sbin/ip -4 route show default)"
test -z "$(/usr/sbin/ip -6 route show default)"
{
  printf 'namespace=%s\n' "$(/usr/bin/readlink /proc/self/ns/net)"
  printf 'runnerUid=%s runnerGid=%s\n' "$EXPECTED_UID" "$EXPECTED_GID"
  /usr/bin/grep -E '^(Uid|Gid|Groups|NoNewPrivs|Cap(Inh|Prm|Eff|Bnd|Amb)):' "/proc/$$/status"
  /usr/sbin/ip -brief link show
  /usr/sbin/ip -4 route show
  /usr/sbin/ip -6 route show
} > "$RUNNER_TEMP/popover-preflight/network-namespace.txt"
npm run dev -- --host 127.0.0.1 --port 4201 --strictPort > "$RUNNER_TEMP/kinora-popover.log" 2>&1 &
kinora=$!
(cd .comparison-reference && corepack pnpm@10.8.1 dev --host 127.0.0.1 --port 4202 --strictPort) > "$RUNNER_TEMP/official-popover.log" 2>&1 &
official=$!
trap 'kill "$kinora" "$official" 2>/dev/null || true' EXIT
ready=false
for i in $(seq 1 60); do
  if curl -fsS --max-time 2 http://127.0.0.1:4201/prism-controls-lab.html >/dev/null && curl -fsS --max-time 2 http://127.0.0.1:4202/docs/popover >/dev/null; then ready=true; break; fi
  sleep 1
done
test "$ready" = true
"$RUNNER_TEMP/popover-review/bin/python" scripts/components-preview/popover-comparison.py --output "$RUNNER_TEMP/popover-evidence" --official-sha 38ed8b9b2792e80cc6878230f395318a9c1d4d61 --kinora-sha "$GITHUB_SHA" --group desktop-light --run-id "$GITHUB_RUN_ID" --run-attempt "$GITHUB_RUN_ATTEMPT" --repository-fonts .comparison-fonts
