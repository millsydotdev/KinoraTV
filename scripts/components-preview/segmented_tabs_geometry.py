"""Geometry admission for the native PrismTabs comparison specimen."""
import math

HIT_TARGET = 44.0
PILL_HEIGHT = 40.0
VERTICAL_HIT_SLOP = 2.0
TOLERANCE = 0.5


def contained_kinora_tab_targets(group, items):
    """Admit 44px targets around the 40px pill's exact symmetric 2px slop.

    The visual pill remains the reference geometry. Only the native target may
    extend vertically, by 2px at both edges; horizontal overhang is never
    admitted. Label, overlap, and clipping checks remain strict.
    """
    def valid(rect):
        return all(k in rect and isinstance(rect[k], (int, float)) and math.isfinite(rect[k]) for k in ("left", "top", "right", "bottom")) and \
            rect["left"] < rect["right"] and rect["top"] < rect["bottom"]

    def inside(inner, outer):
        return valid(inner) and valid(outer) and \
            inner["left"] >= outer["left"] - TOLERANCE and inner["right"] <= outer["right"] + TOLERANCE and \
            inner["top"] >= outer["top"] - TOLERANCE and inner["bottom"] <= outer["bottom"] + TOLERANCE

    if not valid(group) or not items or abs((group["bottom"] - group["top"]) - PILL_HEIGHT) > TOLERANCE:
        return False

    rects = []
    for item in items:
        rect, labels = item.get("rect", {}), item.get("labels", [])
        if (not valid(rect) or rect["right"] - rect["left"] < HIT_TARGET or
                rect["bottom"] - rect["top"] < HIT_TARGET or item.get("visible") is not True or
                item.get("clipped") is not False or not labels):
            return False
        top_slop = group["top"] - rect["top"]
        bottom_slop = rect["bottom"] - group["bottom"]
        if (abs(top_slop - VERTICAL_HIT_SLOP) > TOLERANCE or
                abs(bottom_slop - VERTICAL_HIT_SLOP) > TOLERANCE or
                abs(top_slop - bottom_slop) > TOLERANCE or
                rect["left"] < group["left"] - TOLERANCE or rect["right"] > group["right"] + TOLERANCE):
            return False
        if not all(inside(label, rect) and inside(label, group) and label.get("clipped") is False for label in labels):
            return False
        if any(min(rect["right"], prior["right"]) - max(rect["left"], prior["left"]) > TOLERANCE and
               min(rect["bottom"], prior["bottom"]) - max(rect["top"], prior["top"]) > TOLERANCE for prior in rects):
            return False
        rects.append(rect)
    return True
