"""Pure original Badge evidence tests; authored pixels never enter browser reports."""
import importlib.util
import unittest
from pathlib import Path
from PIL import Image

spec=importlib.util.spec_from_file_location("badge_comparison",Path(__file__).with_name("badge-comparison.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class BadgeEvidenceMath(unittest.TestCase):
    def test_positive_receipt_promotion_is_in_memory_until_independent_verification(self):
        report={"executionComplete":True,"complete":False,"passed":False,"failures":[],"files":{"test.png":"digest"}}
        def reject(candidate):
            self.assertTrue(candidate["complete"] and candidate["passed"])
            self.assertFalse(report["complete"] or report["passed"])
            candidate["files"]["foreign.png"]="not in original"
            raise AssertionError("actual required artifact missing")
        with self.assertRaisesRegex(AssertionError,"actual required artifact missing"):
            m.promote_verified(report,reject)
        self.assertFalse(report["complete"] or report["passed"])
        self.assertEqual(report["files"],{"test.png":"digest"})
        def admit(candidate):
            self.assertTrue(candidate["complete"] and candidate["passed"])
            self.assertFalse(report["complete"] or report["passed"])
            self.assertEqual(candidate["files"],report["files"])
        m.promote_verified(report,admit)
        self.assertTrue(report["complete"] and report["passed"])

    def test_exact_inventory(self):
        self.assertEqual(len(m.expected_files(False)),24)
        self.assertEqual(len(m.expected_files(True)),9)
        self.assertIn("kinora-reduced-contrast-restored.png",m.expected_files(False))
        self.assertIn("kinora-reduced-contrast-restored.png",m.expected_files(True))
    def test_real_local_contrast_samples(self):
        a=Image.new("RGB",(70,30),"white")
        r={"left":5,"top":4,"right":65,"bottom":26}
        self.assertEqual(m.sample_contrast(a,r,[0,0,0])["qualifiedPixels"],0)
        for x in range(20,35):a.putpixel((x,15),(0,0,0))
        witness=m.sample_contrast(a,r,[0,0,0])
        self.assertGreaterEqual(witness["qualifiedPixels"],4)
        self.assertEqual(witness["below4_5"],0)
        self.assertEqual(witness["worstUnrounded"],21)
    def test_actual_canvas_clip_refused(self):
        r={"left":10,"top":20,"right":50,"bottom":40}
        s={"viewport":{"width":390,"height":844,"doc":390,"client":390,"body":390},"host":r,
           "stage":{"left":0,"top":0,"right":390,"bottom":844},"ancestorClips":[{"x":True,"y":True,"rect":{"left":0,"top":0,"right":390,"bottom":844}}],"label":"New","noninteractive":True,"visibleLabel":False,
           "canvas":{"width":60,"height":40,"count":100,"rect":{"left":5,"top":10,"right":65,"bottom":50},"alpha":{"left":9,"top":18,"right":55,"bottom":45},"sha256":"a"*64}}
        self.assertEqual(m.bounds(s,(390,844)),[9,18,55,45])
        s["canvas"]["alpha"]["left"]=-1
        with self.assertRaises(AssertionError):m.bounds(s,(390,844))
    def test_actual_motion_pixel_difference(self):
        a=Image.new("RGB",(10,10),"white");b=a.copy();b.putpixel((4,4),(0,0,0))
        self.assertEqual(m.pixel_change(a,b,(0,0,10,10)),1)
        self.assertEqual(m.pixel_change(a,b,(0,0,3,3)),0)

    def test_moving_envelope_and_ancestor_clip(self):
        c={"width":60,"height":40,"count":100,"rect":{"left":-1,"top":10,"right":59,"bottom":50},"alpha":{"left":9,"top":18,"right":55,"bottom":45},"sha256":"a"*64}
        s={"viewport":{"width":390,"height":844,"doc":390,"client":390,"body":390},"host":{"left":10,"top":20,"right":50,"bottom":40},
           "stage":{"left":0,"top":0,"right":390,"bottom":844},"ancestorClips":[],"label":"New","noninteractive":True,"visibleLabel":False,"canvas":c}
        self.assertEqual(m.bounds(s,(390,844)),[9,18,55,45])
        with self.assertRaises(AssertionError):m.bounds(s,(390,844),True)
        c["rect"]["left"]=5
        s["ancestorClips"]=[{"x":True,"y":False,"rect":{"left":10,"top":0,"right":390,"bottom":844}}]
        with self.assertRaises(AssertionError):m.bounds(s,(390,844))
    def test_forced_exact_glyph_core_not_arbitrary_near_ink(self):
        actual=Image.new("RGB",(20,20),"white");backing=actual.copy();black=actual.copy();white=actual.copy()
        for x in range(7,13):
            actual.putpixel((x,10),(0,0,0));black.putpixel((x,10),(0,0,0))
        box=[0,0,20,20];rects=[{"left":5,"top":5,"right":15,"bottom":15}]
        palette={"CanvasText":[0,0,0],"Canvas":[255,255,255],"ButtonText":[0,0,0]}
        self.assertEqual(m.forced_core_role(actual,backing,black,white,box,rects,palette)["corePixels"],6)
        actual.putpixel((9,10),(200,0,0))
        with self.assertRaises(AssertionError):m.forced_core_role(actual,backing,black,white,box,rects,palette)
        with self.assertRaises(AssertionError):m.forced_core_role(backing,backing,backing,backing,box,rects,palette)

    def test_exact_renderer_ordinary_and_forced(self):
        host={"left":10,"top":10,"right":74,"bottom":32}
        optical={"forced":False,"reduced":False,"label":"New","host":host,"ready":True,"canvasPresent":True,"canvas":{"count":5},"fallbacks":[],"visibleLabel":False}
        self.assertEqual(m.qualify_render(optical,"official",False),"official-ready-optical")
        for change in ({"ready":False},{"canvas":None},{"canvas":{"count":0}},{"fallbacks":[{}]}):
            with self.assertRaises(AssertionError):m.qualify_render({**optical,**change},"official",False)
        self.assertEqual(m.qualify_render({**optical,"forced":True,"reduced":True},"official",True),"official-ready-optical")
        fallback={"text":"New","ariaHidden":"true","marquee":False,"textAlign":"center","directText":True,"color":"rgb(0, 0, 0)","rect":host,"textRects":[{"left":28,"top":12,"right":56,"bottom":29}]}
        forced={**optical,"forced":True,"reduced":True,"ready":False,"canvas":None,"fallbacks":[fallback]}
        self.assertEqual(m.qualify_render(forced,"official",True),"official-actual-centered-dom-fallback")
        for change in ({"text":"New New"},{"marquee":True},{"directText":False},{"textAlign":"left"},{"textRects":[{"left":10,"top":12,"right":30,"bottom":29}]}):
            with self.assertRaises(AssertionError):m.qualify_render({**forced,"fallbacks":[{**fallback,**change}]},"official",True)
        native={"forced":True,"label":"Live","canvasPresent":False,"canvas":None,"ready":False,"fallbacks":[],"visibleLabel":True}
        self.assertEqual(m.qualify_render(native,"kinora",True),"kinora-native-static")
        with self.assertRaises(AssertionError):m.qualify_render({**native,"canvasPresent":True},"kinora",True)
        with self.assertRaises(AssertionError):m.qualify_render({**native,"visibleLabel":False},"kinora",True)
        with self.assertRaises(AssertionError):m.qualify_render({**native,"forced":False,"visibleLabel":False},"kinora",False)
