"""Focused local-source tests; authored fixtures are not capture receipts."""
from __future__ import annotations

import importlib.util
from pathlib import Path
import socket
import tempfile
import unittest
from unittest.mock import patch

MODULE_PATH = Path(__file__).with_name("run_dvr075.py")
SPEC = importlib.util.spec_from_file_location("run_dvr075", MODULE_PATH)
RUNNER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNNER)


class CaptureOperatorTests(unittest.TestCase):
    def test_fixture_commands_are_local_synthetic_and_distinct(self):
        ffmpeg = Path("/usr/bin/ffmpeg")
        a = RUNNER.fixture_command(ffmpeg, "a", Path("/tmp/a"))
        b = RUNNER.fixture_command(ffmpeg, "b", Path("/tmp/b"))
        self.assertIn("testsrc2=size=160x96:rate=12:duration=8", a)
        self.assertIn("smptebars=size=160x96:rate=12:duration=8", b)
        self.assertNotIn("https://", " ".join(a + b))
        self.assertIn("-hls_time", a)
        self.assertIn("2", a)
        self.assertIn("-hls_playlist_type", a)
        self.assertIn("vod", a)
        self.assertEqual(a[a.index("-hls_segment_filename") + 2], "/tmp/a/playlist.m3u8")

    def test_network_admission_fails_closed_for_non_loopback(self):
        with patch.object(RUNNER.os, "geteuid", return_value=1000), \
             patch.object(RUNNER.socket, "if_nameindex", return_value=[(1, "lo"), (2, "eth0")]):
            with self.assertRaisesRegex(ValueError, "loopback-only"):
                RUNNER.admission()

    def test_network_admission_fails_closed_for_root(self):
        with patch.object(RUNNER.os, "geteuid", return_value=0):
            with self.assertRaisesRegex(ValueError, "non-root"):
                RUNNER.admission()

    @unittest.skipUnless(Path("/usr/bin/ffmpeg").is_file(), "pinned local FFmpeg is unavailable")
    def test_real_authored_fixture_shape_is_four_two_second_segments_and_96_frames(self):
        ffmpeg = Path("/usr/bin/ffmpeg")
        ffmpeg_seal = RUNNER.GATE.sealed_digest(ffmpeg, RUNNER.GATE.MAX_FILE)
        with tempfile.TemporaryDirectory(prefix="kinora-dvr075-fixture-test-") as temporary:
            root = Path(temporary)
            out = root / "out"
            out.mkdir(mode=0o700)
            result = RUNNER.build_fixtures(root / "inputs", ffmpeg, ffmpeg_seal, out)
            self.assertEqual(set(result["families"]), {"a", "b"})
            self.assertEqual(result["families"]["a"]["decodedFrameCount"], 96)
            self.assertEqual(result["families"]["b"]["decodedFrameCount"], 96)
            self.assertEqual(len(list((root / "inputs" / "a").glob("segment_*.ts"))), 4)
            self.assertEqual(len(list((root / "inputs" / "b").glob("segment_*.ts"))), 4)
            self.assertTrue((out / "fixture-build.log").is_file())


if __name__ == "__main__":
    unittest.main(verbosity=2)
