"""Fail-closed evidence rule for detached WebGL-to-visible-host rendering."""


def has_visible_host_composite(host_ready, contexts, composites):
    """Require a real drawn WebGL source to be composited into the expected host.

    The renderer's WebGL canvas is intentionally detached. Qualification is
    based on identity-preserving, successful drawImage compositing into a
    connected visible canvas owned by the compared group and root.
    """
    if host_ready is not True:
        return False
    for context in contexts:
        index = context.get("index")
        draws = context.get("draws")
        if not (
            context.get("created") is True
            and context.get("lost") is False
            and isinstance(index, int)
            and isinstance(draws, int)
            and draws > 0
            and isinstance(context.get("drawingBufferWidth"), int)
            and context["drawingBufferWidth"] > 0
            and isinstance(context.get("drawingBufferHeight"), int)
            and context["drawingBufferHeight"] > 0
        ):
            continue
        for composite in composites:
            if (
                composite.get("successful") is True
                and composite.get("sourceContextIndex") == index
                and isinstance(composite.get("sourceDrawsAtComposite"), int)
                and composite["sourceDrawsAtComposite"] > 0
                and composite["sourceDrawsAtComposite"] <= draws
                and composite.get("destinationConnected") is True
                and composite.get("destinationVisible") is True
                and composite.get("ownedByExpectedGroup") is True
                and composite.get("insideExpectedRoot") is True
            ):
                return True
    return False
