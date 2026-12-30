#!/usr/bin/env python3
"""Original official and isolated first-party actual Input comparison. No superiority, optical parity or release claim."""
import argparse
import hashlib
import json
import math
import subprocess
import traceback
import time
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image, ImageDraw
from input_receipt_policy import box, exact_crop, same_rect, stable_snapshot, paint_geometry, focus_edge_witness, verify_png_inventory, png_dimensions, verify_lab_view_receipt
from input_native_tab import advance_native_tab_to_target
from playwright.sync_api import sync_playwright

UPSTREAM = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
DEMO_BLOB = "3af6986bba9f7f625e6851cb90063a28dcea96b9"
COMPONENT_BLOB = "2639cef8355d3d18d6b785e45faf129773c5aef3"
ORIGINS = {"official":"http://127.0.0.1:4202","kinora":"http://127.0.0.1:4201"}
STATES = ["original-empty","keyboard-focus","empty-invalid","typed","email-invalid","valid-submitted"]
CLEAR_STATES = ["clear-empty","clear-ready","clear-pointer","clear-keyboard-ready","clear-keyboard"]
KNOWN_BLOCKED = {
    "https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap",
    "https://v.akalan.dev/_v/s.js",
    "https://api.github.com/repos/bilalgursen/liquid-glass",
    "https://avatars.githubusercontent.com/f?s=64",
}
SAMPLE = r"""({node,form,host,label,submit})=>{
  const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
  const style=e=>{const s=getComputedStyle(e);return {color:s.color,background:s.backgroundColor,backgroundImage:s.backgroundImage,
    border:s.borderColor,borderWidth:s.borderWidth,outline:s.outlineStyle,outlineWidth:s.outlineWidth,outlineColor:s.outlineColor,
    shadow:s.boxShadow,radius:s.borderRadius,opacity:s.opacity,display:s.display,visibility:s.visibility,direction:s.direction,
    fontSize:s.fontSize,fontFamily:s.fontFamily,forcedAdjust:s.forcedColorAdjust,backdrop:s.backdropFilter}};
  const visible=e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return e.isConnected&&s.display!=='none'&&s.visibility!=='hidden'&&+s.opacity>0&&r.width>0&&r.height>0};
  const hit=e=>{const r=e.getBoundingClientRect();return [[.2,.5],[.5,.5],[.8,.5]].every(([x,y])=>{const t=document.elementFromPoint(r.left+x*r.width,r.top+y*r.height);return t===e||e.contains(t)})};
  const descriptions=(node.getAttribute('aria-describedby')??'').split(/\s+/).filter(Boolean).map(id=>document.getElementById(id)?.textContent??'');
  const canvas=host.querySelector('canvas'),c=canvas&&canvas.getBoundingClientRect();
  const cs=canvas&&getComputedStyle(canvas),dpr=Math.min(devicePixelRatio||1,2);
  const expected=canvas?{width:Math.max(2,Math.round(parseFloat(cs.width)*dpr)),height:Math.max(2,Math.round(parseFloat(cs.height)*dpr))}:null;
  const canvasCurrent=!!canvas&&canvas.width===expected.width&&canvas.height===expected.height&&!(canvas.width===300&&canvas.height===150)&&c.width>0&&c.height>0;
  let paint=null;
  if(canvasCurrent&&canvas.width*canvas.height<=2000000&&visible(canvas)){
    const ctx=canvas.getContext('2d');if(ctx){const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      let n=0,h=2166136261;for(let i=0;i<d.length;i++){h=Math.imul(h^d[i],16777619);if(i%4===3&&d[i])n++}
      if(n)paint={pixels:n,hash:h>>>0,width:canvas.width,height:canvas.height,expectedWidth:expected.width,expectedHeight:expected.height,rect:rect(canvas)};}
  }
  // The actual paired crop must contain the measured adjacent focus strip
  // and any computed native/host outline; no clipping to viewport.
  const extent=e=>{const r=rect(e),s=getComputedStyle(e),pad=Math.max(9,s.outlineStyle==='none'?0:(parseFloat(s.outlineWidth)||0)+Math.max(0,parseFloat(s.outlineOffset)||0)+1);
    return {left:r.left-pad,top:r.top-pad,right:r.right+pad,bottom:r.bottom+pad}};
  const ex=[extent(node),extent(host)];
  const focusExtent={left:Math.min(...ex.map(r=>r.left)),top:Math.min(...ex.map(r=>r.top)),right:Math.max(...ex.map(r=>r.right)),bottom:Math.max(...ex.map(r=>r.bottom))};
  const currentSubmit=form.querySelector('button[type=submit]');
  const owner=form.__inputEvidenceOwner?.current()===true&&submit===currentSubmit&&submit.isConnected&&form.querySelectorAll('button[type=submit]').length===1&&node instanceof HTMLInputElement&&node.type==='email'&&node.form===form&&node.isConnected&&form.isConnected&&host.isConnected&&label.isConnected&&
    form.querySelectorAll('input[type=email]').length===1&&form.querySelector('input[type=email]')===node&&node.labels?.length===1&&node.labels[0]===label&&host.contains(node);
  return {owner,focusExtent,bodyWidth:document.body.scrollWidth,documentWidth:document.documentElement.scrollWidth,documentClientWidth:document.documentElement.clientWidth,scroll:[scrollX,scrollY],viewport:[innerWidth,innerHeight],submitText:submit.textContent.trim(),value:node.value,required:node.required,disabled:node.disabled,readOnly:node.readOnly,focused:document.activeElement===node,
    focusVisible:node.matches(':focus-visible'),valid:node.validity.valid,missing:node.validity.valueMissing,mismatch:node.validity.typeMismatch,
    ariaInvalid:node.getAttribute('aria-invalid'),descriptions,labelText:label.textContent.trim(),name:node.name,
    field:rect(node),fieldStyle:style(node),host:rect(host),hostStyle:style(host),label:rect(label),labelStyle:style(label),
    form:rect(form),submit:rect(submit),submitHit:hit(submit),inputHit:hit(node),labelHit:hit(label),
    visible:[node,host,label,submit].every(visible),canvasPresent:!!canvas,canvasVisible:!!canvas&&visible(canvas),canvasCurrent,paint,
    ready:host.hasAttribute('data-glass-ready'),materialTokens:{surface:getComputedStyle(host).getPropertyValue('--surface-2').trim(),
      text:getComputedStyle(host).getPropertyValue('--text').trim(),focus:getComputedStyle(host).getPropertyValue('--focus-color').trim()}};
}"""

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--output",required=True)
    parser.add_argument("--kinora-sha",required=True)
    parser.add_argument("--official-sha",required=True)
    parser.add_argument("--group",required=True,choices=("light","dark","forced","rtl"))
    parser.add_argument("--width",required=True,type=int,choices=(1440,390,320))
    args=parser.parse_args()
    assert args.official_sha==UPSTREAM
    def git(*cmd):
        return subprocess.check_output(["git",*cmd],text=True).strip()
    def require_clean_source():
        for cwd,sha in ((".",args.kinora_sha),(".comparison-reference",UPSTREAM)):
            assert git("-C",cwd,"rev-parse","HEAD")==sha,(cwd,"source ref changed")
            assert git("-C",cwd,"status","--porcelain=v1","--untracked-files=no")== "",(cwd,"tracked source not clean")
            subprocess.run(["git","-C",cwd,"diff","--no-ext-diff","--quiet","HEAD","--"],check=True)
    require_clean_source()
    assert git("-C",".comparison-reference","rev-parse",UPSTREAM+":src/docs/demos/glass-input-basic.tsx")==DEMO_BLOB
    assert git("-C",".comparison-reference","rev-parse",UPSTREAM+":src/components/liquid-glass/glass-input.tsx")==COMPONENT_BLOB
    out=Path(args.output);out.mkdir(parents=True,exist_ok=False)
    width=args.width;height=900 if width==1440 else 844
    scheme="dark" if args.group=="dark" else "light"
    forced=args.group=="forced";rtl=args.group=="rtl"
    report={"classification":"Original official scene and isolated first-party actual Input geometry/interaction; ordinary Lab mount structurally checked; optical parity and superiority not adjudicated",
      "officialSha":UPSTREAM,"officialDemoBlob":DEMO_BLOB,"officialComponentBlob":COMPONENT_BLOB,"kinoraSha":args.kinora_sha,
      "runId":__import__("os").environ.get("GITHUB_RUN_ID"),"attempt":__import__("os").environ.get("GITHUB_RUN_ATTEMPT"),
      "group":args.group,"viewport":[width,height],"directionStudy":"explicit document direction, not a localized translation" if rtl else "unaltered original direction",
      "scene":"original official hero and dedicated first-party Input view (ordinary Lab mount also checked); no background normalization, no synthetic markup",
      "scope":"Official hero deliberately has no Clear; separate first-party native clear study is not paired. No real subscription or external data.",
      "cases":{},"pairs":{},"failures":[],"files":{},"diagnosticFiles":{},"dimensions":{},"sourceCleanBefore":True,"sourceCleanAfter":False,"complete":False,"passed":False}
    def checkpoint():
        temp=out/"input-report.tmp";temp.write_text(json.dumps(report,indent=2)+"\n");temp.replace(out/"input-report.json")
    def file(name):
        path=out/name
        assert path.is_file() and path.stat().st_size>0
        report["files"][name]=digest(path);report["dimensions"][name]=list(png_dimensions(path))

    def capture(page,name,rects,validate,material=None):
        x,y,xx,yy=exact_crop(rects,width,height)
        pending=out/f"diagnostic-{name}-unqualified-viewport.png"
        page.screenshot(path=str(pending),animations="allow",timeout=5000)
        try:
            after=validate()
        except Exception:
            report["diagnosticFiles"][pending.name]=digest(pending)
            raise
        full=out/f"{name}-viewport.png"
        pending_crop=out/f"diagnostic-{name}-unqualified-crop.png"
        with Image.open(pending).convert("RGB") as im:
            assert im.size==(width,height)
            crop=im.crop((x,y,xx,yy));crop.save(pending_crop)
            tonal=None
            if material:
                # Actual composited face pixels at fixed fractional positions;
                # diagnostic only, not an inferred glyph/background contrast.
                points=[]
                for fx in (.2,.5,.8):
                    for fy in (.2,.8):
                        px=round(material["left"]+fx*material["width"]);py=round(material["top"]+fy*material["height"])
                        assert 0<=px<width and 0<=py<height
                        rgb=im.getpixel((px,py))
                        lin=[v/255/12.92 if v/255<=.04045 else ((v/255+.055)/1.055)**2.4 for v in rgb]
                        points.append({"pixel":[px,py],"rgb":list(rgb),"chroma":max(rgb)-min(rgb),
                          "relativeLuminance":.2126*lin[0]+.7152*lin[1]+.0722*lin[2]})
                tonal={"method":"six fixed actual composited face pixels; no glyph contrast or parity claim","samples":points}
        assert png_dimensions(pending)==(width,height) and png_dimensions(pending_crop)==(xx-x,yy-y)
        pending.replace(full);pending_crop.replace(out/f"{name}.png")
        file(full.name);file(f"{name}.png")
        return {"crop":[x,y,xx,yy],"viewportSHA256":report["files"][full.name],"cropSHA256":report["files"][f"{name}.png"],"tonal":tonal,"after":after}

    def assert_box(r,name,minwidth=1,minheight=1):
        box(r,width,height,minwidth,minheight)

    def check_lab_mount(page, isolated):
        main=page.locator("main.kp-lab")
        assert main.count()==1
        study=main.locator(':scope > [data-sample="input-native-form"]')
        study.wait_for(state="visible",timeout=45000)
        assert page.locator('[data-sample="input-native-form"]').count()==study.count()==1
        form=study.get_by_role("form",name="Local email sample",exact=True)
        assert form.count()==1
        email=form.locator('input[type=email][name=email][required]')
        submit=form.get_by_role("button",name="Subscribe",exact=True)
        clear=study.locator('[data-sample="input-native-clear"]').get_by_role("textbox",name="Collection name",exact=True)
        assert email.count()==submit.count()==clear.count()==1
        native={"emailNative":email.evaluate("e=>e instanceof HTMLInputElement&&e.type==='email'&&e.name==='email'&&e.required&&!!e.form"),
                "submitNative":submit.evaluate("e=>e instanceof HTMLButtonElement&&e.type==='submit'&&!!e.form"),
                "clearNative":clear.evaluate("e=>e instanceof HTMLInputElement&&e.type==='text'")}
        for name in ("Lab theme","Material tier"):
            assert main.get_by_role("combobox",name=name,exact=True).count()==1
            assert main.get_by_role("combobox",name=name,exact=True).is_visible()
        ordinary_order=None
        if not isolated:
            ordinary_order=study.evaluate("""e=>{
              const main=e.closest('main.kp-lab'),children=[...main.children];
              const directOwner=node=>{let current=node;while(current&&current.parentElement!==main)current=current.parentElement;
                return current?.parentElement===main?current:null};
              const controls=[...main.querySelectorAll('#kp-lab-controls')];
              const selections=[...main.querySelectorAll('h2')].filter(h=>h.textContent.replace(/\\s+/g,' ').trim()==='Selection controls');
              const controlOwner=controls.length===1?directOwner(controls[0]):null;
              const selectionOwner=selections.length===1?directOwner(selections[0]):null;
              return {directChild:e.parentElement===main,outsideSamples:!e.closest('.kp-lab-samples'),
                uniqueStudy:main.querySelectorAll('[data-sample="input-native-form"]').length===1,
                onePlaybackControls:controls.length===1,
                playbackBefore:!!controlOwner&&children.indexOf(controlOwner)<children.indexOf(e),
                oneSelectionControls:selections.length===1,
                selectionAfter:!!selectionOwner&&children.indexOf(e)<children.indexOf(selectionOwner)};
            }""")
        receipt={"url":page.url,"study":main.get_attribute("data-study"),"mainCount":main.count(),"studyCount":study.count(),
                 "selectCount":main.locator(".kp-lab-settings select").count(),"directChildren":main.locator(":scope > *").count(),**native,
                 "otherSamples":[main.locator(selector).count() for selector in ('[data-sample="play"]','#kp-lab-controls','[data-sample="segmented-tabs"]')],
                 "ordinaryOrder":ordinary_order}
        assert receipt["url"]==ORIGINS["kinora"]+"/prism-controls-lab.html"+("?study=input" if isolated else "")
        assert receipt["study"]==("input" if isolated else None)
        assert all(native.values()) and receipt["selectCount"]==(2 if isolated else 6)
        assert receipt["otherSamples"]==([0,0,0] if isolated else [1,1,1])
        assert receipt["directChildren"]==3 if isolated else all(receipt["ordinaryOrder"].values())
        return receipt

    def run_case(browser,side):
        record={"captures":{},"events":[],"expectedBlockedExternal":[],"blockedExternal":[],"pageErrors":[],"functional":False}
        report["cases"][side]=record;checkpoint()
        context=browser.new_context(viewport={"width":width,"height":height},device_scale_factor=1,color_scheme=scheme,
          forced_colors="active" if forced else "none",service_workers="block",locale="en-GB",reduced_motion="no-preference")
        def route(req):
            u=urlparse(req.request.url);origin=f"{u.scheme}://{u.netloc}"
            if origin==ORIGINS[side] and req.request.method in ("GET","HEAD") or u.scheme in ("data","blob","about"):
                req.continue_()
            else:
                (record["expectedBlockedExternal"] if side=="official" and req.request.url in KNOWN_BLOCKED else record["blockedExternal"]).append(req.request.url)
                req.abort("blockedbyclient")
        context.route("**/*",route)
        def websocket(ws):
            u=urlparse(ws.url)
            if u.scheme=="ws" and u.netloc==urlparse(ORIGINS[side]).netloc:ws.connect_to_server()
            else:record["blockedExternal"].append(ws.url);ws.close(code=1008,reason="external forbidden")
        context.route_web_socket("**/*",websocket)
        if side=="official":context.add_init_script(f"localStorage.setItem('liquid-glass-theme','{scheme}')")
        page=context.new_page();page.on("pageerror",lambda e:record["pageErrors"].append(str(e)))
        try:
            route_path="/docs/input" if side=="official" else "/prism-controls-lab.html"
            page.goto(ORIGINS[side]+route_path,wait_until="domcontentloaded",timeout=60000)
            if side=="kinora":
                record["ordinaryLab"]=check_lab_mount(page,False)
                page.goto(ORIGINS[side]+route_path+"?study=input",wait_until="domcontentloaded",timeout=60000)
                record["isolatedLab"]=check_lab_mount(page,True)
                checkpoint()
                choice="spatial-glass" if scheme=="dark" else "light"
                effective="solid" if forced else "full"
                theme_select=page.get_by_role("combobox",name="Lab theme",exact=True)
                tier_select=page.get_by_role("combobox",name="Material tier",exact=True)
                theme_select.select_option(choice)
                tier_select.select_option("full")
                page.wait_for_function("""({choice,effective})=>{const root=document.documentElement;
                  return root.dataset.prismAppearanceChoice===choice&&root.dataset.materialTier===effective&&
                    root.style.getPropertyValue('--material-tier').trim()==='full'&&root.style.getPropertyValue('--material-tier-effective-global').trim()===effective}""",
                  arg={"choice":choice,"effective":effective},timeout=5000)
                stage=page.locator('[data-sample="input-native-form"]')
                form_locator=stage.locator("form")
            else:
                form_locator=page.locator("form").filter(has=page.get_by_role("textbox",name="Email",exact=True))
            form_locator.wait_for(state="visible",timeout=45000);assert form_locator.count()==1
            field=form_locator.get_by_role("textbox",name="Email",exact=True);assert field.count()==1
            label_locator=form_locator.locator("label").filter(has_text="Email");assert label_locator.count()==1
            submit_locator=form_locator.locator("button[type=submit]");assert submit_locator.count()==1
            host_locator=field.locator("xpath=ancestor::*[@data-glass-host][1]" if side=="official" else "xpath=ancestor::*[contains(concat(' ',normalize-space(@class),' '),' ds-input-container ')][1]")
            assert host_locator.count()==1
            node,form,host,label,submit=[x.element_handle(timeout=5000) for x in (field,form_locator,host_locator,label_locator,submit_locator)]
            assert all((node,form,host,label,submit))
            actor={"node":node,"form":form,"host":host,"label":label,"submit":submit}
            if side=="kinora":
                appearance_actor={"main":page.locator('main.kp-lab[data-study="input"]').element_handle(timeout=5000),
                  "stage":stage.element_handle(timeout=5000),"theme":theme_select.element_handle(timeout=5000),
                  "tier":tier_select.element_handle(timeout=5000),"form":form}
                assert all(appearance_actor.values())
                expected_appearance={"current":True,"choice":choice,"selectedTheme":choice,"selectedTier":"full",
                  "requestedTier":"full","effectiveTier":effective,"effectiveToken":effective}
                def appearance_now():
                    actual=page.evaluate("""({main,stage,theme,tier,form})=>{
                      const root=document.documentElement,selects=main.querySelectorAll('.kp-lab-settings select');
                      return {current:main.isConnected&&stage.isConnected&&theme.isConnected&&tier.isConnected&&form.isConnected&&
                        document.querySelectorAll('main.kp-lab').length===1&&document.querySelector('main.kp-lab[data-study="input"]')===main&&
                        main.querySelectorAll(':scope > [data-sample="input-native-form"]').length===1&&main.querySelector(':scope > [data-sample="input-native-form"]')===stage&&
                        selects.length===2&&selects[0]===theme&&selects[1]===tier&&stage.querySelectorAll('form').length===1&&stage.querySelector('form')===form,
                        choice:root.dataset.prismAppearanceChoice,selectedTheme:theme.value,selectedTier:tier.value,
                        requestedTier:root.style.getPropertyValue('--material-tier').trim(),effectiveTier:root.dataset.materialTier,
                        effectiveToken:root.style.getPropertyValue('--material-tier-effective-global').trim()};
                    }""",arg=appearance_actor)
                    assert actual==expected_appearance,actual
                    return actual
                appearance_now()
            page.evaluate("""({node,form,host,label,submit})=>{
              const owners=new Set();for(const el of [node,form,host,label,submit])for(let e=el;e;e=e.parentNode)owners.add(e);
              let retired=false;const inspect=records=>{for(const r of records)for(const n of r.removedNodes)if(owners.has(n)||[...owners].some(e=>n.contains?.(e)))retired=true};
              const observer=new MutationObserver(inspect);observer.observe(document,{subtree:true,childList:true});
              Object.defineProperty(form,\'__inputEvidenceOwner\',{value:{current:()=>{inspect(observer.takeRecords());return !retired}}});
            }""",arg=actor)
            if rtl:
                # Explicit layout study only; no component-specific geometry or styling mutation.
                page.evaluate("()=>document.documentElement.dir='rtl'")
            page.wait_for_function("()=>document.fonts.status==='loaded'",timeout=15000)
            if side=="official":form.scroll_into_view_if_needed(timeout=5000)
            page.wait_for_function("""form=>new Promise(resolve=>requestAnimationFrame(()=>{
              const a=form.getBoundingClientRect();
              requestAnimationFrame(()=>{const b=form.getBoundingClientRect(),inside=form.isConnected&&b.width>0&&b.height>0&&
                b.left>=0&&b.top>=0&&b.right<=innerWidth&&b.bottom<=innerHeight;
                resolve(inside&&Math.abs(a.left-b.left)<.01&&Math.abs(a.top-b.top)<.01&&
                  Math.abs(a.right-b.right)<.01&&Math.abs(a.bottom-b.bottom)<.01)});
            }))""",arg=form,timeout=5000)
            record["viewportInitialization"]=page.evaluate("""form=>{const r=form.getBoundingClientRect();return {width:innerWidth,height:innerHeight,
              scroll:[scrollX,scrollY],fonts:document.fonts.status,form:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height},
              fullyVisible:r.width>0&&r.height>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight}}""",arg=form)
            if side=="official" and not forced:
                page.wait_for_function("""e=>{const c=e.querySelector('canvas');if(!c||!e.hasAttribute('data-glass-ready'))return false;const s=getComputedStyle(c),d=Math.min(devicePixelRatio||1,2);return c.width===Math.max(2,Math.round(parseFloat(s.width)*d))&&c.height===Math.max(2,Math.round(parseFloat(s.height)*d))&&!(c.width===300&&c.height===150)&&c.getBoundingClientRect().width>0&&c.getBoundingClientRect().height>0}""",arg=host,timeout=15000)
            # The reference docs page may return to its top while the actual
            # glass canvas initializes. Recheck the real form after that wait;
            # if needed, use a trusted wheel event to bring the native form
            # inside the viewport before any state or screenshot admission.
            viewport_state=page.evaluate("""form=>{const r=form.getBoundingClientRect();return {rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},
              viewport:{width:innerWidth,height:innerHeight},scroll:[scrollX,scrollY],visible:r.width>0&&r.height>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight}}""",arg=form)
            wheel_receipt={"before":viewport_state,"events":[]}
            if side=="official" and not viewport_state["visible"]:
                page.evaluate("""()=>{window.__inputViewportWheel=[];document.addEventListener('wheel',e=>{
                  if(window.__inputViewportWheel.length<8)window.__inputViewportWheel.push({trusted:e.isTrusted,deltaX:e.deltaX,deltaY:e.deltaY,target:e.target?.tagName?.toLowerCase()||null});
                },{capture:true,passive:true})}""")
                delta=page.evaluate("""form=>{const r=form.getBoundingClientRect();if(r.bottom>innerHeight)return Math.max(1,Math.ceil(r.bottom-innerHeight+.5));
                  if(r.top<0)return Math.min(-1,Math.floor(r.top-.5));return 0}""",arg=form)
                assert delta!=0,"Offscreen official form has no scroll correction"
                page.mouse.wheel(0,delta)
                page.wait_for_function("""form=>{const r=form.getBoundingClientRect();return r.width>0&&r.height>0&&
                  r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight}""",arg=form,timeout=5000)
                wheel_receipt["events"]=page.evaluate("()=>window.__inputViewportWheel")
                wheel_receipt["after"]=page.evaluate("""form=>{const r=form.getBoundingClientRect();return {rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},
                  scroll:[scrollX,scrollY],visible:r.width>0&&r.height>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight}}""",arg=form)
                assert any(e["trusted"] and e["deltaY"]!=0 for e in wheel_receipt["events"]),wheel_receipt
                assert wheel_receipt["after"]["visible"],wheel_receipt
            record["viewportWheelReceipt"]=wheel_receipt
            record["theme"]=page.evaluate("""()=>({tag:document.documentElement.dataset.theme,choice:document.documentElement.dataset.prismAppearanceChoice,
             scheme:getComputedStyle(document.documentElement).colorScheme,inline:document.documentElement.style.colorScheme,
             direction:getComputedStyle(document.documentElement).direction,forced:matchMedia('(forced-colors:active)').matches})""")
            assert record["theme"]["forced"]==forced and record["theme"]["direction"]==("rtl" if rtl else "ltr"),record["theme"]
            assert record["theme"]["choice"]==("spatial-glass" if scheme=="dark" else "light") if side=="kinora" else record["theme"]["tag"]==scheme
            assert forced or scheme in record["theme"]["scheme"].split()
            record["actualAX"]=field.aria_snapshot(timeout=5000)
            # Passive read-only event witness on the exact form owner; all input
            # and submit actions below still come from genuine Playwright devices.
            page.evaluate("""({form,node})=>{
              const events=[];Object.defineProperty(form,'__inputEvidence',{value:events});
              for(const type of ['pointerdown','pointerup','click','keydown','input','invalid','submit'])form.addEventListener(type,e=>{
                if(events.length<256)events.push({type:e.type,trusted:e.isTrusted,target:e.target===node?'input':e.target.closest?.('button')?'button':'form',
                 key:e.type==='keydown'?e.key:null,value:node.value});
              },true);
            }""",arg={"form":form,"node":node})
            def read():
                s=page.evaluate(SAMPLE,arg=actor)
                s["appearance"]=appearance_now() if side=="kinora" else None
                assert s["owner"] and s["required"] and s["name"]=="email" and s["labelText"]=="Email" and not s["disabled"] and not s["readOnly"],s
                assert s["documentWidth"]==s["documentClientWidth"] and s["bodyWidth"]<=s["documentClientWidth"]<=width and s["viewport"]==[width,height],s
                assert_box(s["form"],"actual complete native form")
                # Email addresses have native LTR directionality even when the
                # containing documentation page is explicitly RTL. The root
                # direction is checked independently above.
                expected_field_direction="ltr" if side=="official" and node.type=="email" else ("rtl" if rtl else "ltr")
                assert s["visible"] and s["fieldStyle"]["direction"]==expected_field_direction,s
                s["paintGeometry"]=paint_geometry(s["paint"])
                for key in ("field","host","label","submit"):assert_box(s[key],key,44 if key in ("field","submit") else 1,44 if key in ("field","submit") else 1)
                assert s["inputHit"] and s["submitHit"] and s["labelHit"],s
                assert s["label"]["bottom"]<=s["field"]["top"]+.01,s
                if side=="official" and not forced:assert s["ready"] and s["canvasCurrent"] and s["paint"],"official actual canvas not observable at current CSS size"
                return s
            RECT_KEYS=("field","host","label","submit","form")
            STATE_KEYS=("owner","appearance","bodyWidth","documentWidth","documentClientWidth","viewport","scroll","value","valid","missing","mismatch",
              "focused","focusVisible","ariaInvalid","descriptions","submitText","inputHit","submitHit","labelHit","materialTokens",
              "paintGeometry","fieldStyle","hostStyle","labelStyle","canvasPresent","canvasVisible","canvasCurrent")
            error_find="""({form,message,node,submit,exact})=>{
              const items=exact?[exact]:[...form.querySelectorAll('*')].filter(e=>e.textContent.trim()===message&&![...e.children].some(c=>c.textContent.trim()===message));
              const bounds=e=>{const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
              const overlap=(a,b)=>Math.min(a.right,b.right)>Math.max(a.left,b.left)+.5&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+.5;
              const seen=[];
              for(const e of items){let visible=e.isConnected&&form.contains(e)&&e.textContent.trim()===message;
                for(let a=e;a&&a!==form;a=a.parentElement){const s=getComputedStyle(a);if(s.display==='none'||s.visibility==='hidden'||Number(s.opacity)<.95)visible=false}
                const r=bounds(e);if(visible&&r.width>8&&r.height>=12&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&
                  !overlap(r,bounds(node))&&!overlap(r,bounds(submit)))seen.push(e);
              }return seen.length===1?(exact?bounds(seen[0]):seen[0]):false;
            }"""
            def state_ok(state,s):
                expected={
                    "original-empty":s["value"]=="" and s["missing"] and not s["focused"],
                    "keyboard-focus":s["value"]=="" and s["missing"] and s["focused"] and s["focusVisible"],
                    "empty-invalid":s["value"]=="" and s["missing"] and s["ariaInvalid"]=="true",
                    "typed":s["value"]=="bad" and s["mismatch"] and s["focused"],
                    "email-invalid":s["value"]=="bad" and s["mismatch"] and s["ariaInvalid"]=="true",
                    "valid-submitted":s["valid"] and s["value"]=="review@example.invalid" and s["ariaInvalid"]!="true" and s["submitText"]=="Subscribed",
                }[state]
                assert expected,(state,s)
            def snap(state,message=None):
                record["phase"]=state
                exact_error=None
                if message:
                    exact_error=page.wait_for_function(error_find,arg={"form":form,"message":message,"node":node,"submit":submit,"exact":None},timeout=1200).as_element()
                    assert exact_error is not None,"exact visible validation message absent"
                def measure():
                    current=read();state_ok(state,current)
                    if exact_error:
                        witness=page.evaluate(error_find,arg={"form":form,"message":message,"node":node,"submit":submit,"exact":exact_error})
                        assert isinstance(witness,dict),"exact message retired"
                        assert message in " ".join(current["descriptions"]),current
                        current["error"]=witness
                        assert_box(current["error"],"exact visible error")
                    return current
                keys=RECT_KEYS+("error",) if exact_error else RECT_KEYS
                if state in ("original-empty","keyboard-focus"):keys+=("focusExtent",)
                # Wait on observable stable geometry/paint, not a presumed
                # fixed shake duration. Invalid witness must survive before+after
                # the screenshot while its actual two-second lifetime remains.
                deadline=time.monotonic()+(0.65 if exact_error else 2.5)
                previous=None;count=0
                while time.monotonic()<deadline:
                    current=measure()
                    count=count+1 if previous is not None and stable_snapshot(previous,current,rect_keys=keys,state_keys=STATE_KEYS) else 1
                    if count>=3:break
                    previous=current
                    time.sleep(.035)
                else:raise AssertionError("no three coherent current native geometry/paint observations before capture")
                before=current
                rects=[before[k] for k in keys]
                if before["paint"]:rects.append(before["paint"]["rect"])
                def validate():
                    after=measure()
                    assert stable_snapshot(before,after,rect_keys=keys,state_keys=STATE_KEYS),{"before":before,"after":after}
                    return after
                shot=capture(page,f"{side}-{state}",rects,validate,before["host"])
                record["captures"][state]={"native":before,**shot}
                checkpoint();return before
            empty=snap("original-empty");assert empty["value"]=="" and empty["missing"]
            # Focus the actual native input with real Tab travel, not DOM focus.
            if side=="kinora":
                tier=appearance_actor["tier"]
                # Preserve an observational receipt for every genuine browser
                # Tab edge. This does not set focus or change the tab sequence.
                def focus_owner():
                    return page.evaluate("""()=>{const e=document.activeElement;if(!e)return null;
                      const r=e.getBoundingClientRect();return {tag:e.tagName.toLowerCase(),id:e.id||null,
                        role:e.getAttribute('role'),name:e.getAttribute('aria-label'),text:(e.innerText||e.value||'').trim().slice(0,80),
                        type:e.getAttribute('type'),connected:e.isConnected,rect:{x:r.x,y:r.y,width:r.width,height:r.height}}}""")
                page.evaluate("""()=>{window.__inputNativeTabEvents=[];const owner=e=>({tag:e?.tagName?.toLowerCase()||null,id:e?.id||null,
                  role:e?.getAttribute?.('role')||null,name:e?.getAttribute?.('aria-label')||null,text:(e?.innerText||e?.value||'').trim().slice(0,80)});
                  for(const type of ['keydown','keyup'])document.addEventListener(type,e=>{if(e.key==='Tab'&&window.__inputNativeTabEvents.length<32)
                    window.__inputNativeTabEvents.push({type,key:e.key,shift:e.shiftKey,trusted:e.isTrusted,target:owner(e.target),active:owner(document.activeElement)})},true)}""")
                record["nativeTabTrace"]=[{"step":"before-tier-search","owner":focus_owner()}]
                for _ in range(2):
                    if tier.evaluate("e=>document.activeElement===e"):break
                    page.keyboard.press("Tab")
                    record["nativeTabTrace"].append({"step":"after-tier-search-tab","owner":focus_owner()})
                    record["nativeTabEvents"]=page.evaluate("()=>window.__inputNativeTabEvents")
                    checkpoint()
                assert tier.evaluate("e=>e.isConnected&&document.activeElement===e"),"Tab did not reach exact selected Material tier"
                appearance_now()
                record["nativeTabTrace"].append({"step":"before-tier-to-email","owner":focus_owner()})
                tab_limit=page.evaluate("""()=>[...document.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')]
                  .filter(e=>e.isConnected&&!e.disabled&&e.tabIndex>=0&&e.getClientRects().length>0&&
                    getComputedStyle(e).visibility==='visible'&&getComputedStyle(e).display!=='none').length""")
                assert tab_limit>0,"No visible native Tab stops after selected Material tier"
                def record_tab_step(step):
                    owner=focus_owner()
                    record["nativeTabTrace"].append({"step":"native-tab-toward-email","index":step+1,
                      "owner":owner,"emailIsActive":page.evaluate("e=>document.activeElement===e",arg=node)})
                    record["nativeTabEvents"]=page.evaluate("()=>window.__inputNativeTabEvents")
                    checkpoint()
                advance_native_tab_to_target(
                  press_tab=lambda:page.keyboard.press("Tab"),
                  target_active=lambda:page.evaluate("e=>document.activeElement===e",arg=node),
                  wrapped=lambda:tier.evaluate("e=>document.activeElement===e"),
                  on_step=record_tab_step,limit=tab_limit)
                entry=read()
                assert entry["focusVisible"] and entry["scroll"]==empty["scroll"] and same_rect(entry["form"],empty["form"],.01),entry
                record["nativeTabEntry"]=entry
            else:
                for _ in range(240):
                    if page.evaluate("e=>document.activeElement===e",arg=node):break
                    page.keyboard.press("Tab")
            focus=snap("keyboard-focus");assert focus["focused"] and focus["focusVisible"]
            if side=="kinora":assert focus["scroll"]==entry["scroll"]==empty["scroll"] and same_rect(focus["form"],entry["form"],.01) and same_rect(focus["form"],empty["form"],.01)
            record["focusMaterialChanged"]=any(focus[k]!=empty[k] for k in ("hostStyle","fieldStyle"))
            with Image.open(out/f"{side}-original-empty-viewport.png").convert("RGB") as before,Image.open(out/f"{side}-keyboard-focus-viewport.png").convert("RGB") as after:
                record["focusEdgeWitness"]=focus_edge_witness(before,after,empty["host"],focus["host"],empty["scroll"],focus["scroll"])
            if record["focusEdgeWitness"]["qualified"]:
                for row in record["focusEdgeWitness"]["lines"]:
                    if not row["adjacentStable"] or row["longestContiguous"]<8:continue
                    adjacent=next(a["y"] for a in record["focusEdgeWitness"]["adjacent"] if a["edge"]==row["edge"])
                    for state in ("original-empty","keyboard-focus"):
                        x,y,xx,yy=record["captures"][state]["crop"]
                        assert x<=row["range"][0]<=row["range"][1]<xx and y<=row["y"]<yy and y<=adjacent<yy,"qualified focus witness omitted from paired crop"
            submit.click(timeout=5000)
            page.wait_for_function("e=>e.getAttribute('aria-invalid')==='true'&&e.validity.valueMissing",arg=node,timeout=5000)
            missing=snap("empty-invalid",message="Enter your email address.");assert any("Enter your email address." in d for d in missing["descriptions"]),missing
            label.click(timeout=5000);assert page.evaluate("e=>document.activeElement===e",arg=node),"actual associated label failed to focus input"
            page.keyboard.type("bad")
            typed=snap("typed");assert typed["value"]=="bad" and typed["mismatch"] and typed["focused"]
            submit.click(timeout=5000)
            page.wait_for_function("e=>e.getAttribute('aria-invalid')==='true'&&e.validity.typeMismatch",arg=node,timeout=5000)
            invalid=snap("email-invalid",message="Enter a valid email address.");assert any("Enter a valid email address." in d for d in invalid["descriptions"]),invalid
            node.click(timeout=5000);page.keyboard.press("Control+A");page.keyboard.type("review@example.invalid")
            assert read()["valid"] and read()["value"]=="review@example.invalid"
            page.keyboard.press("Enter")
            page.wait_for_function("e=>e.textContent.trim()==='Subscribed'",arg=submit,timeout=5000)
            success=snap("valid-submitted");assert success["valid"] and success["value"]=="review@example.invalid" and success["ariaInvalid"]!="true"
            record["events"]=page.evaluate("e=>e.__inputEvidence",arg=form)
            for event in ("pointerdown","pointerup","click","keydown","input","invalid","submit"):
                assert any(e["type"]==event and e["trusted"] for e in record["events"]),event
            assert len([e for e in record["events"] if e["type"]=="submit" and e["trusted"]])==1
            if side=="kinora":
                assert stage.get_by_label("Local confirmed submission").inner_text()=="review@example.invalid"
                clear_scope=stage.locator('[data-sample="input-native-clear"]');assert clear_scope.count()==1
                clear_field=clear_scope.get_by_role("textbox",name="Collection name",exact=True);assert clear_field.count()==1
                clear_node=clear_field.element_handle(timeout=5000)
                clear_owner=clear_scope.element_handle(timeout=5000)
                clear_host=clear_field.locator("xpath=ancestor::*[contains(concat(' ',normalize-space(@class),' '),' ds-input-container ')][1]").element_handle(timeout=5000)
                clear_button=clear_scope.get_by_role("button",name="Clear input",exact=True)
                clear_actor={"scope":clear_owner,"node":clear_node,"host":clear_host}
                page.evaluate("""({scope,node,host})=>{let retired=false;const fixed=new Set();for(const el of [scope,node,host])for(let n=el;n;n=n.parentNode)fixed.add(n);
                  const inspect=rs=>{for(const r of rs)for(const n of r.removedNodes)if(fixed.has(n)||[...fixed].some(e=>n.contains?.(e)))retired=true};
                  const ob=new MutationObserver(inspect);ob.observe(document,{subtree:true,childList:true});Object.defineProperty(scope,'__clearEvidence',{value:()=>{inspect(ob.takeRecords());return !retired}});
                }""",arg=clear_actor)
                def clearer():
                    row=page.evaluate("""({scope,node,host})=>{const b=scope.querySelector('button[aria-label="Clear input"]');
                      const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
                      const q=b&&rect(b),p=q&&document.elementFromPoint(q.left+q.width/2,q.top+q.height/2);
                      return {owner:scope.__clearEvidence()&&scope.contains(host)&&host.contains(node)&&node.isConnected&&scope.querySelectorAll('input').length===1&&scope.querySelector('input')===node,
                      value:node.value,focused:node===document.activeElement,buttonFocused:!!b&&b===document.activeElement,
                      scope:rect(scope),field:rect(node),host:rect(host),button:q,hit:!!b&&(p===b||b.contains(p)),
                      direction:getComputedStyle(node).direction,scroll:[scrollX,scrollY],bodyWidth:document.body.scrollWidth,documentWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth};}""",arg=clear_actor)
                    row["appearance"]=appearance_now()
                    assert row["owner"] and row["direction"]==("rtl" if rtl else "ltr") and row["documentWidth"]==row["clientWidth"] and row["bodyWidth"]<=row["clientWidth"],row
                    for k in ("scope","field","host"):assert_box(row[k],k,44 if k=="field" else 1,44 if k=="field" else 1)
                    return row
                clear_baseline=clearer();assert clear_baseline["value"]=="" and clear_baseline["button"] is None
                def clear_snap(state,value,button,focused,exact_button=None):
                    record["phase"]=state
                    def read_clear():
                        row=clearer()
                        assert row["value"]==value and bool(row["button"])==button and row["focused"]==focused,row
                        assert same_rect(row["host"],clear_baseline["host"]),{"state":state,"baseline":clear_baseline,"current":row}
                        if not button:
                            assert same_rect(row["field"],clear_baseline["field"]),{"state":state,"baseline":clear_baseline,"current":row}
                        else:
                            base,current=clear_baseline["field"],row["field"]
                            target=row["button"]
                            assert current["height"]>=44 and current["bottom"]-current["top"]>=44
                            assert abs(current["top"]-base["top"])<=.25 and abs(current["bottom"]-base["bottom"])<=.25
                            if rtl:
                                assert abs(current["right"]-base["right"])<=.25 and current["left"]>base["left"]
                            else:
                                assert abs(current["left"]-base["left"])<=.25 and current["right"]<base["right"]
                            assert current["width"]>=44
                            assert target["left"]>=row["host"]["left"]-.25 and target["right"]<=row["host"]["right"]+.25
                            assert target["top"]>=row["host"]["top"]-.25 and target["bottom"]<=row["host"]["bottom"]+.25
                            assert abs((target["top"]+target["bottom"])/2-(current["top"]+current["bottom"])/2)<=2
                            assert min(current["right"],target["right"])-max(current["left"],target["left"])<=.5
                            assert min(current["bottom"],target["bottom"])-max(current["top"],target["top"])<=.5
                        if button:
                            assert exact_button is not None and page.evaluate("({scope,button})=>button.isConnected&&scope.querySelector(\'button[aria-label=\"Clear input\"]\')===button",arg={"scope":clear_owner,"button":exact_button}),"exact current Clear button retired"
                            assert row["hit"],row
                            assert_box(row["button"],"actual Clear target",44,44)
                        return row
                    before=read_clear()
                    rect_keys=("scope","field","host")+ (("button",) if button else ())
                    state_keys=("owner","appearance","value","focused","buttonFocused","hit","direction","scroll","bodyWidth","documentWidth","clientWidth")
                    def validate():
                        after=read_clear();assert stable_snapshot(before,after,rect_keys=rect_keys,state_keys=state_keys),{"before":before,"after":after}
                        return after
                    shot=capture(page,f"kinora-{state}",[before[k] for k in rect_keys],validate,before["host"])
                    record["captures"][state]={"native":before,**shot};checkpoint()
                clear_snap("clear-empty","",False,clear_baseline["focused"])
                clear_node.click(timeout=5000);page.keyboard.type("Sample")
                clear_button.wait_for(state="visible",timeout=5000);assert clear_button.count()==1
                first_button=clear_button.element_handle(timeout=5000)
                clear_snap("clear-ready","Sample",True,True,first_button)
                first_button.click(timeout=5000)
                page.wait_for_function("e=>e.value===''&&document.activeElement===e",arg=clear_node,timeout=5000)
                clear_snap("clear-pointer","",False,True)
                page.keyboard.type("Again");clear_button.wait_for(state="visible",timeout=5000)
                second_button=clear_button.element_handle(timeout=5000)
                clear_snap("clear-keyboard-ready","Again",True,True,second_button)
                page.keyboard.press("Tab");assert page.evaluate("e=>e===document.activeElement",arg=second_button)
                page.keyboard.press("Space")
                page.wait_for_function("e=>e.value===''&&document.activeElement===e",arg=clear_node,timeout=5000)
                clear_snap("clear-keyboard","",False,True)
            record["materialRoleUnchanged"]=all(record["captures"][state]["native"]["materialTokens"]==empty["materialTokens"] for state in STATES)
            assert record["materialRoleUnchanged"],"original scene material role changed during native input operations"
            # A changed crop on unchanged empty text is a narrow visible
            # focus witness, not an accessibility or contrast certification.
            assert record["focusEdgeWitness"]["qualified"],"no qualified visible edge change on keyboard focus"
            record["functional"]=True
        except Exception as exc:
            report["failures"].append({"side":side,"error":repr(exc),"traceback":traceback.format_exc(limit=6)})
            try:
                if "form" in locals():record["events"]=page.evaluate("e=>e.__inputEvidence??[]",arg=form)
                name=f"diagnostic-{side}-failure.png";page.screenshot(path=str(out/name),timeout=5000);report["diagnosticFiles"][name]=digest(out/name)
            except Exception:pass
        finally:
            if record["blockedExternal"] or record["pageErrors"]:report["failures"].append({"side":side,"external":record["blockedExternal"],"pageErrors":record["pageErrors"]})
            context.close();checkpoint()
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True,chromium_sandbox=True,timeout=25000)
            report["browserVersion"]=browser.version
            for side in ("official","kinora"):run_case(browser,side)
            browser.close()
        for state in STATES:
            a,b=out/f"official-{state}.png",out/f"kinora-{state}.png"
            if not a.is_file() or not b.is_file():continue
            with Image.open(a).convert("RGB") as left,Image.open(b).convert("RGB") as right:
                w=max(left.width,right.width);h=max(left.height,right.height)
                pair=Image.new("RGB",(2*w+48,h+58),"#20242a")
                draw=ImageDraw.Draw(pair);draw.text((16,12),"Official Liquid Glass",fill="white");draw.text((w+32,12),"Kinora first-party",fill="white")
                pair.paste(left,(16+(w-left.width)//2,36));pair.paste(right,(w+32+(w-right.width)//2,36))
                name=f"{state}-side-by-side.png";pair.save(out/name);file(name);report["pairs"][state]=report["files"][name]
    except Exception as exc:report["failures"].append({"runner":repr(exc),"traceback":traceback.format_exc(limit=6)})
    try:
        require_clean_source();report["sourceCleanAfter"]=True
    except Exception as exc:report["failures"].append({"sourceCleanAfter":repr(exc)})
    expected={}
    try:
        for side in ("official","kinora"):
            captures=report["cases"][side]["captures"]
            assert set(captures)==set(STATES+(CLEAR_STATES if side=="kinora" else []))
            for state,receipt in captures.items():
                x,y,xx,yy=receipt["crop"]
                expected[f"{side}-{state}.png"]=(xx-x,yy-y)
                expected[f"{side}-{state}-viewport.png"]=(width,height)
        for state in STATES:
            left,right=expected[f"official-{state}.png"],expected[f"kinora-{state}.png"]
            expected[f"{state}-side-by-side.png"]=(2*max(left[0],right[0])+48,max(left[1],right[1])+58)
            assert report["pairs"][state]==report["files"][f"{state}-side-by-side.png"]
        verify_png_inventory(out,expected,report["files"])
        verify_lab_view_receipt(report["cases"]["kinora"],ORIGINS["kinora"],"spatial-glass" if scheme=="dark" else "light","solid" if forced else "full")
        report["complete"]=report["sourceCleanAfter"] and set(report["cases"])=={"official","kinora"} and set(report["pairs"])==set(STATES) and all(report["cases"][side]["functional"] for side in ("official","kinora"))
    except Exception as exc:report["failures"].append({"inventory":repr(exc)})
    # Retain any unqualified diagnostic bytes independently, never counted.
    for path in out.glob("diagnostic-*.png"):
        if path.is_file():report["diagnosticFiles"][path.name]=digest(path)
    report["passed"]=report["complete"] and not report["failures"]
    checkpoint()
    print(json.dumps({"passed":report["passed"],"complete":report["complete"],"group":args.group,"width":width,"failures":report["failures"]}))
    return 0 if report["passed"] else 1

if __name__=="__main__":raise SystemExit(main())
