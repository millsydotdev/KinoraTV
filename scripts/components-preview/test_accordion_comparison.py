"""Pure Accordion evidence math; not a browser or product substitute."""
import importlib.util
import unittest
from pathlib import Path
from PIL import Image
spec=importlib.util.spec_from_file_location("accordion_comparison",Path(__file__).with_name("accordion-comparison.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class AccordionEvidenceMath(unittest.TestCase):
    def test_official_mobile_fixture_is_qualified_by_rendered_controls(self):
        source=Path(__file__).with_name("accordion-comparison.py").read_text()
        self.assertNotIn('assert one(page.get_by_text(spec["demo"],exact=True))',source)
        self.assertIn('stage=page.get_by_role("tabpanel").filter(has=page.get_by_role("button",name=spec["labels"][0],exact=True))',source)

    def test_inventory_and_distinct_enabled_order(self):
        self.assertEqual(len(m.files()),45);self.assertEqual(len(set(m.files())),45)
        self.assertEqual(m.active_for("official","third-open"),2)
        self.assertEqual(m.active_for("kinora","third-open"),3)
        self.assertIsNone(m.active_for("kinora","escape-closed"))
    def test_positive_new_inset_focus_not_disappearance(self):
        a=Image.new("RGB",(60,60),"white");b=a.copy()
        r={"left":15,"top":15,"right":45,"bottom":45}
        for x in range(23,37):b.putpixel((x,17),(0,0,0))
        self.assertTrue(m.focus_edge_witness(a,b,r,r)["qualified"])
        self.assertFalse(m.focus_edge_witness(b,a,r,r)["qualified"])
        for x in range(23,37):b.putpixel((x,14),(0,0,0))
        # The exact inset line y=17 has a changed adjacent backing y=14 and
        # must not qualify; another real new line is a separate candidate.
        witness=m.focus_edge_witness(a,b,r,r)
        target=next(v for v in witness["lines"] if v["edge"]=="top" and v["offset"]==-2)
        self.assertEqual(target["longestContiguousNew"],0)
    def test_actual_ancestor_clip(self):
        r={"left":10,"top":10,"right":30,"bottom":30}
        m.clip_contains(r,[{"x":True,"y":True,"rect":{"left":0,"top":0,"right":40,"bottom":40}}])
        with self.assertRaises(AssertionError):m.clip_contains(r,[{"x":True,"y":False,"rect":{"left":11,"top":0,"right":40,"bottom":40}}])
        self.assertFalse(m.overlap(r,{"left":30,"top":10,"right":40,"bottom":30}))
        self.assertTrue(m.overlap(r,{"left":20,"top":20,"right":40,"bottom":40}))
    def test_capture_aligns_whole_component_before_offscreen_glass_readiness(self):
        source=Path(__file__).with_name("accordion-comparison.py").read_text()
        take=source.split("        def take(state,index,args):",1)[1].split("        closed=scope(None)",1)[0]
        self.assertIn('window.scrollBy(0,e.getBoundingClientRect().top-t)',take)
        self.assertIn('return {top:r.top,bottom:r.bottom,height:innerHeight}',take)
        self.assertIn('framing["top"]>=0 and framing["bottom"]<=framing["height"]',take)
        self.assertLess(take.index("window.scrollBy"),take.index("cards=>cards.every"))
    def test_required_node_clipping_is_not_just_center_hit(self):
        owner={"left":0,"top":0,"right":100,"bottom":100}
        node={"rect":{"left":10,"top":10,"right":90,"bottom":90},"clips":[{"x":True,"y":True,"rect":owner}]}
        self.assertEqual(m.required_node(node,owner),node["rect"])
        # Center is still unobstructed, but own inner ancestor clips the edge.
        node["clips"][0]["rect"]={"left":20,"top":0,"right":100,"bottom":100}
        with self.assertRaises(AssertionError):m.required_node(node,owner)
        with self.assertRaises(KeyError):m.required_node({"rect":node["rect"]},owner)
    def test_provisional_receipt_and_exact_matrix_theme_source(self):
        import copy
        receipt={"kinoraSha":"a"*40,"officialSha":m.UPSTREAM,"runId":"1","runAttempt":"2","scheme":"forced","viewport":[390,844],
            "sources":copy.deepcopy(m.SOURCE),"sourceBlobs":copy.deepcopy(m.SOURCE_BLOBS),"executionComplete":True,"complete":False,"passed":False,"failures":[],"requiredFiles":m.files()}
        args=("a"*40,"1","2","forced",(390,844),m.files())
        m.verify_group_identity(receipt,*args,provisional=True)
        with self.assertRaises(AssertionError):m.verify_group_identity(receipt,*args)
        receipt["complete"]=receipt["passed"]=True
        m.verify_group_identity(receipt,*args)
        with self.assertRaises(AssertionError):m.verify_group_identity(receipt,*args,provisional=True)
        receipt["sources"]["official"]["demo"]="replacement"
        with self.assertRaises(AssertionError):m.verify_group_identity(receipt,*args)
        receipt["sources"]=copy.deepcopy(m.SOURCE)
        receipt["sourceBlobs"]["officialComponent"]="b"*40
        with self.assertRaises(AssertionError):m.verify_group_identity(receipt,*args)
        for side in m.SIDES:
            for scheme,forced in (("light",False),("dark",False),("light",True)):
                theme=m.expected_theme(side,scheme,forced)
                m.verify_theme(theme,side,scheme,forced)
                for field in ("mediaDark","forced"):
                    bad={**theme,field:not theme[field]}
                    with self.assertRaises(AssertionError):m.verify_theme(bad,side,scheme,forced)
                field="selected" if side=="official" else "requestedTier"
                with self.assertRaises(AssertionError):m.verify_theme({**theme,field:"wrong"},side,scheme,forced)
