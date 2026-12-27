"""Strict shared label contract for actual pinned Checkbox comparisons."""
EXPECTED_LABEL = "Remember this device"


def require_expected_checkbox_label(actual: str, side: str) -> str:
    observed = " ".join(actual.split())
    if observed != EXPECTED_LABEL:
        raise AssertionError(f"{side} checkbox text differs from matched comparison fixture: {observed!r}")
    return observed


def labels_are_matched(reference: str, candidate: str) -> bool:
    return " ".join(reference.split()) == " ".join(candidate.split()) == EXPECTED_LABEL
