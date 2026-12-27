"""Regression tests for identity-bound detached WebGL host compositing."""
import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from renderer_readiness import has_visible_host_composite


def context(**overrides):
    value = {
        "index": 0,
        "created": True,
        "lost": False,
        "draws": 3,
        "drawingBufferWidth": 320,
        "drawingBufferHeight": 80,
        "sourceConnected": False,
    }
    value.update(overrides)
    return value


def composite(**overrides):
    value = {
        "sourceContextIndex": 0,
        "sourceDrawsAtComposite": 2,
        "successful": True,
        "destinationConnected": True,
        "destinationVisible": True,
        "ownedByExpectedGroup": True,
        "insideExpectedRoot": True,
    }
    value.update(overrides)
    return value


class RendererReadinessTests(unittest.TestCase):
    def test_detached_drawn_source_passes_only_after_exact_visible_host_composite(self):
        source = context()
        self.assertFalse(has_visible_host_composite(True, [source], []))
        self.assertTrue(has_visible_host_composite(True, [source], [composite()]))

    def test_unrelated_visible_canvas_cannot_qualify(self):
        source = context()
        self.assertFalse(has_visible_host_composite(True, [source], [composite(sourceContextIndex=9)]))

    def test_composite_must_be_successful_current_and_owned(self):
        source = context()
        for bad in (
            composite(successful=False),
            composite(sourceDrawsAtComposite=0),
            composite(sourceDrawsAtComposite=4),
            composite(destinationConnected=False),
            composite(destinationVisible=False),
            composite(ownedByExpectedGroup=False),
            composite(insideExpectedRoot=False),
        ):
            with self.subTest(bad=bad):
                self.assertFalse(has_visible_host_composite(True, [source], [bad]))

    def test_host_marker_and_actual_gl_draw_are_required(self):
        valid = composite()
        self.assertFalse(has_visible_host_composite(False, [context()], [valid]))
        self.assertFalse(has_visible_host_composite(True, [context(draws=0)], [valid]))
        self.assertFalse(has_visible_host_composite(True, [context(lost=True)], [valid]))
        self.assertFalse(has_visible_host_composite(True, [context(drawingBufferWidth=0)], [valid]))


if __name__ == "__main__":
    unittest.main()
