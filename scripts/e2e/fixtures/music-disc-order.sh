#!/usr/bin/env bash
# Generate synthetic, wholly owned FLAC/WAV bytes for the Music browser replay.
set -euo pipefail
parent=${1:-${TMPDIR:-/tmp}}
album=$(mktemp -d "$parent/kinora-authored-discs.XXXXXX")
make_flac() {
  local name=$1 title=$2 disc=$3 track=$4 frequency=$5 length=$6
  local file="$album/$name.flac"
  ffmpeg -nostdin -hide_banner -loglevel error -n -f lavfi \
    -i "sine=frequency=$frequency:sample_rate=44100" -t "$length" -c:a flac \
    -metadata 'ARTIST=Authored Indigo Quartet' -metadata 'ALBUM=Cobalt Sessions' \
    -metadata "TITLE=$title" -metadata "DISCNUMBER=$disc" -metadata "TRACKNUMBER=$track" "$file"
  ffmpeg -nostdin -hide_banner -loglevel error -protocol_whitelist file,pipe -i "$file" -map 0:a:0 -f null -
}
make_flac A 'Alpha Opener' '2/2' 1 367 8
make_flac B 'Beta Chapter' '2/2' 2 431 9
make_flac Y 'Yellow Chapter' '1/2' 2 503 7
make_flac Z 'Zulu Opener' '1/2' 1 619 6
ffmpeg -nostdin -hide_banner -loglevel error -n -f lavfi \
  -i 'sine=frequency=271:sample_rate=44100' -t 10 -c:a pcm_s16le "$album/01 - Legacy Bonus.WAV"
ffmpeg -nostdin -hide_banner -loglevel error -protocol_whitelist file,pipe -i "$album/01 - Legacy Bonus.WAV" -map 0:a:0 -f null -
realpath "$album"
