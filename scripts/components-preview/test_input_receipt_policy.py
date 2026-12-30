"""Authored pure receipt policy tests; not browser evidence."""
import tempfile
import unittest
from pathlib import Path

from PIL import Image
from input_receipt_policy import box, exact_crop, stable_snapshot, paint_geometry, focus_edge_witness, verify_png_inventory, sha, verify_lab_view_receipt, verify_ordinary_lab_order

def rect(l,t,r,b):return {"left":l,"top":t,"right":r,"bottom":b,"width":r-l,"height":b-t}

class InputReceiptPolicy(unittest.TestCase):
    def test_unclamped_geometry_refuses_even_small_overflow_and_crop_contains_every_owner(self):
        self.assertEqual(exact_crop([rect(10.2,12.4,70.1,30.7),rect(4,20,90,60)],100,80),(4,12,90,60))
        for r in (rect(-.001,1,30,20),rect(10,20,100.001,40),rect(10,20,30,80.001),rect(10,5,10,20)):
            with self.assertRaises(AssertionError):exact_crop([r],100,80)
        with self.assertRaises(AssertionError):box(rect(1,1,44,45),100,80,44,44)

    def test_post_capture_owner_value_geometry_and_error_state_cannot_drift(self):
        a={"owner":True,"value":"bad","field":rect(4,8,80,52),"error":rect(4,55,60,74),"paint":{"hash":5}}
        opts={"rect_keys":("field","error"),"state_keys":("owner","value","paint")}
        self.assertTrue(stable_snapshot(a,dict(a),**opts))
        for b in ({**a,"owner":False},{**a,"value":"other"},{**a,"paint":{"hash":6}},
                  {**a,"field":rect(4.3,8,80.3,52)},{**a,"error":rect(4,55.3,60,74.3)}):
            self.assertFalse(stable_snapshot(a,b,**opts))

    def test_live_canvas_pixels_do_not_define_stability_but_canvas_geometry_does(self):
        a={"owner":True,"paintGeometry":paint_geometry({"pixels":100,"hash":11,"width":80,"height":40,
          "expectedWidth":80,"expectedHeight":40,"rect":rect(10,20,90,60)})}
        b={"owner":True,"paintGeometry":paint_geometry({"pixels":103,"hash":22,"width":80,"height":40,
          "expectedWidth":80,"expectedHeight":40,"rect":rect(10,20,90,60)})}
        self.assertTrue(stable_snapshot(a,b,rect_keys=(),state_keys=("owner","paintGeometry")))
        changed={"owner":True,"paintGeometry":paint_geometry({"pixels":100,"hash":11,"width":81,"height":40,
          "expectedWidth":81,"expectedHeight":40,"rect":rect(10,20,91,60)})}
        self.assertFalse(stable_snapshot(a,changed,rect_keys=(),state_keys=("owner","paintGeometry")))

    def test_focus_requires_contiguous_edge_and_static_adjacent_backing(self):
        before=Image.new("RGB",(120,100),(42,42,42))
        actor=rect(20,20,100,70)
        contiguous=before.copy()
        for x in range(45,55):contiguous.putpixel((x,20),(80,80,80))
        self.assertTrue(focus_edge_witness(before,contiguous,actor,actor,[0,0],[0,0])["qualified"])
        dispersed=before.copy()
        for x in range(42,78,3):dispersed.putpixel((x,20),(80,80,80))
        self.assertFalse(focus_edge_witness(before,dispersed,actor,actor,[0,0],[0,0])["qualified"])
        # A visible line disappearing into the unchanged backing is not focus.
        self.assertFalse(focus_edge_witness(contiguous,before,actor,actor,[0,0],[0,0])["qualified"])
        moving=contiguous.copy()
        for x in range(40,80):moving.putpixel((x,12),(80,80,80))
        self.assertFalse(focus_edge_witness(before,moving,actor,actor,[0,0],[0,0])["qualified"])
        self.assertFalse(focus_edge_witness(before,contiguous,actor,rect(20,21,100,71),[0,0],[0,0])["qualified"])
        self.assertFalse(focus_edge_witness(before,contiguous,actor,actor,[0,0],[0,1])["qualified"])

    def test_exact_png_inventory_bytes_dimensions_and_diagnostic_separation(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);a=root/"a.png";b=root/"b.png"
            Image.new("RGB",(12,8)).save(a)
            Image.new("RGB",(4,6)).save(b)
            Image.new("RGB",(1,1)).save(root/"diagnostic-fail.png")
            expected={"a.png":(12,8),"b.png":(4,6)};hashes={"a.png":sha(a),"b.png":sha(b)}
            verify_png_inventory(root,expected,hashes)
            with self.assertRaises(AssertionError):verify_png_inventory(root,{"a.png":(11,8),"b.png":(4,6)},hashes)
            with self.assertRaises(AssertionError):verify_png_inventory(root,expected,{**hashes,"a.png":"0"*64})
            extra=root/"c.png";Image.new("RGB",(1,1)).save(extra)
            with self.assertRaises(AssertionError):verify_png_inventory(root,expected,hashes)
            extra.unlink();b.unlink()
            with self.assertRaises(AssertionError):verify_png_inventory(root,expected,hashes)

    def test_exact_ordinary_and_isolated_mount_native_tab_and_material_receipt(self):
        import copy
        origin="http://127.0.0.1:4201"
        ordinary={"url":origin+"/prism-controls-lab.html","study":None,"mainCount":1,"studyCount":1,
                  "emailNative":True,"submitNative":True,"clearNative":True,"selectCount":6,
                  "otherSamples":[1,1,1],"directChildren":10,
                  "ordinaryOrder":{"directChild":True,"outsideSamples":True,"uniqueStudy":True,
                    "onePlaybackControls":True,"playbackBefore":True,
                    "oneSelectionControls":True,"selectionAfter":True}}
        isolated={**ordinary,"url":origin+"/prism-controls-lab.html?study=input","study":"input","selectCount":2,
                  "otherSamples":[0,0,0],"directChildren":3,"ordinaryPosition":None}
        appearance={"current":True,"choice":"light","selectedTheme":"light","selectedTier":"full",
                    "requestedTier":"full","effectiveTier":"solid","effectiveToken":"solid"}
        empty={"owner":True,"focused":False,"focusVisible":False,"scroll":[0,0],"form":rect(1,2,80,90),"appearance":appearance}
        focus={**empty,"focused":True,"focusVisible":True}
        case={"ordinaryLab":ordinary,"isolatedLab":isolated,"nativeTabEntry":focus,
              "captures":{"original-empty":{"native":empty,"after":empty},"keyboard-focus":{"native":focus,"after":focus},
                          "clear-ready":{"native":{"appearance":appearance},"after":{"appearance":appearance}}}}
        verify_lab_view_receipt(case,origin,"light","solid")
        for mutation in (
            lambda c:c["ordinaryLab"].update(selectCount=2),
            lambda c:c["isolatedLab"].update(url=origin+"/prism-controls-lab.html"),
            lambda c:c["isolatedLab"].update(clearNative=False),
            lambda c:c["nativeTabEntry"].update(scroll=[0,1]),
            lambda c:c["captures"]["keyboard-focus"]["native"].update(form=rect(1,3,80,91)),
            lambda c:c["captures"]["clear-ready"]["after"]["appearance"].update(effectiveToken="full"),
        ):
            wrong=copy.deepcopy(case)
            mutation(wrong)
            with self.assertRaises(AssertionError):verify_lab_view_receipt(wrong,origin,"light","solid")

    def test_ordinary_order_allows_only_the_source_backed_intervening_lab_sibling(self):
        source_order={"directChild":True,"outsideSamples":True,"uniqueStudy":True,
                      "onePlaybackControls":True,"playbackBefore":True,
                      "oneSelectionControls":True,"selectionAfter":True}
        verify_ordinary_lab_order(source_order)
        for key in source_order:
            altered={**source_order,key:False}
            with self.assertRaises(AssertionError):verify_ordinary_lab_order(altered)
        with self.assertRaises(AssertionError):verify_ordinary_lab_order({**source_order,"adjacent":True})

if __name__=="__main__":unittest.main()
