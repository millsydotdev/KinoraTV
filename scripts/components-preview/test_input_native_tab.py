"""Focused tests for genuine native Tab traversal in the Input evidence operator."""
import unittest

from input_native_tab import advance_native_tab_to_target


class NativeTabTests(unittest.TestCase):
    def test_reaches_exact_target_after_real_intermediate_stops(self):
        stops = ["optics checkbox", "RTL checkbox", "email"]
        index = {"value": -1}
        trace = []

        def press_tab():
            index["value"] += 1

        count = advance_native_tab_to_target(
            press_tab=press_tab,
            target_active=lambda: stops[index["value"]] == "email",
            wrapped=lambda: stops[index["value"]] == "material tier",
            on_step=trace.append,
            limit=len(stops),
        )
        self.assertEqual(count, 3)
        self.assertEqual(trace, [1, 2, 3])

    def test_stops_if_native_tab_wraps_before_target(self):
        stops = ["checkbox", "material tier"]
        index = {"value": -1}
        with self.assertRaisesRegex(AssertionError, "wrapped before exact Email"):
            advance_native_tab_to_target(
                press_tab=lambda: index.update(value=index["value"] + 1),
                target_active=lambda: False,
                wrapped=lambda: stops[index["value"]] == "material tier",
                on_step=lambda _step: None,
                limit=len(stops),
            )

    def test_fails_closed_when_exact_target_is_not_reached(self):
        index = {"value": 0}
        with self.assertRaisesRegex(AssertionError, "exhausting visible tab stops"):
            advance_native_tab_to_target(
                press_tab=lambda: index.update(value=index["value"] + 1),
                target_active=lambda: False,
                wrapped=lambda: False,
                on_step=lambda _step: None,
                limit=2,
            )


if __name__ == "__main__":
    unittest.main()
