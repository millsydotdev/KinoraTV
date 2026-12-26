"""Authored byte fixtures exercise the exact raw choice witness, not browser evidence."""
import importlib.util
import unittest
from unittest.mock import patch
from PIL import Image, ImageDraw
from pathlib import Path

spec=importlib.util.spec_from_file_location("toast_choice_comparison",Path(__file__).with_name("toast-choice-comparison.py"))
comparison=importlib.util.module_from_spec(spec)
spec.loader.exec_module(comparison)

def rect(left,top,right,bottom):
    return {"left":left,"top":top,"right":right,"bottom":bottom,"width":right-left,"height":bottom-top}

def frame(*,official=False,held=False):
    host=rect(10,10,90,90)
    action=rect(30,30,70,70)
    if official and held:action=rect(30.6,30.6,69.4,69.4)
    return {"host":host,"action":action,"canvas":host,"scroll":[0,0],"dpr":1,
            "actionTransform":"none","actionScale":".97" if official and held else "none",
            "officialActiveScaleClass":official,"active":held,
            "theme":{"path":"/docs/toast" if official else "/prism-controls-lab.html"},
            "paint":{"width":16,"height":16}}

class ExactRawChoiceWitness(unittest.TestCase):
    def setUp(self):
        self.rest=bytes([10,20,30,255]*256)
        self.changed=bytes([40,50,60,255]*256)

    def test_native_choice_uses_current_geometry_not_paint_dimensions(self):
        self.assertEqual(comparison.choice_delta(frame(),frame(held=True),self.rest,self.changed),
                         {"actualCommonAlphaPixels":64,"actualChangedRGBPixels":64})

    def test_pinned_official_centered_active_scale_uses_actual_overlap(self):
        self.assertEqual(comparison.choice_delta(frame(official=True),frame(official=True,held=True),self.rest,self.changed),
                         {"actualCommonAlphaPixels":64,"actualChangedRGBPixels":64})

    def test_refuses_unchanged_transparent_and_truncated_actual_bytes(self):
        for raw in (self.rest,bytes([40,50,60,0]*256),self.changed[:-4]):
            with self.subTest(length=len(raw)),self.assertRaises(AssertionError):
                comparison.choice_delta(frame(),frame(held=True),self.rest,raw)

    def test_refuses_nonofficial_shrunk_or_replaced_canvas_geometry(self):
        held=frame(held=True)
        held["action"]=rect(30.6,30.6,69.4,69.4)
        with self.assertRaises(AssertionError):
            comparison.choice_delta(frame(),held,self.rest,self.changed)
        shifted=frame(held=True);shifted["canvas"]=rect(11,10,91,90)
        with self.assertRaises(AssertionError):
            comparison.choice_delta(frame(),shifted,self.rest,self.changed)

class ExactCompositedChoiceWitness(unittest.TestCase):
    def test_correlated_visible_material_excludes_actual_moving_glyph_region(self):
        host=rect(20,20,80,70);action=rect(30,30,70,60)
        common=dict(host=host,action=action,canvas=host,scroll=[0,0],dpr=1,
                    actionScale="none",actionTransform="none",officialActiveScaleClass=False,
                    active=False,theme={"path":"/prism-controls-lab.html"},
                    paint={"width":60,"height":50,"bounds":host},
                    title={"rects":[rect(21,21,28,30)]},message={"rects":[rect(21,32,28,41)]},
                    label={"rects":[rect(45,40,55,50)]},
                    close={"visible":False,"rect":rect(70,22,78,30)},focusRect=None,focusVisible=False,hover=False)
        focus=dict(common,focusVisible=True,focusRect=rect(26,26,74,64),outlineRGBA=[0,0,0,255],outlineWidth="2px",outlineOffset="2px")
        held=dict(focus,active=True);pointer=dict(common,hover=True)
        states={k:{"sample":v} for k,v in (("pre",common),("focus",focus),("held",held),("pointer-rest",pointer),("pointer-held",dict(pointer,active=True)))}
        pre=Image.new("RGB",(100,100),"white");focused=pre.copy()
        draw=ImageDraw.Draw(focused);draw.rectangle((44,26,56,27),fill="black");draw.rectangle((44,62,56,63),fill="black")
        raw0=Image.new("RGBA",(60,50),"white")
        # Authored unit sentinels, never actual screenshots or renderer proof.
        for material,box in ((True,(37,40,42,49)),(False,(46,41,53,48))):
            pressed=focused.copy();ImageDraw.Draw(pressed).rectangle(box,fill="red")
            pointer_pressed=pre.copy();ImageDraw.Draw(pointer_pressed).rectangle(box,fill="red")
            raw1=raw0.copy();ImageDraw.Draw(raw1).rectangle(tuple(p-20 for p in box),fill="red")
            images={"kinora-pre-viewport.png":pre,"kinora-focus-viewport.png":focused,"kinora-held-viewport.png":pressed,
                    "kinora-pointer-rest-viewport.png":pre,"kinora-pointer-held-viewport.png":pointer_pressed,
                    "kinora-focus-canvas.png":raw0,"kinora-held-canvas.png":raw1,
                    "kinora-pointer-rest-canvas.png":raw0,"kinora-pointer-held-canvas.png":raw1}
            with self.subTest(material=material),patch.object(comparison.Image,"open",side_effect=lambda p:images[p.name].copy()):
                if material:
                    receipt=comparison.viewport_witness(Path("/authored-witness-only"),"kinora",states,True)
                    self.assertGreaterEqual(receipt["keyboardChoice"]["correlatedCurrentRawOpticalPixels"],16)
                    self.assertGreaterEqual(receipt["pointerChoice"]["correlatedCurrentRawOpticalPixels"],16)
                else:
                    with self.assertRaises(AssertionError):
                        comparison.viewport_witness(Path("/authored-witness-only"),"kinora",states,True)

    def test_excludes_before_and_after_actual_glyph_fringe(self):
        before={"label":{"rects":[rect(45,40,55,50)]}}
        after={"label":{"rects":[rect(47,41,57,49)]}}
        self.assertFalse(comparison.outside_choice_glyph(43,39,before,after))
        self.assertFalse(comparison.outside_choice_glyph(58,42,before,after))
        self.assertTrue(comparison.outside_choice_glyph(42,40,before,after))

if __name__=="__main__":
    unittest.main()
