"""Small policy helper for evidence that must follow the browser's real Tab order."""


def advance_native_tab_to_target(*, press_tab, target_active, wrapped, on_step, limit):
    """Press Tab naturally until the exact target is active, or fail closed."""
    if limit < 1:
        raise AssertionError("No visible native Tab stops after selected Material tier")
    for step in range(1, limit + 1):
        press_tab()
        on_step(step)
        if target_active():
            return step
        if wrapped():
            raise AssertionError("Native Tab wrapped before exact Email input")
    raise AssertionError("Native Tab did not reach exact Email input before exhausting visible tab stops")
