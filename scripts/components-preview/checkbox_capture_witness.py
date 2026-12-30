"""Explain exact Checkbox capture-witness differences without relaxing the gate."""

MAX_READ_EVIDENCE = 64


def read_evidence(phase, index, started, ended, bounds):
    """Build a passive timing/owner receipt separate from the capture gate."""
    source = bounds.get("opaqueSource") or {}
    owner = bounds.get("ownerState") or {}
    return {
        "phase": phase,
        "index": index,
        "startedMonotonic": started,
        "endedMonotonic": ended,
        "durationMs": max(0.0, (ended - started) * 1000),
        "ownerState": dict(owner),
        "frameSha256": source.get("frameSha256"),
        "sourceRect": dict(source["rect"]) if source.get("rect") else None,
        "sourceSize": [source.get("width"), source.get("height")]
        if source
        else None,
    }


def append_read_evidence(rows, entry, limit=MAX_READ_EVIDENCE):
    """Keep the first receipt and most recent bounded tail, without gate use."""
    if limit <= 0:
        return
    if len(rows) < limit:
        rows.append(entry)
    elif limit == 1:
        rows[0] = entry
    else:
        rows[-1] = entry


def changed_fields(before, after, path=""):
    """Return deterministic field paths whose values differ in two receipts."""
    if isinstance(before, dict) and isinstance(after, dict):
        result = []
        for key in sorted(set(before) | set(after)):
            child = f"{path}.{key}" if path else key
            if key not in before or key not in after:
                result.append(child)
            else:
                result.extend(changed_fields(before[key], after[key], child))
        return result
    if isinstance(before, (list, tuple)) and isinstance(after, (list, tuple)):
        if len(before) != len(after):
            return [path or "$length"]
        result = []
        for index, (left, right) in enumerate(zip(before, after)):
            result.extend(changed_fields(left, right, f"{path}[{index}]"))
        return result
    return [] if before == after else [path or "$value"]


def capture_difference(before, after):
    """Classify what changed; `identical` remains the only accepted witness."""
    fields = changed_fields(before, after)
    if not fields:
        kind = "identical"
    elif fields == ["opaqueSource.frameSha256"]:
        kind = "rgba-frame-only"
    elif any(field == "ownerState" or field.startswith("ownerState.") for field in fields) or any(
        field == prefix[:-1] or field.startswith(prefix)
        for field in fields
        for prefix in ("wrapperRect.", "face.", "visualRect.", "textReceipt.")
    ):
        kind = "owner-or-layout"
    elif any(
        field in ("painted", "alpha", "opaqueSource")
        or field.startswith(("painted.", "alpha.", "opaqueSource."))
        for field in fields
    ):
        kind = "optical-footprint-or-mask"
    elif "opaqueSource.frameSha256" in fields:
        kind = "rgba-frame-and-other"
    else:
        kind = "other-evidence"
    return {"identical": not fields, "kind": kind, "changedFields": fields}
