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

# Colour conversion is an independent browser CSS parsing/colour-management
# witness, not a screenshot, modification to the button, or substitute for
# actual original glyph/backing pixels. Detached 1x1 canvases remain invisible.
BROWSER_CSS_COLOR = r"""source=>{
  if(typeof source!=='string'||source.length>512||
     !/^(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\(/i.test(source)||
     !CSS.supports('color',source))throw Error('Unadmitted computed CSS color');
  const c=document.createElement('canvas');c.width=1;c.height=1;
  const ctx=c.getContext('2d',{colorSpace:'srgb',willReadFrequently:true});
  if(!ctx||ctx.getContextAttributes()?.colorSpace!=='srgb')throw Error('Browser sRGB conversion unavailable');
  // A Canvas setter silently ignores invalid assignments. Distinct previous
  // colours must converge on identical serialization AND exact opaque pixels.
  const samples=['#010203','#fefdfc'].map(seed=>{
    ctx.clearRect(0,0,1,1);ctx.fillStyle=seed;ctx.fillStyle=source;
    const serialized=ctx.fillStyle;
    if(typeof serialized!=='string')throw Error('Computed color did not produce a solid fill');
    ctx.fillRect(0,0,1,1);
    return {serialized,rgba:Array.from(ctx.getImageData(0,0,1,1,{colorSpace:'srgb'}).data)};
  });
  if(samples[0].serialized!==samples[1].serialized||
     samples[0].rgba.some((v,i)=>v!==samples[1].rgba[i])||
     samples[0].rgba[3]!==255)throw Error('Computed CSS color did not yield one opaque sRGB value');
  return {source,colorSpace:'srgb',samples};
}"""


def validate_browser_color_receipt(value, receipt):
    assert receipt['source']==value and receipt['colorSpace']=='srgb', 'Browser color conversion owner differs'
    samples=receipt['samples']
    assert len(samples)==2 and samples[0]==samples[1], 'Browser color assignment did not converge'
    rgba=samples[0]['rgba']
    assert isinstance(samples[0]['serialized'],str) and samples[0]['serialized'], 'Browser color serialization absent'
    assert len(rgba)==4 and all(type(v) is int and 0<=v<=255 for v in rgba) and rgba[3]==255, 'Browser color is not opaque sRGB'
    return {'source':value,'colorSpace':'srgb','serialized':samples[0]['serialized'],'rgb':rgba[:3],
            'method':'detached 1x1 browser Canvas two distinct seed assignments; no scene or evidence image modification'}


def browser_color_receipt(page, value):
    return validate_browser_color_receipt(value,page.evaluate(BROWSER_CSS_COLOR,value))


def browser_color_selftest(page):
    # Executed in the same actual hosted browser and context before scene
    # navigation. Fixture pixels test conversion only, never component evidence.
    from playwright.sync_api import Error as BrowserError
    fixtures={'rgb(7, 12, 255)':[7,12,255],'oklch(0.205 0 none)':[23,23,23]}
    positive={}
    for source,expected in fixtures.items():
        receipt=browser_color_receipt(page,source)
        assert receipt['rgb']==expected, 'Actual browser CSS conversion fixture differed'
        positive[source]=receipt
    rejected=[]
    for source in ('rgb(garbage)','color(not-a-space 0 0 0)','rgb(0 0 0 / 0.5)','currentcolor'):
        try:browser_color_receipt(page,source)
        except BrowserError as exc:
            assert any(message in str(exc) for message in ('Unadmitted computed CSS color','Computed CSS color did not yield one opaque sRGB value')), 'Unexpected browser conversion failure'
            rejected.append(source)
        else:raise AssertionError('Invalid or nonopaque CSS conversion admitted')
    return {'positive':positive,'rejected':rejected}
