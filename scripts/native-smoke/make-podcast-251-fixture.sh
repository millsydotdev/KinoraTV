#!/bin/bash
# Original deterministic test tone; no user or externally sourced media is read.
# Runtime bytes are verified and recorded rather than equated to an older
# retained authored recording, since ffmpeg builds can encode differently.
set -euo pipefail
: "${KINORA_SMOKE_DIR:?Disposable native fixture workspace required}"
F="$KINORA_SMOKE_DIR/fx"
E="$KINORA_SMOKE_DIR/evidence"
test -d "$F" && test -d "$E"
MEDIA="$F/podcast-251-ci.m4a"
PROBE="$E/podcast-251-fixture-ffprobe.json"
MANIFEST="$E/podcast-251-fixture.json"
test ! -e "$MEDIA" && test ! -e "$PROBE" && test ! -e "$MANIFEST"
ffmpeg -nostdin -hide_banner -loglevel error -n \
  -f lavfi -i 'sine=frequency=523:sample_rate=48000:duration=30' \
  -map 0:a:0 -vn -sn -dn -ac 1 -ar 48000 -c:a aac -profile:a aac_low -b:a 96k \
  -threads 1 -map_metadata -1 -map_chapters -1 -fflags +bitexact -flags:a +bitexact \
  -movflags +faststart -f mp4 "$MEDIA"
ffprobe -v error -show_streams -show_format -of json "$MEDIA" > "$PROBE"
python3 - "$MEDIA" "$PROBE" "$MANIFEST" "$0" <<'PYTHON'
import hashlib, json, pathlib, struct, subprocess, sys
media, probe_path, manifest, generator = map(pathlib.Path, sys.argv[1:])
raw = media.read_bytes()
probe = json.loads(probe_path.read_text())
assert len(probe["streams"]) == 1, "Fixture must contain exactly one stream"
audio = probe["streams"][0]
assert audio["codec_type"] == "audio" and audio["codec_name"] == "aac"
assert audio["profile"] == "LC" and audio["sample_rate"] == "48000" and audio["channels"] == 1
assert 29.9 <= float(probe["format"]["duration"]) <= 30.1
assert 29.9 <= float(audio["duration"]) <= 30.1
assert 10000 < len(raw) < 1000000, "Unexpected encoded fixture size"
# Verify a real top-level fast-start MP4 layout, not a byte-string coincidence.
offset, boxes = 0, []
while offset < len(raw):
    assert len(raw) - offset >= 8
    size, kind = struct.unpack_from(">I4s", raw, offset)
    header = 8
    if size == 1:
        assert len(raw) - offset >= 16
        size = struct.unpack_from(">Q", raw, offset + 8)[0]
        header = 16
    elif size == 0:
        size = len(raw) - offset
    assert header <= size <= len(raw) - offset
    boxes.append(kind.decode("ascii"))
    offset += size
assert offset == len(raw) and boxes.count("moov") == boxes.count("mdat") == 1
assert boxes.index("moov") < boxes.index("mdat")
receipt = {
    "mode": "generated-ci",
    "source": "synthetic 523 Hz sine; 30 seconds; 48 kHz mono",
    "file": media.name,
    "sha256": hashlib.sha256(raw).hexdigest(),
    "size": len(raw),
    "generatorSha256": hashlib.sha256(generator.read_bytes()).hexdigest(),
    "probeSha256": hashlib.sha256(probe_path.read_bytes()).hexdigest(),
    "ffmpeg": subprocess.check_output(["ffmpeg", "-version"], text=True).splitlines()[0],
    "ffprobe": subprocess.check_output(["ffprobe", "-version"], text=True).splitlines()[0],
    "codec": "aac", "profile": "LC", "sampleRate": 48000, "channels": 1,
    "duration": float(probe["format"]["duration"]), "boxes": boxes,
}
manifest.write_text(json.dumps(receipt, sort_keys=True, indent=2) + "\n")
print("Qualified generated encoded fixture SHA256:", receipt["sha256"])
PYTHON
