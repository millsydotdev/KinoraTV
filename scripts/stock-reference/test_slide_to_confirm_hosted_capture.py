import importlib.util
import unittest
from pathlib import Path

MODULE = Path(__file__).with_name("slide_to_confirm_hosted_reference_capture.py")
SPEC = importlib.util.spec_from_file_location("slide_to_confirm_hosted_reference_capture", MODULE)
CAPTURE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(CAPTURE)


class HostedReferenceCaptureTests(unittest.TestCase):
    def test_exact_hosted_docs_route_only(self):
        self.assertTrue(CAPTURE.exact_upstream_route(CAPTURE.UPSTREAM_URL))
        for url in (
            "https://example.com/docs/slide-to-confirm",
            "https://liquidglass.onemorethink.dev/light-lab",
            "http://liquidglass.onemorethink.dev/docs/slide-to-confirm",
            "https://liquidglass.onemorethink.dev/docs/slide-to-confirm?theme=dark",
        ):
            with self.subTest(url=url):
                self.assertFalse(CAPTURE.exact_upstream_route(url))

    def test_external_requests_are_not_same_origin(self):
        self.assertTrue(CAPTURE.same_origin(CAPTURE.UPSTREAM_URL + "#section"))
        self.assertFalse(CAPTURE.same_origin("https://fonts.googleapis.com/css2?family=Geist"))
        self.assertFalse(CAPTURE.same_origin("https://liquidglass.onemorethink.dev.evil.test/"))

    def test_exact_demo_hash_normalizes_only_line_endings_and_final_newline(self):
        self.assertEqual(CAPTURE.canonical_code("source\r\n"), b"source\n")
        self.assertEqual(CAPTURE.UPSTREAM_DEMO_BLOB, "9777db9624d234347f968e15dafd26ceca083080")
        self.assertEqual(CAPTURE.UPSTREAM_DEMO_SHA256, "86847838b67b0d3af770e28737284a61cce90dd5d5cb207a7b3ec270d9dc09ff")

    def test_paint_readiness_needs_canvas_draw_marker_and_pixels(self):
        self.assertEqual(CAPTURE.optical_readiness(True, 120, 120, True, 17), (True, "canvas-painted"))
        self.assertEqual(CAPTURE.optical_readiness(False, 0, 0, False, 0)[1], "flat-fallback-or-no-canvas")
        self.assertEqual(CAPTURE.optical_readiness(True, 120, 120, False, 17)[1], "canvas-not-proven-painted")

    def test_trusted_input_requires_all_named_slider_keys(self):
        event = lambda key: {"key": key, "trusted": True, "rangeTarget": True}
        self.assertTrue(CAPTURE.trusted_range_keys([event("ArrowRight"), event("Home"), event("End")]))
        self.assertFalse(CAPTURE.trusted_range_keys([event("ArrowRight"), event("Home")]))
        self.assertFalse(CAPTURE.trusted_range_keys([event("ArrowRight"), {**event("Home"), "trusted": False}, event("End")]))

    def test_screenshot_hash_uses_bytes(self):
        self.assertEqual(CAPTURE.sha256_bytes(b"paint bytes"), "ecdb7e5b4e56bc0f09e0a5dfecca2220056e5f3a4e7f6cc834cb9cfbe4fc3d9c")


if __name__ == "__main__":
    unittest.main()
