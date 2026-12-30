import importlib.util
import unittest
from pathlib import Path

MODULE = Path(__file__).with_name("slide_to_confirm_capture.py")
SPEC = importlib.util.spec_from_file_location("slide_to_confirm_capture", MODULE)
CAPTURE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(CAPTURE)


class CaptureContractTests(unittest.TestCase):
    def test_exact_route_and_upstream_pin(self):
        self.assertEqual(CAPTURE.REFERENCE_COMMIT, "38ed8b9b2792e80cc6878230f395318a9c1d4d61")
        self.assertEqual(CAPTURE.REFERENCE_PATH, "/prism-controls-lab.html?study=component-parity&family=slide-to-confirm")

    def test_only_same_origin_resources_are_admitted(self):
        origin = "http://127.0.0.1:4173"
        self.assertTrue(CAPTURE.same_origin(origin + "/prism-controls-lab.html", origin))
        self.assertFalse(CAPTURE.same_origin("https://example.com/font.woff2", origin))
        self.assertFalse(CAPTURE.same_origin("http://127.0.0.1:4174/asset", origin))

    def test_capture_base_rejects_nonloopback_and_non_http_origins(self):
        self.assertEqual(CAPTURE.validate_local_origin("http://127.0.0.1:4173"), "http://127.0.0.1:4173")
        self.assertEqual(CAPTURE.validate_local_origin("http://[::1]:4173/"), "http://[::1]:4173")
        for url in ("https://localhost:4173", "http://example.com:4173", "http://localhost:4173/path", "http://user@localhost:4173"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                CAPTURE.validate_local_origin(url)

    def test_optical_ready_requires_both_live_signals(self):
        self.assertEqual(CAPTURE.optical_readiness(True, True), (True, "live-ready"))
        self.assertEqual(CAPTURE.optical_readiness(False, False), (False, "flat-fallback"))
        self.assertEqual(CAPTURE.optical_readiness(True, False)[1], "inconsistent-readiness-signals")
        self.assertEqual(CAPTURE.optical_readiness(False, True)[1], "inconsistent-readiness-signals")

    def test_trusted_input_requires_the_full_range_key_set(self):
        base = lambda key: {"key": key, "trusted": True, "targetIsRange": True}
        self.assertTrue(CAPTURE.trusted_input_complete([base("ArrowRight"), base("Home"), base("End")]))
        self.assertFalse(CAPTURE.trusted_input_complete([base("ArrowRight"), base("Home")]))
        self.assertFalse(CAPTURE.trusted_input_complete([base("ArrowRight"), {**base("Home"), "trusted": False}, base("End")]))

    def test_screenshot_hash_is_sha256_of_actual_bytes(self):
        self.assertEqual(CAPTURE.sha256_bytes(b"paint bytes"), "ecdb7e5b4e56bc0f09e0a5dfecca2220056e5f3a4e7f6cc834cb9cfbe4fc3d9c")


if __name__ == "__main__":
    unittest.main()
