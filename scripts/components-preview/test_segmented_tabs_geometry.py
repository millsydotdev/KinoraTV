"""Precise native-target admission without weakening the visual pill bounds."""
import unittest

from segmented_tabs_geometry import contained_kinora_tab_targets


def tab(left, label):
    return {
        "rect": {"left": left, "top": 18, "right": left + 50, "bottom": 62},
        "labels": [{"left": left + 10, "top": 30, "right": left + 40, "bottom": 48, "clipped": False}],
        "visible": True,
        "clipped": False,
        "label": label,
    }


class SegmentedTabsGeometryTests(unittest.TestCase):
    def setUp(self):
        self.group = {"left": 100, "top": 20, "right": 200, "bottom": 60}
        self.items = [tab(100, "Week"), tab(150, "Month")]

    def test_exact_symmetric_two_pixel_slop_admits_visible_44px_targets(self):
        self.assertTrue(contained_kinora_tab_targets(self.group, self.items))

    def test_asymmetric_or_excess_vertical_slop_is_rejected(self):
        for top, bottom in ((19, 63), (17, 61), (18, 62.6)):
            with self.subTest(top=top, bottom=bottom):
                item = tab(100, "Week")
                item["rect"].update(top=top, bottom=bottom)
                self.assertFalse(contained_kinora_tab_targets(self.group, [item]))

    def test_horizontal_overflow_and_short_hit_targets_are_rejected(self):
        item = tab(100, "Week")
        item["rect"]["left"] = 99
        self.assertFalse(contained_kinora_tab_targets(self.group, [item]))
        item = tab(100, "Week")
        item["rect"]["bottom"] = 41.9
        self.assertFalse(contained_kinora_tab_targets(self.group, [item]))
        item = tab(100, "Week")
        item["rect"]["right"] = 143.9
        self.assertFalse(contained_kinora_tab_targets(self.group, [item]))

    def test_non_40px_visual_pill_is_not_admitted_by_the_comparison_exception(self):
        group = {**self.group, "bottom": 60.6}
        self.assertFalse(contained_kinora_tab_targets(group, self.items))

    def test_labels_must_stay_inside_visible_target(self):
        item = tab(100, "Week")
        item["labels"][0]["right"] = item["rect"]["right"] + 1
        self.assertFalse(contained_kinora_tab_targets(self.group, [item]))
        item = tab(100, "Week")
        item["labels"] = []
        self.assertFalse(contained_kinora_tab_targets(self.group, [item]))

    def test_labels_must_stay_inside_the_40px_pill_not_just_the_44px_target(self):
        item = tab(100, "Week")
        item["labels"][0].update(top=18, bottom=20)
        self.assertFalse(contained_kinora_tab_targets(self.group, [item]))

    def test_target_or_label_clipping_is_rejected(self):
        item = tab(100, "Week")
        item["clipped"] = True
        self.assertFalse(contained_kinora_tab_targets(self.group, [item]))
        item = tab(100, "Week")
        item["labels"][0]["clipped"] = True
        self.assertFalse(contained_kinora_tab_targets(self.group, [item]))

    def test_overlap_clipping_and_visibility_are_rejected(self):
        overlapping = [tab(100, "Week"), tab(149, "Month")]
        self.assertFalse(contained_kinora_tab_targets(self.group, overlapping))
        for key, value in (("clipped", True), ("visible", False)):
            with self.subTest(key=key):
                item = tab(100, "Week")
                item[key] = value
                self.assertFalse(contained_kinora_tab_targets(self.group, [item]))


if __name__ == "__main__":
    unittest.main()
