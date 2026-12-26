import unittest
from switch_system_palette import computed_rgba, opaque_rgb, composite_over_opaque, solid_gradient_color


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

    def test_reject_arbitrary_or_invalid_computed_paint(self):
        for invalid in ('rgb(1,2,3,.8)', 'rgba(1,2,3)', 'rgba(1,2,3,1.2)', 'rgba(256,2,3,.5)', 'rgba(1,2,3,nan)', 'red', 'rgb(1,2,3) extra'):
            with self.subTest(invalid=invalid), self.assertRaises(AssertionError):
                computed_rgba(invalid)
        for invalid in ('linear-gradient(rgb(1,2,3), rgb(2,2,3))', 'linear-gradient(to right, rgb(1,2,3), rgb(1,2,3))', 'linear-gradient(rgb(1,2,3),rgb(1,2,3)), url(a)', 'linear-gradient(rgb(1,2,3),rgb(1,2,3)), none, none', 'none, linear-gradient(rgb(1,2,3),rgb(1,2,3))', 'linear-gradient(rgb(1,2,3),rgb(1,2,3)), linear-gradient(rgb(1,2,3),rgb(1,2,3))', 'linear-gradient(rgb(1,2,3),rgb(1,2,3)), none extra'):
            with self.subTest(invalid=invalid), self.assertRaises(AssertionError):
                solid_gradient_color(invalid)


if __name__ == '__main__':
    unittest.main()
