"""Focused contract checks for the no-fake-render segmented browser gate."""
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
GATE_PATH = ROOT / "scripts/components-preview/segmented-radio-variants-gate.py"
SPEC = importlib.util.spec_from_file_location("segmented_gate", GATE_PATH)
GATE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GATE)


class SegmentedGateContractTests(unittest.TestCase):
    def test_probe_never_creates_webgl_context(self):
        self.assertNotIn("getContext", GATE.PROBE)
        self.assertIn("composites", GATE.PROBE)
        self.assertIn("has_visible_host_composite", GATE_PATH.read_text())
        self.assertIn("data-glass-ready", GATE.PROBE)
        self.assertIn("CanvasRenderingContext2D", GATE.INIT_OBSERVER)
        self.assertIn("canvasEntries.get(source)", GATE.INIT_OBSERVER)
        self.assertIn("chromium_sandbox=True", GATE_PATH.read_text())
        self.assertIn("console: {msg.text}", GATE_PATH.read_text())

    def test_observer_only_forwards_product_context_and_draw_calls(self):
        self.assertIn("original.call(this, kind, ...args)", GATE.INIT_OBSERVER)
        self.assertIn("method.apply(this, drawArgs)", GATE.INIT_OBSERVER)
        self.assertLess(GATE.INIT_OBSERVER.index("const result = method.apply"), GATE.INIT_OBSERVER.index("activeEntry.draws++"))
        self.assertIn("contextEntries.get(this)", GATE.INIT_OBSERVER)
        self.assertNotIn("canvas.getContext(\"webgl2\")", GATE.INIT_OBSERVER)

    def test_detached_reference_css_dependency_is_present_in_patch_scope(self):
        capture = (ROOT / "src/capture-segmented.tsx").read_text()
        self.assertIn("./card-parity-benchmark.css", capture)
        self.assertTrue((ROOT / "src/card-parity-benchmark.css").is_file())

    def test_vertical_panel_is_side_specific_and_content_is_required(self):
        self.assertIn("div.w-44.rounded-2xl", GATE.PROBE)
        self.assertIn(".segment-tool-panel", GATE.PROBE)
        self.assertIn("panelText", GATE.PROBE)
        self.assertNotIn("panelTag) ==", GATE_PATH.read_text())
        self.assertIn('[class~="dark:text-neutral-400"]', GATE.PROBE)
        self.assertIn("variant_content", GATE_PATH.read_text())

    def test_basic_metric_uses_accessible_counter_value_and_separate_unit(self):
        self.assertIn("metric?.querySelector('.sr-only')?.textContent?.trim()", GATE.PROBE)
        self.assertIn("metric?.querySelector('.kp-counter-sr')?.textContent?.trim()", GATE.PROBE)
        self.assertIn("accessibleValue?.replace(/^Distance\\s+/,'')", GATE.PROBE)
        self.assertIn("content={metric:value&&unit?`${value} ${unit}`:null,value,unit", GATE.PROBE)
        self.assertNotIn("metric?.innerText", GATE.PROBE)

    def test_failed_response_diagnostic_keeps_status_origin_path_and_drops_query(self):
        record = GATE.failed_response_record(
            422, "http://user:pass@127.0.0.1:4202/assets/font.woff2?token=secret#fragment"
        )
        self.assertEqual(record, {"status": 422, "origin": "http://127.0.0.1:4202", "path": "/assets/font.woff2"})
        self.assertNotIn("secret", str(record))
        self.assertNotIn("user", str(record))
        self.assertIn("failed_response_record(response.status, response.url)", GATE_PATH.read_text())
        self.assertTrue(GATE.page_has_errors({"pageErrors": [], "failedResponses": [record]}))
        self.assertFalse(GATE.page_has_errors({"pageErrors": [], "failedResponses": []}))

    def test_tabs_label_clip_trace_is_diagnostic_and_does_not_relax_admission(self):
        source = (ROOT / "scripts/components-preview/segmented-tabs-comparison.py").read_text()
        self.assertIn("clipTrace:clipTrace(text.parentElement,r)", source)
        self.assertIn("const clipTrace=", source)
        self.assertIn("label.get(\"clipped\") is False", (ROOT / "scripts/components-preview/segmented_tabs_geometry.py").read_text())
        self.assertIn("item.get(\"clipped\") is not False", (ROOT / "scripts/components-preview/segmented_tabs_geometry.py").read_text())

    def test_exact_upstream_tooling_is_enforced(self):
        self.assertEqual(GATE.UPSTREAM_LOCK_SHA256, "51f170397f43fab52961677eb168f26cf3fc68092ba579f0965fce5e02689893")
        self.assertEqual(GATE.PINNED_PLAYWRIGHT, "1.62.0")
        self.assertEqual(GATE.GEIST_FONT_SHA256, "d1be403247b5ee7cb136b88a600508b6a6f5ffd8076c26d34547624fb16818ee")
        self.assertEqual(GATE.GEIST_OFL_SHA256, "6a873c900f584109b13ae0aaf81d6e3cf0a68751a216b03f7b6c68d547057bb4")


if __name__ == "__main__":
    unittest.main()
