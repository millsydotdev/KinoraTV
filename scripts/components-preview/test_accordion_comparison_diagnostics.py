"""Regression checks for failure-only Accordion evidence diagnostics."""
from pathlib import Path
import unittest

SCRIPT = (Path(__file__).with_name("accordion-comparison.py")).read_text()


class AccordionDiagnosticTests(unittest.TestCase):
    def test_renderer_timeout_keeps_original_gate_and_captures_actual_ready_state(self):
        self.assertIn("timeout=12000", SCRIPT)
        self.assertIn("cards=>cards.every(c=>c.hasAttribute('data-glass-ready'))", SCRIPT)
        self.assertIn("def readiness_diagnostic(page,nodes):", SCRIPT)
        self.assertIn("ready:e.hasAttribute('data-glass-ready')", SCRIPT)
        self.assertIn("fallbackVisible:", SCRIPT)
        self.assertIn("rendererReadinessDiagnostic", SCRIPT)

    def test_identity_failure_records_duplicates_without_relaxing_panel_count(self):
        self.assertIn("def panel_identity_diagnostic(root,args):", SCRIPT)
        self.assertIn("totalMatches:matches.length", SCRIPT)
        self.assertIn("matches:matches.slice(0,8)", SCRIPT)
        self.assertIn("panels.length>1", SCRIPT)
        self.assertIn("actual current panel identity ambiguous", SCRIPT)

    def test_failed_geometry_is_diagnostic_only_and_keeps_strict_validate(self):
        self.assertIn("def geometry_diagnostic(sample):", SCRIPT)
        self.assertIn("row[\"validationDiagnostic\"]", SCRIPT)
        self.assertIn("bounds=validate(before,side,viewport,expected,forced,scheme)", SCRIPT)
        self.assertIn("def within(a,b,e=.5):", SCRIPT)
        self.assertIn("assert within(r,screen) and within(r,v[\"root\"]) and within(r,v[\"stage\"])", SCRIPT)

    def test_failure_screenshot_is_bounded_hashed_and_not_in_required_inventory(self):
        self.assertIn("def retain_diagnostic_screenshot", SCRIPT)
        self.assertIn("animations=\"allow\",timeout=5000", SCRIPT)
        self.assertIn("\"sha256\":sha(path)", SCRIPT)
        self.assertIn("diagnosticCaptures", SCRIPT)
        self.assertNotIn("diagnostic-", SCRIPT.split("def files():", 1)[1].split("def sha(", 1)[0])


if __name__ == "__main__":
    unittest.main()
