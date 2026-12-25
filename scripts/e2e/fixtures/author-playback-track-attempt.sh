#!/usr/bin/env bash
set -euo pipefail
if [ "$#" -ne 1 ]; then printf '%s\n' 'usage: author-066-hls.sh fresh-fixture-directory' >&2; exit 2; fi
out="$1"
# Longer, locally authored fixture only for the deadline/foreground replay.
duration="${KINORA_066_FIXTURE_SECONDS:-44}"
case "$duration" in 44|90) ;; *) printf "%s\n" "Unsupported fixture length" >&2; exit 2 ;; esac
mkdir -p -- "$out"
cd -- "$out"
video() {
  local phase="$1" source="$2"
  ffmpeg -nostdin -hide_banner -loglevel error -y -f lavfi -i "$source" \
    -t "$duration" -an -pix_fmt yuv420p -c:v libx264 -profile:v baseline -level:v 3.0 \
    -preset ultrafast -threads 1 -g 48 -keyint_min 48 -sc_threshold 0 \
    -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_type fmp4 \
    -hls_fmp4_init_filename "$phase-video-init.mp4" \
    -hls_segment_filename "$phase-video-%02d.m4s" "$phase-video.m3u8"
}
audio() {
  local phase="$1" name="$2" hz="$3"
  ffmpeg -nostdin -hide_banner -loglevel error -y -f lavfi -i "sine=frequency=$hz:sample_rate=48000" \
    -t "$duration" -vn -ar 48000 -ac 2 -c:a aac -b:a 96k \
    -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_type fmp4 \
    -hls_fmp4_init_filename "$phase-$name-init.mp4" \
    -hls_segment_filename "$phase-$name-%02d.m4s" "$phase-$name.m3u8"
}
video A 'testsrc2=size=640x360:rate=24'
video B 'smptebars=size=480x270:rate=24'
audio A english 440
audio A german 660
audio B french 550
cat > A-master.m3u8 <<'A_MANIFEST'
#EXTM3U
#EXT-X-VERSION:7
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="owned-a",NAME="Owned A English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="A-english.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="owned-a",NAME="Owned A German",LANGUAGE="de",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="A-german.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,FRAME-RATE=24,CODECS="avc1.42c01e,mp4a.40.2",AUDIO="owned-a"
A-video.m3u8
A_MANIFEST
cat > B-master.m3u8 <<'B_MANIFEST'
#EXTM3U
#EXT-X-VERSION:7
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="owned-b",NAME="Owned B French",LANGUAGE="fr",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="B-french.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=700000,RESOLUTION=480x270,FRAME-RATE=24,CODECS="avc1.42c01e,mp4a.40.2",AUDIO="owned-b"
B-video.m3u8
B_MANIFEST
for phase in A B; do
  ffprobe -v error -show_entries stream=codec_name,profile,level,width,height -of json "$phase-video-init.mp4"
done
