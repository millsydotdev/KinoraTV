"""Deterministic state machine tests, not native or optical evidence."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

spec=importlib.util.spec_from_file_location('popover_comparison',Path(__file__).with_name('popover-comparison.py'))
op=importlib.util.module_from_spec(spec);spec.loader.exec_module(op)


class SettleTest(unittest.TestCase):
    def harness(self,values,*,probe=True,forced=False,clock=None):
        page=Mock();scene=Mock();trigger=Mock();panel=Mock()
        with patch.object(op,'snapshot',side_effect=values) as full, \
             patch.object(op,'readiness',side_effect=lambda v,*_:v['ready']), \
             patch.object(op,'wait_reference_shape',return_value=probe) as light, \
             patch.object(op.time,'monotonic',side_effect=clock or (lambda:0)):
            result=op.settle_capture(page,scene,trigger,panel,True,forced,'open','official')
            return result,full.call_count,light.call_count,page.evaluate.call_count

    def test_cheap_witness_never_substitutes_for_three_full_samples(self):
        same={'ready':True,'canvas':{'sha256':'exact'}}
        value,full,light,frames=self.harness([same,same,same])
        self.assertEqual((value,full,light,frames),(same,3,1,2))

    def test_full_raster_drift_retires_cheap_witness(self):
        old={'ready':True,'canvas':{'sha256':'prior'}}
        current={'ready':True,'canvas':{'sha256':'different'}}
        value,full,light,frames=self.harness([old,current,current,current,current])
        self.assertEqual((value,full,light,frames),(current,5,2,3))

    def test_false_full_readiness_restarts_probe(self):
        old={'ready':False,'canvas':None}
        current={'ready':True,'canvas':{'sha256':'current'}}
        self.assertEqual(self.harness([old,current,current,current])[:3],(current,4,2))

    def test_forced_scope_keeps_original_three_sample_gate(self):
        same={'ready':True,'canvas':None}
        self.assertEqual(self.harness([same,same,same],forced=True),(same,3,0,2))

    def test_shape_failure_and_late_full_remain_hold(self):
        with self.assertRaisesRegex(AssertionError,'shape did not settle'):
            self.harness([],probe=False)
        with self.assertRaisesRegex(AssertionError,'shape witness arrived after deadline'):
            self.harness([],clock=[0,0,8.01])
        with self.assertRaisesRegex(AssertionError,'material receipt arrived after deadline'):
            self.harness([{'ready':True}],clock=[0,0,0,8.01])

    def test_failed_shape_preserves_bounded_diagnostic_without_any_full_sample(self):
        page,scene,trigger,panel=Mock(),Mock(),Mock(),Mock()
        trace=[]
        report={'kind':'reference-shape-probe-only','settled':False,'reason':'deadline','frames':7,
                'readyFrames':0,'longestStable':0,'elapsedMs':7990,'changedCounts':{'canvas':7},
                'samples':[{'frame':7,'ready':False,'changed':['canvas']}]}
        scene.evaluate.return_value=report
        with patch.object(op.time,'monotonic',return_value=0),patch.object(op,'snapshot') as full:
            with self.assertRaisesRegex(AssertionError,'shape did not settle'):
                op.settle_capture(page,scene,trigger,panel,True,False,'open','official',trace)
            full.assert_not_called()
        self.assertEqual(trace,[report])
        self.assertEqual(scene.evaluate.call_args.args[1]['budgetMs'],8000)

    def test_probe_has_no_raster_authority_and_uses_native_frames(self):
        self.assertIn('if(arg.probe)painted={width:canvas.width,height:canvas.height,rect:r}',op.SNAPSHOT)
        self.assertIn('cancelAnimationFrame(raf)',op.PROBE)
        self.assertIn('requestAnimationFrame',op.PROBE)
        self.assertIn('stable>=2',op.PROBE)
        self.assertIn('panelVisible&&value.canvas',op.PROBE)
        self.assertIn('data-glass-card-shadow',op.PROBE)
        self.assertIn('if(retained.length>7)retained.splice(1,1)',op.PROBE)
        self.assertIn("receipt(false,'owner-or-probe-error')",op.PROBE)
        self.assertIn('const key=JSON.stringify(value)',op.PROBE)

    def test_exact_pinned_backer_avatar_is_recorded_as_blocked(self):
        self.assertEqual(op.KNOWN_EXTERNAL.get('https://avatars.githubusercontent.com/f?s=64'),
                         'pinned individual backer avatar; blocked by capture policy')


if __name__=='__main__':
    unittest.main()
