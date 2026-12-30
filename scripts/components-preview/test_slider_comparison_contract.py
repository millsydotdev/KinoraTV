"""Ensure the hosted Slider comparison uses matched source-owned content."""
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]


class SliderComparisonContractTests(unittest.TestCase):
    def test_comparison_uses_reference_label_numeric_text_and_opt_in_route(self):
        script = (ROOT / "scripts/components-preview/slider-comparison.py").read_text()
        self.assertIn('labels = {"official": "Brightness", "kinora": "Brightness"}', script)
        self.assertIn('prism-controls-lab.html?slider-evidence=1', script)
        self.assertIn('matched Brightness label and raw numeric value text', script)
        self.assertNotIn('different sample wording', script)

    def test_everyday_slider_copy_and_percent_text_remain(self):
        lab = (ROOT / "src/components/prism-controls/lab.tsx").read_text()
        self.assertIn("sliderEvidence ? 'Brightness' : 'Subtitle opacity'", lab)
        self.assertIn('sliderEvidence ? String(brightness) : `${opacity}%`', lab)
        self.assertIn('step={sliderEvidence ? 1 : 5}', lab)
        self.assertIn("label=\"Subtitle opacity\"", lab)
        pin = (ROOT / "scripts/components-preview/slider_native_pin.js").read_text()
        self.assertIn("initialName!=='Brightness'", pin)
        self.assertNotIn("initialName!=='Subtitle opacity'", pin)

    def test_arrow_diagnostic_is_passive_bounded_and_separate_from_admission(self):
        script = (ROOT / "scripts/components-preview/slider-comparison.py").read_text()
        self.assertIn("def start_value_trace(", script)
        self.assertIn("def finish_value_trace(", script)
        self.assertIn("def start_value_trace(self,timeout=500)", script)
        self.assertIn("def finish_value_trace(self,timeout=500)", script)
        self.assertIn("if self.which!='official'", script)
        self.assertIn("['keydown','keyup','input','change']", script)
        self.assertIn("event.isTrusted===true", script)
        self.assertIn("new MutationObserver", script)
        self.assertIn("events.length>=48", script)
        self.assertIn("setTimeout(()=>{state.autoStopped=true;stop();delete globalThis[traceKey]},2600)", script)
        self.assertIn("record[\"arrowRightTraceArm\"] = control.start_value_trace()", script)
        self.assertIn("record[\"arrowRightDiagnostic\"] = control.finish_value_trace()", script)
        self.assertIn('wait_value(control,41,"ArrowRight"', script)
        trace_source = script.split("    def start_value_trace(", 1)[1].split("\ndef value_of(", 1)[0]
        self.assertNotRegex(trace_source, r"e\.value\s*=")
        self.assertNotIn("dispatchEvent(", trace_source)


if __name__ == "__main__":
    unittest.main()
