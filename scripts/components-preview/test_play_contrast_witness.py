import unittest
from PIL import Image
from play_contrast_witness import parse_rgb, contrast, exact_core_witness, validate_browser_color_receipt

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
if __name__=='__main__':unittest.main()
