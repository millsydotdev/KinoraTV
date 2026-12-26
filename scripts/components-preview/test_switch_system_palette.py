import unittest
from copy import deepcopy
from switch_system_palette import computed_rgba, opaque_rgb, composite_over_opaque, solid_gradient_color, forced_compact_transition


class ForcedPaletteTest(unittest.TestCase):
    def test_actual_hosted_translucent_role_composites_over_witnessed_canvas(self):
        highlight = computed_rgba('rgba(5, 0, 73, 0.8)')
        self.assertEqual(highlight, (5., 0., 73., .8))
        self.assertEqual(composite_over_opaque(highlight, [255, 255, 255]), [55, 51, 109])
        self.assertEqual(composite_over_opaque(highlight, [0, 0, 0]), [4, 0, 58])
        with self.assertRaises(AssertionError):
            opaque_rgb('rgba(5, 0, 73, 0.8)')

    def test_exact_uniform_role_and_nested_alpha(self):
        color = solid_gradient_color('linear-gradient(rgba(5, 0, 73, 0.8), rgba(5, 0, 73, 0.8))')
        # Exact hosted 18d1eba forced Chromium computed backgroundImage.
        observed = 'linear-gradient(rgba(5, 0, 73, 0.8), rgba(5, 0, 73, 0.8)), none'
        self.assertEqual(solid_gradient_color(observed), color)
        rail = composite_over_opaque(solid_gradient_color(observed), [255, 255, 255])
        self.assertEqual(rail, [55, 51, 109])
        self.assertEqual(composite_over_opaque(computed_rgba('rgba(255, 255, 255, 0.5)'), rail), [155, 153, 182])
        self.assertEqual(opaque_rgb('#fff'), [255, 255, 255])
        self.assertEqual(opaque_rgb('rgba(12, 34, 56, 1)'), [12, 34, 56])

    def test_forced_compact_requires_actual_reciprocal_motion_and_painted_roles(self):
        # Exact values from hosted 3b2dc6a forced compact report
        # (initial, actual click, actual keyboard return). The old sampled
        # ancestor had the same computed Canvas background and geometry.
        palette={'computed':{'Canvas':'rgb(255, 255, 255)','ButtonText':'rgb(0, 0, 0)','Highlight':'rgba(5, 0, 73, 0.8)','HighlightText':'rgb(255, 255, 255)'},
            'painted':{'Canvas':[255,255,255],'ButtonText':[0,0,0],'Highlight':[55,51,109],'HighlightText':[255,255,255]}}
        def capture(on):
            rail,knob=(palette['painted']['Highlight'],palette['painted']['HighlightText']) if on else (palette['painted']['Canvas'],palette['painted']['ButtonText'])
            return {'settled':{'checked':on,'kind':'native-css','samples':3,'faces':[{'background':'rgb(255, 255, 255)','x':95,'width':40}]},
                'rolePixels':{'geometry':{'kind':'compact','forced':True,'on':on,'thumbVisible':True,
                    'trackForced':'none','thumbForced':'none','gap':22,'track':[805,441.953125,40,22],
                    'thumb':[827 if on else 809,445.953125,14,14]},
                    'rail':rail.copy(),'knob':knob.copy(),'expectedRail':rail.copy(),'expectedKnob':knob.copy(),
                    'railChannelDelta':0,'knobChannelDelta':0,'contrast':11.309774587047812 if on else 21.,
                    'independentSystemPalette':deepcopy(palette)}}
        initial,on,returned=capture(False),capture(True),capture(False)
        self.assertEqual(initial['settled']['faces'],on['settled']['faces'])
        receipt=forced_compact_transition(initial,on,returned)
        self.assertEqual((receipt['travel'],receipt['returnTravel']),(18,-18))
        self.assertEqual((receipt['railChannelChange'],receipt['knobChannelChange']),(204,255))
        for target,key,value in [
            ('on','thumb',[809,445.953125,14,14]),('returned','thumb',[827,445.953125,14,14]),
            ('on','rail',[255,255,255]),('on','knob',[0,0,0]),('returned','on',True),
        ]:
            with self.subTest(target=target,key=key),self.assertRaises(AssertionError):
                a,b,c=deepcopy((initial,on,returned))
                witness=(b if target=='on' else c)['rolePixels']
                (witness['geometry'] if key in ('thumb','on') else witness)[key]=value
                forced_compact_transition(a,b,c)

    def test_reject_arbitrary_or_invalid_computed_paint(self):
        for invalid in ('rgb(1,2,3,.8)', 'rgba(1,2,3)', 'rgba(1,2,3,1.2)', 'rgba(256,2,3,.5)', 'rgba(1,2,3,nan)', 'red', 'rgb(1,2,3) extra'):
            with self.subTest(invalid=invalid), self.assertRaises(AssertionError):
                computed_rgba(invalid)
        for invalid in ('linear-gradient(rgb(1,2,3), rgb(2,2,3))', 'linear-gradient(to right, rgb(1,2,3), rgb(1,2,3))', 'linear-gradient(rgb(1,2,3),rgb(1,2,3)), url(a)', 'linear-gradient(rgb(1,2,3),rgb(1,2,3)), none, none', 'none, linear-gradient(rgb(1,2,3),rgb(1,2,3))', 'linear-gradient(rgb(1,2,3),rgb(1,2,3)), linear-gradient(rgb(1,2,3),rgb(1,2,3))', 'linear-gradient(rgb(1,2,3),rgb(1,2,3)), none extra'):
            with self.subTest(invalid=invalid), self.assertRaises(AssertionError):
                solid_gradient_color(invalid)


if __name__ == '__main__':
    unittest.main()
