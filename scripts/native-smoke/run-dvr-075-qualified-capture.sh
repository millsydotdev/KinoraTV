#!/usr/bin/env bash
set -euo pipefail

# This entrypoint must run inside the workflow's newly created network namespace
# as an unprivileged uid. It deliberately does not create the namespace itself;
# the workflow owns and records that privileged boundary.
if [[ $# -ne 5 ]]; then
  echo "usage: $0 ROOT EXPECTED_COMMIT EXPECTED_TREE FFMPEG FFMPEG_SHA256" >&2
  exit 64
fi
root=$1
expected_commit=$2
expected_tree=$3
ffmpeg=$4
ffmpeg_sha256=$5

[[ $(id -u) -ne 0 ]] || { echo "capture job must drop to runner uid" >&2; exit 1; }
[[ "$expected_commit" =~ ^[a-f0-9]{40}$ && "$expected_tree" =~ ^[a-f0-9]{40}$ ]] || {
  echo "exact lowercase commit and tree required" >&2; exit 1;
}
[[ "$ffmpeg_sha256" =~ ^[a-f0-9]{64}$ ]] || { echo "pinned FFmpeg SHA-256 required" >&2; exit 1; }

links=$(ip -o link show | awk -F': ' '{print $2}')
[[ "$links" == lo ]] || { echo "network namespace is not loopback-only" >&2; exit 1; }
[[ -z "$(ip route show)" && -z "$(ip -6 route show)" ]] || {
  echo "network namespace contains a route" >&2; exit 1;
}
python3 -I - <<'PY'
import socket
if socket.if_nameindex() != [(1, "lo")]:
    raise SystemExit("network namespace interface admission failed")
PY

source="$root/native-source"
out="$root/out"
cargo_cache="$root/cargo-home"
test -d "$source" && test ! -L "$source"
test -d "$out" && test ! -L "$out"
test -d "$cargo_cache" && test ! -L "$cargo_cache"
test -z "$(find "$cargo_cache" -maxdepth 1 -type f \( -name config -o -name config.toml \) -print -quit)" || {
  echo "unreviewed Cargo cache configuration refused" >&2; exit 1;
}
[[ "$(git -C "$source" rev-parse HEAD)" == "$expected_commit" ]]
[[ "$(git -C "$source" rev-parse 'HEAD^{tree}')" == "$expected_tree" ]]
[[ "$(git -C "$source" status --porcelain --untracked-files=all)" == "" ]]
[[ -x "$ffmpeg" && "$(sha256sum "$ffmpeg" | awk '{print $1}')" == "$ffmpeg_sha256" ]]

{
  printf 'commit=%s\ntree=%s\nuid=%s\n' "$expected_commit" "$expected_tree" "$(id -u)"
  printf 'interfaces:\n'; ip -o link show
  printf 'ipv4_routes:\n'; ip route show
  printf 'ipv6_routes:\n'; ip -6 route show
  printf 'ffmpeg_sha256=%s\n' "$ffmpeg_sha256"
} > "$root/network-and-tool-admission.txt"
chmod 0644 "$root/network-and-tool-admission.txt"

cd "$source"
python3 -IB scripts/native-smoke/build-dvr-075-qualified-test.py \
  --source "$source" --out "$out" --expected-commit "$expected_commit" \
  --cargo-cache "$cargo_cache" --timeout-s 1800
build_receipt_sha256=$(sha256sum "$out/rust-test-build-receipt.json" | awk '{print $1}')
python3 -IB dvr/run_dvr075.py \
  --root "$root" --expected-commit "$expected_commit" --expected-tree "$expected_tree" \
  --build-receipt-sha256 "$build_receipt_sha256" \
  --ffmpeg "$ffmpeg" --ffmpeg-sha256 "$ffmpeg_sha256" --test-timeout-s 300
