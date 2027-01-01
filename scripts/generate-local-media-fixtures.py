#!/usr/bin/env python3
"""Regenerate Kinora's tiny, synthetic local-media regression fixtures.

Requirements: Python 3.11+ and FFmpeg 7.1.5 (libvpx-vp9 and FLAC encoders).
No external media or network access is used. See the adjacent manifest for
the pinned tool version and output digests.
"""
from __future__ import annotations

import hashlib
import json
import os
import pathlib
import struct
import subprocess
import tempfile
import zlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / "src-tauri/tests/fixtures/local-media"


def run(args: list[str]) -> None:
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def png_bytes() -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return (struct.pack(">I", len(data)) + kind + data
                + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff))
    # 2x2 opaque test swatches: blue, green, orange, purple.
    pixels = (b"\0\x2b\x6f\xb5\xff\x2d\xa4\x6f\xff"
              b"\0\xf0\x91\x3a\xff\x8a\x5f\xb4\xff")
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">2I5B", 2, 2, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(pixels, 9)) + chunk(b"IEND", b""))


def picture_block(image: bytes) -> bytes:
    mime = b"image/png"
    desc = b"Kinora synthetic test artwork"
    body = (struct.pack(">I", 3) + struct.pack(">I", len(mime)) + mime
            + struct.pack(">I", len(desc)) + desc
            + struct.pack(">5I", 2, 2, 8, 0, len(image)) + image)
    return bytes([0x86, (len(body) >> 16) & 255, (len(body) >> 8) & 255, len(body) & 255]) + body


def embed_picture(flac: bytes, image: bytes) -> bytes:
    if not flac.startswith(b"fLaC"):
        raise ValueError("encoder did not create FLAC")
    pos, blocks = 4, []
    while True:
        header = flac[pos:pos + 4]
        if len(header) != 4:
            raise ValueError("truncated FLAC metadata")
        last = bool(header[0] & 0x80)
        size = int.from_bytes(header[1:4], "big")
        blocks.append((header, flac[pos + 4:pos + 4 + size]))
        pos += 4 + size
        if last:
            break
    if any((h[0] & 0x7f) == 6 for h, _ in blocks):
        raise ValueError("unexpected pre-existing FLAC picture")
    out = bytearray(b"fLaC")
    for header, body in blocks:
        out.append(header[0] & 0x7f)
        out.extend(header[1:])
        out.extend(body)
    out.extend(picture_block(image))
    out.extend(flac[pos:])
    return bytes(out)


def sha(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "cover.png").write_bytes(png_bytes())
    version = subprocess.check_output(["ffmpeg", "-version"], text=True).splitlines()[0]
    if "7.1.5" not in version:
        raise SystemExit(f"expected FFmpeg 7.1.5, found: {version}")
    with tempfile.TemporaryDirectory(prefix="kinora-synthetic-media-") as temp:
        tempdir = pathlib.Path(temp)
        # Static black frames, no audio stream, stable one-second timeline.
        for name, color in [("owner-a.webm", "0x102030"), ("owner-b.webm", "0x405060")]:
            run(["ffmpeg", "-nostdin", "-y", "-f", "lavfi", "-i",
                 f"color=c={color}:s=16x16:r=2:d=1", "-an", "-map_metadata", "-1",
                 "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8",
                 "-threads", "1", "-row-mt", "0", "-g", "1", "-pix_fmt", "yuv420p",
                 "-fflags", "+bitexact", "-flags:v", "+bitexact",
                 str(OUT / name)])
        # Deterministic xorshift noise is test signal, not music.
        wav = tempdir / "noise.wav"
        state, samples = 0x6d2b79f5, bytearray()
        for _ in range(8000):
            state ^= (state << 13) & 0xffffffff
            state ^= state >> 17
            state ^= (state << 5) & 0xffffffff
            samples.extend(struct.pack("<h", ((state & 0xffff) - 32768) // 4))
        wav.write_bytes(b"RIFF" + struct.pack("<I", 36 + len(samples)) + b"WAVEfmt "
                        + struct.pack("<IHHIIHH", 16, 1, 1, 8000, 16000, 2, 16)
                        + b"data" + struct.pack("<I", len(samples)) + samples)
        raw_flac = tempdir / "no-cover.flac"
        run(["ffmpeg", "-nostdin", "-y", "-i", str(wav), "-map_metadata", "-1",
             "-metadata", "title=Kinora synthetic noise", "-metadata",
             "album=Local media test fixture", "-c:a", "flac", "-compression_level", "5",
             str(raw_flac)])
        (OUT / "synthetic-noise-no-cover.flac").write_bytes(raw_flac.read_bytes())
        flac = embed_picture(raw_flac.read_bytes(), png_bytes())
        (OUT / "synthetic-noise-cover.flac").write_bytes(flac)
        manifest = {
            "purpose": "synthetic regression-only fixtures; not a replacement for pinned retained-source tests",
            "generator": pathlib.Path(__file__).name,
            "ffmpeg_version": version,
            "source_preimage": {
                "path": "src-tauri/src/local_media.rs",
                "sha256": "0051c3ebfc4ff9ed4cf47d950324026ce8d3f1e9db60fc1520a0a2f865c78503",
                "lineage_note": "supplied source owner states this file is byte-identical at PR #158 candidate 741dcf7c9815b56c217f4a86c3f0faa3fa41ed3a",
            },
            "retained_source_tests": {
                "media_a": "e93f7ade117ef098a129a3a42219f7061e72b04cf3ed748ff612d85e3e1f5b35",
                "media_b": "acb8dd45e062b156c062577330793bfba47741f06809a274fdd3b72fc07b6b9b",
                "flac_bytes": 805369,
                "flac": "7c0d4b1d621f55613870144e81d0bd9483325d6c151392596720f72bd2f16312",
                "status": "unresolved; these synthetic fixtures do not satisfy retained-source provenance",
            },
            "video": {"codec": "VP9", "dimensions": "16x16", "duration_seconds": 1,
                      "audio_streams": 0, "synthetic": True},
            "audio": {"codec": "FLAC", "duration_seconds": 1, "signal": "deterministic xorshift noise",
                      "embedded_artwork": "locally generated 2x2 PNG"},
            "files": {p.name: {"bytes": p.stat().st_size, "sha256": sha(p)}
                      for p in sorted(OUT.iterdir()) if p.is_file() and p.name != "manifest.json"},
        }
        (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()
