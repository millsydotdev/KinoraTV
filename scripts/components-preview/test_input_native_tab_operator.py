"""Regression guards for genuine native Input focus travel in the visual operator."""
from pathlib import Path
import unittest


SCRIPT = Path(__file__).with_name("input-comparison.py").read_text()


class NativeTabOperatorTests(unittest.TestCase):
    def test_tab_traversal_uses_actual_visible_native_stops_until_exact_input(self):
        self.assertIn("tab_limit=page.evaluate", SCRIPT)
        self.assertIn("e.tabIndex>=0&&e.getClientRects().length>0", SCRIPT)
        self.assertIn("advance_native_tab_to_target(", SCRIPT)
        self.assertIn('page.keyboard.press("Tab")', SCRIPT)
        self.assertIn('page.evaluate("e=>document.activeElement===e",arg=node)', SCRIPT)
        self.assertIn('wrapped=lambda:tier.evaluate("e=>document.activeElement===e")', SCRIPT)

    def test_focus_admission_and_form_stability_gates_remain(self):
        self.assertIn('assert page.evaluate("e=>document.activeElement===e",arg=node)', SCRIPT)
        self.assertIn("entry[\"focusVisible\"]", SCRIPT)
        self.assertIn("same_rect(entry[\"form\"],empty[\"form\"],.01)", SCRIPT)
        self.assertIn("same_rect(focus[\"form\"],entry[\"form\"],.01)", SCRIPT)
        self.assertNotIn("node.focus()", SCRIPT)

    def test_reference_scroll_is_trusted_and_requires_full_viewport_intersection(self):
        self.assertIn("page.mouse.wheel(0,delta)", SCRIPT)
        self.assertIn('e[\"trusted\"] and e[\"deltaY\"]!=0', SCRIPT)
        self.assertIn("r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight", SCRIPT)

    def test_rtl_root_is_preserved_while_email_input_keeps_native_ltr_direction(self):
        self.assertIn('record["theme"]["direction"]==("rtl" if rtl else "ltr")', SCRIPT)
        self.assertIn('expected_field_direction="ltr" if side=="official" and node.type=="email" else ("rtl" if rtl else "ltr")', SCRIPT)


if __name__ == "__main__":
    unittest.main()
