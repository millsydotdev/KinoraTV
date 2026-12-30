"""Pure original Badge evidence tests; authored pixels never enter browser reports."""
import importlib.util
import unittest
from pathlib import Path
from PIL import Image

spec=importlib.util.spec_from_file_location("badge_comparison",Path(__file__).with_name("badge-comparison.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class BadgeEvidenceMath(unittest.TestCase):
    def test_live_and_stock_new_are_both_required_matrix_groups(self):
        groups=m.expected_group_names("a"*40,"7")
        self.assertEqual(len(groups),12)
        for scheme in ("light","dark","forced"):
            for width in (390,1440):
                self.assertIn(f"badge-comparison-{'a'*40}-{scheme}-{width}-live-attempt-7",groups)
                self.assertIn(f"badge-comparison-{'a'*40}-{scheme}-{width}-new-attempt-7",groups)
        workflow=(Path(__file__).resolve().parents[2]/".github/workflows/components-preview-badge-evidence.yml").read_text()
        self.assertIn("kinora_specimen: [live, new]",workflow)
        self.assertIn('--kinora-specimen "${{ matrix.kinora_specimen }}"',workflow)
        self.assertIn("-${{ matrix.kinora_specimen }}-attempt-",workflow)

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

    def test_restore_diff_separates_exact_badge_crop_from_outside_changes(self):
        original=Image.new("RGB",(20,20),(100,100,100));restored=original.copy()
        restored.putpixel((4,5),(101,100,100))
        restored.putpixel((15,16),(100,101,100))
        result=m.restoration_diff(original,restored,(2,2,10,10))
        self.assertEqual(result,{"fullChangedPixels":2,"fullDiffBounds":[4,5,15,16],
                                 "badgeChangedPixels":1,"badgeDiffBounds":[4,5,4,5],
                                 "outsideBadgeChangedPixels":1,"fullViewportRestored":False,
                                 "badgeCropRestored":False,"originalFullViewportWitness":"FAIL"})
        outside_only=original.copy();outside_only.putpixel((15,16),(101,100,100))
        outside_result=m.restoration_diff(original,outside_only,(2,2,10,10))
        self.assertFalse(outside_result["fullViewportRestored"])
        self.assertTrue(outside_result["badgeCropRestored"])
        self.assertEqual(outside_result["originalFullViewportWitness"],"FAIL")
        source=Path(__file__).with_name("badge-comparison.py").read_text()
        self.assertIn("exact_core_witness(a,b,c,d,e,cap[\"bounds\"]",source)
        self.assertIn('"actual original viewport not restored exactly"',source)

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

    def test_stock_new_is_separate_from_live_status(self):
        stock=m.kinora_source("new")
        self.assertEqual(stock["label"],"New")
        self.assertIn("decorative",stock["kind"])
        self.assertIn("not a production status",stock["kind"])
        self.assertEqual(m.kinora_source("live")["label"],"Live")
        self.assertTrue(m.animated_bracket("kinora","moving-a","new"))
        self.assertFalse(m.animated_bracket("kinora","reduced","new"))
        self.assertFalse(m.animated_bracket("kinora","moving-a","live"))
        v={"forced":False,"reduced":False,"label":"New","host":{"left":10,"top":10,"right":74,"bottom":32},
           "ready":False,"canvasPresent":False,"canvas":None,"fallbacks":[],"visibleLabel":True,
           "decorativeFlow":{"running":True,"visible":True,"transform":"matrix(1, 0, 0, 1, -2, 0)"}}
        self.assertEqual(m.qualify_render(v,"kinora",False,"new"),"kinora-native-decorative-css")
        with self.assertRaises(AssertionError):m.qualify_render({**v,"canvasPresent":True},"kinora",False,"new")
        reduced={**v,"forced":False,"reduced":True,"decorativeFlow":{"running":False,"visible":True,"transform":"none"}}
        self.assertEqual(m.qualify_render(reduced,"kinora",False,"new"),"kinora-native-decorative-css")
        self.assertIn("stock-glass-badge-new",m.SAMPLE)
        root=Path(__file__).resolve().parents[2]
        fixture=(root/"src/components/prism-controls/LabStockNewBadgeFixture.tsx").read_text()
        css=(root/"src/components/prism-controls/lab-stock-new-badge.css").read_text()
        lab=(root/"src/components/prism-controls/lab.tsx").read_text()
        self.assertIn("Intl.DateTimeFormat('tr-TR', { month: 'long' })",fixture)
        self.assertIn('inline-size: 4rem',css);self.assertIn('block-size: 1.375rem',css)
        self.assertIn("background: #ea580c",css)
        self.assertIn("prefers-reduced-motion: reduce",css)
        self.assertIn("data-motion='reduce'",css)
        self.assertIn("forced-colors: active",css)
        self.assertIn("IntersectionObserver",fixture)
        self.assertIn("pointerType === 'mouse'",fixture)
        self.assertIn("delta * 1.6",fixture)
        self.assertIn("hovered ? 3.5 : 1",fixture)
        self.assertIn("prefers-reduced-motion: reduce",fixture)
        self.assertIn("forced-colors: active",fixture)
        self.assertIn("<PrismBadge tone=\"live\">Live</PrismBadge>",lab)

    def test_renderer_diagnostics_are_passive_and_capture_forced_geometry(self):
        diagnostic=m.renderer_diagnostic
        self.assertTrue(callable(diagnostic))
        self.assertIn("intrinsic",m.SAMPLE)
        self.assertIn("css:{width:style.width,height:style.height}",m.SAMPLE)
        self.assertIn("dpr,expected,forced",m.SAMPLE)
        self.assertIn("CanvasText mismatch at",Path(__file__).with_name("badge-comparison.py").read_text())
