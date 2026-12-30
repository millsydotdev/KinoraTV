#!/usr/bin/env python3
"""Actual pinned RangeSlider comparison evidence; never declares superiority."""
import argparse
import secrets
from importlib.metadata import version
import json
import math
import subprocess
import traceback
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image, ImageDraw
from playwright.sync_api import TimeoutError, sync_playwright
from slider_value_evidence import (ValueAdmissionFailure, ProtocolSampleTimeout, ProtocolSampleFailure,
    bounded_protocol, protocol_sample, protocol_batch, admit_value, retain_failure_diagnostic)

assert version("playwright")=="1.62.0", "pinned sync-CDP bounded adapter requires exact Playwright 1.62.0"

OFFICIAL_SHA = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"

parser = argparse.ArgumentParser()
parser.add_argument("--output", required=True)
parser.add_argument("--official-sha", required=True)
parser.add_argument("--kinora-sha", required=True)
parser.add_argument("--scheme", required=True, choices=("light", "dark", "forced"))
args = parser.parse_args()

assert args.official_sha == OFFICIAL_SHA, "wrong pinned Liquid Glass source"
assert len(args.kinora_sha) == 40 and all(
    c in "0123456789abcdef" for c in args.kinora_sha
)

actual_kinora = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
actual_official = subprocess.check_output(
    ["git", "-C", ".comparison-reference", "rev-parse", "HEAD"], text=True
).strip()
assert actual_kinora == args.kinora_sha, "Kinora checkout identity mismatch"
assert actual_official == args.official_sha, "reference checkout identity mismatch"

out = Path(args.output)
out.mkdir(parents=True, exist_ok=False)

origins = {
    "official": "http://127.0.0.1:4202",
    "kinora": "http://127.0.0.1:4201",
}
labels = {"official": "Brightness", "kinora": "Brightness"}
scheme, forced = ("light", True) if args.scheme == "forced" else (args.scheme, False)
case_prefix = scheme + ("-forced" if forced else "")
required_cases = [f"{case_prefix}-{side}" for side in ("official", "kinora")]
required_states = ["value-40", "focus", "held-drag", "released"]
required_captures = ["native-initial", *required_states]
required_artifacts = [
    f"{case}-{state}{suffix}.png"
    for case in required_cases
    for state in required_captures
    for suffix in ("", "-viewport")
] + [f"{case_prefix}-{state}-side-by-side.png" for state in required_states]
report = {
    "classification": "actual hosted Slider comparison evidence; not superiority or release acceptance",
    "officialSha": actual_official,
    "kinoraSha": actual_kinora,
    "viewport": [1440, 900],
    "deviceScale": 1,
    "matchedValue": 40,
    "labels": labels,
    "labelSemantics": "matched Brightness label and raw numeric value text; compare actual controls and geometry",
    "comparisonGroup": args.scheme,
    "requiredCases": required_cases,
    "requiredCaptures": required_captures,
    "requiredComparisons": required_states,
    "requiredArtifactFiles": required_artifacts,
    "completedCases": [],
    "completedComparisons": [],
    "executionComplete": False,
    "complete": False,
    "passed": False,
    "cases": {},
    "failures": [],
}


def checkpoint():
    # Cancellation must leave a readable receipt, never a partial JSON file.
    temporary = out / "comparison-report.json.tmp"
    temporary.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    temporary.replace(out / "comparison-report.json")


checkpoint()


def raf2(page):
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")


class PinnedNativeRange:
    """One exact main-world DOM node and three captured owner ancestors.

    Playwright 1.62.0's public synchronous CDP send has no wall timeout.
    Use its pinned sync dispatcher for the same underlying asynchronous CDP
    send, wrapped in our hard wall-budget coroutine. ReturnByValue keeps
    each actual native snapshot in a single protocol response.
    """
    def __init__(self,page,context,handle,section,wrapper,track,which):
        self.key='__kinoraSliderEvidence_'+secrets.token_hex(16)
        self.handle=handle
        self.page=page
        self.which=which
        # The same bounded async bridge also covers the initial CDP session.
        self.session=context._sync(bounded_protocol(context._impl_obj.new_cdp_session(page=page._impl_obj),2500))
        # Transfer exact ElementHandles into the main-world once. The source
        # also drains sticky actual MutationObserver retirement before reads.
        pin_source=Path(__file__).with_name('slider_native_pin.js').read_text(encoding='utf-8')
        admitted=page._sync(bounded_protocol(page._impl_obj.evaluate(pin_source,
            arg={'key':self.key,'node':handle._impl_obj,'section':section._impl_obj,
                 'wrapper':wrapper._impl_obj,'track':track._impl_obj,'which':which}),2500))
        assert admitted is True,'actual unique native input pin was refused'

    def sample_expression(self,details=False):
        return """(()=>{
          const key=KEY, pinned=globalThis[key];
          if(!pinned)return {pinCurrent:false,pinToken:key,connected:false,native:false};
          const {node:e,section,wrapper,track}=pinned;
          const connected=e.isConnected&&e.ownerDocument===document;
          const current=pinned.current();
          const sample={pinCurrent:current,pinRetiredReason:pinned.reason(),pinToken:key,tag:e.tagName,type:e.getAttribute('type'),
            native:e instanceof HTMLInputElement&&e.type==='range',connected,focused:document.activeElement===e,
            focusVisible:e.matches(':focus-visible'),readOnly:e.readOnly,value:Number(e.value??e.getAttribute('aria-valuenow')),
            valueAsNumber:e.valueAsNumber,valueRaw:e.value,min:Number(e.min??e.getAttribute('aria-valuemin')),
            max:Number(e.max??e.getAttribute('aria-valuemax')),step:e.step||null,minRaw:e.min,maxRaw:e.max,stepRaw:e.step,
            ariaNow:e.getAttribute('aria-valuenow'),ariaMin:e.getAttribute('aria-valuemin'),ariaMax:e.getAttribute('aria-valuemax'),
            ariaText:e.getAttribute('aria-valuetext'),disabled:e.disabled,id:e.id,ariaLabel:e.getAttribute('aria-label')};
          if(DETAILS){const s=getComputedStyle(e),r=e.getBoundingClientRect(),pad=s.outlineStyle==='none'?0:Math.max(0,parseFloat(s.outlineWidth)||0)+Math.max(0,parseFloat(s.outlineOffset)||0);
            sample.details={role:e.getAttribute('role'),display:s.display,visibility:s.visibility,opacity:s.opacity,clip:s.clipPath,
              rect:{x:r.x,y:r.y,width:r.width,height:r.height},outline:{style:s.outlineStyle,width:s.outlineWidth,color:s.outlineColor},
              extent:{left:r.left-pad,top:r.top-pad,right:r.right+pad,bottom:r.bottom+pad}};}
          return sample;
        })()""".replace('KEY',json.dumps(self.key)).replace('DETAILS','true' if details else 'false')
    def evaluate(self,expression,timeout,await_promise):
        try:
            result=self.page._sync(bounded_protocol(self.session.send('Runtime.evaluate',{
                'expression':expression,'returnByValue':True,'awaitPromise':await_promise,
                'timeout':timeout,'silent':True,
            }),timeout))
            return result
        except (ProtocolSampleTimeout,ProtocolSampleFailure):raise
        except Exception as exc:raise ProtocolSampleFailure(f'pinned native CDP read failed: {exc}') from exc


    def read(self,timeout,details=False):
        return protocol_sample(self.evaluate(self.sample_expression(details),timeout,False))

    def read_batch(self,timeout):
        # The hosted dark reference returned one current coherent sample at
        # 1507ms, then exhausted the remaining budget on a second round trip.
        # Make the browser perform three actual current-owner reads 50ms
        # apart in separate tasks; no duplicate read, hidden mutation, longer
        # deadline, or cached values. Each invokes the sticky pin admission.
        expression="""(async()=>{
          const read=()=>SAMPLE;
          const started=performance.now(),deadline=started+BUDGET,samples=[];
          let next=started;
          for(let i=0;i<3;i++){
            while(performance.now()<next){
              await new Promise(resolve=>setTimeout(resolve,Math.max(1,next-performance.now())));
            }
            if(performance.now()>deadline)break;
            const native=read(),observed=performance.now();
            samples.push({browserElapsedMs:observed-started,native});
            if(native.pinCurrent!==true||observed>=deadline)break;
            // A 1ms scheduling margin keeps both elapsed-time representations >=50ms.
            next=observed+51;
          }
          return {samples};
        })()""".replace('SAMPLE',self.sample_expression()).replace('BUDGET',json.dumps(timeout))
        return protocol_batch(self.evaluate(expression,timeout,True),self.key)

    def start_value_trace(self,timeout=500):
        """Arm a passive, bounded trace on the exact current native owner."""
        if self.which!='official':return {'started':False,'reason':'official-only'}
        trace_key=self.key+'_arrow_trace'
        expression="""(()=>{
          const pinned=globalThis[PIN],traceKey=TRACE;
          if(!pinned||!pinned.current())return {started:false,reason:pinned?.reason()??'pin-unavailable'};
          const e=pinned.node,w=pinned.wrapper,doc=e.ownerDocument;
          const clean=s=>String(s??'').replace(/\\s+/gu,' ').trim();
          const label=[...w.querySelectorAll('label')].filter(n=>clean(n.textContent)==='Brightness');
          const row=label.length===1?label[0].parentElement:null;
          const counter=row&&row.children.length===2?row.children[1]:null;
          const events=[];let observer=null,stopped=false;
          const small=(v,n)=>v==null?null:String(v).slice(0,n);
          const snapshot=()=>({
            atMs:performance.now(),pinCurrent:pinned.current(),focused:doc.activeElement===e,
            value:small(e.value,16),ariaNow:small(e.getAttribute('aria-valuenow'),16),
            ariaText:small(e.getAttribute('aria-valuetext'),48),
            counterText:counter?small(counter.textContent,32):null
          });
          const push=(kind,details={})=>{
            if(events.length>=48){state.truncated=true;return}
            events.push({kind,...details,...snapshot()});
          };
          const listeners=[];
          for(const type of ['keydown','keyup','input','change']){
            const listener=event=>{
              if(event.target!==e)return;
              push('event',{type,trusted:event.isTrusted===true,key:type==='keydown'||type==='keyup'?small(event.key,24):null});
            };
            e.addEventListener(type,listener,true);listeners.push([type,listener]);
          }
          observer=new MutationObserver(records=>{
            for(const r of records){
              if(r.target===e&&['aria-valuetext','aria-valuenow','value'].includes(r.attributeName))
                push('mutation',{target:'native',attribute:r.attributeName,oldValue:small(r.oldValue,48)});
              else if(counter&&(r.target===counter||counter.contains(r.target))&&(r.type==='characterData'||r.type==='childList'))
                push('mutation',{target:'counter',attribute:r.type,oldValue:r.type==='characterData'?small(r.oldValue,32):null});
            }
          });
          observer.observe(e,{attributes:true,attributeOldValue:true,attributeFilter:['aria-valuetext','aria-valuenow','value']});
          if(counter)observer.observe(counter,{subtree:true,childList:true,characterData:true,characterDataOldValue:true});
          const stop=()=>{if(stopped)return;stopped=true;observer.disconnect();for(const [type,listener] of listeners)e.removeEventListener(type,listener,true)};
          const state={pinned,e,events,listeners,observer,snapshot,stop,truncated:false,counterFound:!!counter,autoStopped:false,timer:null};
          state.start=snapshot();
          Object.defineProperty(globalThis,traceKey,{value:state,configurable:true});
          state.timer=setTimeout(()=>{state.autoStopped=true;stop();delete globalThis[traceKey]},2600);
          return {started:true,counterFound:!!counter,initial:state.start,maxEntries:48};
        })()""".replace('PIN',json.dumps(self.key)).replace('TRACE',json.dumps(trace_key))
        try:
            return protocol_sample(self.evaluate(expression,timeout,False))
        except (ProtocolSampleTimeout,ProtocolSampleFailure) as exc:
            return {'started':False,'failure':type(exc).__name__,'detail':str(exc)[:160]}

    def finish_value_trace(self,timeout=500):
        """Stop observers and return bounded diagnostic data, never admission."""
        if self.which!='official':return {'captured':False,'reason':'official-only'}
        trace_key=self.key+'_arrow_trace'
        expression="""(()=>{
          const key=TRACE,state=globalThis[key];
          if(!state)return {captured:false,reason:'trace-unavailable'};
          const {pinned,e,events,listeners,observer,snapshot}=state;
          const pending=observer.takeRecords();
          for(const r of pending){
            if(r.target===e&&['aria-valuetext','aria-valuenow','value'].includes(r.attributeName)&&events.length<48)
              events.push({kind:'mutation',target:'native',attribute:r.attributeName,oldValue:String(r.oldValue??'').slice(0,48),...snapshot()});
            else if(state.counterFound&&(r.type==='characterData'||r.type==='childList')&&events.length<48)
              events.push({kind:'mutation',target:'counter',attribute:r.type,oldValue:r.type==='characterData'?String(r.oldValue??'').slice(0,32):null,...snapshot()});
            else if(events.length>=48)state.truncated=true;
          }
          clearTimeout(state.timer);state.stop();
          const result={captured:true,ownerCurrent:pinned.current(),counterFound:state.counterFound,
            initial:state.start,final:snapshot(),events,truncated:state.truncated,
            autoStopped:state.autoStopped,maxEntries:48};
          delete globalThis[key];return result;
        })()""".replace('TRACE',json.dumps(trace_key))
        try:
            return protocol_sample(self.evaluate(expression,timeout,False))
        except (ProtocolSampleTimeout,ProtocolSampleFailure) as exc:
            return {'captured':False,'failure':type(exc).__name__,'detail':str(exc)[:160]}


def value_of(control, timeout=2500, details=False):
    sample=control.read(timeout=timeout,details=details)
    assert sample.get('pinCurrent') is True,'actual pinned native range disconnected or replaced'
    return sample


def wait_value(control, expected, operation, *, which, record, require_focus=False):
    return admit_value(
        control.read,expected,operation,which=which,record=record,checkpoint=checkpoint,
        timeout_error=ProtocolSampleTimeout,require_focus=require_focus,read_batch=control.read_batch,
    )


def theme_receipt(page):
    return page.evaluate("""() => {
      const e=document.documentElement,s=getComputedStyle(e);
      return {
        attr:e.getAttribute('data-theme'),
        scheme:s.colorScheme,
        forced:matchMedia('(forced-colors:active)').matches,
        materialStyle:e.dataset.materialStyle||null,
        contentTier:s.getPropertyValue('--material-content-tier-effective').trim(),
        contentFilter:s.getPropertyValue('--material-content-filter-effective').trim()
      }
    }""")


def slider_wrapper(which, control):
    if which == "kinora":
        wrapper = control.locator("xpath=ancestor::div[contains(concat(' ',normalize-space(@class),' '),' kp-slider ')][1]")
        track = control.locator("xpath=ancestor::div[contains(concat(' ',normalize-space(@class),' '),' kp-slider-control ')][1]")
    else:
        # Upstream custom pointer track is the exact nearest ancestor that owns
        # the real canvas; the keyboard/AX thumb inside it is intentionally tiny.
        track = control.locator("xpath=ancestor::*[.//canvas][1]")
        wrapper = control.locator("xpath=ancestor::*[.//canvas and .//*[normalize-space(text())='Brightness']][1]")
    assert wrapper.count() == 1 and track.count()==1, f"{which}: slider wrapper/track not unique"
    return wrapper,track


def optical_receipt(page, which, control, wrapper, forced):
    if forced:
        if which == "kinora":
            return wrapper.evaluate("""e => {
              const p=e.querySelector('.kp-slider-glass-plane');
              const input=e.querySelector('input[type=range]');
              return {forced:true,planeDisplay:p?getComputedStyle(p).display:null,
                planeReady:p?.dataset.glassReady||null,
                nativeAppearance:input&&getComputedStyle(input).appearance,
                inputVisible:!!input&&getComputedStyle(input).visibility!=='hidden'}
            }""")
        # Upstream keyboard input is intentionally visually hidden; record
        # actual semantic control separately from the actual painted track.
        sample=value_of(control,details=True)
        semantic={'tag':sample['tag'],'value':sample['value'],**{k:sample['details'][k] for k in ('role','display','visibility','opacity','clip')}}
        visual=wrapper.evaluate("""e=>{const c=e.querySelector('canvas'),s=c&&getComputedStyle(c);return {canvasDisplay:s?.display??null,canvasVisibility:s?.visibility??null,canvasWidth:c?.width??null,canvasHeight:c?.height??null,fallback:[...e.querySelectorAll('span[aria-hidden=true]')].some(n=>{const st=getComputedStyle(n),r=n.getBoundingClientRect();return st.display!=='none'&&st.visibility!=='hidden'&&r.width>0&&r.height>0})}}""")
        return {"forced":True,"semanticControl":semantic,"visualTrack":visual}

    if which == "kinora":
        try:
            page.wait_for_function("""e => {
              const p=e.querySelector('.kp-slider-glass-plane');
              const c=e.querySelector('.kp-slider-glass-canvas');
              const r=c?.getBoundingClientRect();
              const host=e.querySelector('.kp-slider-control');
              return host?.hasAttribute('data-glass-ready') &&
                p?.getAttribute('data-glass-ready')==='true' &&
                !!c && c.width>2 && c.height>2 && !(c.width===300&&c.height===150) && r?.width>0 && r?.height>0 && c.width===Math.round(r.width*Math.min(devicePixelRatio||1,2)) && c.height===Math.round(r.height*Math.min(devicePixelRatio||1,2)) && getComputedStyle(p).opacity==='1' &&
                getComputedStyle(p).display!=='none' &&
                getComputedStyle(p).visibility!=='hidden'
            }""", arg=wrapper, timeout=15000)
        except TimeoutError as exc:
            raise AssertionError(
                f"Kinora optical canvas never became ready: "
                f"{wrapper.evaluate('e=>({host:e.dataset.glassReady,plane:e.querySelector(\".kp-slider-glass-plane\")?.dataset.glassReady,canvas:[e.querySelector(\"canvas\")?.width,e.querySelector(\"canvas\")?.height]})')}"
            ) from exc
        raf2(page)
        return wrapper.evaluate("""e => {
          const p=e.querySelector('.kp-slider-glass-plane');
          const c=e.querySelector('.kp-slider-glass-canvas');
          const r=c.getBoundingClientRect();
          return {ready:e.querySelector('.kp-slider-control')?.hasAttribute('data-glass-ready')&&p.dataset.glassReady==='true',
            planeDisplay:getComputedStyle(p).display,canvasWidth:c.width,canvasHeight:c.height,
            cssWidth:r.width,cssHeight:r.height}
        }""")

    # The reference canvas is a 2D presentation surface. Reject untouched SSR
    # 300x150; only inspect pixels after the runtime resized it to its CSS bounds.
    read = """e => {
      const c=e.querySelector('canvas');
      const s=c&&getComputedStyle(c);
      const r=c?.getBoundingClientRect();
      const dpr=Math.min(devicePixelRatio||1,2);
      const ew=r?Math.max(2,Math.round(r.width*dpr)):null;
      const eh=r?Math.max(2,Math.round(r.height*dpr)):null;
      const resized=!!c&&!(c.width===300&&c.height===150)&&
        c.width===ew&&c.height===eh&&ew>2&&eh>2;
      let painted=false;
      if(resized&&s.visibility!=='hidden'&&s.display!=='none'){
        const ctx=c.getContext('2d');
        if(ctx)try{
          const px=ctx.getImageData(0,0,c.width,c.height).data;
          for(let i=3;i<px.length;i+=4)if(px[i]>0){painted=true;break}
        }catch{}
      }
      const fallback=[...e.querySelectorAll('span[aria-hidden=true]')].some(n=>{
        const q=getComputedStyle(n),b=n.getBoundingClientRect();
        return q.display!=='none'&&q.visibility!=='hidden'&&b.width>0&&b.height>0
      });
      return {canvasWidth:c?.width??null,canvasHeight:c?.height??null,
        expectedWidth:ew,expectedHeight:eh,resized,painted,
        visibility:s?.visibility??null,display:s?.display??null,
        fallbackVisible:fallback,ready:(resized&&painted)||(s?.visibility==='hidden'&&fallback)}
    }"""
    try:
        page.wait_for_function(
            f"e => ({read})(e).ready", arg=wrapper, timeout=15000
        )
    except TimeoutError as exc:
        raise AssertionError(
            f"reference canvas/React renderer not ready: {wrapper.evaluate(read)}"
        ) from exc
    raf2(page)
    receipt = wrapper.evaluate(read)
    assert receipt['ready'] and receipt['resized'] and receipt['painted'], f'reference actual optical renderer readiness lost: {receipt}'
    return receipt


def stable_visual(page,control,wrapper,optical):
    sample=r"""e=>{
      const c=e.querySelector('canvas');
      if(c&&!(c.width===300&&c.height===150)&&c.width>0&&c.height>0&&
        getComputedStyle(c).visibility!=='hidden'&&getComputedStyle(c).display!=='none'&&
        getComputedStyle(c.parentElement).display!=='none'){
        const q=c.getBoundingClientRect(),ctx=c.getContext('2d');
        if(ctx)try{const a=ctx.getImageData(0,0,c.width,c.height).data;
          let hash=2166136261,left=c.width,top=c.height,right=-1,bottom=-1,count=0;
          for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
            const i=(y*c.width+x)*4;for(let k=0;k<4;k++)hash=Math.imul(hash^a[i+k],16777619);
            if(a[i+3]){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);count++}
          }
          if(count)return {kind:'actual-2d-raster',hash:hash>>>0,count,alphaBounds:{left:q.left+left*q.width/c.width,top:q.top+top*q.height/c.height,right:q.left+(right+1)*q.width/c.width,bottom:q.top+(bottom+1)*q.height/c.height}};
        }catch{}
      }
      const input=e.querySelector('input[type=range],[role=slider]');
      const r=input?.getBoundingClientRect(),s=input&&getComputedStyle(input);
      return {kind:'native-css',rect:r?{x:r.x,y:r.y,width:r.width,height:r.height}:null,appearance:s?.appearance};
    }"""
    expected=value_of(control)['value'];previous=None;equal=0
    for _ in range(50):
        current=wrapper.evaluate(sample)
        assert value_of(control)['value']==expected,'actual slider value changed while rendering'
        if optical and current['kind']!='actual-2d-raster':
            previous=None;equal=0
        elif previous==current:equal+=1
        else:previous=current;equal=1
        if equal>=3:return {'value':expected,'samples':equal,**current}
        page.wait_for_timeout(100)
    raise AssertionError(f'actual slider raster/geometry did not settle: {previous}')


def capture(page, control, wrapper, track, name, *, optical):
    wrapper.scroll_into_view_if_needed()
    settled=stable_visual(page,control,wrapper,optical)
    bounds=wrapper.bounding_box();assert bounds and bounds['width']>0 and bounds['height']>0
    extent=[{'left':bounds['x'],'top':bounds['y'],'right':bounds['x']+bounds['width'],'bottom':bounds['y']+bounds['height']}]
    a=settled.get('alphaBounds')
    if a:extent.append(a)
    extent.append(value_of(control,details=True)['details']['extent'])
    outline=track.evaluate("""e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e),pad=s.outlineStyle==='none'?0:Math.max(0,parseFloat(s.outlineWidth)||0)+Math.max(0,parseFloat(s.outlineOffset)||0);return {left:r.left-pad,top:r.top-pad,right:r.right+pad,bottom:r.bottom+pad}}""")
    extent.append(outline)
    x=math.floor(min(v['left'] for v in extent));y=math.floor(min(v['top'] for v in extent));xr=math.ceil(max(v['right'] for v in extent));yb=math.ceil(max(v['bottom'] for v in extent))
    assert 0<=x<xr<=1440 and 0<=y<yb<=900,f'actual slider clipping: {(x,y,xr,yb)}'
    viewport=out/f"{name}-viewport.png"
    page.screenshot(path=str(viewport),animations="allow")
    with Image.open(viewport) as im:im.crop((x,y,xr,yb)).save(out/f"{name}.png")
    assert value_of(control)['value']==settled['value'],'value changed during screenshot'
    return {'crop':[x,y,xr,yb],'settled':settled}


def focus_receipt(which, control, track):
    native=value_of(control,details=True)
    assert native['focused'] and native['focusVisible']
    out=track.evaluate("""e=>{const s=getComputedStyle(e);return {style:s.outlineStyle,width:s.outlineWidth,color:s.outlineColor}}""")
    own=native['details']['outline']
    # The upstream range input is deliberately hidden, so its UA outline
    # cannot count. Kinora's real visible range owns the actual focus ring.
    visible=out if which=='official' else own
    assert visible['style']!='none' and float((visible['width'] or '0px').removesuffix('px'))>=2,f'actual visible focus outline missing: {own,out}'
    return {'control':own,'track':out,'focusVisible':True}


def case(browser, scheme, forced, which):
    name = f"{scheme}{'-forced' if forced else ''}-{which}"
    record = {
        "blockedExternal": [], "expectedBlockedExternal": [],
        "pageErrors": [], "consoleErrors": [], "captures": {},
    }
    report["cases"][name] = record
    context = browser.new_context(
        viewport={"width": 1440, "height": 900},
        device_scale_factor=1,
        color_scheme=scheme,
        forced_colors="active" if forced else "none",
        reduced_motion="no-preference",
        service_workers="block",
    )

    def route(rt):
        u = urlparse(rt.request.url)
        origin = f"{u.scheme}://{u.netloc}"
        if origin == origins[which] or u.scheme in ("data", "blob", "about"):
            rt.continue_()
        else:
            known={"https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap":"upstream font CSS; system fallback only","https://v.akalan.dev/_v/s.js":"upstream telemetry blocked","https://api.github.com/repos/bilalgursen/liquid-glass":"upstream stars widget blocked"}
            if which=='official' and rt.request.url in known:record['expectedBlockedExternal'].append({'url':rt.request.url,'classification':known[rt.request.url]})
            else:record["blockedExternal"].append(rt.request.url)
            rt.abort("blockedbyclient")

    context.route("**/*", route)

    def websocket(ws):
        u = urlparse(ws.url)
        allowed = urlparse(origins[which])
        if u.scheme == "ws" and u.netloc == allowed.netloc:
            ws.connect_to_server()
        else:
            record["blockedExternal"].append(ws.url)
            ws.close(code=1008, reason="external WebSocket forbidden")

    context.route_web_socket("**/*", websocket)
    if which == "official":
        context.add_init_script(
            f"try{{localStorage.setItem('liquid-glass-theme','{scheme}')}}catch{{}}"
        )

    page = context.new_page()
    page.on("pageerror", lambda e: record["pageErrors"].append(str(e)))
    page.on("console", lambda m: record["consoleErrors"].append(m.text) if m.type == "error" else None)

    try:
        route_path = "/light-lab" if which == "official" else "/prism-controls-lab.html?slider-evidence=1"
        page.goto(origins[which] + route_path, wait_until="domcontentloaded", timeout=60000)

        if which == "kinora":
            page.get_by_label("Lab theme").select_option("light" if scheme=="light" else "spatial-glass")
            page.get_by_label("Material tier").select_option("full")
            if not forced:
                page.get_by_role("checkbox",name="Explicit content optics study (Lab only)",exact=True).check()
                page.wait_for_function("""()=>{const s=getComputedStyle(document.documentElement);return document.documentElement.dataset.materialStyle==='optical'&&s.getPropertyValue('--material-content-tier-effective').trim()==='full'&&s.getPropertyValue('--material-content-filter-effective').includes('blur(8px)')}""",timeout=5000)
            section=page.locator(".kp-card").filter(has=page.get_by_role("heading",name="Selection controls",exact=True))
            control=section.get_by_role("slider",name=labels[which],exact=True)
        else:
            section=page.locator("section").filter(has=page.get_by_text("Brightness",exact=True))
            control=section.get_by_role("slider")
        try:
            section.wait_for(state="attached",timeout=45000);assert section.count()==1
            control.wait_for(state="attached",timeout=45000);assert control.count()==1
            record['actualAX']=control.aria_snapshot()
            wrapper_locator,track_locator=slider_wrapper(which,control)
            handle=control.element_handle(timeout=45000)
            scope=section.element_handle(timeout=45000)
            wrapper=wrapper_locator.element_handle(timeout=45000)
            track=track_locator.element_handle(timeout=45000)
            control=PinnedNativeRange(page,context,handle,scope,wrapper,track,which)
            section=scope
            record['nativePin']={'token':control.key,'method':'exact ElementHandle transferred once; bounded direct CDP value responses'}
            assert value_of(control)['native'],'actual native range missing'
        except Exception:
            record['locatorDiagnostics']=page.evaluate("""()=>({path:location.pathname,sections:[...document.querySelectorAll('section')].map(s=>({heading:s.querySelector('h2')?.textContent,controls:[...s.querySelectorAll('[role=slider],input[type=range]')].map(e=>({tag:e.tagName,id:e.id,role:e.getAttribute('role'),ariaLabel:e.getAttribute('aria-label')}))}))})""")
            page.screenshot(path=str(out/(name+'-locator-failure.png')),animations="allow");raise
        wrapper.scroll_into_view_if_needed()
        optical=not forced
        if which=='kinora':
            hit=value_of(control,details=True)['details']['rect'];assert hit and hit['width']>=44 and hit['height']>=44,f'actual native hit area too small: {hit}'
        record["theme"] = theme_receipt(page)
        assert record["theme"]["forced"] == forced, "requested forced-colors mode did not apply"
        initial = value_of(control)
        record["initial"] = wait_value(control,initial["value"],"native initial",which=which,record=record)
        assert not initial["disabled"], "comparison slider is disabled"
        assert (initial["min"], initial["max"]) == (0, 100), \
            f"unexpected actual range bounds: {initial}"

        # Wait for the real renderer before interaction. Then align Kinora to 40
        # using native Home/Arrow keys, preserving actual keyboard semantics.
        record["initialOptical"] = optical_receipt(page, which, control, wrapper, forced)
        record['typography']=wrapper.evaluate("e=>({fontFamily:getComputedStyle(e).fontFamily,faces:[...document.fonts].map(f=>({family:f.family,status:f.status}))})")
        record["captures"]["native-initial"]=capture(page,control,wrapper,track,name+"-native-initial",optical=optical)
        if not forced:
            backdrop="#e7e9ee" if scheme=="light" else "#20242a"
            section.evaluate("(e,c)=>{e.style.setProperty('background',c,'important');e.style.setProperty('--glass-surface',c);window.dispatchEvent(new Event('resize'))}",backdrop)
            rgb="rgb(231, 233, 238)" if scheme=="light" else "rgb(32, 36, 42)"
            page.wait_for_function("([e,c])=>getComputedStyle(e).backgroundColor===c",arg=[section,rgb],timeout=5000)
            record['normalizedBackdrop']=section.evaluate("e=>getComputedStyle(e).backgroundColor")
            record["normalizedOptical"]=optical_receipt(page,which,control,wrapper,forced)
        for tabs in range(181):
            if value_of(control)["focused"]:
                record["tabsToRange"] = tabs
                break
            assert tabs < 180, 'slider not reached by real Tab'
            page.keyboard.press("Tab")
        if which == "kinora" and initial["value"] != 40:
            page.keyboard.press("Home")
            for _ in range(40):
                page.keyboard.press("ArrowRight")
            wait_value(control,40,"align Kinora to matched 40",which=which,record=record,require_focus=True)
            record["alignedBy"] = "native Home plus 40 ArrowRight presses"
        else:
            assert initial["value"] == 40, \
                f"reference sample must start at 40; got {initial}"

        record["matched"] = wait_value(control,40,"matched baseline before capture",which=which,record=record,require_focus=True)
        assert record["matched"]["value"] == 40
        record["optical40"] = optical_receipt(page, which, control, wrapper, forced)
        record["captures"]["value-40"] = capture(page,control,wrapper,track,name+"-value-40",optical=optical)

        # Prove native keyboard adjustments and end stops, then restore 40.
        record["arrowRightTraceArm"] = control.start_value_trace()
        try:
            page.keyboard.press("ArrowRight")
            record["afterArrowRight"] = wait_value(control,41,"ArrowRight",which=which,record=record,require_focus=True)
        finally:
            # This bounded trace only explains the real interaction. It is not
            # consulted by wait_value and can never turn a failure into admission.
            record["arrowRightDiagnostic"] = control.finish_value_trace()
        page.keyboard.press("End")
        record["afterEnd"] = wait_value(control,100,"End",which=which,record=record,require_focus=True)
        page.keyboard.press("Home")
        record["afterHome"] = wait_value(control,0,"Home",which=which,record=record,require_focus=True)
        for _ in range(40):
            page.keyboard.press("ArrowRight")
        record["restoredValue"] = wait_value(control,40,"restore matched value",which=which,record=record,require_focus=True)
        record["keyboardVerified"] = True

        # Focus evidence uses the genuine Tab sequence and the component's
        # actual focus-visible styling, not a scripted class or synthetic ring.
        page.keyboard.press("Tab")
        assert not value_of(control)["focused"], "Tab did not leave the range"
        page.keyboard.press("Shift+Tab")
        record["focusReturn"] = wait_value(control,40,"Shift+Tab return",which=which,record=record,require_focus=True)
        record["focus"] = focus_receipt(which,control,track)
        record["captures"]["focus"] = capture(page,control,wrapper,track,name+"-focus",optical=optical)

        # Drag from the actual current thumb position and keep the pointer held
        # while capturing the component's real pressed/expanded lens state.
        box=track.bounding_box();assert box and box['width']>40 and box['height']>0
        pad=10 if which=='kinora' else 0
        x=lambda fraction:box['x']+pad+fraction*(box['width']-2*pad)
        y=box['y']+box['height']/2
        page.mouse.move(x(.40),y);page.mouse.down()
        page.mouse.move(x(.55),y,steps=5)
        record["heldValue"] = wait_value(control,55,"actual pointer drag",which=which,record=record)
        if which=='kinora':assert track.get_attribute('data-pressed')=='true','actual pointer ownership absent'
        record['heldOptical']=optical_receipt(page,which,control,wrapper,forced)
        record['captures']['held-drag']=capture(page,control,wrapper,track,name+'-held-drag',optical=optical)
        page.mouse.up();record["releasedValue"] = wait_value(control,55,"pointer release",which=which,record=record)
        record['releasedOptical']=optical_receipt(page,which,control,wrapper,forced)
        record['captures']['released']=capture(page,control,wrapper,track,name+'-released',optical=optical)
        if optical:
            assert record['captures']['held-drag']['settled']['hash']!=record['captures']['released']['settled']['hash'],'actual held and released raster identical'
            assert record['captures']['value-40']['settled']['hash']!=record['captures']['released']['settled']['hash'],'actual distinct values rendered identical raster'
        record["functional"] = True

        if forced:
            assert record["heldOptical"].get("forced") is True
            if which == "kinora":
                assert record["heldOptical"]["planeDisplay"] in (None,"none"), \
                    "Kinora glass plane must be hidden in forced colors"
                assert record["heldOptical"]["inputVisible"] and record["heldOptical"]["nativeAppearance"]!="none", "native range fallback hidden in forced colors"
        else:
            assert record["optical40"].get("ready"), \
                f"matched-value optical frame not ready: {record['optical40']}"
            assert record["heldOptical"].get("ready"), \
                f"held optical frame not ready: {record['heldOptical']}"

    except Exception as exc:
        record["functional"] = False
        # The failure image is deliberately outside the required capture
        # inventory, taken only after the operation has failed admission.
        if isinstance(exc, ValueAdmissionFailure):
            retain_failure_diagnostic(
                lambda path: page.screenshot(path=str(path), animations="allow", timeout=5000),
                out, name, record, exc,
            )
        report["failures"].append({
            "case": name, "failure": repr(exc),
            "traceback": traceback.format_exc(limit=6),
        })
        checkpoint()
    finally:
        if record["pageErrors"]:
            report["failures"].append({"case": name, "pageErrors": record["pageErrors"]})
        if record["blockedExternal"]:
            report["failures"].append({"case": name, "blockedExternal": record["blockedExternal"]})
        context.close()


def compose(scheme, forced, state):
    prefix = scheme + ("-forced" if forced else "")
    files = [out / f"{prefix}-{side}-{state}.png" for side in ("official", "kinora")]
    if not all(p.is_file() for p in files):
        report['failures'].append({'missingPair':[p.name for p in files]});return
    with Image.open(files[0]).convert("RGB") as left, Image.open(files[1]).convert("RGB") as right:
        w = max(left.width, right.width)
        h = max(left.height, right.height)
        canvas = Image.new("RGB", (2 * w + 48, h + 66), "#20242a")
        draw = ImageDraw.Draw(canvas)
        draw.text((16, 12), "Liquid Glass reference", fill="white")
        draw.text((w + 32, 12), "Kinora first-party", fill="white")
        canvas.paste(left, (16 + (w - left.width) // 2, 38))
        canvas.paste(right, (w + 32 + (w - right.width) // 2, 38))
        canvas.save(out / f"{prefix}-{state}-side-by-side.png")


try:
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True, chromium_sandbox=True, timeout=25000
        )
        report["browserVersion"] = browser.version
        for which, case_name in zip(("official", "kinora"), required_cases, strict=True):
            case(browser, scheme, forced, which)
            report["completedCases"].append(case_name)
            checkpoint()
        for state in required_states:
            compose(scheme, forced, state)
            report["completedComparisons"].append(state)
            checkpoint()
        browser.close()
        report["executionComplete"] = True
except Exception as exc:
    report["failures"].append({"runnerFailure": repr(exc), "traceback": traceback.format_exc(limit=6)})

report["complete"] = bool(
    report["executionComplete"] and report["completedCases"] == required_cases and
    report["completedComparisons"] == required_states and set(report["cases"]) == set(required_cases) and
    all(record.get("functional") is True and set(record["captures"]) == set(required_captures)
        for record in report["cases"].values()) and
    len(set(required_artifacts)) == len(required_artifacts) == 24 and
    all((out / file).is_file() and (out / file).stat().st_size > 0 for file in required_artifacts)
)
if not report["complete"]:
    report["failures"].append({"incompleteComparisonGroup": args.scheme})
report["passed"] = report["complete"] and not report["failures"]
checkpoint()
print(json.dumps({
    "group": args.scheme,
    "cases": len(report["cases"]),
    "complete": report["complete"],
    "passed": report["passed"],
    "failures": report["failures"],
    "classification": report["classification"],
}))
raise SystemExit(0 if report["passed"] else 1)
