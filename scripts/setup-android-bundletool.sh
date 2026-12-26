#!/usr/bin/env bash
# Do not trace the short-lived metadata-only credential.
set +x
set -euo pipefail
umask 077
version=1.18.3
name="bundletool-all-$version.jar"
target="${RUNNER_TEMP:?}/$name"
digest=a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29
metadata_url="https://api.github.com/repos/google/bundletool/releases/tags/$version"
asset_url="https://github.com/google/bundletool/releases/download/$version/$name"

# Only the read-only CI jobs supply their token, and only to the fixed
# api.github.com metadata request. Production release verification remains
# explicitly anonymous because its job has write permissions.
test "$#" -le 1 || { echo "Invalid bundletool provisioning mode." >&2; exit 2; }
mode="${1:---anonymous}"
unset metadata_token
metadata_token="${KINORA_BUNDLETOOL_METADATA_TOKEN-}"
unset KINORA_BUNDLETOOL_METADATA_TOKEN
case "$mode" in
  --authenticated-metadata)
    if [[ ! "$metadata_token" =~ ^[A-Za-z0-9._~-]+$ ]]; then
      echo "Bundletool metadata credential missing or malformed." >&2
      exit 2
    fi
    ;;
  --anonymous) unset metadata_token ;;
  *) echo "Invalid bundletool provisioning mode." >&2; exit 2 ;;
esac

work=$(mktemp -d "${RUNNER_TEMP:?}/.kinora-bundletool.XXXXXX")
cleanup() {
  rm -f -- "$work/metadata.json" "$work/download.jar"
  rmdir -- "$work"
}
trap cleanup EXIT

# No curlrc, no redirects for the authenticated request, no retry on a
# permanent 403. Curl retries only its bounded transient HTTP/network cases.
metadata_options=(
  -q --fail --silent --show-error --proto '=https' --connect-timeout 10
  --max-time 30 --retry 2 --retry-connrefused --retry-delay 2 --retry-max-time 60
  --max-filesize 1048576 --header 'Accept: application/vnd.github+json'
  --output "$work/metadata.json" --write-out '%{http_code}'
  --url "$metadata_url"
)
echo "Checking pinned bundletool release metadata ($mode)."
if [[ "$mode" == --authenticated-metadata ]]; then
  # Send the credential through stdin, not the process argument vector.
  if ! status=$(printf 'Authorization: Bearer %s\n' "$metadata_token" | curl "${metadata_options[@]}" --header @-); then
    echo "Bundletool release metadata request failed." >&2
    exit 1
  fi
else
  if ! status=$(curl "${metadata_options[@]}"); then
    echo "Bundletool release metadata request failed." >&2
    exit 1
  fi
fi
unset metadata_token
if [[ "$status" != 200 ]]; then
  echo "Bundletool release metadata did not return HTTP 200." >&2
  exit 1
fi

# One exact named asset, exact release and download URL, exact reviewed SHA.
if ! actual=$(jq -er --arg n "$name" --arg v "$version" --arg u "$asset_url" '
  select(.tag_name == $v) | [.assets[] | select(.name == $n)] |
  select(length == 1) | .[0] | select(.browser_download_url == $u) | .digest
' "$work/metadata.json") || [[ "$actual" != "sha256:$digest" ]]; then
  echo "Bundletool release metadata did not match the pinned asset." >&2
  exit 1
fi

echo "Downloading pinned public bundletool asset (anonymous)."
# The public asset can redirect to GitHub storage. Never attach the token,
# never use the metadata's URL for downloading, and require HTTPS redirects.
if ! status=$(curl -q --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
  --connect-timeout 10 --max-time 120 --retry 2 --retry-connrefused --retry-delay 2 --retry-max-time 120 \
  --output "$work/download.jar" --write-out '%{http_code}' --url "$asset_url"); then
  echo "Bundletool public asset download failed." >&2
  exit 1
fi
if [[ "$status" != 200 ]]; then
  echo "Bundletool public asset did not return HTTP 200." >&2
  exit 1
fi
if ! printf '%s  %s\n' "$digest" "$work/download.jar" | sha256sum --check --status; then
  echo "Bundletool downloaded asset digest mismatch." >&2
  exit 1
fi
mv -fT -- "$work/download.jar" "$target"
echo "KINORA_BUNDLETOOL=$target" >> "${GITHUB_ENV:?}"
