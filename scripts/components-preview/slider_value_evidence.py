"""Strict native Slider value admission and separate failure-only evidence.

No browser import: the live operator supplies its exact pinned CDP sampler.
Tests use a deterministic monotonic clock and bounded async transport.
"""
import asyncio
import math
import time
from pathlib import Path


class ProtocolSampleTimeout(TimeoutError):
    pass


class ProtocolSampleFailure(AssertionError):
    pass


async def bounded_protocol(coro, timeout_ms):
    """Bound the read, not just locator resolution or JS execution."""
    if not math.isfinite(timeout_ms) or timeout_ms <= 0:
        coro.close()
        raise ProtocolSampleTimeout('no current protocol budget')
    task = asyncio.create_task(coro)
    done, _ = await asyncio.wait({task}, timeout=timeout_ms / 1000)
    if task not in done:
        # A timed-out read has no evidence. Cancellation cleanup may itself
        # await transport; never extend admission to wait for that cleanup.
        task.cancel()
        def consume(retired):
            if not retired.cancelled(): retired.exception()
        task.add_done_callback(consume)
        raise ProtocolSampleTimeout('pinned native protocol read exceeded current budget')
    return task.result()


def protocol_sample(response):
    """Only a direct CDP returnByValue object is a sample, never a JSHandle."""
    if not isinstance(response, dict) or response.get('exceptionDetails') is not None:
        raise ProtocolSampleFailure('CDP did not return a current native sample')
    result = response.get('result')
    if not isinstance(result, dict) or result.get('type') != 'object' or not isinstance(result.get('value'), dict):
        raise ProtocolSampleFailure('CDP returned no direct native sample bytes')
    return result['value']


def protocol_batch(response, pin_token):
    """One CDP response, three distinct timed reads of the same live pin.

    Browser elapsed times prove distinct task-separated reads. Admission
    still uses the host monotonic deadline for the entire response; these
    times never authorize a response delivered late.
    """
    envelope = protocol_sample(response)
    samples = envelope.get('samples')
    if set(envelope) != {'samples'} or not isinstance(samples, list) or not 1 <= len(samples) <= 3:
        raise ProtocolSampleFailure('CDP returned an invalid bounded native batch')
    previous = None
    for entry in samples:
        if not isinstance(entry, dict) or set(entry) != {'browserElapsedMs', 'native'}:
            raise ProtocolSampleFailure('CDP returned malformed timed sample evidence')
        elapsed, sample = entry['browserElapsedMs'], entry['native']
        if not isinstance(elapsed, (int, float)) or isinstance(elapsed, bool) or not math.isfinite(elapsed) or not 0 <= elapsed <= 2500:
            raise ProtocolSampleFailure('CDP returned noncurrent browser sample timing')
        if previous is not None and elapsed - previous < 50:
            raise ProtocolSampleFailure('CDP samples were not separated by 50ms')
        if not isinstance(sample, dict) or sample.get('pinToken') != pin_token:
            raise ProtocolSampleFailure('CDP sample left its exact pinned native owner')
        previous = elapsed
    # An early terminated batch can only be the exact owner's terminal
    # refusal. It cannot manufacture a partial successful observation.
    if len(samples) < 3 and samples[-1]['native'].get('pinCurrent') is True:
        raise ProtocolSampleFailure('CDP returned an incomplete current native batch')
    if any(entry['native'].get('pinCurrent') is not True for entry in samples[:-1]):
        raise ProtocolSampleFailure('CDP continued sampling after pinned owner retired')
    return samples


class ValueAdmissionFailure(AssertionError):
    def __init__(self, transition):
        self.transition = transition
        latest = transition["samples"][-1] if transition["samples"] else None
        super().__init__(
            f"{transition['operation']}: expected {transition['expected']}; "
            f"{transition['outcome']}; observed {transition['observed']}; "
            f"no three current coherent samples by 2500ms; last {latest}"
        )


def coherent_value(sample, expected, which, require_focus):
    # Official source uses native step 1. A genuinely absent optional ARIA
    # text is acceptable, but present text must describe the SAME value.
    # Kinora source uses step 5 and its explicit percent label is mandatory.
    if which not in ("official", "kinora"):
        return False
    if (
        not isinstance(expected, (int, float))
        or isinstance(expected, bool)
        or not math.isfinite(expected)
        or expected != int(expected)
    ):
        return False
    expected = int(expected)
    step = 1 if which == "official" else 5
    if expected < 0 or expected > 100 or expected % step:
        return False
    value = str(expected)
    aria_text = sample.get("ariaText")
    aria_text_current = "ariaText" in sample and (
        aria_text in (None, value) if which == "official" else aria_text == value + "%"
    )
    return bool(
        sample.get("pinCurrent") is True and isinstance(sample.get("pinToken"),str) and bool(sample["pinToken"])
        and sample.get("native") is True and sample.get("connected") is True
        and sample.get("tag") == "INPUT" and sample.get("type") == "range"
        and sample.get("disabled") is False and sample.get("readOnly") is False
        and sample.get("value") == expected and sample.get("valueAsNumber") == expected
        and sample.get("valueRaw") == value
        and sample.get("min") == 0 and sample.get("max") == 100 and sample.get("step") == str(step)
        and sample.get("minRaw") == "0" and sample.get("maxRaw") == "100"
        and sample.get("stepRaw") == str(step)
        and aria_text_current
        and sample.get("ariaNow") in (None, value)
        and sample.get("ariaMin") in (None, "0") and sample.get("ariaMax") in (None, "100")
        and (not require_focus or sample.get("focused") is True)
    )


def admit_value(read_sample, expected, operation, *, which, record, checkpoint,
                timeout_error, require_focus=False, clock=time.monotonic, sleep=time.sleep, read_batch=None):
    # Same original 2500ms monotonic wall deadline; three identical current
    # coherent samples. Never sample again after a timeout to claim success.
    started = clock()
    deadline = started + 2.5
    transition = {
        "operation": operation, "expected": expected, "requireFocus": require_focus,
        "budgetMs": 2500, "samples": [], "admitted": False, "outcome": "pending",
        "transport": "bounded-three-timed-reads" if read_batch else "bounded-single-read",
    }
    record.setdefault("valueTransitions", []).append(transition)
    previous = None
    consecutive = 0
    while clock() < deadline:
        remaining = deadline - clock()
        if remaining <= 0 or read_batch and remaining * 1000 < 102:
            # A complete three-read batch needs at least two 51ms gaps.
            # Do not start a known-impossible request merely to mask the
            # already observed semantic mismatch as transport timeout.
            break
        try:
            batch = read_batch(timeout=remaining * 1000) if read_batch else [{'native': read_sample(timeout=remaining * 1000)}]
        except timeout_error as exc:
            transition["timeout"] = str(exc)
            transition["outcome"] = "protocol-timeout"
            break
        except ProtocolSampleFailure as exc:
            transition["protocolFailure"] = str(exc)
            transition["outcome"] = "protocol-sample-failed"
            break
        measured = clock()
        within = measured <= deadline
        # Every snapshot in this response shares its actual host-receipt
        # time. Never backdate a late response with the browser's clock.
        for item in batch:
            sample = item['native']
            valid = within and coherent_value(sample, expected, which, require_focus)
            consecutive = (consecutive + 1 if sample == previous else 1) if valid else 0
            row = {"elapsedMs": (measured - started) * 1000, "withinDeadline": within,
                   "coherent": valid, "consecutive": consecutive, "native": sample}
            if 'browserElapsedMs' in item:
                row['browserElapsedMs'] = item['browserElapsedMs']
            transition["samples"].append(row)
            previous = sample if valid else None
            if within and sample.get("pinCurrent") is not True:
                transition["outcome"] = "pinned-native-disconnected-or-replaced"
                break
        if transition["outcome"] != "pending":
            break
        # Do not accept an early member of a batch if a newer received
        # member disagrees: the final three must all remain coherent.
        if consecutive >= 3:
            transition["admitted"] = True
            transition["outcome"] = "admitted"
            checkpoint()
            return sample
        if not within:
            break
        sleep(min(.05, max(0, deadline - clock())))
    if transition["outcome"] == "pending":
        current_samples = [sample for sample in transition["samples"] if sample["withinDeadline"]]
        if not current_samples:
            transition["outcome"] = "deadline-without-current-sample"
        elif any(not sample["coherent"] for sample in current_samples):
            transition["outcome"] = "semantic-mismatch"
        else:
            transition["outcome"] = "insufficient-consecutive-samples"
    # A final transport timeout cannot erase earlier native/ARIA disagreement.
    # Classify only observations received on time from the current owner.
    current = [row for row in transition["samples"] if row["withinDeadline"]
               and row["native"].get("pinCurrent") is True]
    observed = "no-current-sample" if not current else "insufficient-consecutive-samples"
    if any(not row["coherent"] for row in current):
        observed = "semantic-mismatch"
    for row in reversed(current):
        native = row["native"]
        raw, text = native.get("valueRaw"), native.get("ariaText")
        if (native.get("connected") is True and native.get("native") is True
                and native.get("value") == native.get("valueAsNumber") == expected
                and raw == str(expected) and text is not None
                and text != (raw if which == "official" else raw + "%")):
            observed = "native-aria-text-mismatch"
            transition["ariaTextMismatch"] = {"elapsedMs": row["elapsedMs"], "native": raw, "ariaText": text}
            break
    transition["observed"] = observed
    checkpoint()
    raise ValueAdmissionFailure(transition)


def retain_failure_diagnostic(snapshot, output, case_name, record, failure):
    """Capture once AFTER a failed operation; never add a required capture.

    The browser callback is for diagnostic bytes only. No sampling, coherent
    state, completed case or comparison is inferred from this picture.
    """
    transition = failure.transition
    if transition.get("admitted") is not False or transition.get("outcome") in ("pending", "admitted"):
        raise ValueError("diagnostic requires a terminal unadmitted transition")
    diagnostics = record.setdefault("diagnosticCaptures", [])
    filename = f"diagnostic-{case_name}-value-admission-{len(diagnostics) + 1:02d}.png"
    diagnostic = {
        "file": filename, "operation": transition["operation"],
        "outcome": transition["outcome"], "qualified": False,
        "postAdmissionFailure": True, "captured": False,
    }
    diagnostics.append(diagnostic)
    try:
        result = snapshot(Path(output) / filename)
        diagnostic["captured"] = isinstance(result, bytes) and bool(result)
    except Exception as exc:
        # Keep the primary admission failure, not a secondary screenshot error.
        diagnostic["captureFailure"] = type(exc).__name__
    return diagnostic
