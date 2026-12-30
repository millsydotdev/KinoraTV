#!/usr/bin/env python3
"""Real pinned Checkbox evidence only; never labels visual superiority automatically."""
import argparse
import base64
import hashlib
import json
import math
import statistics
import subprocess
import time
import traceback
from pathlib import Path
from urllib.parse import urlparse
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright, TimeoutError
from checkbox_evidence_contract import EXPECTED_LABEL, require_expected_checkbox_label
from checkbox_capture_witness import append_read_evidence, capture_difference, read_evidence

parser=argparse.ArgumentParser();parser.add_argument('--output',required=True);parser.add_argument('--official-sha',required=True);parser.add_argument('--kinora-sha',required=True);args=parser.parse_args()
assert args.official_sha=='38ed8b9b2792e80cc6878230f395318a9c1d4d61'
assert len(args.kinora_sha)==40 and all(c in '0123456789abcdef' for c in args.kinora_sha)
actual_kinora=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
actual_official=subprocess.check_output(['git','-C','.comparison-reference','rev-parse','HEAD'],text=True).strip()
assert actual_kinora==args.kinora_sha and actual_official==args.official_sha, 'exact checkout identity mismatch'
out=Path(args.output);out.mkdir(parents=True,exist_ok=False)
origins={'official':'http://127.0.0.1:4202','kinora':'http://127.0.0.1:4201'}
labels={'official':EXPECTED_LABEL,'kinora':EXPECTED_LABEL}
report={'classification':'actual hosted Checkbox comparison evidence, not superiority or release acceptance','officialSha':actual_official,'kinoraSha':actual_kinora,'viewport':[1440,900],'deviceScale':1,'cases':{},'failures':[]}

def checked(control):
    return control.evaluate("e=>e instanceof HTMLInputElement ? e.checked : e.getAttribute('aria-checked')==='true' ? true : e.getAttribute('aria-checked')==='false' ? false : null")

def wait_checked(page,control,expected,operation):
    expression="e=>(e instanceof HTMLInputElement ? e.checked : e.getAttribute('aria-checked')==='true' ? true : e.getAttribute('aria-checked')==='false' ? false : null) === "+("true" if expected else "false")
    try:page.wait_for_function(expression,arg=control.element_handle(),timeout=2500)
    except TimeoutError as exc:raise AssertionError(f'{operation}: expected checked={expected}, observed {checked(control)}') from exc
    assert checked(control) is expected, f'{operation}: expected checked={expected}, observed {checked(control)}'

def theme_receipt(page):
    return page.evaluate("""()=>{const e=document.documentElement,s=getComputedStyle(e);return {attr:e.getAttribute('data-theme'),scheme:s.colorScheme,forced:matchMedia('(forced-colors:active)').matches,materialStyle:e.dataset.materialStyle??null,contentTier:s.getPropertyValue('--material-content-tier-effective').trim(),contentFilter:s.getPropertyValue('--material-content-filter-effective').trim()}}""")

def typography_receipt(page,wrapper):
    return wrapper.evaluate("""e=>({fontFamily:getComputedStyle(e).fontFamily,faces:[...document.fonts].map(f=>({family:f.family,status:f.status}))})""")

def assert_cap_inside_label(capture, state, xs, ys):
    # Use the frame-bound opaque lens, excluding translucent shadow.
    label, source = capture['wrapper'], capture['opaqueSource']
    rect = source['rect']
    for axis, start, size, pixels in (('x','left','width',xs), ('y','top','height',ys)):
        scale = rect[size] / source[size]
        low = rect[start] + min(pixels) * scale
        high = rect[start] + (max(pixels) + 1) * scale
        assert label[axis] <= low < high <= label[axis] + label[size], (
            f'{state} opaque cap outside native label on {axis}: {low}..{high} vs {label}')


def crop_actual(page,wrapper,name,press=None,diagnostics=None):
    page.wait_for_timeout(250)
    wrapper.scroll_into_view_if_needed()
    pinned=wrapper.element_handle()
    assert pinned is not None, 'actual checkbox wrapper unavailable'
    kinora='-kinora-' in name
    state=name.rsplit('-',1)[-1]
    # Pin actual DOM objects once; never re-resolve a replacement canvas or
    # input during capture. Bind full RGBA as well as the opaque source mask.
    canvas=pinned.query_selector('canvas')
    selector='input[type=checkbox]' if kinora else '[role=checkbox]'
    input_element=pinned.query_selector(selector)
    assert input_element is not None, 'actual checkbox control unavailable'
    pin={'canvas':canvas,'input':input_element,'selector':selector,'kinora':kinora,'press':press}
    # Preserve the actual rendered pixels, not a synthetic mask. The canvas
    # backing is read only to measure its painted footprint, never to edit it.
    measure="""(e,pin)=>{
      if(!e.isConnected||e.ownerDocument!==document)throw Error('capture wrapper retired');
      const face=e.querySelector('.ds-checkbox-box')||e.querySelector('[role=checkbox]')||e;
      const c=e.querySelector('canvas'),style=c&&getComputedStyle(c),cr=c?.getBoundingClientRect();
      const input=e.querySelector(pin.selector);
      if(e.querySelectorAll(pin.selector).length!==1||input!==pin.input||!input.isConnected||e.querySelectorAll('canvas').length!==(pin.canvas?1:0)||c!==pin.canvas)throw Error('capture owner changed');
      const r=face.getBoundingClientRect(),fs=getComputedStyle(face),wr=e.getBoundingClientRect();
      const text=e.querySelector(pin.kinora?'.ds-checkbox-title':'label');
      if(!text||!text.isConnected)throw Error('actual visual label unavailable');
      const tr=text.getBoundingClientRect();
      if(tr.width<=0||tr.height<=0)throw Error('actual visual label empty');
      const visualRect={left:Math.min(r.left,tr.left),top:Math.min(r.top,tr.top),right:Math.max(r.right,tr.right),bottom:Math.max(r.bottom,tr.bottom)};
      const ts=getComputedStyle(text),textReceipt={rect:{x:tr.x,y:tr.y,width:tr.width,height:tr.height},fontFamily:ts.fontFamily,fontSize:ts.fontSize,fontWeight:ts.fontWeight,lineHeight:ts.lineHeight};
      const ring=fs.outlineStyle!=='none'?Math.max(0,parseFloat(fs.outlineWidth)||0)+Math.max(0,parseFloat(fs.outlineOffset)||0):0;
      let painted=null,alpha=null,opaqueSource=null;
      if(c&&style.visibility!=='hidden'&&style.display!=='none'&&c.width>0&&c.height>0&&cr.width>0&&cr.height>0){
        const ctx=c.getContext('2d');
        if(ctx)try{
          const pixels=ctx.getImageData(0,0,c.width,c.height).data;
          let x0=c.width,y0=c.height,x1=0,y1=0,count=0;
          for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++)if(pixels[(y*c.width+x)*4+3]>0){
            x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x+1);y1=Math.max(y1,y+1);count++;
          }
          if(count){
            // Evidence of a fully painted cap, not thresholded screenshot
            // colour or edge shadow. Coordinates map to the same canvas
            // frame before screenshot; binary rows are only measurement.
            const rows=[]
            for(let y=0;y<c.height;y++){
              let row=''
              for(let x=0;x<c.width;x++)row+=pixels[(y*c.width+x)*4+3]>=250?'1':'0'
              rows.push(row)
            }
            // Bind the entire raw RGBA frame, including colour and shadow.
            let frameBytes=null;
            if(pin){
              let raw='';
              for(let i=0;i<pixels.length;i+=4096)raw+=String.fromCharCode(...pixels.subarray(i,i+4096));
              frameBytes=btoa(raw);
            }
            opaqueSource={rect:{left:cr.left,top:cr.top,width:cr.width,height:cr.height},width:c.width,height:c.height,rows,frameBytes}
            alpha={left:x0,top:y0,right:x1,bottom:y1,count,canvasWidth:c.width,canvasHeight:c.height};
            painted={left:cr.left+x0*cr.width/c.width,top:cr.top+y0*cr.height/c.height,right:cr.left+x1*cr.width/c.width,bottom:cr.top+y1*cr.height/c.height};
          }
        }catch{}
      }
      return {painted,alpha,opaqueSource,face:{left:r.left-ring,top:r.top-ring,right:r.right+ring,bottom:r.bottom+ring},
        wrapperRect:{x:wr.x,y:wr.y,width:wr.width,height:wr.height},visualRect,textReceipt,
        ownerState:{checked:pin.kinora?input.checked:input.getAttribute('aria-checked')==='true',indeterminate:pin.kinora?input.indeterminate:input.getAttribute('aria-checked')==='mixed',pressSource:e.getAttribute('data-kp-press-source'),focused:input===document.activeElement,faceReady:face.hasAttribute('data-glass-ready'),capReady:c?.getAttribute('data-glass-ready')??null,pressReceipt:pin.press?pin.press.snapshot():null}};
    }"""
    def check_owner(bounds):
        owner=bounds['ownerState']
        assert owner and owner['checked']==(state=='checked') and not owner['indeterminate'], f'capture owner checked state differs: {owner}'
        if state=='focus':assert owner['focused'] is True, 'exact capture lost actual keyboard focus'
        if state=='pressed':
            receipt=owner['pressReceipt']
            assert receipt and receipt['active'] and receipt['down'] and receipt['down']['trusted'] and receipt['down']['inside'] and not receipt['up'] and not receipt['cancelled'], 'actual current trusted press receipt lost'
        if kinora and state=='pressed':assert owner['pressSource']=='pointer', f'capture lost actual primary pointer: {owner}'
        elif kinora and state in ('unchecked','checked','focus'):assert owner['pressSource'] is None, f'capture retained an unrelated press: {owner}'
    read_index=0
    def read_bounds(phase):
        nonlocal read_index
        started=time.monotonic()
        bounds=pinned.evaluate(measure,pin)
        check_owner(bounds)
        source=bounds['opaqueSource']
        if source is not None:
            encoded=source.pop('frameBytes')
            assert isinstance(encoded,str), 'actual current RGBA source unavailable'
            raw=base64.b64decode(encoded,validate=True)
            assert len(raw)==source['width']*source['height']*4, 'actual current RGBA dimensions changed'
            source['frameSha256']=hashlib.sha256(raw).hexdigest()
        ended=time.monotonic()
        if diagnostics is not None:
            append_read_evidence(diagnostics.setdefault('reads',[]),read_evidence(phase,read_index,started,ended,bounds))
        read_index+=1
        return bounds
    bounds=read_bounds('initial')
    bound_to_frame=state in ('unchecked','checked','pressed','focus') and bounds['opaqueSource'] is not None
    if bound_to_frame:
        # Wait for actual consecutive identical current optical frames, not
        # an arbitrary extra delay. Take exactly one screenshot, after the
        # single current source frame settles; its post-witness must match.
        deadline=time.monotonic()+2.5
        if diagnostics is not None:diagnostics['settleDeadlineMonotonic']=deadline
        stable=0
        observations=0
        last_difference={'identical':True,'kind':'identical','changedFields':[]}
        while stable<2:
            assert time.monotonic()<deadline, 'current optical frame did not settle before capture'
            page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(resolve))')
            current=read_bounds(f'frame-observation-{observations+1}')
            last_difference=capture_difference(bounds,current)
            observations+=1
            assert time.monotonic()<deadline, f'current optical frame settled after deadline; observations={observations}; last-difference={last_difference}'
            assert current['opaqueSource'] and current['opaqueSource']['frameSha256'], 'actual optical source retired'
            stable=stable+1 if last_difference['identical'] else 0
            bounds=current
    rect=bounds['wrapperRect']
    assert rect['width']>0 and rect['height']>0
    areas=[bounds['visualRect'],bounds['face']]
    # A 44px associated hit target is evidence, not a visual face. Exclude
    # unused hit-area padding and neighboring card dividers from the crop.
    if bounds['painted']:areas.append(bounds['painted'])
    # Union the actual control, visible outline and painted canvas. No
    # surplus vertical margin that captures an unrelated neighboring row.
    full=out/(name+'-viewport.png')
    screenshot_started=time.monotonic();page.screenshot(path=str(full),animations='allow');screenshot_ended=time.monotonic()
    if diagnostics is not None:diagnostics['screenshot']={'startedMonotonic':screenshot_started,'endedMonotonic':screenshot_ended,'durationMs':max(0.0,(screenshot_ended-screenshot_started)*1000)}
    # The single actual screenshot must be bracketed by identical current
    # owner, full RGBA frame, alpha/opaque mask, wrapper and face. No stale
    # resting mask can support a held footprint or held radial probe.
    current=read_bounds('after-screenshot')
    if bound_to_frame:
        difference=capture_difference(bounds,current)
        assert difference['identical'], f'{state} optical frame or owner changed across actual screenshot; witness-difference={difference}'
    else:
        assert all(current[key]==bounds[key] for key in ('ownerState','wrapperRect','face','visualRect','textReceipt')), f'{state} native capture owner or geometry changed'
    with Image.open(full) as img:
        x=math.floor(min(a['left'] for a in areas));y=math.floor(min(a['top'] for a in areas))
        xr=math.ceil(max(a['right'] for a in areas));yb=math.ceil(max(a['bottom'] for a in areas))
        assert 0<=x<xr<=img.width and 0<=y<yb<=img.height, f'visible control or painted optics clipped: {(x,y,xr,yb)} on {img.size}'
        img.crop((x,y,xr,yb)).save(out/(name+'.png'))
    return {'wrapper':rect,'crop':[x,y,xr,yb],'currentFrameBound':bound_to_frame,'viewportSha256':hashlib.sha256(full.read_bytes()).hexdigest(),**bounds}

def measured_checkbox_contrast(scheme, which, record, expected_ink):
    """A bounded real screenshot witness for the known 22px Kinora control.

    Twelve radial probes sample the actual visible cap and adjacent scene.
    Each local peak must come from a source-cap pixel with alpha >=250/255;
    an anti-aliased fringe or exterior shadow cannot supply the contrast.
    Every radial strip must pass, not merely their median.
    For the checked glyph, sample the original mark's rising central stroke
    against neighboring clear interior. This is a regression witness, not a
    claim about every pixel, theme, locale, or full WCAG compliance.
    """
    def lum(rgb):
        values=[v/255 for v in rgb]
        linear=[v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in values]
        return sum(a*b for a,b in zip(linear,(.2126,.7152,.0722)))
    def contrast(a,b):
        low,high=sorted((lum(a),lum(b)))
        return (high+.05)/(low+.05)
    def sample(state):
        f=record['captures'][state]['face']
        cx=round((f['left']+f['right'])/2)
        cy=round((f['top']+f['bottom'])/2)
        path=out/f'{scheme}-{which}-{state}-viewport.png'
        assert record['captures'][state]['currentFrameBound'] and record['captures'][state]['viewportSha256']==hashlib.sha256(path.read_bytes()).hexdigest(), f'{state} viewport does not match current frame receipt'
        with Image.open(path) as original:
            return original.convert('RGB'),cx,cy
    assert expected_ink.startswith('#') and len(expected_ink)==7, f'actual role ink not hex: {expected_ink}'
    ink=tuple(int(expected_ink[i:i+2],16) for i in (1,3,5))
    def radial(state):
        opaque=record['captures'][state]['opaqueSource']
        assert opaque and opaque['width']>0 and opaque['height']>0 and opaque['frameSha256'], f'{state} actual opaque source pixels unavailable'
        rect=opaque['rect']
        assert rect['width']>0 and rect['height']>0
        def full_cap(x,y):
            # Screenshot pixel-centre coordinates, independent of backing-store DPR.
            sx=math.floor((x+.5-rect['left'])*opaque['width']/rect['width'])
            sy=math.floor((y+.5-rect['top'])*opaque['height']/rect['height'])
            return 0<=sx<opaque['width'] and 0<=sy<opaque['height'] and opaque['rows'][sy][sx]=='1'
        actual,cx,cy=sample(state)
        with actual as image:
            assert 24<=cx<image.width-24 and 24<=cy<image.height-24
            probes=[];probe_samples=[]
            for dx,dy in ((1,0),(-1,0),(0,1),(0,-1)):
                for shift in (-2,0,2):
                    def at(d):return (cx+dx*d+dy*shift,cy+dy*d+dx*shift)
                    if state=='unchecked':
                        # Preserve the original resting raster criterion.
                        distances,adjacent_d=range(10,14),17
                    else:
                        # The held lens expands unequally on its axes. Find
                        # the actual outer opaque edge on this strip, then
                        # sample only the four nearest source-cap pixel centres.
                        admitted=[d for d in range(10,19) if full_cap(*at(d))]
                        assert admitted and not any(full_cap(*at(d)) for d in range(19,24)), f'held opaque edge not bounded in radial direction {(dx,dy,shift)}'
                        edge=admitted[-1]
                        distances,adjacent_d=range(max(10,edge-3),edge+1),max(17,edge+4)
                        assert all(full_cap(*at(d)) for d in distances), f'held opaque edge strip was not contiguous: {(dx,dy,shift)}'
                    adjacent_xy=at(adjacent_d)
                    assert not full_cap(*adjacent_xy), f'{state} adjacent scene fell within opaque cap: {adjacent_xy}'
                    adjacent=image.getpixel(adjacent_xy)
                    ring=[]
                    for d in distances:
                        xy=at(d)
                        if full_cap(*xy):ring.append({'xy':xy,'ratio':contrast(adjacent,image.getpixel(xy))})
                    assert ring, f'{state} no fully painted relevant edge pixels for radial direction {(dx,dy,shift)}'
                    peak=max(item['ratio'] for item in ring)
                    probes.append(peak)
                    probe_samples.append({'direction':[dx,dy,shift],'adjacent':adjacent_xy,'eligibleOpaquePixels':ring,'peakRatio':peak})
        return probes,probe_samples
    probes,probe_samples=radial('unchecked')
    held_probes,held_samples=radial('pressed')
    checked_image,cx,cy=sample('checked')
    with checked_image as image:
        assert 20<=cx<image.width-20 and 20<=cy<image.height-20
        mark=[image.getpixel((cx+x,cy+y)) for x in (1,2,3,4) for y in (-2,-1,0,1,2)]
        face=[image.getpixel((cx+x,cy+y)) for x in (-5,0,5) for y in (-8,-7,-6)]
        actual_glyph=min(mark,key=lambda pixel:sum((a-b)**2 for a,b in zip(pixel,ink)))
        glyph_diff=max(abs(a-b) for a,b in zip(actual_glyph,ink))
        a,b=sorted((lum(actual_glyph),statistics.median(map(lum,face))))
        glyph_contrast=(b+.05)/(a+.05)
    return {'offRadialPeakRatios':probes,'offRadialOpaqueSamples':probe_samples,'offMinimum':min(probes),'offMedian':statistics.median(probes),
            'heldRadialPeakRatios':held_probes,'heldRadialOpaqueSamples':held_samples,'heldMinimum':min(held_probes),'heldMedian':statistics.median(held_probes),
            'glyphRoleInk':ink,'glyphActualPixel':actual_glyph,'glyphChannelDelta':glyph_diff,
            'checkedGlyphContrast':glyph_contrast,'minimumWitness':3.0}

def optical_receipt(page,which,control,wrapper,forced):
    if which=='kinora':
        if not forced:
            try:wrapper.locator('.kp-checkbox-optical-cap[data-glass-ready="true"]').wait_for(state='visible',timeout=12000)
            except TimeoutError:pass
        page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
        return wrapper.evaluate("e=>{const face=e.querySelector('.ds-checkbox-box'), cap=e.querySelector('.kp-checkbox-optical-cap'),canvas=cap?.querySelector('canvas')||cap,mark=e.querySelector('.kp-checkbox-native-mark'); const style=n=>n&&getComputedStyle(n); return {host:e.getAttribute('data-glass-host'),faceReady:face?.hasAttribute('data-glass-ready')??false,capReady:cap?.getAttribute('data-glass-ready')??null,canvasVisibility:style(canvas)?.visibility??null,canvasDisplay:style(canvas)?.display??null,canvasWidth:canvas?.width??null,canvasHeight:canvas?.height??null,markDisplay:style(mark)?.display??null,markVisibility:style(mark)?.visibility??null,face:face&&{width:face.getBoundingClientRect().width,height:face.getBoundingClientRect().height}}}")
    # The upstream has an SSR canvas with the browser's default 300×150
    # backing store. The actual runtime lazily attaches a 2D presentation
    # context, resizes to round(CSS size * capped DPR), then paints pixels.
    # Do not acquire a canvas context until the exact resize proves attachment.
    read="""e=>{
      const c=e.querySelector('canvas'),s=c&&getComputedStyle(c),r=e.getBoundingClientRect();
      const css=c?.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);
      const expectedWidth=css?Math.max(2,Math.round(css.width*dpr)):null;
      const expectedHeight=css?Math.max(2,Math.round(css.height*dpr)):null;
      const resized=!!c&&!(c.width===300&&c.height===150)&&c.width===expectedWidth&&c.height===expectedHeight&&expectedWidth>2&&expectedHeight>2;
      const fallback=[...e.querySelectorAll('span[aria-hidden=true]')].some(n=>{const t=getComputedStyle(n),b=n.getBoundingClientRect();return t.visibility!=='hidden'&&t.display!=='none'&&b.width>0&&b.height>0});
      let painted=false;
      if(resized&&s.visibility!=='hidden'&&s.display!=='none'){
        const ctx=c.getContext('2d');
        if(ctx)try{const pixels=ctx.getImageData(0,0,c.width,c.height).data;for(let i=3;i<pixels.length;i+=4){if(pixels[i]>0){painted=true;break}}}catch{}
      }
      return {canvasVisibility:s?.visibility??null,canvasDisplay:s?.display??null,canvasWidth:c?.width??null,canvasHeight:c?.height??null,expectedWidth,expectedHeight,resized,painted,face:{width:r.width,height:r.height},fallbackVisible:fallback,ready:(resized&&painted)||(s?.visibility==='hidden'&&fallback)};
    }"""
    try:page.wait_for_function("e=>("+read+")(e).ready",arg=control.element_handle(),timeout=15000)
    except TimeoutError as exc:raise AssertionError(f'official canvas/React runtime not ready: {control.evaluate(read)}') from exc
    page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    receipt=control.evaluate(read)
    assert receipt['ready'],f'official canvas readiness retired: {receipt}'
    return receipt

def case(browser,scheme,forced,which):
    name=scheme+('-forced' if forced else '')+'-'+which;record={'blockedExternal':[],'expectedBlockedExternal':[],'pageErrors':[],'consoleErrors':[],'captures':{},'captureDiagnostics':{}}
    report['cases'][name]=record
    context=browser.new_context(viewport={'width':1440,'height':900},device_scale_factor=1,color_scheme=scheme,forced_colors='active' if forced else 'none',reduced_motion='no-preference',service_workers='block')
    def route(rt):
        u=urlparse(rt.request.url);origin=f'{u.scheme}://{u.netloc}'
        if origin==origins[which] or u.scheme in ('data','blob','about'):rt.continue_()
        else:
            # These requests are declared by the immutable upstream root.
            # Abort every external request, including known font and telemetry.
            known={
                'https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap':'upstream font CSS; system fallback, typography limited',
                'https://v.akalan.dev/_v/s.js':'upstream telemetry; never loaded',
                'https://api.github.com/repos/bilalgursen/liquid-glass':'upstream repository stars widget; never loaded'}
            if which=='official' and rt.request.url in known:record['expectedBlockedExternal'].append({'url':rt.request.url,'classification':known[rt.request.url]})
            else:record['blockedExternal'].append(rt.request.url)
            rt.abort('blockedbyclient')
    context.route('**/*',route)
    def websocket(ws):
        u=urlparse(ws.url);expected=urlparse(origins[which])
        if u.scheme=='ws' and u.netloc==expected.netloc:ws.connect_to_server()
        else:record['blockedExternal'].append(ws.url);ws.close(code=1008,reason='External WebSocket forbidden')
    context.route_web_socket('**/*',websocket)
    if which=='official':context.add_init_script(f"try{{localStorage.setItem('liquid-glass-theme','{scheme}')}}catch{{}}")
    page=context.new_page();page.on('pageerror',lambda e:record['pageErrors'].append(str(e)));page.on('console',lambda m:record['consoleErrors'].append(m.text) if m.type=='error' else None)
    try:
        page.goto(origins[which]+('/light-lab' if which=='official' else '/prism-controls-lab.html?checkbox-evidence=1'),wait_until='domcontentloaded',timeout=60000)
        if which=='kinora':
            page.get_by_label('Lab theme').select_option('light' if scheme=='light' else 'kinora-classic')
            page.get_by_label('Material tier').select_option('full')
        control=page.get_by_role('checkbox',name=labels[which],exact=True);control.wait_for(state='attached',timeout=45000);assert control.count()==1,'exact checkbox target not unique'
        wrapper=control.locator('xpath=ancestor::label[1]') if which=='kinora' else control.locator('xpath=..')
        assert wrapper.count()==1,'exact checkbox wrapper not unique';wrapper.scroll_into_view_if_needed()
        record['matchedLabel']=require_expected_checkbox_label(wrapper.inner_text(),which)
        record['documentTheme']=theme_receipt(page)
        assert record['documentTheme']['forced']==forced, 'forced-colors environment did not apply'
        record['initialChecked']=checked(control)
        assert isinstance(record['initialChecked'],bool),'checkbox needs a real native or explicit ARIA state'
        # Use actual optical readiness before displaying the genuine upstream native view.
        # Preserve the ordinary Kinora appearance even when Dense content is intentionally fallback.
        if which=='official':
            record['initialOptical']=optical_receipt(page,which,control,wrapper,forced)
            record['initialChecked']=checked(control)
        assert record['initialChecked'] is True, f'{which} checkbox must start in the reference checked state'
        page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
        page.screenshot(path=str(out/(name+'-native-viewport.png')))
        if not forced and which=='kinora':
            # Explicitly opt into a Lab-only content study using the actual Appearance resolver.
            # Classic remains a separate authentic fallback; no production CSS/state is forced.
            page.get_by_label('Lab theme').select_option('light' if scheme=='light' else 'spatial-glass')
            page.get_by_label('Material tier').select_option('full')
            page.get_by_role('checkbox',name='Explicit content optics study (Lab only)',exact=True).check()
            page.wait_for_function("""()=>{const s=getComputedStyle(document.documentElement);return document.documentElement.dataset.materialStyle==='optical'&&s.getPropertyValue('--material-content-tier-effective').trim()==='full'&&s.getPropertyValue('--material-content-filter-effective').includes('blur(8px)')}""",timeout=5000)
            record['studyTheme']=theme_receipt(page)
            wrapper.scroll_into_view_if_needed()
            record['initialOptical']=optical_receipt(page,which,control,wrapper,False)
            record['initialChecked']=checked(control)
            page.screenshot(path=str(out/(name+'-optical-study-native-viewport.png')))
        record['typography']=typography_receipt(page,wrapper)
        record['typography']['classification']='system fallback; upstream font CSS intentionally blocked' if which=='official' and any('font CSS' in r['classification'] for r in record['expectedBlockedExternal']) else 'local computed font stack'
        if not forced:
            neutral='#e7e9ee' if scheme=='light' else '#20242a'
            stage=wrapper.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " kp-card " )][1]') if which=='kinora' else wrapper.locator('xpath=ancestor::section[1]')
            assert stage.count()==1, 'actual comparison backdrop not found'
            stage.evaluate("(e,color)=>{e.style.setProperty('background',color,'important');e.style.setProperty('--glass-surface',color);window.dispatchEvent(new Event('resize'))}",neutral)
            rgb='rgb(231, 233, 238)' if scheme=='light' else 'rgb(32, 36, 42)'
            settle=f"e=>{{const s=getComputedStyle(e);return s.backgroundColor==={json.dumps(rgb)}&&s.getPropertyValue('--glass-surface').trim()==={json.dumps(neutral)}}}"
            observe="e=>{const s=getComputedStyle(e);return {background:s.backgroundColor,glassSurface:s.getPropertyValue('--glass-surface').trim()}}"
            try:page.wait_for_function(settle,arg=stage.element_handle(),timeout=5000)
            except TimeoutError as exc:raise AssertionError(f'neutral stage did not settle: {stage.evaluate(observe)}') from exc
            record['normalizedBackdrop']={'requested':neutral,**stage.evaluate(observe)}
            assert record['normalizedBackdrop']['background']==rgb and record['normalizedBackdrop']['glassSurface']==neutral, 'normalized stage must actually settle'
        record['backdrop']=wrapper.evaluate("e=>{const a=[];for(let p=e;p&&a.length<5;p=p.parentElement){const s=getComputedStyle(p);a.push({tag:p.tagName,background:s.backgroundColor,backgroundImageKind:s.backgroundImage==='none'?'none':s.backgroundImage.startsWith('url(')?'url':'gradient-or-other'})}return a}")
        def capture(capture_name, state, press=None):
            diagnostic={'state':state,'reads':[]}
            record['captureDiagnostics'][capture_name]=diagnostic
            image=crop_actual(page,wrapper,name+'-'+state,press,diagnostic)
            record['captures'][capture_name]=image
            return image
        if checked(control):
            # Preserve actual initial checked rendering before any transition.
            capture('initial-checked','initial-checked')
            (wrapper if which=='kinora' else control).click();wait_checked(page,control,False,'initial real click')
        record['opticalUnchecked']=optical_receipt(page,which,control,wrapper,forced);capture('unchecked','unchecked')
        if which=='kinora':
            hit=record['captures']['unchecked']['wrapper'];face=record['opticalUnchecked']['face']
            assert hit['width']>=44 and hit['height']>=44, f'native hit target too small: {hit}'
            assert face['width']==22 and face['height']==22, f'optical-requested face geometry drifted: {face}'
        # Reach the genuine keyboard target through the page's actual Tab order.
        if control.evaluate('e=>e===document.activeElement'):
            page.keyboard.press('Shift+Tab')
            assert not control.evaluate('e=>e===document.activeElement'),'checkbox could not leave its natural Tab position'
        for _ in range(160):
            if control.evaluate('e=>e===document.activeElement'):break
            page.keyboard.press('Tab')
        assert control.evaluate('e=>e===document.activeElement'), 'checkbox not reached in native Tab sequence'
        capture('focus','focus')
        if which=='kinora':
            label=record['captures']['focus']['wrapper']
            ring=record['captures']['focus']['face']
            assert label['x'] <= ring['left'] < ring['right'] <= label['x']+label['width'], 'focus ring outside label width'
            assert label['y'] <= ring['top'] < ring['bottom'] <= label['y']+label['height'], 'focus ring outside label height'
        record['focusVisible']=control.evaluate("e=>{const face=e instanceof HTMLInputElement?e.parentElement?.querySelector('.ds-checkbox-box'):e;const s=face&&getComputedStyle(face);return {matches:e.matches(':focus-visible'),outline:s?.outlineStyle??null,width:s?.outlineWidth??null,color:s?.outlineColor??null,shadow:s?.boxShadow??null}}")
        assert record['focusVisible']['matches'] and record['focusVisible']['outline']!='none' and float((record['focusVisible']['width'] or '0px').removesuffix('px'))>=2, 'actual visible focus outline missing'
        page.keyboard.press('Space');wait_checked(page,control,True,'Space check')
        record['opticalChecked']=optical_receipt(page,which,control,wrapper,forced);capture('checked','checked')
        page.keyboard.press('Space');wait_checked(page,control,False,'Space uncheck')
        click_target=wrapper if which=='kinora' else control
        click_target.scroll_into_view_if_needed();rect=click_target.bounding_box();assert rect
        x=rect['x']+rect['width']/2;y=rect['y']+rect['height']/2
        # Observe actual trusted pointer events on the exact connected target.
        # No injected event or simulated pressed style can qualify this receipt.
        target=click_target.element_handle();assert target
        press=target.evaluate_handle("""target=>{
          let down=null,up=null,cancelled=false,active=false;
          const controller=new AbortController();
          const read=e=>({trusted:e.isTrusted,inside:e.composedPath().includes(target),id:e.pointerId,primary:e.isPrimary,button:e.button});
          const observe=e=>{
            const row=read(e);
            if(e.type==='pointerdown'&&row.inside){
              if(down||!row.trusted||!row.primary||row.button!==0){cancelled=true;active=false;return}
              down=row;active=true;return
            }
            if(!down||row.id!==down.id)return;
            if(e.type==='pointercancel'||!target.isConnected){cancelled=true;active=false;return}
            if(e.type==='pointerup'){up=row;active=false;if(!row.inside||!row.trusted||!row.primary||row.button!==0)cancelled=true}
          };
          for(const event of ['pointerdown','pointerup','pointercancel'])document.addEventListener(event,observe,{capture:true,signal:controller.signal});
          return {snapshot:()=>({down,up,cancelled,active:active&&target.isConnected}),stop:()=>controller.abort()}
        }""")
        page.mouse.move(x,y);page.mouse.down();assert not checked(control),'pointer press prematurely toggled'
        if which=='kinora':assert wrapper.get_attribute('data-kp-press-source')=='pointer','actual primary pointer hold not owned'
        record['opticalPressed']=optical_receipt(page,which,control,wrapper,forced)
        capture('pressed','pressed',press)
        page.mouse.up();wait_checked(page,control,True,'actual pointer release')
        record['trustedPress']=press.evaluate('p=>{const result=p.snapshot();p.stop();return result}')
        held_receipt=record['captures']['pressed']['ownerState']['pressReceipt']
        release=record['trustedPress']
        assert release['down']==held_receipt['down'] and release['up'] and release['up']['id']==release['down']['id'] and release['up']['trusted'] and release['up']['inside'] and not release['active'] and not release['cancelled'], 'actual matching trusted release missing'
        record['functional']=True
        def optical_ready(receipt):
            visible=receipt.get('canvasVisibility')!='hidden' and receipt.get('canvasDisplay')!='none' and (receipt.get('canvasWidth') or 0)>2 and (receipt.get('canvasHeight') or 0)>2
            return visible and ((receipt.get('resized') and receipt.get('painted')) if which=='official' else (receipt.get('faceReady') and receipt.get('capReady')=='true'))
        record['visualEvidenceType']='forced-colors accessibility state' if forced else ('optical-ready' if all(optical_ready(record[key]) for key in ('opticalUnchecked','opticalChecked','opticalPressed')) and all(record['captures'][key]['alpha'] and record['captures'][key]['currentFrameBound'] for key in ('unchecked','checked','pressed')) else 'fallback or readiness incomplete')
        if not forced and record['visualEvidenceType']=='optical-ready':
            rest=record['captures']['unchecked']['alpha'];held=record['captures']['pressed']['alpha']
            record['measuredPressFootprint']={'rest':[rest['right']-rest['left'],rest['bottom']-rest['top']], 'held':[held['right']-held['left'],held['bottom']-held['top']]}
            # Both optical renderers must provide a distinct current pressed
            # frame rather than a stable resting image during pointer hold.
            rest_frame=record['captures']['unchecked']['opaqueSource']['frameSha256']
            held_frame=record['captures']['pressed']['opaqueSource']['frameSha256']
            rest_size=record['measuredPressFootprint']['rest'];held_size=record['measuredPressFootprint']['held']
            held_verified=bool(rest_frame and held_frame and rest_frame!=held_frame and
                all(h>=r for r,h in zip(rest_size,held_size)) and any(h>r for r,h in zip(rest_size,held_size)))
            record['heldOpticalFrameVerified']=held_verified
            assert held_verified, 'held optical evidence incomplete: no distinct expanded current pressed frame'
            if which=='kinora':
                assert record['measuredPressFootprint']['held'][0]>record['measuredPressFootprint']['rest'][0] and record['measuredPressFootprint']['held'][1]>record['measuredPressFootprint']['rest'][1], f'held cap did not expand: {record["measuredPressFootprint"]}'
                # Measure the actual fully painted lens separately from its
                # ambient shadow. The old broad press looked horizontally
                # smeared. The new cap should lift vertically, not fake it
                # through a larger transparent canvas or shadow.
                def opaque_dimensions(state):
                    source=record['captures'][state]['opaqueSource']
                    capture=record['captures'][state]
                    assert capture['currentFrameBound'] and source and source['frameSha256'] and source['width']>0 and source['height']>0
                    assert capture['viewportSha256']==hashlib.sha256((out/f'{name}-{state}-viewport.png').read_bytes()).hexdigest(), f'{state} viewport digest changed'
                    points=[(x,y) for y,row in enumerate(source['rows']) for x,pixel in enumerate(row) if pixel=='1']
                    assert points, f'no fully painted {state} cap'
                    xs,ys=zip(*points)
                    assert_cap_inside_label(capture, state, xs, ys)
                    return [(max(xs)-min(xs)+1)*source['rect']['width']/source['width'],
                            (max(ys)-min(ys)+1)*source['rect']['height']/source['height']]
                opaque_rest,opaque_held=opaque_dimensions('unchecked'),opaque_dimensions('pressed')
                opaque_dimensions('focus')
                opaque_dimensions('checked')
                record['opaquePressFootprint']={'rest':opaque_rest,'held':opaque_held}
                dx,dy=(opaque_held[i]-opaque_rest[i] for i in (0,1))
                assert dx>0 and dy>dx, f'actual opaque cap must lift more vertically than horizontally: {record["opaquePressFootprint"]}'
        if not forced and record['visualEvidenceType']!='optical-ready':report['failures'].append({'case':name,'opticalReadinessIncomplete':True})
        if which=='kinora' and not forced and record['visualEvidenceType']=='optical-ready':
            ink=wrapper.evaluate("e=>getComputedStyle(e).getPropertyValue('--role-primary-action-ink').trim()")
            witness=measured_checkbox_contrast(scheme,which,record,ink)
            record['actualRasterContrastWitness']=witness
            assert witness['glyphChannelDelta']<=20 and witness['checkedGlyphContrast']>=3, f'actual checked glyph contrast/ink failed: {witness}'
            assert len(witness['offRadialPeakRatios'])==12 and witness['offMinimum']>=3, f'actual unchecked cap boundary contrast failed in one or more opaque radial strips: {witness}'
            assert len(witness['heldRadialPeakRatios'])==12 and witness['heldMinimum']>=3, f'actual pressed cap boundary contrast failed in one or more opaque radial strips: {witness}'
    except Exception as e:report['failures'].append({'case':name,'failure':repr(e),'traceback':traceback.format_exc(limit=5)});record['functional']=False
    finally:
        if record['pageErrors']:report['failures'].append({'case':name,'pageErrors':record['pageErrors']})
        if record['blockedExternal']:report['failures'].append({'case':name,'blockedExternal':record['blockedExternal']})
        context.close()

def compose(scheme,forced,state):
    prefix=scheme+('-forced' if forced else '');paths=[out/f'{prefix}-{which}-{state}.png' for which in ('official','kinora')]
    if not all(x.is_file() for x in paths):return
    with Image.open(paths[0]).convert('RGB') as left,Image.open(paths[1]).convert('RGB') as right:
        w=max(left.width,right.width,260);h=max(left.height,right.height);canvas=Image.new('RGB',(2*w+48,h+66),'#20242a');draw=ImageDraw.Draw(canvas)
        draw.text((16,12),'Liquid Glass (reference)',fill='white');draw.text((w+32,12),'Kinora (first-party)',fill='white')
        canvas.paste(left,(16+(w-left.width)//2,38));canvas.paste(right,(w+32+(w-right.width)//2,38));canvas.save(out/f'{prefix}-{state}-side-by-side.png')

try:
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True,chromium_sandbox=True,timeout=25000)
        report['browserVersion']=browser.version
        for scheme,forced in [('light',False),('dark',False),('light',True)]:
            for which in ('official','kinora'):case(browser,scheme,forced,which)
            for state in ('unchecked','focus','checked','pressed'):compose(scheme,forced,state)
        browser.close()
except Exception as e:report['failures'].append({'runnerFailure':str(e)})
(out/'comparison-report.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({'cases':len(report['cases']),'failures':report['failures'],'classification':report['classification']}));raise SystemExit(1 if report['failures'] else 0)
