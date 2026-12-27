"""Regression tests for matched Checkbox capture content."""
import unittest
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from checkbox_evidence_contract import EXPECTED_LABEL, labels_are_matched, require_expected_checkbox_label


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


if __name__ == "__main__":
    unittest.main()
