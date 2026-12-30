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
        self.assertIn("label=\"Subtitle opacity\"", lab)
        pin = (ROOT / "scripts/components-preview/slider_native_pin.js").read_text()
        self.assertIn("initialName!=='Brightness'", pin)
        self.assertNotIn("initialName!=='Subtitle opacity'", pin)


if __name__ == "__main__":
    unittest.main()
