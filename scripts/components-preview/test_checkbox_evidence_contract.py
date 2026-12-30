"""Regression tests for matched Checkbox capture content."""
import unittest
import sys
import copy
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from checkbox_evidence_contract import EXPECTED_LABEL, labels_are_matched, require_expected_checkbox_label
from checkbox_capture_witness import append_read_evidence, capture_difference, read_evidence


class CheckboxEvidenceContractTests(unittest.TestCase):
    def test_reference_and_candidate_must_use_same_exact_label(self):
        self.assertTrue(labels_are_matched("Remember this device", "Remember this device"))
        self.assertFalse(labels_are_matched("Remember this device", "Match original language"))

    def test_wrong_label_fails_closed(self):
        with self.assertRaises(AssertionError):
            require_expected_checkbox_label("Match original language", "kinora")
        self.assertEqual(require_expected_checkbox_label(EXPECTED_LABEL, "official"), EXPECTED_LABEL)

    def test_whitespace_is_normalized_without_changing_words(self):
        self.assertTrue(labels_are_matched("Remember   this\ndevice", "Remember this device"))
        self.assertFalse(labels_are_matched("Remember this device!", "Remember this device"))

    def test_diagnostic_separates_an_rgba_only_frame_change_without_accepting_it(self):
        before = {"opaqueSource": {"frameSha256": "a" * 64, "rows": ["0110"], "width": 4}}
        after = {"opaqueSource": {"frameSha256": "b" * 64, "rows": ["0110"], "width": 4}}
        result = capture_difference(before, after)
        self.assertFalse(result["identical"])
        self.assertEqual(result["kind"], "rgba-frame-only")
        self.assertEqual(result["changedFields"], ["opaqueSource.frameSha256"])

    def test_unchanged_receipt_is_the_only_identical_capture_witness(self):
        receipt = {"opaqueSource": {"frameSha256": "a" * 64, "rows": ["0110"]},
                   "ownerState": {"checked": False}}
        self.assertEqual(capture_difference(receipt, receipt),
                         {"identical": True, "kind": "identical", "changedFields": []})

    def test_diagnostic_keeps_mask_geometry_and_owner_changes_distinct(self):
        before = {"opaqueSource": {"frameSha256": "a" * 64, "rows": ["0110"], "width": 4},
                  "ownerState": {"checked": False}, "wrapperRect": {"width": 44}}
        mask = {"opaqueSource": {"frameSha256": "b" * 64, "rows": ["1110"], "width": 4},
                "ownerState": {"checked": False}, "wrapperRect": {"width": 44}}
        owner = {"opaqueSource": {"frameSha256": "b" * 64, "rows": ["0110"], "width": 4},
                 "ownerState": {"checked": True}, "wrapperRect": {"width": 44}}
        self.assertEqual(capture_difference(before, mask)["kind"], "optical-footprint-or-mask")
        self.assertEqual(capture_difference(before, owner)["kind"], "owner-or-layout")
        changed_alpha = {"opaqueSource": {"frameSha256": "a" * 64, "rows": ["0110"], "width": 4},
                         "alpha": {"left": 1}, "ownerState": {"checked": False}, "wrapperRect": {"width": 44}}
        base_alpha = {"opaqueSource": {"frameSha256": "a" * 64, "rows": ["0110"], "width": 4},
                      "alpha": {"left": 0}, "ownerState": {"checked": False}, "wrapperRect": {"width": 44}}
        self.assertEqual(capture_difference(base_alpha, changed_alpha)["kind"], "optical-footprint-or-mask")

    def test_read_timing_is_separate_from_the_qualifying_capture_sample(self):
        receipt = {
            "opaqueSource": {
                "frameSha256": "a" * 64,
                "rect": {"left": 1, "top": 2, "width": 4, "height": 5},
                "width": 4,
                "height": 5,
                "rows": ["0110"],
            },
            "ownerState": {"checked": False, "pressSource": None},
            "wrapperRect": {"width": 44},
        }
        before = copy.deepcopy(receipt)
        after = copy.deepcopy(receipt)
        after["opaqueSource"]["frameSha256"] = "b" * 64
        expected_gate = capture_difference(before, after)
        diagnostic = read_evidence("after-screenshot", 3, 10.0, 10.025, receipt)
        self.assertAlmostEqual(diagnostic["durationMs"], 25.0)
        self.assertEqual(diagnostic["ownerState"], receipt["ownerState"])
        self.assertEqual(diagnostic["frameSha256"], receipt["opaqueSource"]["frameSha256"])
        self.assertEqual(diagnostic["sourceSize"], [4, 5])
        self.assertEqual(capture_difference(before, after), expected_gate)
        self.assertEqual(receipt, before)
        self.assertEqual(capture_difference(receipt, receipt),
                         {"identical": True, "kind": "identical", "changedFields": []})
        self.assertEqual(receipt["opaqueSource"]["rows"], ["0110"])

    def test_read_trace_is_bounded_and_retains_first_and_latest_receipt(self):
        rows = []
        for index in range(5):
            append_read_evidence(rows, {"index": index}, limit=3)
        self.assertEqual(rows, [{"index": 0}, {"index": 1}, {"index": 4}])
        append_read_evidence(rows, {"index": 5}, limit=3)
        self.assertEqual(rows, [{"index": 0}, {"index": 1}, {"index": 5}])


if __name__ == "__main__":
    unittest.main()
