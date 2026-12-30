from pathlib import Path
import importlib.util
import unittest

CAPTURE_PATH = Path(__file__).with_name("slide-to-confirm-comparison.py")
SPEC = importlib.util.spec_from_file_location("slide_to_confirm_comparison", CAPTURE_PATH)
capture = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(capture)


ROOT = Path(__file__).resolve().parents[2]


class SlideToConfirmComparisonContract(unittest.TestCase):
    def test_pins_exact_official_demo_and_candidate_route(self):
        self.assertEqual(capture.UPSTREAM, "38ed8b9b2792e80cc6878230f395318a9c1d4d61")
        self.assertEqual(capture.DEMO_BLOB, "9777db9624d234347f968e15dafd26ceca083080")
        self.assertEqual(capture.KINORA_ROUTE.split("?")[0], "/prism-controls-lab.html")
        self.assertIn("specimen=glass-slide-to-confirm-compact", capture.KINORA_ROUTE)

    def test_candidate_is_actual_first_party_control_and_is_separate_from_stock(self):
        routes = (ROOT / "src/components/prism-controls/LabParityFixtureRoutes.tsx").read_text()
        fixture = (ROOT / "src/components/prism-controls/LabParityBenchmark.tsx").read_text()
        product = (ROOT / capture.COMPONENT).read_text()
        self.assertIn("params.get('specimen') === 'glass-slide-to-confirm-compact'", routes)
        self.assertIn("<PrismSlideToConfirm", fixture)
        self.assertIn("first-party-interactive-candidate", fixture)
        self.assertIn("onPointerDown", product)
        self.assertIn("onKeyDown", product)
        self.assertNotIn("data-parity-stock-reference", fixture)

    def test_capture_keeps_behavioral_differences_and_refuses_parity_promotion(self):
        source = Path(capture.__file__).read_text()
        self.assertIn("native range", source)
        self.assertIn("48px track", source)
        self.assertIn("parityQualified\": False", source)
        self.assertIn("e.isTrusted", source)
        self.assertIn("Input.dispatchTouchEvent", source)
        self.assertIn("data-parity-specimen", source)
        self.assertIn("expected_keys", source)
        self.assertIn("environment[\"colorScheme\"] != expected_scheme", source)
        self.assertIn("webgl-context-unavailable", source)
        self.assertIn("forced-colors", source)
        self.assertIn("reduced-motion", source)
        self.assertIn('service_workers="block"', source)

    def test_only_loopback_capture_origins_are_admitted(self):
        self.assertEqual(capture.local_origin("http://127.0.0.1:4201/"), "http://127.0.0.1:4201")
        for unsafe in ("https://example.com", "http://127.0.0.1:4201/path", "http://example.com"):
            with self.subTest(unsafe=unsafe), self.assertRaises(ValueError):
                capture.local_origin(unsafe)


if __name__ == "__main__":
    unittest.main()
