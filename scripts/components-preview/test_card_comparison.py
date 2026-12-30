"""Pure checks for Card receipts; authored raster fixture is not browser evidence."""
import importlib.util
import unittest
from pathlib import Path
from PIL import Image
spec=importlib.util.spec_from_file_location("card_comparison",Path(__file__).with_name("card-comparison.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)


class CardEvidenceMath(unittest.TestCase):
    def test_inventory(self):
        for forced,count in ((False,28),(True,13)):
            files=m.expected_files(forced);self.assertEqual(len(files),count);self.assertEqual(len(set(files)),count)
            for side in m.SIDES:self.assertIn(f"{side}-reduced-contrast-restored.png",files)

    def test_clip_and_overlap(self):
        r={"left":5,"top":5,"right":40,"bottom":40}
        self.assertTrue(m.inside(r,{"left":0,"top":0,"right":50,"bottom":50}))
        with self.assertRaises(AssertionError):m.clips(r,[{"x":True,"y":False,"rect":{"left":10,"top":0,"right":50,"bottom":50}}])
        self.assertFalse(m.overlap(r,{"left":40,"top":5,"right":50,"bottom":40}))

    def test_clip_edge_probe_samples_both_sides_of_each_css_edge(self):
        clip={"left":4,"top":4,"right":20,"bottom":20}
        self.assertEqual(m.clip_edge_rects(clip,(30,30),(30,30),2),{
            "left":[2,4,6,20],"right":[18,4,22,20],
            "top":[4,2,20,6],"bottom":[4,18,20,22],
        })

    def test_pixel_delta_partitions_label_and_nonlabel_pixels_without_tolerance(self):
        actual=Image.new("RGB",(6,5),"white");expected=actual.copy()
        expected.putpixel((1,1),(0,0,0));expected.putpixel((4,3),(255,0,0))
        mask=Image.new("1",(6,5),0)
        for y in range(3):
            for x in range(3):mask.putpixel((x,y),1)
        self.assertEqual(m.pixel_delta(actual,expected,mask),{
            "all":{"changedPixels":2,"bounds":[1,1,5,4]},
            "withinLabels":{"changedPixels":1,"bounds":[1,1,2,2]},
            "outsideLabels":{"changedPixels":1,"bounds":[4,3,5,4]},
        })

    def test_actual_core_opaque_and_deliberate_translucency(self):
        backing=Image.new("RGB",(40,30),"white");actual=backing.copy();black=backing.copy();white=backing.copy()
        labels=[{"text":"Opaque","opacity":1,"rects":[{"left":5,"top":5,"right":15,"bottom":15}]},
                {"text":"80%","opacity":.8,"rects":[{"left":20,"top":5,"right":30,"bottom":15}]}]
        for x in range(7,13):actual.putpixel((x,10),(0,0,0));black.putpixel((x,10),(0,0,0))
        for x in range(22,28):actual.putpixel((x,10),(51,51,51));black.putpixel((x,10),(51,51,51))
        receipt={};scores=m.glyph_witness(actual,backing,black,white,actual,labels,receipt)
        self.assertEqual([v["corePixels"] for v in scores],[6,6]);self.assertEqual([v["below4_5"] for v in scores],[0,0])
        self.assertEqual(receipt["originalVsRestored"]["all"]["changedPixels"],0)
        self.assertEqual(receipt["originalVsProbePhases"]["black"]["outsideLabels"]["changedPixels"],0)
        wrong=actual.copy();wrong.putpixel((35,20),(0,0,0))
        with self.assertRaisesRegex(AssertionError,"changedPixels.*1"):
            m.glyph_witness(actual,backing,black,white,wrong,labels)
        wrong_glyph=actual.copy();wrong_glyph.putpixel((6,6),(0,0,0));receipt={}
        with self.assertRaisesRegex(AssertionError,"full original viewport not restored"):
            m.glyph_witness(actual,backing,black,white,wrong_glyph,labels,receipt)
        self.assertEqual(receipt["originalVsRestored"]["withinLabels"]["changedPixels"],1)
        self.assertEqual(receipt["originalVsRestored"]["outsideLabels"]["changedPixels"],0)
        mask=black.copy();mask.putpixel((35,20),(0,0,0))
        with self.assertRaises(AssertionError):m.glyph_witness(actual,backing,mask,white,actual,labels)
        with self.assertRaises(AssertionError):m.glyph_witness(actual,backing,backing,white,actual,labels)

    def test_pixel_motion(self):
        a=Image.new("RGB",(40,30),"white");b=a.copy();b.putpixel((15,15),(0,0,0))
        self.assertEqual(m.change(a,b,{"rect":{"left":5,"top":5,"right":30,"bottom":25}}),1)

    def test_candidate_positive_never_published_before_verification(self):
        report={"executionComplete":True,"complete":False,"passed":False,"failures":[]}
        def reject(candidate):
            self.assertTrue(candidate["complete"] and candidate["passed"])
            self.assertFalse(report["complete"] or report["passed"])
            raise AssertionError("required artifact missing")
        with self.assertRaises(AssertionError):m.promote_verified(report,reject)
        self.assertFalse(report["complete"] or report["passed"])
        def admit(candidate):
            self.assertTrue(candidate["complete"] and candidate["passed"])
            self.assertFalse(report["complete"] or report["passed"])
        m.promote_verified(report,admit)
        self.assertTrue(report["complete"] and report["passed"])

    def test_native_actual_date_and_root_theme(self):
        receipt={"year":2026,"month":12,"day":26,"weekday":"Saturday","locale":"en-GB","timeZone":"UTC"}
        self.assertEqual(str(m.validate_date(receipt)),"2026-12-26")
        with self.assertRaises(AssertionError):m.validate_date({**receipt,"weekday":"Friday"})
        self.assertEqual(m.expected_theme("official","dark")["selected"],"dark")
        self.assertEqual(m.expected_theme("kinora","dark")["theme"],"dim")
        self.assertEqual(m.expected_theme("kinora","dark")["choice"],"dim-charcoal")
        self.assertEqual(m.expected_theme("kinora","light")["rootScheme"],"light")

    def test_actual_hosted_forced_root_scheme(self):
        for side,inline in (("official","light"),("kinora","")):
            forced=m.expected_theme(side,"light",True)
            self.assertEqual(forced["rootScheme"],"light dark")
            self.assertEqual(forced["inlineScheme"],inline)
            self.assertTrue(forced["preferLight"])
            self.assertFalse(forced["preferDark"])
            self.assertEqual(forced["forcedAdjust"],"auto")
            self.assertNotEqual(forced,m.expected_theme(side,"light",False))
        with self.assertRaises(AssertionError):m.expected_theme("official","dark",True)
