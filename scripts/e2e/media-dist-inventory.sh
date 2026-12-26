#!/usr/bin/env bash
# Capture the complete ordinary compiled dist inventory, without following links.
# Directory entries use shell-escaped paths; file entries use sha256sum's
# reversible escaped filename format. Recreate and compare the whole manifest.
set -euo pipefail
export LC_ALL=C
test -d dist
test ! -L dist
invalid=$(find -P dist ! \( -type d -o -type f \) -print -quit)
if [[ -n "$invalid" ]]; then
  echo 'Nonordinary compiled dist entry refused' >&2
  exit 1
fi
find -P dist -type d -print0 | sort -z | xargs -0 -r printf 'directory %q\n'
files=$(find -P dist -type f -print -quit)
test -n "$files"
find -P dist -type f -print0 | sort -z | xargs -0 -r sha256sum
