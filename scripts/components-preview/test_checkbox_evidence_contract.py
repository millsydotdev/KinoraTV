"""Regression tests for matched Checkbox capture content."""
import unittest
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from checkbox_evidence_contract import EXPECTED_LABEL, labels_are_matched, require_expected_checkbox_label
from checkbox_capture_witness import capture_difference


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


if __name__ == "__main__":
    unittest.main()
