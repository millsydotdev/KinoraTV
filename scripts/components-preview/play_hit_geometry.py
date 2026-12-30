"""Pure geometry checks for the native Play button's real held press."""

TOLERANCE_PX = 0.5

def assert_native_press_geometry(rest, held, stock_rest, stock_held):
    """Keep layout fixed while requiring the rendered press delta to match stock.

    `rect` is the transformed getBoundingClientRect receipt. `layout` is the
    untransformed offset box. Stock frames must come from the exact pinned run.
    """
    assert stock_rest["active"] is False and stock_held["active"] is True, (
        "pinned stock rest/held states were not admitted"
    )
    for axis in ("left", "top", "width", "height"):
        actual = held["layout"][axis] - rest["layout"][axis]
        assert abs(actual) <= TOLERANCE_PX, (
            f"native layout {axis} changed by {actual:.3f}px "
            f"(tolerance {TOLERANCE_PX:.1f}px)"
        )
    for axis in ("width", "height"):
        actual_delta = held["rect"][axis] - rest["rect"][axis]
        stock_delta = stock_held["rect"][axis] - stock_rest["rect"][axis]
        assert stock_delta > 0, f"pinned stock {axis} press delta is not positive"
        assert abs(actual_delta - stock_delta) <= TOLERANCE_PX, (
            f"transformed press {axis} delta {actual_delta:.3f}px differs from "
            f"pinned stock delta {stock_delta:.3f}px by "
            f"{abs(actual_delta-stock_delta):.3f}px "
            f"(tolerance {TOLERANCE_PX:.1f}px)"
        )
