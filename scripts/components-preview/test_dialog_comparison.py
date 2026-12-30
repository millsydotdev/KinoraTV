"""Pure evidence math regressions; never substitute for a browser scene."""
import importlib.util
import unittest
import json
import tempfile
import shutil
import subprocess
from pathlib import Path
from PIL import Image

spec=importlib.util.spec_from_file_location("dialog_comparison",Path(__file__).with_name("dialog-comparison.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class DialogEvidenceMath(unittest.TestCase):
    def test_snapshot_javascript_parses(self):
        node=shutil.which("node")
        if not node:
            self.skipTest("Node.js is unavailable; browser comparator syntax was not checked")
        result=subprocess.run([node,"--check","-"],input=f"const snapshot = {m.SNAPSHOT};\n",text=True,capture_output=True)
        self.assertEqual(result.returncode,0,result.stderr)

    def test_kinora_uses_the_dedicated_dev_rename_board_fixture(self):
        self.assertEqual(m.SOURCE["kinora"],{
            "path":"/prism-controls-lab.html?study=component-parity&family=dialog",
            "demo":"main[data-parity-family=dialog][data-parity-route=rename-board]",
            "trigger":"Spring launch","title":"Rename Board",
            "description":"Everyone on the team will see the new name.",
            "field":"Board name","commit":"Save"})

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
        files=m.expected_files()
        self.assertEqual(len(files),35)
        self.assertEqual(len(set(files)),35)
        for state in m.STATES:
            self.assertIn(f"{state}-side-by-side.png",files)
            for side in m.SIDES:
                self.assertIn(f"{side}-{state}.png",files)
                self.assertIn(f"{side}-{state}-viewport.png",files)
    def test_actual_pixel_delta_not_file_metadata(self):
        a=Image.new("RGB",(12,12),(0,0,0))
        b=a.copy();b.putpixel((4,4),(12,0,0));b.putpixel((3,3),(11,0,0))
        self.assertEqual(m.difference(a,b,(0,0,12,12)),1)
        self.assertEqual(m.difference(a,b,(0,0,3,3)),0)
    def test_containment_and_overlap(self):
        r={"left":0,"top":0,"right":10,"bottom":10}
        a={"left":1,"top":1,"right":5,"bottom":5}
        b={"left":4,"top":4,"right":7,"bottom":7}
        self.assertTrue(m.contained(a,r))
        self.assertFalse(m.contained({**a,"right":12},r))
        self.assertFalse(m.overlap(a,b))
        self.assertTrue(m.overlap(a,{**b,"left":2,"top":2}))

    def test_zero_area_canvas_is_only_admitted_with_explicit_hidden_receipt(self):
        hidden={"width":300,"height":150,"rect":{"left":4,"top":8,"right":4,"bottom":8,"width":0,"height":0},
                "styleVisible":True,"layoutBoxes":1,"display":"block","visibility":"visible","opacity":"1"}
        self.assertIsNone(m.validate_hidden_canvases([hidden]))
        painted={**hidden,"rect":{"left":4,"top":8,"right":24,"bottom":28,"width":20,"height":20}}
        with self.assertRaisesRegex(AssertionError,"misclassified as hidden"):
            m.validate_hidden_canvases([painted])
        with self.assertRaises(AssertionError):m.finite_rect(hidden["rect"],True)

    def test_new_focus_not_disappearance_or_changed_backing(self):
        before=Image.new("RGB",(60,60),(240,240,240))
        after=before.copy()
        rect={"left":15,"top":15,"right":45,"bottom":45}
        for x in range(23,37):after.putpixel((x,13),(20,20,20))
        self.assertTrue(m.focus_edge_witness(before,after,rect,rect)["qualified"])
        self.assertFalse(m.focus_edge_witness(after,before,rect,rect)["qualified"])
        for y in range(0,11):
            for x in range(23,37):after.putpixel((x,y),(20,20,20))
        self.assertFalse(m.focus_edge_witness(before,after,rect,rect)["qualified"])
    def test_group_exact_pixels_and_identity(self):
        # Pure authored verifier fixture, not app/browser evidence.
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);viewport=(390,844);sha="a"*40
            report={"kinoraSha":sha,"officialSha":m.UPSTREAM,"runId":"1","runAttempt":"2","scheme":"light","viewport":list(viewport),"executionComplete":True,"complete":True,"passed":True,"failures":[],"requiredFiles":m.expected_files(),"artifactSha256":{},"cases":{}}
            def rect(l,t,r,b):return {"left":l,"top":t,"right":r,"bottom":b,"width":r-l,"height":b-t}
            def action(r,focus=False,label=None,value=None,icons=None):
                return {"rect":r,"hit":True,"focusVisible":focus,"ariaLabel":label,"value":value,"inputFits":True,"icons":icons or []}
            def label(text,r):
                return {"text":text,"owner":r,"rects":[r]}
            for side,color in (("official",(255,0,0)),("kinora",(0,0,255))):
                spec=m.SOURCE[side];row={"functional":True,"steps":["cancel","outside","escape","apply","reopened-applied"],"blocked":[],"pageErrors":[],"captures":{}}
                report["cases"][side]=row
                for state in m.STATES:
                    full=root/f"{side}-{state}-viewport.png";crop=root/f"{side}-{state}.png"
                    opened=state in ("open","keyboard-focus");focus=state=="keyboard-focus"
                    im=Image.new("RGB",viewport,"white");im.putpixel((2,2),color)
                    vp={"width":390,"height":844,"clientWidth":390,"docWidth":390,"bodyWidth":390}
                    if opened:
                        panel=rect(50,200,340,500)
                        field=rect(80,300,300,344);cancel=rect(80,400,170,444);commit=rect(200,400,300,444)
                        actions=[action(field,label=spec["field"],value=""),action(cancel),action(commit,focus)]
                        labels=[label(spec["title"],rect(80,210,200,230)),label(spec["description"],rect(80,245,250,265)),label("Cancel",rect(90,410,160,430)),label(spec["commit"],rect(210,410,290,430))]
                        actual={"viewport":vp,"rect":panel,"actions":actions,"labels":labels,"modal":"true","labelledBy":"title","describedBy":"desc","ariaTitleIdCount":1,"ariaDescriptionIdCount":1,"focusInside":True,"scene":{"same":True},"canvas":[{"width":290,"height":300,"count":10,"rect":panel,"alpha":panel,"sha256":"a"*64}],"hiddenCanvases":[]}
                        if focus:
                            for x in range(230,270):im.putpixel((x,398),(0,0,0))
                    else:
                        trigger=rect(80,300,300,344);actual={"viewport":vp,"rect":trigger,"actions":[action(trigger)],"labels":[label(spec["trigger"],rect(90,310,280,330))],"scene":{"same":True},"canvas":[],"hiddenCanvases":[]}
                    im.save(full);im.save(crop)
                    row["captures"][state]={"bounds":[0,0,*viewport],"actual":actual,"canvasAlphaBeyondViewport":[],"viewportSha256":m.sha_file(full),"cropSha256":m.sha_file(crop)}
                with Image.open(root/f"{side}-open-viewport.png") as before,Image.open(root/f"{side}-keyboard-focus-viewport.png") as after:
                    row["focusEdgeWitness"]=m.focus_edge_witness(before,after,commit,commit)
                self.assertTrue(row["focusEdgeWitness"]["qualified"])
            for state in m.STATES:m.compose(root,state)
            def write():
                report["artifactSha256"]={name:m.sha_file(root/name) for name in m.expected_files()}
                (root/"dialog-comparison-report.json").write_text(json.dumps(report))
            write();self.assertTrue(m.verify_group(root,sha,"1","2","light",390))
            with self.assertRaises(AssertionError):m.verify_group(root,sha,"1","3","light",390)
            row=report["cases"]["official"];capture=row["captures"]["open"]["actual"]
            capture["ariaTitleIdCount"]=2;write()
            with self.assertRaises(AssertionError):m.verify_group(root,sha,"1","2","light",390)
            capture["ariaTitleIdCount"]=1
            original_canvas=capture["canvas"][0];capture["canvas"][0]={**original_canvas,"rect":rect(-1,200,340,500),"alpha":rect(-1,200,340,500)};write()
            with self.assertRaises(AssertionError):m.verify_group(root,sha,"1","2","light",390)
            capture["canvas"][0]=original_canvas
            original_witness=row["focusEdgeWitness"];row["focusEdgeWitness"]={"qualified":True,"lines":[]};write()
            with self.assertRaises(AssertionError):m.verify_group(root,sha,"1","2","light",390)
            row["focusEdgeWitness"]=original_witness;write()
            p=root/"open-side-by-side.png"
            with Image.open(p) as source:bad=source.copy()
            bad.putpixel((20,40),(0,255,0));bad.save(p);write()
            with self.assertRaises(AssertionError):m.verify_group(root,sha,"1","2","light",390)
