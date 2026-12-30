from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]


class ButtonComparisonContractTests(unittest.TestCase):
    def test_fixture_is_dev_only_and_matches_the_pinned_button_specimen(self):
        routes = (ROOT / "src/components/prism-controls/LabParityFixtureRoutes.tsx").read_text()
        fixture = (ROOT / "src/components/prism-controls/LabButtonParityFixture.tsx").read_text()
        self.assertIn("if (!import.meta.env.DEV) return null", routes)
        self.assertIn("family === 'button'", routes)
        self.assertIn("data-parity-family={family}", routes)
        self.assertIn("data-parity-reference=\"38ed8b9b2792e80cc6878230f395318a9c1d4d61\"", routes)
        self.assertIn("PrismButton size=\"large\" variant=\"secondary\"", fixture)
        self.assertIn('data-parity-control="button">Clear</PrismButton>', fixture)

    def test_capture_uses_native_button_trusted_input_and_real_paint(self):
        script = (ROOT / "scripts/components-preview/button-comparison.py").read_text()
        self.assertIn('get_by_role("button",name="Clear",exact=True)', script)
        self.assertIn("page.keyboard.press(\"Tab\")", script)
        self.assertIn("page.mouse.down()", script)
        self.assertIn("page.mouse.up()", script)
        self.assertIn("event.isTrusted", script)
        self.assertIn("button.screenshot(animations=\"allow\"", script)
        self.assertIn("steady>=3", script)
        self.assertIn("button.scroll_into_view_if_needed()", script)
        self.assertIn('f"{side}-target-placement.json"', script)
        self.assertIn('r["x"]+r["width"] <= sample["viewport"]["width"]', script)
        self.assertIn("pixelColors", script)
        self.assertIn("endswith(\"/docs/button\")", script)
        self.assertIn('expected_path = "/docs/button" if side == "official" else "/prism-controls-lab.html"', script)
        self.assertIn('page.locator("figure").filter(has=page.get_by_text("Every prop, side by side",exact=True))', script)
        self.assertIn("endswith(\"/prism-controls-lab.html\")", script)
        self.assertIn('query.get("family")==["button"]', script)
        self.assertIn('sample["pressed"] is (state == "held")', script)
        self.assertIn('sample["focusVisible"]', script)
        self.assertIn("service_workers=\"block\"", script)
        self.assertIn("assert not blocked", script)
        self.assertIn("assert not page_errors", script)
        self.assertNotIn("dispatchEvent(", script)
        self.assertNotIn("e.value=", script)
        self.assertIn("forced_colors=\"active\" if mode == \"forced\" else \"none\"", script)
        self.assertIn("reduced_motion=\"reduce\" if mode == \"reduced\" else \"no-preference\"", script)
        self.assertIn("sample[\"forced\"] is (mode == \"forced\")", script)
        self.assertIn("sample[\"reduced\"] is (mode == \"reduced\")", script)
        self.assertIn("--mode", script)
        self.assertIn("official_theme = \"dark\" if mode == \"dark\" else \"light\"", script)
        self.assertIn("expected_theme = (\"dark\" if mode == \"dark\" else \"light\") if side == \"official\"", script)
        self.assertIn("sample[\"rootTheme\"] == expected_theme", script)
        self.assertIn("urlparse(page.url).path.rstrip(\"/\").endswith(expected_path)", script)
        self.assertIn("service_workers=\"block\"", script)


if __name__ == "__main__":
    unittest.main()
