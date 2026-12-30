"""Source contract for the separate same-specimen Card evidence route."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("card_stock_pair", Path(__file__).with_name("card-stock-pair.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class CardStockPairSourceContract(unittest.TestCase):
    def sample(self, side, role, labels, rect, ready=True):
        return {"role": role, "text": labels, "rect": rect, "size": [rect["right"]-rect["left"], rect["bottom"]-rect["top"]],
                "ready": ready, "interactive": False}

    def record(self, side, weekday="Monday", day="5", ready=True):
        weather = self.sample(side, "weather", module.WEATHER,
            {"left": 500, "top": 300, "right": 676, "bottom": 476}, ready)
        events = self.sample(side, "events", [weekday, day, *sum(module.EVENTS, [])],
            {"left": 696, "top": 300, "right": 952, "bottom": 476}, ready)
        return {"specimen": module.SOURCES[side]["specimen"], "viewport": [1440, 900], "cards": [weather, events]}

    def test_pair_routes_use_real_weather_calendar_source_on_both_sides(self):
        self.assertEqual(module.REFERENCE, "38ed8b9b2792e80cc6878230f395318a9c1d4d61")
        self.assertEqual(module.route_origin("reference"), "http://127.0.0.1:4202/light-lab")
        self.assertEqual(module.route_origin("kinora"), "http://127.0.0.1:4201" + module.KINORA_ROUTE)
        self.assertIn("specimen=glass-card-basic", module.route_origin("kinora"))
        self.assertEqual(module.ROLES, ("weather", "events"))
        self.assertNotIn("technical-metadata", module.KINORA_ROUTE)

    def test_exact_stock_content_geometry_and_optical_readiness_are_required(self):
        module.validate_records({"reference": self.record("reference"), "kinora": self.record("kinora")}, (1440, 900), ("Monday", "5"))
        wrong = self.record("kinora")
        wrong["cards"][0]["text"] = ["Technical badges"]
        with self.assertRaises(AssertionError):
            module.validate_records({"reference": self.record("reference"), "kinora": wrong}, (1440, 900), ("Monday", "5"))
        blocked = self.record("kinora", ready=False)
        with self.assertRaises(AssertionError):
            module.validate_records({"reference": self.record("reference"), "kinora": blocked}, (1440, 900), ("Monday", "5"))

    def test_exact_date_copy_and_gap_are_compared_without_relaxing_geometry(self):
        with self.assertRaises(AssertionError):
            module.validate_records({"reference": self.record("reference", "Monday", "5"),
                                     "kinora": self.record("kinora", "Tuesday", "6")}, (1440, 900), ("Monday", "5"))
        shifted = self.record("kinora")
        shifted["cards"][1]["rect"]["left"] += 2
        with self.assertRaises(AssertionError):
            module.validate_records({"reference": self.record("reference"), "kinora": shifted}, (1440, 900), ("Monday", "5"))


if __name__ == "__main__":
    unittest.main()
