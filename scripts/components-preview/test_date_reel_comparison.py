"""Pure local-contract tests for the Date Reel capture entrypoint."""
import importlib.util
from pathlib import Path
import unittest

SCRIPT = Path(__file__).with_name("date-reel-comparison.py")
SPEC = importlib.util.spec_from_file_location("date_reel_comparison", SCRIPT)
CAPTURE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(CAPTURE)


class DateReelCaptureContractTests(unittest.TestCase):
    def test_only_local_origins_are_accepted(self):
        self.assertEqual(CAPTURE.local_base("http://127.0.0.1:4201/"), "http://127.0.0.1:4201")
        self.assertEqual(CAPTURE.local_base("http://localhost:4202"), "http://localhost:4202")
        for origin in ("https://example.com", "http://192.168.1.2:4201", "http://localhost:4201/path", "file:///tmp/site"):
            with self.assertRaises(ValueError):
                CAPTURE.local_base(origin)

    def test_capture_order_uses_actual_keyboard_wheel_and_shortcut_states(self):
        self.assertEqual(CAPTURE.STATES, ("rest", "keyboard-up", "wheel-down", "shortcut-in-an-hour", "shortcut-tomorrow-at-nine", "shortcut-monday-at-nine"))
        self.assertEqual(CAPTURE.SHORTCUTS, ("In an hour", "Tomorrow, 9:00", "Monday, 9:00"))
        source = SCRIPT.read_text()
        self.assertIn('page.keyboard.press("ArrowUp")', source)
        self.assertIn('page.mouse.wheel(0, 60)', source)
        self.assertIn('"shortcut-in-an-hour": "In an hour"', source)
        self.assertIn('"shortcut-tomorrow-at-nine": "Tomorrow, 9:00"', source)
        self.assertIn('"shortcut-monday-at-nine": "Monday, 9:00"', source)
        self.assertIn('"git", "-C", str(kinora_checkout), "diff", "HEAD", "--binary"', source)

    def test_capture_records_real_bounds_hashes_and_explicit_readiness(self):
        ready = {"ready": True, "explicitFallback": False,
                 "canvas": {"width": 100, "height": 80, "rect": {"width": 100, "height": 80}}}
        self.assertEqual(CAPTURE.surface_state([ready, ready]), "optical-ready")
        self.assertEqual(CAPTURE.surface_state([{"ready": True}]), "mixed-surface-state")
        self.assertEqual(CAPTURE.surface_state([{"explicitFallback": True}, {"explicitFallback": True}]), "explicit-fallback")
        self.assertEqual(CAPTURE.surface_state([{"ready": True}, {"explicitFallback": True}]), "mixed-surface-state")
        self.assertEqual(CAPTURE.surface_state([{"ready": False, "explicitFallback": False}]), "unresolved")
        self.assertEqual(CAPTURE.finite_rect({"x": 1, "y": 2, "width": 300, "height": 416})["height"], 416.0)
        for rect in ({"x": 0, "y": 0, "width": 0, "height": 1}, {"x": 0, "y": 0, "width": float("nan"), "height": 1}):
            with self.assertRaises(ValueError):
                CAPTURE.finite_rect(rect)

    def test_websocket_boundary_allows_loopback_and_closes_external_without_query(self):
        class FakeSocket:
            def __init__(self, url):
                self.url = url
                self.connected = False
                self.closed = None
            def connect_to_server(self):
                self.connected = True
            def close(self, **kwargs):
                self.closed = kwargs

        blocked = []
        local = FakeSocket('ws://127.0.0.1:4201/hmr?token=private')
        CAPTURE._route_web_socket(local, blocked)
        self.assertTrue(local.connected)
        remote = FakeSocket('wss://example.invalid/socket?token=private')
        CAPTURE._route_web_socket(remote, blocked)
        self.assertIsNotNone(remote.closed)
        self.assertEqual(blocked, [{'scheme': 'wss', 'host': 'example.invalid', 'path': '/socket'}])
        self.assertIn('"sha256": sha(p)', source := SCRIPT.read_text())
        self.assertIn('referenceMaterial:e.dataset.referenceMaterial??null', source)
        self.assertIn('candidateMaterial:e.dataset.candidateMaterial??null', source)
        self.assertIn("root.dataset.materialAccessibilityFallback==='active'", source)
        self.assertIn('c?.dataset.opticalDiagnostic??null', source)
        self.assertIn('"visualVerdict": "HOLD"', source)
        self.assertNotIn('page.clock.install', source)
        self.assertNotIn('Date.now =', source)

    def test_hosted_operator_owns_a_disposable_browser_and_pins_candidate_commit(self):
        source = SCRIPT.read_text()
        self.assertIn('browser.add_argument("--launch-browser", action="store_true"', source)
        self.assertIn('verify_checkouts(args.reference_checkout, args.kinora_checkout, args.kinora_sha)', source)
        self.assertIn('"kinoraTree": subprocess.check_output', source)
        self.assertIn('parsed_url.path != path', source)
        self.assertIn('context.route_web_socket("**/*"', source)
        self.assertIn('service_workers="block"', source)
        self.assertIn('non-loopback WebSocket blocked by capture policy', source)
        self.assertIn('did not produce its pinned value from a trusted click', source)
        self.assertIn('did not produce a trusted event on the actual minute field', source)
        self.assertIn('def _wait_for_value(page, reel, expected: str | None, previous: str | None)', source)
        self.assertIn('"renderQualification"] = "HOLD: external render resources were blocked;', source)
        self.assertIn('finally:\n            if context is not None:', source)
        self.assertIn('finally:\n            if context is not None:', source)


if __name__ == "__main__":
    unittest.main()
