#!/usr/bin/env bash
set -euo pipefail
version=1.18.3
name="bundletool-all-$version.jar"
target="${RUNNER_TEMP:?}/$name"
digest=a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29
# Verify the fixed digest against Google's GitHub release metadata before use.
actual=$(curl --fail --silent --show-error --max-time 60 "https://api.github.com/repos/google/bundletool/releases/tags/$version" | jq -er --arg n "$name" '.assets[]|select(.name==$n)|.digest')
test "$actual" = "sha256:$digest"
curl --fail --silent --show-error --location --max-time 120 "https://github.com/google/bundletool/releases/download/$version/$name" -o "$target"
printf '%s  %s\n' "$digest" "$target" | sha256sum --check
echo "KINORA_BUNDLETOOL=$target" >> "${GITHUB_ENV:?}"
