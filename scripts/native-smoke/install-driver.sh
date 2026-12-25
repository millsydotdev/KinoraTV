#!/bin/bash
# Install the pinned smoke driver away from the shared Rust Actions cache.
set -euo pipefail
: "${RUNNER_TEMP:?RUNNER_TEMP must identify the disposable CI workspace}"
: "${GITHUB_PATH:?GITHUB_PATH must identify the Actions path file}"
: "${GITHUB_ENV:?GITHUB_ENV must identify the Actions environment file}"
driver_root=$(mktemp -d "$RUNNER_TEMP/kinora-tauri-driver.XXXXXXXX")
cargo install --root "$driver_root" --locked --version 2.2.0 tauri-driver
installed=$(cargo install --root "$driver_root" --list)
printf '%s\n' "$installed" | grep -Fxq 'tauri-driver v2.2.0:'
test -f "$driver_root/bin/tauri-driver"
test -x "$driver_root/bin/tauri-driver"
printf '%s\n' "$driver_root/bin" >> "$GITHUB_PATH"
printf 'KINORA_NATIVE_DRIVER_BIN=%s\n' "$driver_root/bin/tauri-driver" >> "$GITHUB_ENV"
