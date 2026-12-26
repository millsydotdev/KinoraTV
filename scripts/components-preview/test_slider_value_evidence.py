"""Focused value evidence policy regressions; no real-browser qualification."""
import asyncio
import unittest
from pathlib import Path

from slider_value_evidence import (
    ValueAdmissionFailure, ProtocolSampleTimeout, ProtocolSampleFailure,
    bounded_protocol, protocol_sample,
    admit_value,
    coherent_value,
    retain_failure_diagnostic,
)


class FixtureTimeout(Exception):
    pass


class Clock:
    def __init__(self):
        self.seconds = 0.0

    def __call__(self):
        return self.seconds

    def sleep(self, seconds):
        self.seconds += seconds


def sample(value, which="official", text=None):
    step = "1" if which == "official" else "5"
    return {
        "pinCurrent": True, "pinToken": "fixture-native-pin",
        "native": True, "connected": True, "tag": "INPUT", "type": "range",
        "disabled": False, "readOnly": False, "focused": True,
        "value": value, "valueAsNumber": value, "valueRaw": str(value),
        "min": 0, "max": 100, "step": step, "minRaw": "0", "maxRaw": "100",
        "stepRaw": step, "ariaText": text, "ariaNow": None,
        "ariaMin": None, "ariaMax": None,
    }


class SliderValueEvidence(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.record = {"captures": {}}
        self.checkpoints = []
        self.reads = []

    def admit(self, read, expected=41, which="official"):
        def sampler(*, timeout):
            self.reads.append(timeout)
            return read()

        return admit_value(
            sampler, expected, "ArrowRight", which=which, record=self.record,
            checkpoint=lambda: self.checkpoints.append(self.clock()),
            timeout_error=FixtureTimeout, require_focus=True,
            clock=self.clock, sleep=self.clock.sleep,
        )

    def test_optional_official_text_but_present_stale_and_missing_sample_field_refuse(self):
        self.assertTrue(coherent_value(sample(41), 41, "official", True))
        self.assertTrue(coherent_value(sample(41, text="41"), 41, "official", True))
        self.assertFalse(coherent_value(sample(41, text="40"), 41, "official", True))
        self.assertFalse(coherent_value(sample(41, text=""), 41, "official", True))
        missing = sample(41)
        del missing["ariaText"]
        self.assertFalse(coherent_value(missing, 41, "official", True))
        self.assertFalse(coherent_value(dict(sample(41), ariaNow="40"), 41, "official", True))
        self.assertFalse(coherent_value(dict(sample(41), focused=False), 41, "official", True))

    def test_kinora_actual_percent_is_not_optional(self):
        self.assertTrue(coherent_value(sample(45, "kinora", "45%"), 45, "kinora", True))
        for stale in (None, "45", "40%", ""):
            self.assertFalse(coherent_value(sample(45, "kinora", stale), 45, "kinora", True))

    def test_exact_three_consecutive_samples_without_deadline_relaxation(self):
        states = iter([sample(41), sample(41, text="41"), sample(41, text="41"), sample(41, text="41")])
        self.assertEqual(self.admit(lambda: next(states))["ariaText"], "41")
        transition = self.record["valueTransitions"][0]
        self.assertEqual([x["consecutive"] for x in transition["samples"]], [1, 1, 2, 3])
        self.assertEqual(transition["budgetMs"], 2500)
        self.assertEqual(transition["outcome"], "admitted")
        self.assertTrue(transition["admitted"])
        self.assertEqual(len(self.reads), 4)
        self.assertAlmostEqual(self.reads[0], 2500)
        self.assertLess(self.reads[-1], self.reads[0])
        self.assertEqual(len(self.checkpoints), 1)

    def test_persistent_present_stale_aria_is_semantic_mismatch_and_no_admission(self):
        with self.assertRaises(ValueAdmissionFailure) as raised:
            self.admit(lambda: sample(41, text="40"))
        transition = raised.exception.transition
        self.assertEqual(transition["outcome"], "semantic-mismatch")
        self.assertFalse(transition["admitted"])
        self.assertTrue(transition["samples"])
        self.assertTrue(all(not row["coherent"] for row in transition["samples"]))
        self.assertEqual(transition["samples"][-1]["native"]["ariaText"], "40")
        self.assertLessEqual(self.clock(), 2.5)
        self.assertEqual(len(self.checkpoints), 1)

    def test_protocol_timeout_no_samples_diagnostic_never_counts_as_admitted(self):
        def timeout():
            self.clock.sleep(2.5)
            raise FixtureTimeout("fixture pinned protocol exceeded existing bound")

        with self.assertRaises(ValueAdmissionFailure) as raised:
            self.admit(timeout)
        transition = raised.exception.transition
        self.assertEqual(transition["outcome"], "protocol-timeout")
        self.assertEqual(transition["samples"], [])
        self.assertEqual(len(self.reads), 1)
        self.assertFalse(transition["admitted"])
        self.assertEqual(transition["budgetMs"], 2500)
        seen = []
        diagnostic = retain_failure_diagnostic(
            lambda path: seen.append(path) or b"authored callback bytes",
            Path("/disposable-evidence"), "dark-official", self.record, raised.exception,
        )
        self.assertEqual(seen, [Path("/disposable-evidence/diagnostic-dark-official-value-admission-01.png")])
        self.assertTrue(diagnostic["captured"])
        self.assertTrue(diagnostic["postAdmissionFailure"])
        self.assertFalse(diagnostic["qualified"])
        self.assertEqual(diagnostic["outcome"], "protocol-timeout")
        self.assertEqual(self.record["captures"], {})
        self.assertFalse(transition["admitted"])
        self.assertEqual(len(self.reads), 1)
        self.assertNotEqual(diagnostic["file"], "dark-official-value-40.png")

    def test_diagnostic_capture_failure_does_not_promote_or_replace_primary_failure(self):
        with self.assertRaises(ValueAdmissionFailure) as raised:
            self.admit(lambda: sample(41, text="40"))

        def fail(_path):
            raise RuntimeError("authored screenshot failure")

        result = retain_failure_diagnostic(fail, Path("/disposable-evidence"), "light-official", self.record, raised.exception)
        self.assertFalse(result["captured"])
        self.assertFalse(result["qualified"])
        self.assertEqual(result["captureFailure"], "RuntimeError")
        self.assertEqual(raised.exception.transition["outcome"], "semantic-mismatch")
        self.assertEqual(self.record["captures"], {})

    def test_disconnected_or_replaced_exact_owner_has_terminal_failure(self):
        for changed in (dict(sample(41),pinCurrent=False,connected=False),dict(sample(41),pinCurrent=False,connected=True)):
            self.record={};self.reads=[];self.checkpoints=[];self.clock=Clock()
            with self.assertRaises(ValueAdmissionFailure) as raised:
                self.admit(lambda:changed)
            transition=raised.exception.transition
            self.assertEqual(transition['outcome'],'pinned-native-disconnected-or-replaced')
            self.assertEqual(len(transition['samples']),1)
            self.assertFalse(transition['admitted'])
        self.assertFalse(coherent_value(dict(sample(41),pinToken=''),41,'official',True))

    def test_protocol_result_must_be_direct_by_value_and_failure_is_not_retry(self):
        self.assertEqual(protocol_sample({'result':{'type':'object','value':sample(41)}}),sample(41))
        for response in ({'result':{'type':'object','objectId':'not-a-value'}},{'exceptionDetails':{'text':'failed'}},None):
            with self.assertRaises(ProtocolSampleFailure):protocol_sample(response)
        def broken():raise ProtocolSampleFailure('returned no direct native sample')
        with self.assertRaises(ValueAdmissionFailure) as raised:self.admit(broken)
        self.assertEqual(raised.exception.transition['outcome'],'protocol-sample-failed')
        self.assertEqual(raised.exception.transition['samples'],[])
        self.assertEqual(len(self.reads),1)

    def test_bounded_protocol_does_not_wait_for_cancelled_transport_cleanup(self):
        async def test():
            blocked=asyncio.Event();cleanup=asyncio.Event();finished=asyncio.Event()
            async def read():
                try:await blocked.wait()
                finally:
                    await cleanup.wait()
                    finished.set()
            with self.assertRaises(ProtocolSampleTimeout):await bounded_protocol(read(),1)
            self.assertFalse(finished.is_set(),'wall timeout must return without transport cleanup')
            cleanup.set()
            await asyncio.wait_for(finished.wait(),1)
            self.assertEqual(await bounded_protocol(asyncio.sleep(0,result=41),100),41)
        asyncio.run(test())

    def test_late_correct_sample_is_not_current_and_cannot_retroactively_pass(self):
        def late():
            self.clock.sleep(2.501)
            return sample(41, text="41")

        with self.assertRaises(ValueAdmissionFailure) as raised:
            self.admit(late)
        transition = raised.exception.transition
        self.assertEqual(transition["outcome"], "deadline-without-current-sample")
        self.assertFalse(transition["samples"][0]["withinDeadline"])
        self.assertFalse(transition["samples"][0]["coherent"])
        self.assertFalse(transition["admitted"])
        self.assertEqual(len(self.reads), 1)


if __name__ == "__main__":
    unittest.main()
