#!/usr/bin/env python3
"""Pinned upstream GlassTabs Range radiogroup versus native PrismTabs Lab specimen.
Original scenes only. This is functional/visual evidence, not a superiority verdict.
"""
import argparse
import json
import re
import subprocess
import traceback
from pathlib import Path
from urllib.parse import urlparse
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
from component_evidence_receipts import actual_crop, png_receipt, inventory_complete, atomic_checkpoint, contained_items, reciprocal_forced_selection, forced_focus_witness
from segmented_tabs_geometry import contained_kinora_tab_targets

UPSTREAM = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
LABELS = ["Day", "Week", "Month", "Year"]
SIDES = ["official", "kinora"]
STATES = ["rest", "held", "selected", "focus", "keyboard"]
EXTRAS = ["rtl", "disabled"]
ORIGINS = {"official": "http://127.0.0.1:4202", "kinora": "http://127.0.0.1:4201"}
KNOWN_BLOCKED = {
    "https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap": "upstream font CSS blocked; actual system fallback",
    "https://v.akalan.dev/_v/s.js": "upstream telemetry blocked",
    "https://api.github.com/repos/bilalgursen/liquid-glass": "upstream repository widget blocked",
}
SAMPLE = r"""e=>{
 const bounds=n=>{const r=n.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
 const visible=n=>{for(let p=n;p instanceof Element;p=p.parentElement){const s=getComputedStyle(p);if(s.display==='none'||s.visibility!=='visible'||Number(s.opacity)===0)return false}return true};
 const clipTrace=(n,rect=n.getBoundingClientRect())=>{const trace=[];for(let p=n;p instanceof Element;p=p.parentElement){const s=getComputedStyle(p),b=p.getBoundingClientRect(),left=b.left+p.clientLeft,top=b.top+p.clientTop;
  const x=s.overflowX&&s.overflowX!=='visible',y=s.overflowY&&s.overflowY!=='visible',clipPath=s.clipPath&&s.clipPath!=='none',mask=s.maskImage&&s.maskImage!=='none',clip=s.clip&&s.clip!=='auto';
  const clipBox={left,top,right:left+p.clientWidth,bottom:top+p.clientHeight};
  const outside={left:Math.max(0,clipBox.left-rect.left),right:Math.max(0,rect.right-clipBox.right),top:Math.max(0,clipBox.top-rect.top),bottom:Math.max(0,rect.bottom-clipBox.bottom)};
  trace.push({tag:p.tagName.toLowerCase(),className:typeof p.className==='string'?p.className:'',clipPath:s.clipPath,maskImage:s.maskImage,clip:s.clip,overflowX:s.overflowX,overflowY:s.overflowY,clipBox,outside});
 }return trace};
 const clipped=(n,rect=n.getBoundingClientRect())=>{for(const item of clipTrace(n,rect)){
  const x=item.overflowX&&item.overflowX!=='visible',y=item.overflowY&&item.overflowY!=='visible';
  if(item.clipPath!=='none'||item.maskImage!=='none'||item.clip!=='auto'||x&&(item.outside.left>.5||item.outside.right>.5)||y&&(item.outside.top>.5||item.outside.bottom>.5))return true;
 }return false};
 const role=e.getAttribute('role')==='radiogroup'?'radio':'tab', attr=role==='radio'?'aria-checked':'aria-selected';
 const items=[...e.querySelectorAll(':scope > [role='+role+']')];
 const labels=n=>{
  const walker=document.createTreeWalker(n,NodeFilter.SHOW_TEXT),result=[];
  for(let text=walker.nextNode();text;text=walker.nextNode()){
   if(!text.textContent.trim()||!visible(text.parentElement))continue;
   const range=document.createRange();range.selectNodeContents(text);
    for(const r of range.getClientRects())if(r.width>0&&r.height>0)result.push({left:r.left,top:r.top,right:r.right,bottom:r.bottom,clipped:clipped(text.parentElement,r),clipTrace:clipTrace(text.parentElement,r)});
  }
  return result;
 };
 const active=items.find(n=>n===document.activeElement),style=active&&getComputedStyle(active);
 const highlights=[...e.querySelectorAll('[data-glass-highlight]')];
 const canvases=[...e.querySelectorAll('canvas')].map(c=>{
  const q=c.getBoundingClientRect(),s=getComputedStyle(c),dpr=Math.min(devicePixelRatio||1,2);
  const exact=c.width===Math.max(2,Math.round(q.width*dpr))&&c.height===Math.max(2,Math.round(q.height*dpr))&&(c.width!==300||c.height!==150);
  let paint=null;
  if(visible(c)&&exact&&q.width>0&&q.height>0&&c.width*c.height<=2000000){
   // Read pixels only after the actual runtime resized its presentation canvas.
   const ctx=c.getContext('2d');if(ctx){
    const pixels=ctx.getImageData(0,0,c.width,c.height).data;
    let count=0,hash=2166136261,l=c.width,t=c.height,r=-1,b=-1;
    for(let i=0;i<pixels.length;i++){hash=Math.imul(hash^pixels[i],16777619);if(i%4===3&&pixels[i]){const p=(i-3)/4,x=p%c.width,y=Math.floor(p/c.width);count++;l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)}}
    if(count)paint={count,hash:hash>>>0,rect:{left:q.left+l*q.width/c.width,right:q.left+(r+1)*q.width/c.width,top:q.top+t*q.height/c.height,bottom:q.top+(b+1)*q.height/c.height}};
   }
  }
  return {visible:visible(c),exact,z:s.zIndex,paint,rect:bounds(c)}
 });
 return {role,direction:getComputedStyle(e).direction,rect:bounds(e),selected:items.filter(n=>n.getAttribute(attr)==='true').map(n=>n.textContent.trim()),
  items:items.map(n=>({label:n.textContent.trim(),tabIndex:n.tabIndex,disabled:n.disabled||n.getAttribute('aria-disabled')==='true',rect:bounds(n),labels:labels(n),visible:visible(n),clipped:clipped(n),active:n.matches(':active'),hover:n.matches(':hover')})),
  focus:active?{label:active.textContent.trim(),visible:active.matches(':focus-visible'),outline:style.outlineStyle,width:parseFloat(style.outlineWidth)||0,offset:parseFloat(style.outlineOffset)||0,shadow:style.boxShadow,rect:bounds(active)}:null,
  highlights:highlights.map(n=>({owner:n.parentElement.textContent.trim(),visible:visible(n),rect:bounds(n),opacity:getComputedStyle(n).opacity})),
  moving:e.hasAttribute('data-glass-moving'),canvases};
}"""


def wait_selected(page, group, side, want):
    page.wait_for_function("""([e,w])=>{const radio=e.getAttribute('role')==='radiogroup',role=radio?'radio':'tab',attr=radio?'aria-checked':'aria-selected';
     return [...e.querySelectorAll(':scope > [role='+role+']')].filter(x=>x.getAttribute(attr)==='true').map(x=>x.textContent.trim()).join()===w}""",
                           arg=[group.element_handle(), want], timeout=5000)
    if side == "kinora":
        item = group.get_by_role("tab",name=want,exact=True)
        assert item.evaluate("""e=>{const p=document.getElementById(e.getAttribute('aria-controls'));return p&&p.getAttribute('aria-labelledby')===e.id&&!p.hidden&&p.textContent.includes(e.textContent.trim().toLowerCase())}""")
        assert group.evaluate("""e=>[...e.parentElement.querySelectorAll(':scope > [role=tabpanel]')].filter(x=>!x.hidden).length===1""")
    else:
        # The reference demo is a sibling of the radiogroup inside one
        # dedicated wrapper. Keep this content witness under that exact
        # owner; page-global text can resolve a different same-copy node.
        group.locator("xpath=..").get_by_text("Distance this " + want.lower(),exact=True).wait_for(state="visible",timeout=5000)


def qualified(sample, side, want, held, forced):
    geometry_ok = (contained_kinora_tab_targets(sample["rect"],sample["items"]) if side == "kinora"
                   else contained_items(sample["rect"],sample["items"]))
    if sample["selected"] != [want] or not all(item["visible"] for item in sample["items"]) or not geometry_ok:
        return False
    if side == "kinora":
        if sum(item["tabIndex"] == 0 for item in sample["items"]) != 1:
            return False
        if any(item["rect"]["height"] < 44 or item["rect"]["width"] < 44 for item in sample["items"]):
            return False
        # This is the actual native CSS PrismTabs specimen, not the
        # separately held native optical-lens development candidate.
        return (not any(canvas["visible"] and canvas["paint"] for canvas in sample["canvases"]) and
                (not held or any(item["label"]=="Month" and item["active"] for item in sample["items"])))
    if held and not forced:
        return sample["moving"] and any(c["visible"] and c["exact"] and c["paint"] and c["z"]=="30" for c in sample["canvases"])
    if not held:
        return not sample["moving"] and any(h["owner"]==want and h["visible"] and float(h["opacity"])>=.99 for h in sample["highlights"])
    # Upstream forced-colors behavior is observed as it exists. No promise
    # it uses a native fallback or optics; selection is mandatory either way.
    return True


def settle(page, group, side, want, held, forced):
    previous = None
    consecutive = 0
    sample = None
    for _ in range(100):
        sample = group.evaluate(SAMPLE)
        if not qualified(sample,side,want,held,forced):
            previous=None;consecutive=0
        elif sample == previous:
            consecutive += 1
        else:
            previous=sample;consecutive=1
        if consecutive>=3:
            return sample
        page.wait_for_timeout(100)
    raise AssertionError(f"Actual current {side}/{want}, held {held}, did not qualify: {sample}")


def png(report,out,name,expected=None):
    path=out/name
    with Image.open(path) as image:
        image.load()
        assert image.format=="PNG"
        if expected is not None:assert image.size==expected
    receipt=png_receipt(path)
    assert name not in report["files"]
    report["files"][name]=receipt
    return receipt


def capture(page,group,side,name,want,held,forced,report,out,viewport,checkpoint):
    v=settle(page,group,side,want,held,forced)
    document_probe="""()=>({innerWidth,clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth})"""
    document_geometry=page.evaluate(document_probe)
    assert document_geometry["innerWidth"]==viewport[0] and document_geometry["clientWidth"]>0
    assert max(document_geometry["scrollWidth"],document_geometry["bodyWidth"])<=document_geometry["clientWidth"]+1, f"Actual document overflows: {document_geometry}"
    areas=[v["rect"]]+[item["rect"] for item in v["items"]]+[label for item in v["items"] for label in item["labels"]]+[c["paint"]["rect"] for c in v["canvases"] if c["visible"] and c["paint"]]
    # Retain actual focus ring geometry without scaling or fabricating a mask.
    if v["focus"] and v["focus"]["visible"]:
        f=v["focus"];r=f["rect"];pad=max(2,f["width"]+max(0,f["offset"]))+2
        areas.append({"left":r["left"]-pad,"top":r["top"]-pad,"right":r["right"]+pad,"bottom":r["bottom"]+pad})
    box=actual_crop(areas,viewport)
    full=f"{side}-{name}-viewport.png";crop=f"{side}-{name}.png"
    page.screenshot(path=str(out/full),animations="allow",timeout=10000)
    assert group.evaluate(SAMPLE)==v,"Actual control changed across capture; no stale-frame admission"
    assert page.evaluate(document_probe)==document_geometry,"Actual document geometry changed across capture"
    with Image.open(out/full) as image:
        assert image.size==viewport
        image.crop(box).save(out/crop)
    png(report,out,full,viewport);png(report,out,crop,(box[2]-box[0],box[3]-box[1]))
    record={"actual":v,"crop":box,"viewport":full,"file":crop,"documentGeometry":document_geometry}
    report["cases"][side]["captures"][name]=record;checkpoint()
    return record


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--output",required=True);p.add_argument("--official-sha",required=True);p.add_argument("--kinora-sha",required=True)
    p.add_argument("--scheme",choices=("light","dark","forced"),required=True)
    p.add_argument("--width",type=int,choices=(390,1440),required=True)
    a=p.parse_args()
    assert a.official_sha==UPSTREAM and re.fullmatch("[0-9a-f]{40}",a.kinora_sha)
    assert subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()==a.kinora_sha
    assert subprocess.check_output(["git","-C",".comparison-reference","rev-parse","HEAD"],text=True).strip()==a.official_sha
    # Both worktrees were clean before dependency installation. Recheck
    # tracked source bytes after dev startup; tool-generated ignored files
    # are not a claim of hermetic build provenance.
    assert not subprocess.check_output(["git","status","--porcelain","--untracked-files=no"],text=True).strip()
    assert not subprocess.check_output(["git","-C",".comparison-reference","status","--porcelain","--untracked-files=no"],text=True).strip()
    out=Path(a.output);out.mkdir(parents=True,exist_ok=False)
    scheme="light" if a.scheme=="forced" else a.scheme;forced=a.scheme=="forced"
    viewport=(a.width,844 if a.width==390 else 900)
    required=[f"{side}-{state}{suffix}.png" for side in SIDES for state in STATES+(EXTRAS if side=="kinora" else []) for suffix in ("","-viewport")]
    required += [f"{state}-side-by-side.png" for state in STATES]
    report={"classification":"Actual upstream GlassTabs Range radios versus native PrismTabs Programme range tabpanels; original scenes, no scaling/normalization or superiority claim",
            "officialSha":a.official_sha,"kinoraSha":a.kinora_sha,"scheme":a.scheme,"viewport":viewport,"dpr":1,
            "scope":"Dev-only actual Controls Lab native PrismTabs; not route Tabs, floating Tab Bar, or separately held optical lens. Upstream has no disabled/RTL controls in Range demo; Kinora-only evidence is distinct.",
            "requiredFiles":required,"files":{},"cases":{},"completedCases":[],"completedPairs":[],"complete":False,"passed":False,"failures":[]}
    checkpoint=lambda:atomic_checkpoint(out/"segmented-tabs-report.json",report)
    checkpoint()

    def test_side(browser,side):
        rec={"captures":{},"blockedExternal":[],"expectedBlocked":[],"pageErrors":[],"functional":False}
        report["cases"][side]=rec;checkpoint()
        ctx=browser.new_context(viewport={"width":viewport[0],"height":viewport[1]},device_scale_factor=1,color_scheme=scheme,
                                forced_colors="active" if forced else "none",reduced_motion="no-preference",service_workers="block",locale="en-GB")
        def route(r):
            u=urlparse(r.request.url)
            if f"{u.scheme}://{u.netloc}"==ORIGINS[side] or u.scheme in ("data","blob","about"):r.continue_()
            else:
                if side=="official" and r.request.url in KNOWN_BLOCKED:rec["expectedBlocked"].append(KNOWN_BLOCKED[r.request.url])
                else:rec["blockedExternal"].append({"origin":f"{u.scheme}://{u.netloc}","kind":"http"})
                r.abort("blockedbyclient")
        ctx.route("**/*",route)
        def socket(ws):
            u=urlparse(ws.url)
            if u.scheme=="ws" and u.netloc==urlparse(ORIGINS[side]).netloc:ws.connect_to_server()
            else:rec["blockedExternal"].append({"origin":f"{u.scheme}://{u.netloc}","kind":"websocket"});ws.close(code=1008,reason="External websocket forbidden")
        ctx.route_web_socket("**/*",socket)
        if side=="official":ctx.add_init_script(f"try{{localStorage.setItem('liquid-glass-theme','{scheme}')}}catch{{}}")
        page=ctx.new_page();page.on("pageerror",lambda e:rec["pageErrors"].append(str(e)))
        try:
            page.goto(ORIGINS[side]+("/light-lab" if side=="official" else "/prism-controls-lab.html"),wait_until="domcontentloaded",timeout=60000)
            if side=="official":
                # The pinned Light Lab Tuner writes this only in its mount effect.
                # A fresh context has no saved tuning. SSR controls are visible before
                # that point and route hydration can reset scroll after pointer-down.
                page.wait_for_function("()=>localStorage.getItem('glass-light-tuning-2')!==null",timeout=45000)
                stage=page.locator("section").filter(has=page.get_by_role("heading",name="Tabs",exact=True))
                group=stage.get_by_role("radiogroup",name="Range",exact=True);role="radio"
            else:
                theme="light" if scheme=="light" else "dim-charcoal"
                page.get_by_label("Lab theme").select_option(theme)
                page.get_by_label("Material tier").select_option("balanced")
                page.wait_for_function("(s)=>document.documentElement.dataset.prismAppearanceChoice===s",arg=theme)
                stage=page.locator('[data-sample="segmented-tabs"]')
                group=stage.get_by_role("tablist",name="Programme range",exact=True);role="tab"
            group.wait_for(state="visible",timeout=45000);assert group.count()==1
            if side=="official":
                group.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
                if not forced:
                    page.wait_for_function("e=>e.isConnected&&e.hasAttribute('data-glass-ready')",arg=group.element_handle(),timeout=45000)
            group.scroll_into_view_if_needed();page.evaluate("()=>document.fonts.ready")
            rec["theme"]=page.evaluate("""()=>({theme:document.documentElement.dataset.theme,choice:document.documentElement.dataset.prismAppearanceChoice,forced:matchMedia('(forced-colors:active)').matches,scheme:getComputedStyle(document.documentElement).colorScheme,mediaScheme:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light',fonts:[...document.fonts].map(f=>({family:f.family,status:f.status}))})""")
            assert rec["theme"]["forced"] is forced and rec["theme"]["mediaScheme"]==scheme
            if side=="official":assert rec["theme"]["theme"]==scheme
            else:assert rec["theme"]["choice"]==theme
            targets={label:group.get_by_role(role,name=label,exact=True) for label in LABELS}
            assert [x["label"] for x in group.evaluate(SAMPLE)["items"]]==LABELS
            page.mouse.move(0,0)
            wait_selected(page,group,side,"Week")
            capture(page,group,side,"rest","Week",False,forced,report,out,viewport,checkpoint)
            month=targets["Month"];r=month.bounding_box();assert r
            # Passive evidence only. Do not re-scroll during a press, force
            # focus, dispatch synthetic events, or retry a failed pointer path.
            # The initial real press has previously displaced the whole
            # upstream Range offscreen while the native button retained focus.
            pointer_trace=group.evaluate_handle("""e=>{
             const month=[...e.children].find(n=>n.textContent.trim()==='Month'&&['radio','tab'].includes(n.getAttribute('role')));
             if(!month)throw Error('Missing exact Month owner');
             const rows=[],rect=n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};
             const label=n=>n instanceof Element?{tag:n.tagName,role:n.getAttribute('role'),text:(n.textContent||'').trim().slice(0,80)}:null;
             const sample=(phase,event)=>{if(rows.length>=96)return;const r=month.getBoundingClientRect(),x=event&&'clientX' in event?event.clientX:r.x+r.width/2,y=event&&'clientY' in event?event.clientY:r.y+r.height/2;
              const hit=document.elementFromPoint(x,y),target=event&&event.target;
              rows.push({phase,type:event?.type||null,trusted:event?.isTrusted??null,button:event?.button??null,pointerId:event?.pointerId??null,buttons:event?.buttons??null,
               x,y,scrollX,scrollY,viewport:{width:innerWidth,height:innerHeight},group:rect(e),month:rect(month),connected:e.isConnected&&month.isConnected,
               focused:label(document.activeElement),focusIsMonth:document.activeElement===month,hit:label(hit),hitIsMonth:!!hit&&(hit===month||month.contains(hit)),
               target:label(target),targetIsMonth:target instanceof Node&&(target===month||month.contains(target)),moving:e.hasAttribute('data-glass-moving')})};
             const types=['pointerdown','mousedown','focusin','focusout','scroll','pointerup','mouseup','click','pointercancel'];
             const listener=event=>{sample('capture',event);queueMicrotask(()=>sample('after-dispatch',event))};
             for(const type of types)window.addEventListener(type,listener,{capture:true,passive:true});
             return {rows,sample,stop:()=>{for(const type of types)window.removeEventListener(type,listener,true)}};
            }""")
            def pointer_checkpoint(phase):
                rec["pointerTrace"]=pointer_trace.evaluate("(t,phase)=>{t.sample(phase,null);return t.rows}",phase)
                checkpoint()
            x=r["x"]+r["width"]/2;y=r["y"]+r["height"]/2
            assert month.evaluate("(e,p)=>{const h=document.elementFromPoint(p[0],p[1]);return !!h&&(h===e||e.contains(h))}",[x,y])
            try:
                pointer_checkpoint("before-move")
                page.mouse.move(x,y)
                pointer_checkpoint("before-down")
                # Mouse hover may itself alter the live position. Keep the
                # original coordinate and refuse displacement, not a new hit.
                assert month.evaluate("(e,p)=>{const h=document.elementFromPoint(p[0],p[1]);return !!h&&(h===e||e.contains(h))}",[x,y]),"Actual pointer target moved before down"
                page.mouse.down()
                try:
                    pointer_checkpoint("after-down")
                    wait_selected(page,group,side,"Week")
                    capture(page,group,side,"held","Week",True,forced,report,out,viewport,checkpoint)
                finally:
                    page.mouse.up()
                    pointer_checkpoint("after-up")
                page.mouse.move(0,0)
                wait_selected(page,group,side,"Month")
            finally:
                pointer_checkpoint("terminal")
                pointer_trace.evaluate("t=>t.stop()")
                pointer_trace.dispose()
            capture(page,group,side,"selected","Month",False,forced,report,out,viewport,checkpoint)
            if forced:
                rest=rec["captures"]["rest"];chosen=rec["captures"]["selected"]
                with Image.open(out/rest["viewport"]).convert("RGB") as rest_image, Image.open(out/chosen["viewport"]).convert("RGB") as selected_image:
                    rec["forcedSelectionEdgeWitness"]=reciprocal_forced_selection(rest_image,selected_image,rest["actual"],chosen["actual"])
                checkpoint()
                assert rec["forcedSelectionEdgeWitness"]["qualified"],"No actual reciprocal selected-only forced-colors edge distinction"
            # Native Tab traversal; never focus by injecting DOM state.
            if month.evaluate("e=>e===document.activeElement"):page.keyboard.press("Shift+Tab")
            for _ in range(160):
                if month.evaluate("e=>e===document.activeElement"):break
                page.keyboard.press("Tab")
            assert month.evaluate("e=>e===document.activeElement&&e.matches(':focus-visible')")
            # Native Tab may reveal only the item, clipping the focus ring.
            # Restore the same viewport framing after the real focus event.
            if side=="official":
                rec["focusBeforeCenter"]=group.evaluate("e=>({y:scrollY,rect:e.getBoundingClientRect().toJSON()})")
                group.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
                assert month.evaluate("e=>e===document.activeElement&&e.matches(':focus-visible')")
            group.scroll_into_view_if_needed()
            focus=capture(page,group,side,"focus","Month",False,forced,report,out,viewport,checkpoint)["actual"]["focus"]
            assert focus and focus["visible"] and ((focus["outline"] not in ("none","hidden") and focus["width"]>=2) or focus["shadow"]!="none")
            if forced:
                chosen=rec["captures"]["selected"];focused=rec["captures"]["focus"]
                with Image.open(out/chosen["viewport"]).convert("RGB") as selected_image, Image.open(out/focused["viewport"]).convert("RGB") as focused_image:
                    rec["forcedFocusRasterWitness"]=forced_focus_witness(selected_image,focused_image,chosen["actual"],focused["actual"],"Month")
                checkpoint()
                assert rec["forcedFocusRasterWitness"]["qualified"],"Same selected native item has no actual forced focus edge pixel change"
            page.keyboard.press("ArrowRight");wait_selected(page,group,side,"Year")
            assert targets["Year"].evaluate("e=>e===document.activeElement&&e.matches(':focus-visible')")
            capture(page,group,side,"keyboard","Year",False,forced,report,out,viewport,checkpoint)
            if side=="kinora":
                page.get_by_label("Programme range direction").select_option("rtl")
                assert group.evaluate("e=>getComputedStyle(e).direction==='rtl'")
                targets["Week"].click();wait_selected(page,group,side,"Week")
                page.keyboard.press("ArrowLeft");wait_selected(page,group,side,"Month")
                assert targets["Month"].evaluate("e=>e===document.activeElement")
                group.scroll_into_view_if_needed()
                capture(page,group,side,"rtl","Month",False,forced,report,out,viewport,checkpoint)
                page.keyboard.press("ArrowRight");wait_selected(page,group,side,"Week")
                other=page.get_by_role("tablist",name="Playback preferences",exact=True)
                other.scroll_into_view_if_needed()
                picture=other.get_by_role("tab",name="Picture",exact=True)
                blocked=other.get_by_role("tab",name="Remote only",exact=True)
                language=other.get_by_role("tab",name="Language",exact=True)
                assert blocked.is_disabled()
                picture.click();page.keyboard.press("ArrowRight")
                assert language.evaluate("e=>e===document.activeElement&&e.getAttribute('aria-selected')==='true'")
                assert blocked.get_attribute("aria-selected")=="false"
                capture(page,other,side,"disabled","Language",False,forced,report,out,viewport,checkpoint)
                page.keyboard.press("ArrowRight")
                assert picture.evaluate("e=>e===document.activeElement&&e.getAttribute('aria-selected')==='true'")
                rec["disabledSkipAndWrap"]=True;rec["rtlPhysicalArrow"]=True
            rec["functional"]=True
        except Exception as exc:
            report["failures"].append({"side":side,"error":repr(exc),"traceback":traceback.format_exc(limit=5)})
            # Failure screenshot is not a required/admitted PNG.
            try:page.screenshot(path=str(out/f"{side}-diagnostic.jpg"),type="jpeg",timeout=10000)
            except Exception:pass
        finally:
            ctx.close()
            if rec["blockedExternal"] or rec["pageErrors"]:
                report["failures"].append({"side":side,"blocked":rec["blockedExternal"],"errors":rec["pageErrors"]})
                rec["functional"]=False
            checkpoint()

    def pair(state):
        left=f"official-{state}.png";right=f"kinora-{state}.png"
        assert left in report["files"] and right in report["files"],f"Missing admitted pair {state}"
        name=f"{state}-side-by-side.png"
        with Image.open(out/left).convert("RGB") as l,Image.open(out/right).convert("RGB") as r:
            width=max(l.width,r.width,260);height=max(l.height,r.height)
            pair=Image.new("RGB",(2*width+48,height+60),"#20242a")
            draw=ImageDraw.Draw(pair)
            draw.text((16,12),"Liquid Glass / GlassTabs",fill="white")
            draw.text((width+32,12),"Kinora / native PrismTabs",fill="white")
            # Copy original screenshot pixels 1:1, not rescaled.
            pair.paste(l,(16+(width-l.width)//2,38))
            pair.paste(r,(width+32+(width-r.width)//2,38))
            pair.save(out/name)
        png(report,out,name)

    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(headless=True,chromium_sandbox=True,timeout=25000)
            report["browserVersion"]=browser.version;checkpoint()
            for side in SIDES:
                test_side(browser,side)
                report["completedCases"].append(side);checkpoint()
            for state in STATES:
                pair(state);report["completedPairs"].append(state);checkpoint()
            browser.close()
    except Exception as exc:
        report["failures"].append({"runner":repr(exc),"traceback":traceback.format_exc(limit=5)})
    report["complete"]=(report["completedCases"]==SIDES and report["completedPairs"]==STATES and set(report["cases"])==set(SIDES)
        and all(v["functional"] and set(v["captures"])==set(STATES+(EXTRAS if side=="kinora" else [])) for side,v in report["cases"].items())
        and inventory_complete(out,required,report["files"]))
    report["passed"]=report["complete"] and not report["failures"]
    checkpoint()
    print(json.dumps({"complete":report["complete"],"passed":report["passed"],"failures":report["failures"]}))
    return 0 if report["passed"] else 1


if __name__=="__main__":
    raise SystemExit(main())
