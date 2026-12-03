#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != Linux || "$(uname -m)" != x86_64 ]]; then
  echo 'Offline speech assets are built on Linux x86_64.' >&2
  exit 1
fi

project="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
helper="$project/src-tauri/speech-helper"
out="$project/src-tauri/target/kinora-speech"
source_commit=96ec4d9823e9d0211944172da35f9f29134af990
source_sha=4d46e659151f31535b3947e322a58b0c604d3cbe93dfb284294e989a19d25ad7
model_commit=fb5ed9369c26eaf08392504d8446da431e0fffb9
model_sha=c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b
model=ggml-tiny.en-q5_1.bin
source_archive="$out/whisper-$source_commit.tar.gz"
source_dir="$out/whisper-$source_commit"
model_dir="$out/resources/speech"

mkdir -p -- "$model_dir"

download_verified() (
  local url="$1" digest="$2" file="$3" limit="$4" temp
  if [[ -f "$file" ]] && sha256sum --check --status <<< "$digest  $file"; then
    exit 0
  fi
  temp="$(mktemp -- "$file.part.XXXXXXXX")"
  trap 'rm -f -- "$temp"' EXIT
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --max-time 300 --max-filesize "$limit" --output "$temp" -- "$url"
  sha256sum --check --status <<< "$digest  $temp" || {
    echo "Checksum mismatch for ${file##*/}." >&2
    exit 1
  }
  mv -f -- "$temp" "$file"
)

download_verified "https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/$source_commit" \
  "$source_sha" "$source_archive" 50000000
download_verified "https://huggingface.co/ggerganov/whisper.cpp/resolve/$model_commit/$model" \
  "$model_sha" "$model_dir/$model" 40000000

if [[ ! -f "$source_dir/.unpacked" ]]; then
  mkdir -p -- "$source_dir"
  tar --extract --gzip --file "$source_archive" --directory "$source_dir" \
    --strip-components=1 --no-same-owner --no-same-permissions
  touch -- "$source_dir/.unpacked"
fi

cmake -S "$helper" -B "$out/build" -D CMAKE_BUILD_TYPE=Release \
  "-DWHISPER_SOURCE_DIR=$source_dir"
cmake --build "$out/build" --target kinora-speech --parallel 2
install -m 0755 -- "$out/build/kinora-speech" "$model_dir/kinora-speech"
install -m 0644 -- "$helper/THIRD-PARTY-LICENSES.txt" "$model_dir/THIRD-PARTY-LICENSES.txt"
