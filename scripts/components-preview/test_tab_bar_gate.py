"""Focused contract tests for strict, provenance-bound Tab Bar comparison."""
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
GATE_PATH = ROOT / "scripts/components-preview/tab-bar-comparison-gate.py"
SPEC = importlib.util.spec_from_file_location("tab_bar_gate", GATE_PATH)
GATE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GATE)


class TabBarGateContractTests(unittest.TestCase):
    def test_probe_does_not_create_or_infer_gl_readiness(self):
        self.assertNotIn("getContext", GATE.PROBE)
        self.assertIn("composites", GATE.PROBE)
        self.assertIn("has_visible_host_composite", GATE_PATH.read_text())
        self.assertIn("CanvasRenderingContext2D", GATE.INIT_OBSERVER)
        self.assertIn("canvasEntries.get(source)", GATE.INIT_OBSERVER)

    def test_observer_records_only_successful_real_draws(self):
        self.assertIn("original.call(this, kind, ...args)", GATE.INIT_OBSERVER)
        self.assertIn("result=method.apply(this,drawArgs)", GATE.INIT_OBSERVER)
        self.assertLess(GATE.INIT_OBSERVER.index("result=method.apply"), GATE.INIT_OBSERVER.index("active.draws++"))

    def test_source_and_design_asset_digests_are_pinned(self):
        self.assertEqual(GATE.PINNED_OFFICIAL_LOCK_SHA256, "51f170397f43fab52961677eb168f26cf3fc68092ba579f0965fce5e02689893")
        self.assertEqual(GATE.PINNED_PLAYWRIGHT, "1.62.0")
        self.assertEqual(GATE.GEIST_FONT_SHA256, "d1be403247b5ee7cb136b88a600508b6a6f5ffd8076c26d34547624fb16818ee")
        self.assertEqual(GATE.GEIST_OFL_SHA256, "6a873c900f584109b13ae0aaf81d6e3cf0a68751a216b03f7b6c68d547057bb4")

    def test_host_ready_marker_is_preserved_for_composite_gate(self):
        source = GATE_PATH.read_text()
        self.assertIn("rendererHostReady:group.hasAttribute('data-glass-ready')", GATE.PROBE)
        self.assertIn('"rendererHostReady"] is True, group["canvas"], group["composites"]', source)
        self.assertIn('rendererReady:false', GATE.PROBE)
        self.assertNotIn('has_visible_host_composite(\n                            group["rendererReady"] is True', source)

    def test_capture_status_does_not_claim_parity(self):
        self.assertIn("no automatic visual parity verdict", GATE_PATH.read_text())
        self.assertIn('"visualParity": False', GATE_PATH.read_text())


if __name__ == "__main__":
    unittest.main()
