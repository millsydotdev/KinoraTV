from pathlib import Path
import unittest

ROOT=Path(__file__).resolve().parents[2]


class StockSwitchFixtureContractTests(unittest.TestCase):
    def test_stock_fixture_is_separate_and_matches_source_content(self):
        fixture=(ROOT/'src/components/prism-controls/LabStockSwitchFixture.tsx').read_text()
        lab=(ROOT/'src/components/prism-controls/lab.tsx').read_text()
        self.assertIn('data-sample="stock-setting-switch"',fixture)
        self.assertIn('label="Notifications" description="Banners and sounds"',fixture)
        self.assertIn('checked={checked}',fixture)
        self.assertIn('onCheckedChange={setChecked} size="md"',fixture)
        self.assertIn('<LabStockSwitchFixture renderLens=',lab)
        self.assertIn('data-sample="setting-switch"',lab)
        self.assertIn('label="Subtitles"',lab)

    def test_stock_tokens_and_typography_are_scoped_and_forced_colors_are_native(self):
        css=(ROOT/'src/components/prism-controls/lab.css').read_text()
        self.assertIn('.kp-lab-stock-switch .kp-setting-switch',css)
        self.assertIn('--switch-track-off: #34353b',css)
        self.assertIn('--switch-track-off: #c6c5c9',css)
        self.assertIn('--role-primary-action: #3291ff',css)
        self.assertIn('font-size: 13px; font-weight: 500',css)
        self.assertIn('font-size: 12px; font-weight: 400',css)
        self.assertIn('@media (forced-colors: none)',css)

    def test_switch_capture_gate_preserves_distinct_cases_and_adds_stock_states(self):
        script=(ROOT/'scripts/components-preview/switch-comparison.py').read_text()
        self.assertIn('f"{case_prefix}-kinora-stock"',script)
        self.assertIn('[data-sample="stock-setting-switch"]',script)
        self.assertIn('role_name="Notifications" if kind=="stock" else "Subtitles"',script)
        self.assertIn('"kinoraStock": ["Notifications", "Banners and sounds"]',script)
        self.assertIn('compose(scheme, forced, state, "kinora-stock")',script)


if __name__=='__main__':
    unittest.main()
