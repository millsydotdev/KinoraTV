#!/usr/bin/env python3
"""Real pinned Switch evidence only; never labels visual superiority automatically."""
import argparse
import json
import subprocess
import traceback
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright, TimeoutError

UPSTREAM = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
parser = argparse.ArgumentParser()
parser.add_argument("--output", required=True)
parser.add_argument("--official-sha", required=True)
parser.add_argument("--kinora-sha", required=True)
parser.add_argument("--scheme", required=True, choices=("light", "dark", "forced"))
args = parser.parse_args()

assert args.official_sha == UPSTREAM
assert len(args.kinora_sha) == 40 and all(c in "0123456789abcdef" for c in args.kinora_sha)
assert subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == args.kinora_sha
assert subprocess.check_output(
    ["git", "-C", ".comparison-reference", "rev-parse", "HEAD"], text=True
).strip() == args.official_sha

out = Path(args.output)
out.mkdir(parents=True, exist_ok=False)
origins = {"official": "http://127.0.0.1:4202", "kinora": "http://127.0.0.1:4201"}
scheme, forced = ("light", True) if args.scheme == "forced" else (args.scheme, False)
case_prefix = scheme + ("-forced" if forced else "")
required_cases = [f"{case_prefix}-official", f"{case_prefix}-kinora", f"{case_prefix}-kinora-compact"]
required_states = ["unchecked", "checked", "focus", "keyboard", "pressed"]
# Compact unchecked is the real initial/keyboard capture, as in the original
# operator. The two setting samples have distinct checked/unchecked frames.
required_artifacts = [
    f"{case}-{state}{suffix}.png"
    for case in required_cases
    for state in (["initial", "checked", "focus", "keyboard", "pressed"] if case.endswith("-compact")
                  else ["initial", *required_states])
    for suffix in ("", "-viewport")
] + [f"{case_prefix}-{state}-side-by-side.png" for state in required_states]
report = {
    "classification": "actual hosted Switch evidence; no superiority or release acceptance",
    "officialSha": args.official_sha,
    "kinoraSha": args.kinora_sha,
    "viewport": [1440, 900],
    "deviceScale": 1,
    "comparisonGroup": args.scheme,
    "requiredCases": required_cases,
    "requiredComparisons": required_states,
    "requiredArtifactFiles": required_artifacts,
    "completedCases": [],
    "completedComparisons": [],
    "executionComplete": False,
    "complete": False,
    "passed": False,
    "textDifference": {
        "official": ["Notifications", "Banners and sounds"],
        "kinoraSetting": ["Subtitles", "Captions and audio descriptions"],
        "compactKinora": ["Subtitles", None],
    },
    "cases": {},
    "failures": [],
}


def checkpoint():
    # Keep the last complete JSON document readable if the runner is cancelled.
    # Only the final successful execution may change the incomplete flags.
    temporary = out / "switch-comparison-report.json.tmp"
    temporary.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    temporary.replace(out / "switch-comparison-report.json")


checkpoint()

KNOWN_BLOCKED = {
    "https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap":
        "upstream font CSS blocked; system fallback only",
    "https://v.akalan.dev/_v/s.js": "upstream telemetry blocked",
    "https://api.github.com/repos/bilalgursen/liquid-glass":
        "upstream repository stars widget blocked",
}


def checked(control):
    return control.evaluate("""e=>{
      if(e instanceof HTMLInputElement)return e.checked;
      const v=e.getAttribute('aria-checked');
      return v==='true'?true:v==='false'?false:null
    }""")


def wait_checked(page, control, expected, name):
    try:
        page.wait_for_function(
            """([e,want])=>{
              const v=e instanceof HTMLInputElement ? e.checked : e.getAttribute('aria-checked');
              return (v===true||v==='true')===want && v!=='mixed'
            }""",
            arg=[control.element_handle(), expected],
            timeout=3000,
        )
    except TimeoutError as exc:
        raise AssertionError(f"{name}: expected checked={expected}, observed {checked(control)}") from exc
    assert checked(control) is expected


def read_painted_canvas(element):
    return element.evaluate("""e=>{
      const c=e.querySelector('canvas'), s=c&&getComputedStyle(c);
      if(!c||!s||s.display==='none'||s.visibility==='hidden'||c.width===300&&c.height===150||c.parentElement&&getComputedStyle(c.parentElement).display==='none')return null;
      const ctx=c.getContext('2d');
      if(!ctx)return null;
      const p=ctx.getImageData(0,0,c.width,c.height).data;
      let l=c.width,t=c.height,r=-1,b=-1;
      for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
        if(p[(y*c.width+x)*4+3]>0){l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)}
      }
      if(r<l||b<t)return null;
      const q=c.getBoundingClientRect(),sx=q.width/c.width,sy=q.height/c.height;
      return {width:c.width,height:c.height,
        alphaBounds:{x:q.left+l*sx,y:q.top+t*sy,width:(r-l+1)*sx,height:(b-t+1)*sy}};
    }""")


def ready_receipt(page, side, kind, control, wrapper, forced):
    if side == "official":
        read = """e=>{
          const c=e.querySelector('canvas'),s=c&&getComputedStyle(c),q=c?.getBoundingClientRect();
          const dpr=Math.min(devicePixelRatio||1,2);
          const ew=q?Math.max(2,Math.round(q.width*dpr)):null;
          const eh=q?Math.max(2,Math.round(q.height*dpr)):null;
          const resized=!!c&&!(c.width===300&&c.height===150)&&c.width===ew&&c.height===eh;
          let painted=false;
          if(resized&&s.visibility!=='hidden'&&s.display!=='none'){
            const x=c.getContext('2d');
            if(x)try{const p=x.getImageData(0,0,c.width,c.height).data;
              for(let i=3;i<p.length;i+=4)if(p[i]>0){painted=true;break}
            }catch{}
          }
          const fallback=[...e.querySelectorAll('span[aria-hidden=true]')].some(n=>{
            const z=getComputedStyle(n),r=n.getBoundingClientRect();
            return z.display!=='none'&&z.visibility!=='hidden'&&r.width>0&&r.height>0
          });
          return {canvasWidth:c?.width??null,canvasHeight:c?.height??null,
            expectedWidth:ew,expectedHeight:eh,resized,painted,fallback,
            ready:(resized&&painted)||(s?.visibility==='hidden'&&fallback)};
        }"""
        try:
            page.wait_for_function("e=>("+read+")(e).ready",
                                   arg=control.element_handle(), timeout=20000)
        except TimeoutError as exc:
            raise AssertionError(f"upstream Switch runtime not ready: {control.evaluate(read)}") from exc
        receipt = control.evaluate(read)
        assert receipt["ready"]
        receipt["alpha"] = read_painted_canvas(control)
        if not forced:assert receipt['resized'] and receipt['painted'] and receipt['alpha'] is not None, f'official setting switch fell back: {receipt}'
        return receipt

    if kind == "compact":
        # Compact PrismSwitch is intentionally a separate, non-parity sample.
        return {"classification": "compact Kinora switch; separate evidence, no optical parity"}

    stage = wrapper
    js = """e=>{const track=e.querySelector('.kp-setting-switch-track');
      const thumb=e.querySelector('.kp-setting-switch-thumb');
      const plane=e.querySelector('.kp-setting-switch-optical-plane');
      const c=plane?.querySelector('canvas'),s=plane&&getComputedStyle(plane);
      return {trackReady:track?.hasAttribute('data-glass-ready'),
        thumbReady:thumb?.hasAttribute('data-glass-ready'),
        planeReady:plane?.getAttribute('data-glass-ready')==='true',
        canvasVisible:!!c&&getComputedStyle(c).visibility!=='hidden',
        width:c?.width??null,height:c?.height??null,
        style:s?.display??null}
    }"""
    if forced:
        receipt=wrapper.evaluate(js)
        assert receipt['style'] in (None,'none'),f'forced colors optical canvas visible: {receipt}'
        return {"classification": "forced-colors native/accessibility state",**receipt}
    # These data-glass-ready flags are set only from the real renderer's ready
    # and !failed state. The md canvas is 120x112 at DPR=1.
    try:
        page.wait_for_function(
            """e=>{
              const t=e.querySelector('.kp-setting-switch-track');
              const h=e.querySelector('.kp-setting-switch-thumb');
              const p=e.querySelector('.kp-setting-switch-optical-plane');
              const c=p?.querySelector('canvas');
              if(!(t?.hasAttribute('data-glass-ready')&&
                   h?.hasAttribute('data-glass-ready')&&
                   p?.getAttribute('data-glass-ready')==='true'&&c))return false;
              const rect=c.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);
              if(c.width===300&&c.height===150||c.width!==Math.max(2,Math.round(rect.width*dpr))||c.height!==Math.max(2,Math.round(rect.height*dpr))||getComputedStyle(p).opacity!=='1'||getComputedStyle(p).display==='none')return false;
              const x=c.getContext('2d');if(!x)return false;
              const a=x.getImageData(0,0,c.width,c.height).data;
              for(let i=3;i<a.length;i+=4)if(a[i]>0)return true;
              return false
            }""",
            arg=stage.element_handle(), timeout=20000,
        )
    except TimeoutError as exc:
        raise AssertionError(f"Kinora setting Switch optical frame not ready: {wrapper.evaluate(js)}") from exc
    receipt = wrapper.evaluate(js)
    receipt["alpha"] = read_painted_canvas(wrapper)
    assert receipt["alpha"] is not None, f'no real painted setting Switch pixels: {receipt}'
    return receipt


def stable_visual(page, control, wrapper, *, optical):
    # Hash real 2D presentation bytes only after readiness. For fallback use
    # live computed face/thumb geometry; do not fabricate a canvas.
    sample="""e=>{
      const c=e.querySelector('canvas');
      if(c&&!(c.width===300&&c.height===150)&&c.width>0&&c.height>0&&
        getComputedStyle(c).visibility!=='hidden'&&getComputedStyle(c).display!=='none'&&
        getComputedStyle(c.parentElement).display!=='none'){
        const ctx=c.getContext('2d');
        if(ctx)try{
          const pixels=ctx.getImageData(0,0,c.width,c.height).data;
          let h=2166136261,count=0;
          for(let i=0;i<pixels.length;i++){h=Math.imul(h^pixels[i],16777619);if(i%4===3&&pixels[i]>0)count++}
          if(count)return {kind:'actual-2d-raster',hash:h>>>0,width:c.width,height:c.height,count};
        }catch{}
      }
      const r=e.getBoundingClientRect();
      const faces=[...e.querySelectorAll('.kp-setting-switch-track,.kp-setting-switch-thumb,.kp-switch-track,.kp-switch-thumb,span[aria-hidden=true]')].map(n=>{
        const b=n.getBoundingClientRect(),s=getComputedStyle(n);
        return {x:b.x-r.x,y:b.y-r.y,width:b.width,height:b.height,transform:s.transform,background:s.backgroundColor,visibility:s.visibility};
      });
      return {kind:'native-css',faces};
    }"""
    expected=checked(control)
    previous=None;equal=0
    for _ in range(50):
        current=wrapper.evaluate(sample)
        assert checked(control) is expected,'actual checked changed while rendering'
        if optical and current['kind']!='actual-2d-raster':
            equal=0;previous=None
        elif previous==current:equal+=1
        else:previous=current;equal=1
        if equal>=3:return {'checked':expected,'samples':equal,**current}
        page.wait_for_timeout(100)
    raise AssertionError(f'actual switch pixels/geometry did not settle: {previous}')


def capture(page, wrapper, control, name, *, optical):
    wrapper.scroll_into_view_if_needed()
    settled=stable_visual(page,control,wrapper,optical=optical)
    rect = wrapper.evaluate("""w=>{
      const r=w.getBoundingClientRect(),c=w.querySelector('canvas');
      let l=r.left,t=r.top,x=r.right,y=r.bottom;
      if(c&&c.width>0&&c.height>0&&!(c.width===300&&c.height===150)&&getComputedStyle(c).display!=='none'&&getComputedStyle(c).visibility!=='hidden'&&getComputedStyle(c.parentElement).display!=='none'){
        const q=c.getBoundingClientRect(),ctx=c.getContext('2d');
        if(ctx&&c.width>0&&c.height>0)try{
          const p=ctx.getImageData(0,0,c.width,c.height).data;
          let a=c.width,b=c.height,d=-1,f=-1;
          for(let j=0;j<c.height;j++)for(let i=0;i<c.width;i++)
            if(p[(j*c.width+i)*4+3]>0){a=Math.min(a,i);b=Math.min(b,j);d=Math.max(d,i);f=Math.max(f,j)}
          if(d>=a&&f>=b){const sx=q.width/c.width,sy=q.height/c.height;
            l=Math.min(l,q.left+a*sx);t=Math.min(t,q.top+b*sy);
            x=Math.max(x,q.left+(d+1)*sx);y=Math.max(y,q.top+(f+1)*sy)}
        }catch{}
      }
      const face=w.matches('.kp-switch,[role=switch]')?w:w.querySelector('.kp-setting-switch-track,.kp-switch')||w.querySelector('[role=switch]');
      if(face){const z=face.getBoundingClientRect();
        const s=getComputedStyle(face),pad=parseFloat(s.outlineOffset||'0')+parseFloat(s.outlineWidth||'0')+1;
        l=Math.min(l,z.left-pad);t=Math.min(t,z.top-pad);x=Math.max(x,z.right+pad);y=Math.max(y,z.bottom+pad)}
      return {x:Math.floor(l),y:Math.floor(t),width:Math.ceil(x)-Math.floor(l),height:Math.ceil(y)-Math.floor(t)}
    }""")
    assert rect['width']>0 and rect['height']>0 and rect['x']>=0 and rect['y']>=0 and rect['x']+rect['width']<=1440 and rect['y']+rect['height']<=900, f'actual control clipping: {rect}'
    full=out/(name+'-viewport.png');page.screenshot(path=str(full),animations='allow')
    with Image.open(full) as frame:frame.crop((rect['x'],rect['y'],rect['x']+rect['width'],rect['y']+rect['height'])).save(out/(name+'.png'))
    assert checked(control) is settled["checked"],"checked state changed during actual capture"
    return {"rect":rect,"settled":settled}


def focus_check(control):
    f=control.evaluate("""e=>{
      const s=getComputedStyle(e.querySelector('.kp-setting-switch-track')||e);
      return {matches:e.matches(':focus-visible'),outline:s.outlineStyle,
        width:s.outlineWidth,color:s.outlineColor,shadow:s.boxShadow}
    }""")
    assert f["matches"] and f["outline"] != "none" and float(f["width"].removesuffix("px")) >= 2, f
    return f


def run_case(browser, scheme, forced, side, kind="setting"):
    suffix = "-forced" if forced else ""
    name = f"{scheme}{suffix}-{side}" + ("-compact" if kind == "compact" else "")
    record = {"captures": {}, "blockedExternal": [], "expectedBlockedExternal": [],
              "pageErrors": [], "functional": False}
    report["cases"][name] = record
    context = browser.new_context(
        viewport={"width":1440,"height":900}, device_scale_factor=1,
        color_scheme=scheme, forced_colors="active" if forced else "none",
        reduced_motion="no-preference", service_workers="block")
    def route(req):
        u=urlparse(req.request.url)
        origin=f"{u.scheme}://{u.netloc}"
        if origin == origins[side] or u.scheme in ("data","blob","about"):
            req.continue_()
        else:
            if side=="official" and req.request.url in KNOWN_BLOCKED:
                record["expectedBlockedExternal"].append(
                    {"url":req.request.url,"classification":KNOWN_BLOCKED[req.request.url]})
            else:
                record["blockedExternal"].append(req.request.url)
            req.abort("blockedbyclient")
    context.route("**/*",route)
    def websocket(ws):
        u=urlparse(ws.url);expected=urlparse(origins[side])
        if u.scheme=="ws" and u.netloc==expected.netloc: ws.connect_to_server()
        else:
            record["blockedExternal"].append(ws.url)
            ws.close(code=1008,reason="external WebSocket forbidden")
    context.route_web_socket("**/*",websocket)
    if side=="official":
        context.add_init_script(f"try{{localStorage.setItem('liquid-glass-theme','{scheme}')}}catch{{}}")
    page=context.new_page()
    page.on("pageerror",lambda e:record["pageErrors"].append(str(e)))
    try:
        route_name="/light-lab" if side=="official" else "/prism-controls-lab.html"
        page.goto(origins[side]+route_name,wait_until="domcontentloaded",timeout=60000)
        if side=="kinora":
            theme="light" if scheme=="light" else "spatial-glass"
            page.get_by_label("Lab theme").select_option(theme)
            page.get_by_label("Material tier").select_option("full")
            if not forced and kind=='setting': page.wait_for_function(
                """()=>{const r=document.documentElement,s=getComputedStyle(r);
                return r.dataset.prismAppearanceChoice&&r.dataset.materialStyle==='optical'&&
                  s.getPropertyValue('--material-playbackControls-tier-effective').trim()==='full'&&
                  s.getPropertyValue('--material-playbackControls-filter-effective').trim()!=='none'}""",
                timeout=10000)
            sample=page.locator('[data-sample="switch"]' if kind=="compact"
                                else '[data-sample="setting-switch"]')
            role_name="Subtitles"
        else:
            # The real upstream Switch label includes both Notifications and
            # Banners and sounds. Select its unique original demo section and
            # its one genuine role control without assuming an exact AX name.
            sample=page.locator("section").filter(has=page.get_by_text("Notifications",exact=True)).filter(has=page.get_by_text("Banners and sounds",exact=True))
        try:
            sample.wait_for(state="attached",timeout=45000)
            assert sample.count()==1,"exact genuine demo section not unique"
            control=(sample.get_by_role("switch",name=role_name,exact=True) if side=="kinora" else sample.get_by_role("switch"))
            control.wait_for(state="attached",timeout=45000)
            assert control.count()==1, "exact native Switch target not unique"
            if side=="official":
                assert sample.get_by_text("Notifications",exact=True).count()==1
                assert sample.get_by_text("Banners and sounds",exact=True).count()==1
                record["upstreamControl"]=control.evaluate(r"""e=>({tag:e.tagName,id:e.id||null,role:e.getAttribute('role'),ariaLabel:e.getAttribute('aria-label'),labelledBy:e.getAttribute('aria-labelledby'),labelledByText:(e.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>document.getElementById(id)?.textContent?.trim()??null),labels:[...e.parentElement.querySelectorAll('label')].map(l=>({for:l.htmlFor,text:l.textContent.trim()})),description:e.getAttribute('aria-describedby')})""")
                record["upstreamAX"]=control.aria_snapshot()
        except Exception:
            record["locatorDiagnostics"]=page.evaluate("""()=>({path:location.pathname,sections:[...document.querySelectorAll('section')].map(s=>({heading:s.querySelector('h2')?.textContent,controls:[...s.querySelectorAll('[role=switch],input[type=checkbox]')].map(e=>({tag:e.tagName,role:e.getAttribute('role'),id:e.id,ariaLabel:e.getAttribute('aria-label'),labelledBy:e.getAttribute('aria-labelledby')}))}))})""")
            page.screenshot(path=str(out/(name+"-locator-failure.png")),animations="allow")
            raise
        if side=="official":
            wrapper=control.locator("xpath=..")
            stage=control.locator("xpath=ancestor::section[1]")
        elif kind=="compact":
            wrapper=control
            stage=sample
        else:
            wrapper=sample.locator(".kp-setting-switch")
            stage=sample
        assert wrapper.count()==1
        optical=not forced and kind=="setting"
        wrapper.scroll_into_view_if_needed()
        if side=='kinora' and kind=='setting':
            hit=control.bounding_box();assert hit and hit['width']>=44 and hit['height']>=44,f'setting switch hit target too small: {hit}'
        expected_initial=(kind=="setting")
        record["initialOptical"]=ready_receipt(page,side,kind,control,wrapper,forced)
        record["initialChecked"]=checked(control)
        assert record["initialChecked"] is expected_initial, (
            f"unexpected genuine initial Switch state: {record['initialChecked']}")
        record["captures"]["initial-checked" if expected_initial else "initial-unchecked"]=capture(
            page,wrapper,control,name+"-initial",optical=optical)
        record['typography']=wrapper.evaluate("e=>({fontFamily:getComputedStyle(e).fontFamily,faces:[...document.fonts].map(f=>({family:f.family,status:f.status}))})")
        record["theme"]=page.evaluate("()=>({scheme:getComputedStyle(document.documentElement).colorScheme,forced:matchMedia('(forced-colors: active)').matches,theme:document.documentElement.dataset.theme,material:document.documentElement.dataset.materialStyle})")
        assert record['theme']['forced'] is forced
        if not forced and kind=="setting":
            stage.evaluate("""(e,c)=>{e.style.setProperty('background',c,'important');
              e.style.setProperty('--glass-surface',c);window.dispatchEvent(new Event('resize'))}""",
              "#e7e9ee" if scheme=="light" else "#20242a")
            rgb="rgb(231, 233, 238)" if scheme=="light" else "rgb(32, 36, 42)"
            page.wait_for_function("""([e,c])=>{const s=getComputedStyle(e);
              return s.backgroundColor===c&&s.getPropertyValue('--glass-surface').trim()!==''}""",
              arg=[stage.element_handle(),rgb],timeout=5000)
            record["normalizedBackdrop"]=stage.evaluate(
                "e=>getComputedStyle(e).backgroundColor")
            record["initialOptical"]=ready_receipt(page,side,kind,control,wrapper,forced)

        # Real pointer click: hold does not change checked; release does.
        if expected_initial:
            record['captures']['checked']=capture(page,wrapper,control,name+'-checked',optical=optical)
            control.click()
            wait_checked(page,control,False,"real click")
        else:
            control.click()
            wait_checked(page,control,True,"real click")
        record["opticalUnchecked" if expected_initial else "opticalChecked"]=ready_receipt(
            page,side,kind,control,wrapper,forced)
        record["captures"]["unchecked" if expected_initial else "checked"]=capture(
            page,wrapper,control,name+("-unchecked" if expected_initial else "-checked"),optical=optical)

        # Move focus through the real Tab sequence; never force CSS focus.
        if control.evaluate("e=>e===document.activeElement"):
            page.keyboard.press("Shift+Tab")
        for _ in range(120):
            if control.evaluate("e=>e===document.activeElement"): break
            page.keyboard.press("Tab")
        assert control.evaluate("e=>e===document.activeElement"),"Switch not reached by Tab"
        record["focusVisible"]=focus_check(control)
        record["captures"]["focus"]=capture(page,wrapper,control,name+"-focus",optical=optical)

        page.keyboard.press("Space")
        wait_checked(page,control,expected_initial,"Space")
        record["opticalKeyboard"]=ready_receipt(page,side,kind,control,wrapper,forced)
        record["captures"]["keyboard"]=capture(page,wrapper,control,name+"-keyboard",optical=optical)
        if kind=="compact":record["captures"]["unchecked"]=record["captures"]["keyboard"]
        checked_frame=record["captures"]["checked"]["settled"];unchecked_frame=record["captures"]["unchecked"]["settled"]
        assert checked_frame["checked"] is True and unchecked_frame["checked"] is False,"paired captures do not represent opposite checked states"
        if optical:
            assert checked_frame["hash"]!=unchecked_frame["hash"],"opposite real switch states returned unchanged pixels"
            assert record["captures"]["keyboard"]["settled"]["hash"]!=unchecked_frame["hash"],"keyboard returned unchanged unchecked pixels"
        elif kind=="compact":assert checked_frame["faces"]!=unchecked_frame["faces"],"compact checked/unchecked geometry and colors unchanged"

        # Actual held-state capture; checked must stay unchanged until release.
        control.click()
        wait_checked(page,control,not expected_initial,"return to pointer baseline")
        record["opticalPointerBaseline"]=ready_receipt(page,side,kind,control,wrapper,forced)
        baseline=stable_visual(page,control,wrapper,optical=optical)
        box=control.bounding_box()
        assert box
        page.mouse.move(box["x"]+box["width"]/2,box["y"]+box["height"]/2)
        page.mouse.down()
        assert checked(control) is (not expected_initial),"pointer down toggled early"
        if side=='kinora' and kind=='setting':
            assert control.get_attribute('data-held')=='true','real setting switch did not own held pointer'
        record['opticalPressed']=ready_receipt(page,side,kind,control,wrapper,forced)
        page.wait_for_timeout(250)
        record["captures"]["pressed"]=capture(page,wrapper,control,name+"-pressed",optical=optical)
        if optical:assert record["captures"]["pressed"]["settled"]["hash"]!=baseline["hash"],"held real raster did not change from resting state"
        page.mouse.up()
        wait_checked(page,control,expected_initial,"pointer release")
        record["opticalPointer"]=ready_receipt(page,side,kind,control,wrapper,forced)
        record["functional"]=True
    except Exception as exc:
        record["functional"]=False
        record["failure"]=repr(exc)
        record["traceback"]=traceback.format_exc(limit=5)
        report["failures"].append({"case":name,"failure":repr(exc)})
    finally:
        if record["blockedExternal"]:
            report["failures"].append({"case":name,"blockedExternal":record["blockedExternal"]})
        if record["pageErrors"]:
            report["failures"].append({"case":name,"pageErrors":record["pageErrors"]})
        context.close()


def compose(scheme,forced,state):
    suffix="-forced" if forced else ""
    a=out/f"{scheme}{suffix}-official-{state}.png"
    b=out/f"{scheme}{suffix}-kinora-{state}.png"
    if not a.is_file() or not b.is_file():
        report['failures'].append({'missingPair':[str(a.name),str(b.name)]});return
    with Image.open(a).convert("RGB") as left, Image.open(b).convert("RGB") as right:
        w=max(left.width,right.width,260);h=max(left.height,right.height)
        image=Image.new("RGB",(2*w+48,h+60),"#20242a")
        draw=ImageDraw.Draw(image)
        draw.text((16,12),"Liquid Glass (reference)",fill="white")
        draw.text((w+32,12),"Kinora setting switch",fill="white")
        image.paste(left,(16+(w-left.width)//2,38))
        image.paste(right,(w+32+(w-right.width)//2,38))
        image.save(out/f"{scheme}{suffix}-{state}-side-by-side.png")


try:
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True,chromium_sandbox=True,timeout=25000)
        report["browserVersion"]=browser.version
        for (side, kind), case_name in zip((("official", "setting"), ("kinora", "setting"), ("kinora", "compact")), required_cases, strict=True):
            run_case(browser, scheme, forced, side, kind)
            report["completedCases"].append(case_name)
            checkpoint()
        for state in required_states:
            compose(scheme, forced, state)
            report["completedComparisons"].append(state)
            checkpoint()
        browser.close()
        report["executionComplete"] = True
except Exception as exc:
    report["failures"].append({"runnerFailure":repr(exc),"traceback":traceback.format_exc(limit=5)})

report["complete"] = bool(
    report["executionComplete"] and report["completedCases"] == required_cases and
    report["completedComparisons"] == required_states and set(report["cases"]) == set(required_cases) and
    all(record["functional"] and all(state in record["captures"] for state in required_states)
        for record in report["cases"].values()) and
    all((out / file).is_file() and (out / file).stat().st_size > 0 for file in required_artifacts)
)
if not report["complete"]:
    report["failures"].append({"incompleteComparisonGroup": args.scheme})
report["passed"] = report["complete"] and not report["failures"]
checkpoint()
print(json.dumps({"group": args.scheme, "cases": len(report["cases"]), "complete": report["complete"],
                  "passed": report["passed"], "failures": report["failures"], "classification": report["classification"]}))
raise SystemExit(0 if report["passed"] else 1)
