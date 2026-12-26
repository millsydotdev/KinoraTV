import tempfile
import unittest
from pathlib import Path
from PIL import Image
from component_evidence_receipts import actual_crop, png_receipt, inventory_complete, atomic_checkpoint, contained_items, reciprocal_forced_selection, forced_focus_witness


class EvidenceReceiptsTests(unittest.TestCase):
    def test_unclipped_geometry_includes_focus_and_canvas(self):
        rect = {"left": 10.2, "top": 20.1, "right": 45.1, "bottom": 70.2}
        focus = {"left": 8.2, "top": 18.1, "right": 48.5, "bottom": 73.2}
        self.assertEqual(actual_crop([rect, focus], (100, 100)), (8, 18, 49, 74))
        for invalid in [{**rect, "left": -1}, {**rect, "bottom": 110}, {**rect, "right": float("inf")}, {**rect, "right": 10.2}]:
            with self.assertRaises(ValueError):
                actual_crop([invalid], (100, 100))

    def test_exact_png_inventory_and_changed_bytes(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            image = out / "official-rest.png"
            Image.new("RGB", (32, 20), "white").save(image)
            receipt = png_receipt(image)
            self.assertEqual(receipt["size"], [32, 20])
            self.assertTrue(inventory_complete(out, [image.name], {image.name: receipt}))
            self.assertFalse(inventory_complete(out, [image.name, "missing.png"], {image.name: receipt}))
            self.assertFalse(inventory_complete(out, [image.name, image.name], {image.name: receipt}))
            Image.new("RGB", (32, 20), "black").save(image)
            self.assertFalse(inventory_complete(out, [image.name], {image.name: receipt}))
            fresh = png_receipt(image)
            Image.new("RGB", (1, 1), "white").save(out / "diagnostic.png")
            self.assertFalse(inventory_complete(out, [image.name], {image.name: fresh}))
            image.write_bytes(b"not a PNG")
            with self.assertRaises(ValueError):
                png_receipt(image)

    def test_containment_rejects_hidden_label_clip_and_overlapping_items(self):
        group={"left":0,"top":0,"right":100,"bottom":40}
        a={"rect":{"left":0,"top":0,"right":50,"bottom":40},"labels":[{"left":10,"top":12,"right":40,"bottom":28}]}
        b={"rect":{"left":50,"top":0,"right":100,"bottom":40},"labels":[{"left":60,"top":12,"right":90,"bottom":28}]}
        self.assertTrue(contained_items(group,[a,b]))
        self.assertFalse(contained_items(group,[{**a,"labels":[]}]))
        self.assertFalse(contained_items(group,[{**a,"labels":[{**a["labels"][0],"left":-1}]}]))
        self.assertFalse(contained_items(group,[a,{**b,"rect":{**b["rect"],"left":48}}]))
        self.assertFalse(contained_items(group,[a,{**b,"rect":{**b["rect"],"right":101}}]))

    def test_forced_color_requires_reciprocal_actual_label_free_edge_difference(self):
        from PIL import ImageDraw
        def item(label,left):
            return {"label":label,"hover":False,"active":False,
                    "rect":{"left":left,"top":0,"right":left+50,"bottom":40},
                    "labels":[{"left":left+10,"top":12,"right":left+40,"bottom":28}]}
        frame={"rect":{"left":0,"top":0,"right":100,"bottom":40},"items":[item("Week",0),item("Month",50)],"focus":None}
        rest=Image.new("RGB",(100,40),"white")
        selected=rest.copy()
        ImageDraw.Draw(rest).rectangle((0,0,49,39),outline="blue",width=2)
        ImageDraw.Draw(selected).rectangle((50,0,99,39),outline="blue",width=2)
        self.assertTrue(reciprocal_forced_selection(rest,selected,frame,frame)["qualified"])
        self.assertFalse(reciprocal_forced_selection(rest,rest,frame,frame)["qualified"])
        hovered={**frame,"items":[{**frame["items"][0],"hover":True},frame["items"][1]]}
        with self.assertRaises(ValueError):
            reciprocal_forced_selection(rest,selected,hovered,frame)

    def test_forced_focus_requires_actual_same_selected_pixels(self):
        from PIL import ImageDraw
        item={"label":"Month","hover":False,"active":False,
              "rect":{"left":20,"top":20,"right":70,"bottom":60},
              "labels":[{"left":30,"top":32,"right":60,"bottom":48}]}
        rest={"selected":["Month"],"items":[item],"focus":None}
        focused={**rest,"focus":{"label":"Month","visible":True,"width":2,"offset":2}}
        source=Image.new("RGB",(100,90),"white")
        drawn=source.copy()
        ImageDraw.Draw(drawn).rectangle((16,16,73,63),outline="blue",width=2)
        self.assertTrue(forced_focus_witness(source,drawn,rest,focused,"Month")["qualified"])
        self.assertFalse(forced_focus_witness(source,source,rest,focused,"Month")["qualified"])
        self.assertFalse(forced_focus_witness(source,Image.new("RGB",(100,90),"blue"),rest,focused,"Month")["qualified"])
        changed={**focused,"selected":["Year"]}
        with self.assertRaises(ValueError):
            forced_focus_witness(source,drawn,rest,changed,"Month")

    def test_progress_checkpoint_replaces_not_appends(self):
        import json
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "report.json"
            atomic_checkpoint(path, {"complete": False, "captures": ["one"]})
            atomic_checkpoint(path, {"complete": True, "captures": ["one", "two"]})
            self.assertEqual(json.loads(path.read_text()), {"complete": True, "captures": ["one", "two"]})
            self.assertFalse(path.with_suffix(".tmp").exists())


if __name__ == "__main__":
    unittest.main()
