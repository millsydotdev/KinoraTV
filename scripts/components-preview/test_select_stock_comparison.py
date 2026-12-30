import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("select_stock_comparison", Path(__file__).with_name("select-stock-comparison.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class SelectStockComparisonContracts(unittest.TestCase):
    def test_pins_unique_stock_identity_and_capture_states(self):
        self.assertEqual(m.UPSTREAM, "38ed8b9b2792e80cc6878230f395318a9c1d4d61")
        self.assertEqual(m.OPTIONS, ["Standard", "Express", "Same day", "Pickup (closed today)"])
        self.assertEqual(m.STATES, ("closed", "open", "disabled-attempt", "express-selected", "reopened", "escape-closed"))

    def test_positive_popup_bounds_stay_inside_full_viewport(self):
        self.assertTrue(m.rect_inside({"x": 10, "y": 20, "width": 200, "height": 100}, 390, 844))
        self.assertFalse(m.rect_inside({"x": 10, "y": 20, "width": 400, "height": 100}, 390, 844))
        self.assertFalse(m.rect_inside({"x": 10, "y": 20, "width": 0, "height": 100}, 390, 844))

    def test_capture_records_observed_media_and_checks_final_source_route(self):
        source = Path(__file__).with_name("select-stock-comparison.py").read_text()
        self.assertIn('"observedMedia"', source)
        self.assertIn("unexpected official route", source)
        self.assertIn('query.get("family") == ["select"]', source)


if __name__ == "__main__":
    unittest.main()
