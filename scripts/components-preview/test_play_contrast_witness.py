import unittest
from PIL import Image
from play_contrast_witness import parse_rgb, contrast, exact_core_witness, validate_browser_color_receipt
from play_hit_geometry import assert_native_press_geometry

class TestContrastWitness(unittest.TestCase):
    def test_css_rgb(self):
        self.assertEqual(parse_rgb('rgb(7, 12, 255)'),(7,12,255))
        with self.assertRaises(AssertionError): parse_rgb('rgb(256, 12, 1)')
    def test_browser_receipt_owner_alpha_and_seed_convergence(self):
        source='oklch(0.205 0 none)'
        sample={'serialized':source,'rgba':[23,23,23,255]}
        receipt={'source':source,'colorSpace':'srgb','samples':[sample,sample.copy()]}
        self.assertEqual(validate_browser_color_receipt(source,receipt)['rgb'],[23,23,23])
        for broken in (
            {**receipt,'source':'rgb(0, 0, 0)'},
            {**receipt,'colorSpace':'display-p3'},
            {**receipt,'samples':[sample,{**sample,'rgba':[254,253,252,255]}]},
            {**receipt,'samples':[{**sample,'rgba':[23,23,23,128]}]*2},
        ):
            with self.assertRaises(AssertionError): validate_browser_color_receipt(source,broken)
    def test_threshold_unrounded(self):
        self.assertGreaterEqual(contrast((255,)*3,(118,)*3),4.5)
        self.assertLess(contrast((255,)*3,(119,)*3),4.5)
    def test_invisible_actual_glyph_detected(self):
        a=Image.new('RGB',(5,5),(80,)*3); d=a.copy(); l=a.copy()
        d.putpixel((2,2),(0,)*3); l.putpixel((2,2),(255,)*3)
        r={'left':1,'top':1,'right':4,'bottom':4}
        out=exact_core_witness(a,a,d,l,a,(0,0,5,5),[r])
        self.assertEqual(out['below4_5'],1)
        self.assertEqual(out['worstUnrounded'],1)
        broken=a.copy();broken.putpixel((0,0),(90,)*3)
        with self.assertRaises(AssertionError): exact_core_witness(a,broken,d,l,a,(0,0,5,5),[r])

class TestNativePlayPressGeometry(unittest.TestCase):
    def setUp(self):
        self.stock_rest={"rect":{"width":138.703125,"height":64},"active":False}
        self.stock_held={"rect":{"width":149.799377,"height":69.12},"active":True}
        self.rest={"rect":{"width":138,"height":64},"layout":{"left":20,"top":30,"width":138,"height":64},"active":False}
        self.held={"rect":{"width":149.04,"height":69.12},"layout":{"left":20,"top":30,"width":138,"height":64},"active":True}

    def test_fixed_layout_and_pinned_108_percent_press_scale(self):
        assert_native_press_geometry(self.rest,self.held,self.stock_rest,self.stock_held)

    def test_rejects_native_layout_move(self):
        moved={**self.held,"layout":{**self.held["layout"],"left":21}}
        with self.assertRaisesRegex(AssertionError,'layout left changed'):
            assert_native_press_geometry(self.rest,moved,self.stock_rest,self.stock_held)

    def test_rejects_native_layout_resize(self):
        resized={**self.held,"layout":{**self.held["layout"],"width":139}}
        with self.assertRaisesRegex(AssertionError,'layout width changed'):
            assert_native_press_geometry(self.rest,resized,self.stock_rest,self.stock_held)

    def test_rejects_wrong_transformed_press_scale(self):
        wrong={**self.held,"rect":{"width":143.52,"height":66.56}}
        with self.assertRaisesRegex(AssertionError,'pinned stock delta 11.096px'):
            assert_native_press_geometry(self.rest,wrong,self.stock_rest,self.stock_held)

if __name__=='__main__':unittest.main()
