"""Strict computed-color and source-over arithmetic for actual Switch witnesses."""
import math
import re

_NUMBER = r"(?:\d+(?:\.\d*)?|\.\d+)"
_COLOR = re.compile(rf"(rgb|rgba)\(\s*({_NUMBER})\s*,\s*({_NUMBER})\s*,\s*({_NUMBER})(?:\s*,\s*({_NUMBER}))?\s*\)")
_SWATCH = r"(?:rgba?\([^()]*\)|#[0-9a-fA-F]{3,8})"
_GRADIENT = re.compile(rf"linear-gradient\(\s*({_SWATCH})\s*,\s*({_SWATCH})\s*\)(?:\s*,\s*none)?")


def computed_rgba(css):
    """Accept complete Chromium computed sRGB forms; never discard alpha."""
    css = css.strip()
    if re.fullmatch(r"#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?", css):
        raw = css[1:]
        if len(raw) == 3:
            raw = ''.join(c * 2 for c in raw)
        return tuple(float(int(raw[i:i+2], 16)) for i in (0, 2, 4)) + (1.0,)
    match = _COLOR.fullmatch(css)
    assert match is not None, f'unsupported computed sRGB color: {css}'
    kind, *values = match.groups()
    assert (kind == 'rgba') == (values[-1] is not None), f'invalid computed color arity: {css}'
    rgb = tuple(float(v) for v in values[:3])
    alpha = 1.0 if values[3] is None else float(values[3])
    assert all(math.isfinite(v) and 0 <= v <= 255 for v in rgb) and math.isfinite(alpha) and 0 <= alpha <= 1, f'out of range color: {css}'
    return rgb + (alpha,)


def opaque_rgb(css):
    color = computed_rgba(css)
    assert color[3] == 1, f'expected opaque resolved color: {css}'
    return [math.floor(v + .5) for v in color[:3]]


def composite_over_opaque(color, backdrop):
    """Source-over in sRGB over a separately verified opaque raster backdrop."""
    assert len(color) == 4 and len(backdrop) == 3
    assert all(math.isfinite(v) and 0 <= v <= 255 for v in color[:3] + tuple(backdrop))
    alpha = color[3]
    assert math.isfinite(alpha) and 0 <= alpha <= 1
    return [math.floor(fg * alpha + bg * (1 - alpha) + .5) for fg, bg in zip(color[:3], backdrop, strict=True)]


def solid_gradient_color(css):
    """Admit one uniform role gradient and at most one inert no-image layer.

    Chromium serializes the authored gradient-over-Canvas shorthand as
    a uniform gradient followed by literal none; that final layer has only
    the separately verified opaque system backgroundColor. No additional
    painted layer, alternate stop, angle, or arbitrary trailing image fits.
    """
    match = _GRADIENT.fullmatch(css.strip())
    assert match is not None, f'expected exact uniform role overlay: {css}'
    first, second = map(computed_rgba, match.groups())
    assert first == second, f'nonuniform role overlay: {css}'
    return first
