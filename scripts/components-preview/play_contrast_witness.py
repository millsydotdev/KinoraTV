"""Independent exact RGB legibility witness. Diagnostic paint never a pair image."""
from math import floor, ceil
from PIL import Image, ImageDraw, ImageChops


def luminance(rgb):
    def linear(c):
        s=c/255
        return s/12.92 if s<=.04045 else ((s+.055)/1.055)**2.4
    return sum(w*linear(v) for w,v in zip((.2126,.7152,.0722),rgb))


def contrast(a,b):
    x,y=sorted((luminance(a),luminance(b)))
    return (y+.05)/(x+.05)


def exact_core_witness(actual, hidden, black, white, restored, bounds, glyph_rects):
    """Use opposing sentinel paint for coverage; never actual visibility as a mask."""
    crops=[im.convert('RGB').crop(bounds) for im in (actual,hidden,black,white,restored)]
    original, backing, dark, light, final = crops
    assert ImageChops.difference(original,final).getbbox() is None, 'Actual original crop not restored exactly'
    mask=Image.new('1',original.size)
    d=ImageDraw.Draw(mask)
    ox,oy,_,_=bounds
    for r in glyph_rects:
        l,t,rr,b=(floor(r['left'])-ox,floor(r['top'])-oy,ceil(r['right'])-ox,ceil(r['bottom'])-oy)
        assert 0<=l<rr<=original.width and 0<=t<b<=original.height, r
        d.rectangle((l,t,rr-1,b-1),fill=1)
    outside=ImageChops.invert(mask.convert('L'))
    for frame in (backing,dark,light):
        delta=ImageChops.difference(original,frame)
        assert ImageChops.multiply(delta,outside.convert('RGB')).getbbox() is None, 'Non-glyph optical crop changed'
    count=0; worst=float('inf'); failing=0
    for y in range(original.height):
        for x in range(original.width):
            if not mask.getpixel((x,y)): continue
            black_rgb,white_rgb=dark.getpixel((x,y)),light.getpixel((x,y))
            if all(w-b>=240 for b,w in zip(black_rgb,white_rgb)):
                count+=1
                score=contrast(original.getpixel((x,y)),backing.getpixel((x,y)))
                worst=min(worst,score)
                failing+=score<4.5
    assert count>0, 'No real glyph core independently exposed by opposing paints'
    return {'corePixels':count,'worstUnrounded':worst,'below4_5':failing}


def parse_rgb(value):
    import re
    match=re.fullmatch(r'rgb\((\d+),\s*(\d+),\s*(\d+)\)',value)
    assert match and all(0<=int(v)<=255 for v in match.groups()), value
    return tuple(map(int,match.groups()))
