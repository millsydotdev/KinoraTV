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


def forced_compact_transition(initial, checked, returned):
    """Only the current forced native compact control's actual capture receipts.

    Its backgroundColor remains Canvas in both states; Highlight is a painted
    gradient. Require the owned thumb's reciprocal travel and the independently
    sampled role raster, not a static ancestor style or an ARIA change alone.
    """
    def delta(a,b):
        assert len(a)==len(b)==3 and all(isinstance(v,int) and 0<=v<=255 for v in (*a,*b))
        return max(abs(x-y) for x,y in zip(a,b,strict=True))
    def read(capture,on):
        settled=capture['settled']
        witness=capture['rolePixels']
        g=witness['geometry']
        assert settled['checked'] is on and settled['kind']=='native-css' and settled['samples']>=3
        assert g['kind']=='compact' and g['forced'] is True and g['on'] is on and g['thumbVisible'] is True
        assert g['trackForced']==g['thumbForced']=='none' and g['gap']>=6
        tx,ty,tw,th=g['track']; x,y,w,h=g['thumb']
        assert all(math.isfinite(v) for v in (tx,ty,tw,th,x,y,w,h)) and min(w,h)>=6
        left=x-tx; right=tx+tw-x-w; top=y-ty; bottom=ty+th-y-h
        assert min(left,right,top,bottom)>=-.5 and tw>w and th>=h
        palette=witness['independentSystemPalette']
        rail_role,knob_role=('Highlight','HighlightText') if on else ('Canvas','ButtonText')
        rail,knob=witness['rail'],witness['knob']
        assert witness['expectedRail']==palette['painted'][rail_role]
        assert witness['expectedKnob']==palette['painted'][knob_role]
        assert delta(rail,witness['expectedRail'])<=2 and delta(knob,witness['expectedKnob'])<=2
        assert witness['railChannelDelta']<=2 and witness['knobChannelDelta']<=2 and witness['contrast']>=3
        return {'trackSize':[tw,th],'thumbSize':[w,h],'insets':[left,right,top,bottom],
            'centerX':left+w/2,'rail':rail,'knob':knob,
            'palette':{'computed':palette['computed'],'painted':palette['painted']}}
    before,on,after=read(initial,False),read(checked,True),read(returned,False)
    assert before['palette']==on['palette']==after['palette'], 'independent forced palette changed during reciprocal state admission'
    def close(a,b):return len(a)==len(b) and all(abs(x-y)<=1 for x,y in zip(a,b,strict=True))
    assert close(before['trackSize'],on['trackSize']) and close(before['trackSize'],after['trackSize'])
    assert close(before['thumbSize'],on['thumbSize']) and close(before['thumbSize'],after['thumbSize'])
    assert close(before['insets'],after['insets']), 'actual keyboard return did not restore native unchecked thumb geometry'
    left,right,top,bottom=before['insets'];left_on,right_on,top_on,bottom_on=on['insets']
    assert left<right and right_on<left_on and close([left,right,top,bottom],[right_on,left_on,top_on,bottom_on]), 'actual compact thumb did not traverse reciprocal rail endpoints'
    travel=on['centerX']-before['centerX']
    return_travel=after['centerX']-on['centerX']
    assert travel>=max(4,before['thumbSize'][0]/2) and abs(travel+return_travel)<=1, 'actual forced compact thumb did not move and return'
    assert delta(before['rail'],after['rail'])<=2 and delta(before['knob'],after['knob'])<=2, 'actual unchecked raster did not return'
    assert delta(before['rail'],on['rail'])>4 and delta(before['knob'],on['knob'])>4, 'actual forced rail/knob pixels did not both change'
    return {'travel':travel,'returnTravel':return_travel,
        'railChannelChange':delta(before['rail'],on['rail']),'knobChannelChange':delta(before['knob'],on['knob']),
        'initialThumbCenterX':before['centerX'],'checkedThumbCenterX':on['centerX'],'returnedThumbCenterX':after['centerX']}
