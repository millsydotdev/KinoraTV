#!/usr/bin/env bash
set -euo pipefail
if [ "$#" -ne 1 ]; then printf '%s\n' 'usage: author-eq-test-audio.sh disposable-C19-fixture-folder' >&2; exit 2; fi
cd -- "$1"
test -s A-master.m3u8 && test -s A-english.m3u8
ffmpeg -nostdin -hide_banner -loglevel error -y -f lavfi \
  -i 'aevalsrc=0.028*(sin(2*PI*60*t)+sin(2*PI*250*t)+sin(2*PI*1000*t)+sin(2*PI*4000*t)+sin(2*PI*12000*t)):s=48000' \
  -t 44 -vn -ar 48000 -ac 2 -c:a aac -b:a 128k \
  -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_type fmp4 \
  -hls_fmp4_init_filename A-english-init.mp4 -hls_segment_filename 'A-english-%02d.m4s' A-english.m3u8
ffprobe -v error -show_entries stream=codec_name,sample_rate,channels -of compact A-english-init.mp4
