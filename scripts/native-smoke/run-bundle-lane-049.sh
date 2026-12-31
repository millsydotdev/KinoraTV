#!/usr/bin/env bash
# #049 B03: no host fallback. The separately qualified runner must authorize
# passwordless namespace creation, not general root execution of the app.
set -euo pipefail
test "$#" -eq 2
: "${KINORA_049_EXPECTED_SHA:?}" "${KINORA_049_PROD_DEB_SHA:?}" "${KINORA_049_STAGE_DEB_SHA:?}" "${KINORA_049_DIR:?}"
uid=$(id -u); gid=$(id -g)
test "$uid" -ne 0; test "$gid" -ne 0
root=$(git rev-parse --show-toplevel)
cd "$root"
test "$(git rev-parse HEAD)" = "$KINORA_049_EXPECTED_SHA"
test -z "$(git status --porcelain --untracked-files=no)"
prod=$(realpath -- "$1"); stage=$(realpath -- "$2")
test "$prod" != "$stage"
test -f "$prod"; test -f "$stage"
out=$KINORA_049_DIR
test "$out" = "$(realpath -m -- "$out")"
test -d "$(dirname -- "$out")"
test ! -e "$out"; test ! -L "$out"; test ! -e "$out.launcher-status"; test ! -L "$out.launcher-status"
host_net=$(readlink /proc/self/ns/net)
host_pid=$(readlink /proc/self/ns/pid)
node_bin=$(realpath -- "$(command -v node)")
driver_bin=$(realpath -- "$(command -v tauri-driver)")
toolpath="$(dirname -- "$node_bin"):$(dirname -- "$driver_bin"):/usr/sbin:/usr/bin:/sbin:/bin"
bootstrap=$(mktemp -d "$(dirname -- "$out")/.kinora-049-bootstrap.XXXXXX")
chmod 700 "$bootstrap"
mkdir -m 700 "$bootstrap/tmp" "$bootstrap/runtime"
trap 'rm -rf -- "$bootstrap"' EXIT
status=0
# The outer deadline is privileged solely to enforce namespace lifetime.
# The namespace's PID 1 exits/kills its own descendants even if a driver
# detached or a process fails to cleanly return after the inner deadline.
if sudo -n timeout --signal=TERM --kill-after=10s 360s \
  unshare --net --pid --fork --kill-child=SIGKILL --mount-proc -- bash -euc '
    ip link set lo up
    test "$(ip -o link show | wc -l)" -eq 1
    test -z "$(ip route show default)"
    test -z "$(ip -6 route show default)"
    cd "$5"
    exec setpriv --reuid "$1" --regid "$2" --clear-groups --no-new-privs \
      --inh-caps=-all --ambient-caps=-all --bounding-set=-all env -i \
      PATH="$3" HOME="$4" TMPDIR="$4/tmp" XDG_RUNTIME_DIR="$4/runtime" \
      KINORA_049_BOOTSTRAP="$4" KINORA_049_UID="$1" KINORA_049_GID="$2" \
      KINORA_049_EXPECTED_SHA="$6" KINORA_049_PROD_DEB_SHA="$7" KINORA_049_STAGE_DEB_SHA="$8" \
      KINORA_049_DIR="$9" KINORA_049_HOST_NET_NS="${10}" KINORA_049_HOST_PID_NS="${11}" \
      xvfb-run -a dbus-run-session -- "${12}" "$5/scripts/native-smoke/bundle-lane-049.mjs" "${13}" "${14}"
  ' _ "$uid" "$gid" "$toolpath" "$bootstrap" "$root" "$KINORA_049_EXPECTED_SHA" \
    "$KINORA_049_PROD_DEB_SHA" "$KINORA_049_STAGE_DEB_SHA" "$out" "$host_net" "$host_pid" "$node_bin" "$prod" "$stage"
then
  status=0
else
  status=$?
fi
# A zero process exit still needs its complete exact terminal receipt.
if [[ "$status" = 0 ]]; then
  if ! "$node_bin" --input-type=module - "$out/receipt.json" "$KINORA_049_EXPECTED_SHA" <<'JS'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const [file,sha]=process.argv.slice(2)
const r=JSON.parse(fs.readFileSync(file,'utf8'))
assert.equal(r.head,sha);assert.equal(r.failure,null)
assert.equal(r.launches.length,4);assert.deepEqual(r.launches.map(({label})=>label),['production-first','staging-first','production-reopen','staging-reopen'])
assert.equal(r.launches[1].interfaceSounds.ariaChecked,'false');assert.equal(r.launches[3].interfaceSounds.ariaChecked,'false')
assert.deepEqual(r.headless.map(({flag,exit})=>[flag,exit]),[
 ['--server',2],['--headless',2],['KINORA_MODE=server',2]
])
assert.ok(r.isolation.noNewPrivs&&r.finalIsolation.prodSentinelPreserved&&r.finalIsolation.stageSentinelPreserved)
JS
  then status=1
  fi
fi
# Preserve terminal failure even if the Node receipt could not be produced
# before a namespace/preflight failure or hard overall timeout.
(set -o noclobber; printf 'exit=%s\nexpected_sha=%s\nouter_limit_seconds=360\nforced_kill_grace_seconds=10\n' "$status" "$KINORA_049_EXPECTED_SHA" > "$out.launcher-status")
exit "$status"
