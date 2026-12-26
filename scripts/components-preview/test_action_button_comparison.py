"""Pure Action Button receipt checks; authored pixels are not browser evidence."""
import importlib.util
import unittest
from pathlib import Path
from PIL import Image
spec=importlib.util.spec_from_file_location("action_button_comparison",Path(__file__).with_name("action-button-comparison.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)


class ActionEvidenceTests(unittest.TestCase):
    def test_inventory_distinct_semantics(self):
        files=m.expected_files();self.assertEqual(len(files),39);self.assertEqual(len(set(files)),39)
        self.assertIn("kinora-rejected-viewport.png",files);self.assertNotIn("official-rejected-viewport.png",files)
        for side in m.SIDES:
            self.assertIn(f"{side}-reduced-idle-contrast-original.png",files)
            self.assertIn(f"{side}-reduced-idle-contrast-restored.png",files)

    def test_state_contract_actual_source(self):
        self.assertEqual(m.state_expected("official","pending"),("pending","Deploying","Deploying",True))
        self.assertEqual(m.state_expected("kinora","retry-pending"),("pending","Waiting for TV","Waiting for acknowledgement",True))
        self.assertFalse(m.state_expected("kinora","rejected")[-1])
        with self.assertRaises(KeyError):m.state_expected("official","rejected")

    def test_forced_theme_exact_actual_witness(self):
        self.assertEqual(m.theme_expected("official","light",True)["rootScheme"],"light dark")
        self.assertEqual(m.theme_expected("kinora","light",True)["inlineScheme"],"")
        self.assertNotEqual(m.theme_expected("official","light",True),m.theme_expected("official","light",False))

    def test_exact_glyph_owner_and_restore(self):
        backing=Image.new("RGB",(40,30),"white");actual=backing.copy();black=backing.copy();white=backing.copy()
        rects=[{"left":10,"top":10,"right":20,"bottom":20}]
        for x in range(12,18):actual.putpixel((x,15),(0,0,0));black.putpixel((x,15),(0,0,0))
        self.assertEqual(m.glyph_witness(actual,backing,black,white,actual,rects)["corePixels"],6)
        bad=actual.copy();bad.putpixel((1,1),(0,0,0))
        with self.assertRaises(AssertionError):m.glyph_witness(actual,backing,black,white,bad,rects)
        bad=black.copy();bad.putpixel((1,1),(0,0,0))
        with self.assertRaises(AssertionError):m.glyph_witness(actual,backing,bad,white,actual,rects)
        with self.assertRaises(AssertionError):m.glyph_witness(actual,backing,backing,white,actual,rects)

    def test_positive_receipt_atomic(self):
        report={"executionComplete":True,"complete":False,"passed":False,"failures":[]}
        def verify(candidate):
            self.assertTrue(candidate["complete"] and candidate["passed"])
            self.assertFalse(report["complete"] or report["passed"])
            raise AssertionError("actual file absent")
        with self.assertRaises(AssertionError):m.promote_verified(report,verify)
        self.assertFalse(report["complete"] or report["passed"])
        m.promote_verified(report,lambda c:self.assertTrue(c["complete"] and c["passed"]))
        self.assertTrue(report["complete"] and report["passed"])

    def test_actual_positive_focus_and_state_union(self):
        before=Image.new("RGB",(60,60),(245,245,245));after=before.copy()
        r={"left":15,"top":15,"right":45,"bottom":45}
        for x in range(23,37):after.putpixel((x,13),(0,0,0))
        self.assertTrue(m.focus_edge_witness(before,after,r,r)["qualified"])
        self.assertFalse(m.focus_edge_witness(after,before,r,r)["qualified"])
        cap={"before":{"button":r},"after":{"button":{"left":13,"top":13,"right":46,"bottom":46}}}
        self.assertEqual(m.capture_union(cap),{"left":13,"top":13,"right":46,"bottom":46})
        self.assertEqual(m.state_raster_delta(before,after,m.capture_union(cap),r)["changedPixels"],14)

    def test_trusted_key_and_pointer_receipts(self):
        key=[{"trusted":True,"owner":True,"key":"Enter","repeat":False,"time":1.2}]
        self.assertTrue(m.key_receipt(key,"Enter"))
        self.assertFalse(m.key_receipt([{**key[0],"trusted":False}],"Enter"))
        self.assertFalse(m.key_receipt(key,"Tab"))
        mouse=[{"trusted":True,"owner":True,"detail":1,"time":5}]
        self.assertTrue(m.click_receipt(mouse))
        self.assertFalse(m.click_receipt([{**mouse[0],"time":-1}]))
