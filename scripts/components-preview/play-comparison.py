#!/usr/bin/env python3
"""Genuine pinned optical Play Button evidence; no superiority/production claim."""
import argparse
import base64
import hashlib
import json
import subprocess
import traceback
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image, ImageDraw
from play_contrast_witness import exact_core_witness, browser_color_receipt, browser_color_selftest
from play_hit_geometry import assert_native_press_geometry
from playwright.sync_api import sync_playwright

UPSTREAM = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
parser = argparse.ArgumentParser()
parser.add_argument("--output", required=True)
parser.add_argument("--official-sha", required=True)
parser.add_argument("--kinora-sha", required=True)
parser.add_argument("--case", required=True, choices=("light", "dark", "dark-default", "forced"))
args = parser.parse_args()
assert args.official_sha == UPSTREAM
assert len(args.kinora_sha) == 40 and all(c in "0123456789abcdef" for c in args.kinora_sha)
assert subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == args.kinora_sha
assert subprocess.check_output(["git", "-C", ".comparison-reference", "rev-parse", "HEAD"],
                               text=True).strip() == args.official_sha
out = Path(args.output)
out.mkdir(parents=True, exist_ok=False)
origins = {"official": "http://127.0.0.1:4202", "kinora": "http://127.0.0.1:4201"}
scheme = "dark" if args.case in ("dark","dark-default") else "light"
forced = args.case == "forced"
required_cases=["official","kinora"]
required_states=["rest","held","focus","keyboard"] if forced else ["rest","held","focus","keyboard","pull","released"]
original_states=["original-rest"] if forced else ["original-rest","original-held","original-focus"]
comparison_states=required_states if forced else [*required_states,*original_states]
# Every state retains the actual viewport and the exact unscaled crop. The
# original-scene pairs and normalized pairs are explicitly distinct; Pause is Kinora-only.
required_artifacts=[f"{side}-{state}{suffix}.png" for side in required_cases
                    for state in (*required_states,*original_states) for suffix in ("","-viewport")]
required_artifacts += [f"{state}-side-by-side.png" for state in comparison_states]
required_artifacts += ["kinora-pause.png","kinora-pause-viewport.png"]
if not forced:
    required_artifacts += ["kinora-reduced-motion.png","kinora-reduced-motion-viewport.png"]
    diagnostic_names=[f"{side}-{state}" for side in required_cases for state in (*required_states,*original_states)]+["kinora-pause","kinora-reduced-motion"]
    required_artifacts += [f"{name}-contrast-{mode}.png" for name in diagnostic_names for mode in ("backing","black","white","restored")]
report = {
    "classification": "Actual hosted Play optical/interaction evidence, no superiority or release claim",
    "officialSha": args.official_sha, "kinoraSha": args.kinora_sha,
    "case": args.case, "viewport": [1440, 900], "deviceScale": 1,
    "scope": "Original Button demo Play vs first-party Lab source optical Play. Pause is Kinora-only; official Play demo has no application callback.",
    "requiredCases":required_cases,"requiredCaptures":required_states,"requiredOriginalCaptures":original_states,"requiredComparisons":comparison_states,
    "requiredArtifactFiles":required_artifacts,"completedCases":[],"completedComparisons":[],
    "executionComplete":False,"complete":False,"passed":False,
    "sceneEvidence":"original rest, held and keyboard focus are captured before any backdrop CSS (forced group already uses its original scene for every state). Ordinary comparison states additionally normalize backdrop colour only.",
    "cases": {}, "failures": [],
}
def checkpoint():
    temporary=out/"play-comparison-report.json.tmp"
    temporary.write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
    temporary.replace(out/"play-comparison-report.json")

checkpoint()

KNOWN_BLOCKED = {
    "https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap": "upstream remote fonts blocked",
    "https://v.akalan.dev/_v/s.js": "upstream telemetry blocked",
    "https://api.github.com/repos/bilalgursen/liquid-glass": "upstream repository widget blocked",
}

# The renderer deliberately counter-scales its canvas during upstream pull.
# DPR must match the canvas's actual CSS layout dimensions, not its transformed rect.
SAMPLE = r"""(e,p)=>{
 const s=getComputedStyle(e),r=e.getBoundingClientRect();
 const rect=b=>({left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height});
 const visible=n=>{for(let p=n;p&&p instanceof Element;p=p.parentElement){
   const z=getComputedStyle(p);if(z.display==='none'||z.visibility==='hidden'||+z.opacity===0)return false;
 }return true};
 const c=e.querySelector(':scope > canvas');
 const checked=()=>{if(!e.isConnected||e.ownerDocument!==document||!(e instanceof HTMLButtonElement)||e.disabled||!visible(e))throw Error('Pinned native owner retired');if(p){
   if(!p.stage.isConnected||!p.stage.contains(e)||p.stage.ownerDocument!==document)throw Error('Pinned stage owner retired');
   if(c!==p.canvas||e.querySelector(':scope > canvas')!==c||(c&&!c.isConnected))throw Error('Pinned optical canvas occurrence changed');
   const s=getComputedStyle(p.stage),scene={inline:p.stage.getAttribute('style'),background:s.background,backgroundColor:s.backgroundColor,texture:s.backgroundImage,surface:s.getPropertyValue('--glass-surface')};
   if(JSON.stringify(scene)!==JSON.stringify(p.scene))throw Error('Actual original backdrop changed');
 }};checked();
 const result={ready:e.hasAttribute('data-glass-ready'),host:e.hasAttribute('data-glass-host'),
  pulling:e.getAttribute('data-lab-pulling'),pullX:e.style.getPropertyValue('--kp-lab-pull-x'),
  pullY:e.style.getPropertyValue('--kp-lab-pull-y'),translate:s.translate,scale:s.scale,
  transform:s.transform,rect:rect(r),layout:{left:e.offsetLeft,top:e.offsetTop,width:e.offsetWidth,height:e.offsetHeight},
  background:s.backgroundColor,border:s.borderColor,
  color:s.color,outline:s.outlineStyle,outlineWidth:s.outlineWidth,outlineOffset:s.outlineOffset,outlineColor:s.outlineColor,
  focus:e===document.activeElement&&e.matches(':focus-visible'),active:e.matches(':active'),
  canvasPresent:!!c,canvasVisible:!!c&&visible(c),paint:null};
 if(!c||!visible(c)||c.width*c.height>2000000||!c.width||!c.height)return result;
 const cs=getComputedStyle(c),q=c.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);
 const ew=Math.max(2,Math.round(parseFloat(cs.width)*dpr)),eh=Math.max(2,Math.round(parseFloat(cs.height)*dpr));
 result.canvas={width:c.width,height:c.height,expectedWidth:ew,expectedHeight:eh,rect:rect(q)};
 if(c.width!==ew||c.height!==eh||(c.width===300&&c.height===150)||q.width<=0||q.height<=0)return result;
 const ctx=c.getContext('2d');if(!ctx)return result;
 const data=ctx.getImageData(0,0,c.width,c.height).data;
 let count=0,l=c.width,t=c.height,rr=-1,b=-1;
 for(let i=0;i<data.length;i++){
   if(i%4===3&&data[i]){const px=(i-3)/4,x=px%c.width,y=Math.floor(px/c.width);
     count++;l=Math.min(l,x);t=Math.min(t,y);rr=Math.max(rr,x);b=Math.max(b,y)}
 }
 if(!count)return result;
 const sx=q.width/c.width,sy=q.height/c.height;
 // Encode this exact synchronous RGBA snapshot; no event-loop yield before return.
 let binary="";for(let i=0;i<data.length;i+=32768)binary+=String.fromCharCode(...data.subarray(i,i+32768));
 const rgba=btoa(binary);checked();
 result.paint={rgba,count,width:c.width,height:c.height,alpha:{left:q.left+l*sx,
   top:q.top+t*sy,right:q.left+(rr+1)*sx,bottom:q.top+(b+1)*sy}};
 return result;
}"""

def signature(v):
    # Real optical bytes plus actual transformed host bounds; no invented pixels.
    rr=v["rect"]
    return (v["ready"], v["paint"] and (v["paint"]["hash"],v["paint"]["count"],
            v["paint"]["width"],v["paint"]["height"],tuple(v["paint"]["alpha"][k] for k in ("left","top","right","bottom"))),
            tuple(rr[k] for k in ("left","top","right","bottom")),
            v["translate"],v["scale"],v["transform"],v["background"],v["border"],v["outline"],v["outlineWidth"],v["outlineOffset"],v["outlineColor"],v["focus"],v["active"],v["color"],v["host"],v["canvasPresent"],v["canvasVisible"],v.get("canvas"),v["pulling"],v["pullX"],v["pullY"])

def hash_sample(frame):
    paint=frame["paint"]
    if paint is not None:
        encoded=paint.pop("rgba")
        expected=paint["width"]*paint["height"]*4
        assert 0<expected<=8_000_000 and len(encoded)==4*((expected+2)//3),"Actual RGBA snapshot length invalid"
        raw=base64.b64decode(encoded,validate=True)
        assert len(raw)==expected,"Actual RGBA byte count invalid"
        paint["hash"]=hashlib.sha256(raw).hexdigest()
    return frame


def sample(control,scope=None):
    return hash_sample(control.evaluate(SAMPLE,scope))


def stage_receipt(stage):
    return stage.evaluate("""e=>{if(!e.isConnected||e.ownerDocument!==document)throw Error('Pinned stage retired');const s=getComputedStyle(e);return {inline:e.getAttribute('style'),background:s.background,backgroundColor:s.backgroundColor,texture:s.backgroundImage,surface:s.getPropertyValue('--glass-surface')}}""")


def settle(page, control, *, optical, native_required=False, scope=None):
    previous=None; equal=0; seen=None
    for _ in range(90):
        seen=sample(control,scope)
        admitted=(seen["ready"] and seen["host"] and bool(seen["paint"])) if optical else (
            not native_required or not seen["canvasVisible"] and not seen["ready"])
        now=signature(seen)
        if not admitted: equal=0;previous=None
        elif now==previous: equal+=1
        else: equal=1;previous=now
        if equal>=3:return {"equalSamples":equal,**seen}
        page.wait_for_timeout(100)
    raise AssertionError(f"actual button presentation did not settle: {seen}")

# The exact text owner can be the actual button (upstream initial GlassSwap
# fragment) or a descendant (Kinora). Resolve both without assuming the first
# text node, validate a single matching current node and its exact Range.
TEXT_OWNER_PHASE = r"""(e,p)=>{
  const selector='[data-play-contrast-owner="'+p.marker+'"]';
  const owners=[...(e.matches(selector)?[e]:[]),...e.querySelectorAll(selector)];
  if(owners.length!==1)throw Error('Actual text owner marker missing or ambiguous');
  const owner=owners[0];
  if(owner.getAttribute('style')!==p.previous)throw Error('Actual text style changed outside diagnostic');
  const exactRange=()=>{
    if(getComputedStyle(owner).color!==p.color)throw Error('Actual computed label color changed');
    const w=document.createTreeWalker(e,NodeFilter.SHOW_TEXT),hits=[];
    for(let n=w.nextNode();n;n=w.nextNode())if(n.textContent.trim()===p.expected)hits.push(n);
    if(hits.length!==1||hits[0].parentElement!==owner)throw Error('Exact current actual label owner changed');
    const r=document.createRange();r.selectNodeContents(hits[0]);
    return [...r.getClientRects()].filter(v=>v.width&&v.height).map(v=>({left:v.left,top:v.top,right:v.right,bottom:v.bottom}));
  };
  // A failed layout witness must not leave our own diagnostic style active.
  // Restore only this admitted marker and exact last-written inline style.
  if(p.phase==='restore'){
    let failure=null;
    try{if(JSON.stringify(exactRange())!==JSON.stringify(p.rects))throw Error('Actual glyph layout changed on restore')}catch(error){failure=error}
    if(p.original===null)owner.removeAttribute('style');else owner.setAttribute('style',p.original);
    owner.removeAttribute('data-play-contrast-owner');
    if(failure)throw failure;
    return true;
  }
  if(JSON.stringify(exactRange())!==JSON.stringify(p.rects))throw Error('Actual glyph layout changed');
  if(p.phase==='paint'){
    owner.style.setProperty('-webkit-text-fill-color',p.paint,'important');
    return owner.getAttribute('style');
  }
  if(p.phase!=='geometry')throw Error('Unknown diagnostic phase');
  return true;
}"""

def raster_diagnostic(page,control,name,bounds,full,frame,scope=None):
    # Sole text owner for the actual native button. No changes to label, layout,
    # background, icon, canvas, hover/active/focus, actions, or pair image.
    marker="kinora-play-contrast-"+name
    expected="Pause" if name=="kinora-pause" else "Play"
    admission=control.evaluate("""(e,p)=>{
      const w=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
      let n, hits=[];while(n=w.nextNode())if(n.textContent.trim()===p.expected)hits.push(n);
      if(hits.length!==1)throw Error('Exact actual text owner missing or ambiguous');
      const node=hits[0],owner=node.parentElement,range=document.createRange();range.selectNodeContents(node);
      if(!owner||owner.hasAttribute('data-play-contrast-owner'))throw Error('Unexpected owner marker');
      if([...owner.childNodes].some(c=>c!==node&&c.textContent?.trim()))throw Error('Text owner also owns unrelated content');
      const rects=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0).map(r=>({left:r.left,top:r.top,right:r.right,bottom:r.bottom}));
      if(!rects.length)throw Error('No actual rendered text rect');
      const color=getComputedStyle(owner).color;
      owner.setAttribute('data-play-contrast-owner',p.marker);
      return {style:owner.getAttribute('style'),rects,color,expected:p.expected};
    }""",{"expected":expected,"marker":marker})
    last=admission["style"]
    admitted=True
    primary=None
    files={}
    try:
        source_color=browser_color_receipt(page,admission["color"])
        for mode,paint in (("backing","transparent"),("black","#000000"),("white","#ffffff")):
            phase_args={"marker":marker,"expected":expected,"rects":admission["rects"],"previous":last,"color":admission["color"]}
            last=control.evaluate(TEXT_OWNER_PHASE,{**phase_args,"phase":"paint","paint":paint})
            assert signature(sample(control,scope))==signature(frame),"Actual frame changed before sentinel capture"
            assert control.evaluate(TEXT_OWNER_PHASE,{**phase_args,"phase":"geometry","previous":last}),"Actual glyph layout changed"
            file=out/(name+"-contrast-"+mode+".png")
            page.screenshot(path=str(file),animations="allow")
            assert signature(sample(control,scope))==signature(frame),"Actual frame changed during sentinel capture"
            assert control.evaluate(TEXT_OWNER_PHASE,{**phase_args,"phase":"geometry","previous":last}),"Actual glyph layout changed during sentinel capture"
            files[mode]=file
    except BaseException as exc:
        primary=exc
        raise
    finally:
        if admitted:
            try:
                control.evaluate(TEXT_OWNER_PHASE,{"phase":"restore","marker":marker,"expected":expected,
                    "rects":admission["rects"],"previous":last,"original":admission["style"],"color":admission["color"]})
            except BaseException:
                if primary is None:raise
    restored=out/(name+"-contrast-restored.png")
    page.screenshot(path=str(restored),animations="allow")
    assert signature(sample(control,scope))==signature(frame),"Actual frame changed restoring text"
    files["restored"]=restored
    with Image.open(full) as original,Image.open(files["backing"]) as backing,Image.open(files["black"]) as dark,Image.open(files["white"]) as light,Image.open(restored) as final:
        result=exact_core_witness(original,backing,dark,light,final,bounds,admission["rects"])
    result["sourceColor"]=admission["color"]
    result["sourceColorConversion"]=source_color
    result["viewportFile"]={"path":full.name,"sha256":hashlib.sha256(full.read_bytes()).hexdigest()}
    result["diagnosticFiles"]={k:{"path":v.name,"sha256":hashlib.sha256(v.read_bytes()).hexdigest()} for k,v in files.items()}
    if name.startswith("kinora-"):
        assert result["below4_5"]==0, f"Actual Kinora text contrast failed: {result}"
    return result


def crop(page, control, name, *, optical, native_required=False, stage=None, scope=None):
    frame=settle(page,control,optical=optical,native_required=native_required,scope=scope)
    scene_before=stage_receipt(stage) if scope else None
    rr=frame["rect"];l,t,r,b=[rr[k] for k in ("left","top","right","bottom")]
    if frame["paint"]:
        aa=frame["paint"]["alpha"];l=min(l,aa["left"]);t=min(t,aa["top"])
        r=max(r,aa["right"]);b=max(b,aa["bottom"])
    if frame["focus"]:
        pad=max(0,float(frame["outlineWidth"].removesuffix("px"))+
                  float(frame["outlineOffset"].removesuffix("px")))+1
        l-=pad;t-=pad;r+=pad;b+=pad
    import math
    bounds=(math.floor(l),math.floor(t),math.ceil(r),math.ceil(b))
    assert 0<=bounds[0]<bounds[2]<=1440 and 0<=bounds[1]<bounds[3]<=900, f"actual crop clipped: {bounds}"
    # Upstream section clips its children. Keep only truly wholly contained optical captures.
    if stage is not None:
        clip=stage.evaluate("""e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();
          return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,x:s.overflowX,y:s.overflowY}}""")
        if clip["x"] in ("hidden","clip"):
            assert l>=clip["left"] and r<=clip["right"], f"stage clips actual optical width {clip}"
        if clip["y"] in ("hidden","clip"):
            assert t>=clip["top"] and b<=clip["bottom"], f"stage clips actual optical height {clip}"
    full=out/(name+"-viewport.png")
    page.screenshot(path=str(full),animations="allow")
    after=sample(control,scope)
    assert signature(after)==signature(frame),"actual presentation changed during screenshot"
    with Image.open(full) as image:
        assert image.size==(1440,900)
        image.crop(bounds).save(out/(name+".png"))
    contrast=None if forced else raster_diagnostic(page,control,name,bounds,full,frame,scope)
    scene_after=stage_receipt(stage) if scope else None
    if scope:assert scene_before==scene_after==scope["scene"],"Original stage changed during capture"
    return {"bounds":bounds,"frame":frame,"contrast":contrast,"stageBefore":scene_before,"stageAfter":scene_after}

def observed(control):
    return control.evaluate("e=>e.__playEvidence.events.slice()")

def events_since(control,n,kind):
    return [x for x in observed(control)[n:] if x["type"]==kind and x["trusted"]]

def center(control):
    b=control.bounding_box()
    assert b and b["width"]>=44 and b["height"]>=44, f"actual hit target too small: {b}"
    return b,b["x"]+b["width"]/2,b["y"]+b["height"]/2

def focus_tab(page,control):
    # Real pointer activation has already focused the button in ordinary browsers.
    # Leave it using Shift+Tab, then re-enter using the actual Tab order.
    if control.evaluate("e=>e===document.activeElement"):page.keyboard.press("Shift+Tab")
    for _ in range(140):
        if control.evaluate("e=>e===document.activeElement"):break
        page.keyboard.press("Tab")
    f=sample(control)
    assert f["focus"] and f["outline"] not in ("none","hidden") and float(f["outlineWidth"].removesuffix("px"))>=2, f
    return f

def run_case(browser,side):
    record={"captures":{},"blockedExternal":[],"expectedBlockedExternal":[],"pageErrors":[],"functional":False}
    report["cases"][side]=record
    checkpoint()
    context=browser.new_context(viewport={"width":1440,"height":900},device_scale_factor=1,
        color_scheme=scheme,forced_colors="active" if forced else "none",
        reduced_motion="no-preference",service_workers="block",locale="en-GB")
    def route(req):
        u=urlparse(req.request.url)
        origin=f"{u.scheme}://{u.netloc}"
        if origin==origins[side] or u.scheme in ("data","blob","about"):req.continue_()
        else:
            if side=="official" and req.request.url in KNOWN_BLOCKED:
                record["expectedBlockedExternal"].append({"url":req.request.url,"classification":KNOWN_BLOCKED[req.request.url]})
            else:record["blockedExternal"].append(req.request.url)
            req.abort("blockedbyclient")
    context.route("**/*",route)
    def websocket(ws):
        u=urlparse(ws.url);expected=urlparse(origins[side])
        if u.scheme=="ws" and u.netloc==expected.netloc:ws.connect_to_server()
        else:
            record["blockedExternal"].append(ws.url)
            ws.close(code=1008,reason="external WebSocket forbidden")
    context.route_web_socket("**/*",websocket)
    if side=="official":
        context.add_init_script(f"try{{localStorage.setItem('liquid-glass-theme','{scheme}')}}catch{{}}")
    page=context.new_page()
    page.on("pageerror",lambda e:record["pageErrors"].append(str(e)))
    try:
        if not forced:record["browserColorSelftest"]=browser_color_selftest(page)
        page.goto(origins[side]+("/light-lab" if side=="official" else "/prism-controls-lab.html"),
                  wait_until="domcontentloaded",timeout=60000)
        if side=="official":
            stage=page.locator("section").filter(has=page.get_by_role("heading",name="Button",exact=True))
            stage.wait_for(state="attached",timeout=45000)
            assert stage.count()==1
            control=stage.get_by_role("button",name="Play",exact=True)
        else:
            theme="light" if scheme=="light" else "spatial-glass" if args.case=="dark-default" else "dim-charcoal"
            if args.case=="dark-default":
                assert page.get_by_label("Lab theme").input_value()==theme,"default Lab must not silently choose the warm amber preset"
            else: page.get_by_label("Lab theme").select_option(theme)
            page.get_by_label("Material tier").select_option("full")
            page.get_by_label("Play optics").select_option("source-template")
            page.get_by_label("Optical stage").select_option("preset")
            page.get_by_label("Play visual").select_option("aligned")
            page.get_by_label("Try Play mouse pull").check()
            page.wait_for_function("(choice)=>document.documentElement.dataset.prismAppearanceChoice===choice",arg=theme)
            if not forced:
                page.wait_for_function("""()=>{const r=document.documentElement,s=getComputedStyle(r);
                   return r.dataset.prismAppearanceChoice&&r.dataset.materialStyle==='optical'&&
                   s.getPropertyValue('--material-playbackControls-tier-effective').trim()==='full'&&
                   s.getPropertyValue('--material-playbackControls-filter-effective').trim()!=='none'}""",timeout=10000)
            stage=page.locator('[data-sample="play"]')
            control=stage.get_by_role("button",name="Play",exact=True)
        control.wait_for(state="visible",timeout=45000)
        assert control.count()==1
        control.scroll_into_view_if_needed()
        assert control.evaluate("e=>e instanceof HTMLButtonElement&&!e.disabled"), "not an active native Play button"
        if side=="kinora":assert control.get_attribute("data-lab-source-play") is not None
        record["theme"]=page.evaluate("""()=>({scheme:getComputedStyle(document.documentElement).colorScheme,
          forced:matchMedia('(forced-colors: active)').matches,theme:document.documentElement.dataset.theme,
          material:document.documentElement.dataset.materialStyle,choice:document.documentElement.dataset.prismAppearanceChoice,
          inlineScheme:document.documentElement.style.colorScheme,selected:localStorage.getItem('liquid-glass-theme'),
          preferLight:matchMedia('(prefers-color-scheme: light)').matches,preferDark:matchMedia('(prefers-color-scheme: dark)').matches,
          forcedAdjust:getComputedStyle(document.documentElement).forcedColorAdjust})""")
        assert record["theme"]["forced"] is forced
        if side=="kinora":assert record["theme"]["choice"]==theme, record["theme"]
        else:
            witness=record["theme"]
            assert witness["theme"]==scheme and witness["selected"]==scheme and witness["inlineScheme"]==scheme, witness
            if forced:
                assert witness["scheme"]=="light dark" and witness["preferLight"] and not witness["preferDark"] and witness["forcedAdjust"]=="auto",witness
            else: assert witness["scheme"]==scheme,witness
        record["actualControl"]=control.aria_snapshot()
        # Lock the exact current native occurrence, not a re-resolving locator.
        assert stage.count()==1 and control.count()==1
        stage=stage.element_handle();control=control.element_handle()
        assert stage and control and control.evaluate("(e,s)=>e.isConnected&&e.ownerDocument===document&&s.isConnected&&s.contains(e)",stage)
        record["actualStageBefore"]=stage_receipt(stage)
        optical=not forced
        native_required=forced and side=="kinora"
        # Passive observation only. No callback, activation, style or state is fabricated.
        control.evaluate("""e=>{const events=[];Object.defineProperty(e,'__playEvidence',{value:{events}});
           for(const type of ['pointerdown','pointermove','pointerup','click','keydown']){
             e.addEventListener(type,ev=>events.push({type:ev.type,trusted:ev.isTrusted,detail:ev.detail??null,
               x:ev.clientX??null,y:ev.clientY??null,key:ev.key??null,pointerType:ev.pointerType??null,
               pointerId:ev.pointerId??null,isPrimary:ev.isPrimary??null,button:ev.button??null,buttons:ev.buttons??null,
               owner:ev.composedPath().includes(e),hit:e.contains(document.elementFromPoint(ev.clientX??-1,ev.clientY??-1))}),{capture:true,passive:true});
           }}""")
        count=(lambda:int(page.locator('p[aria-label="Play activations"]').inner_text().strip())) if side=="kinora" else (lambda:sum(1 for e in observed(control) if e["type"]=="click" and e["trusted"]))
        status=(lambda:page.get_by_role("status",name="Playback status").inner_text().strip()) if side=="kinora" else (lambda:None)
        record["initialStatus"]=status()
        assert count()==0
        if side=="kinora":assert record["initialStatus"]=="No action yet"
        # Capture real original-scene rest/held/keyboard focus before any
        # backdrop CSS. Keep the existing normalized journey separately;
        # only the real original press changes its activation baseline.
        base,xx,yy=center(control)
        page.mouse.move(max(1,base["x"]-16),max(1,base["y"]-16))
        settle(page,control,optical=optical,native_required=native_required)
        canvas=control.query_selector(":scope > canvas")
        assert not optical or canvas, "Exact current optical canvas missing"
        original_scope={"stage":stage,"canvas":canvas,"scene":record["actualStageBefore"]}
        original=record["originalScene"]={"classification":"unmodified genuine source stage, before CSS normalization","captures":{}}
        original["captures"]["original-rest"]=crop(page,control,side+"-original-rest",optical=optical,native_required=native_required,stage=stage,scope=original_scope)
        if not forced:
            page.mouse.move(xx,yy)
            hover=settle(page,control,optical=True,scope=original_scope)
            start=len(observed(control))
            page.mouse.down()
            down=events_since(control,start,"pointerdown")
            assert count()==0 and len(down)==1 and down[0]["owner"] and down[0]["hit"] and down[0]["isPrimary"] and down[0]["pointerType"]=="mouse" and down[0]["button"]==0 and down[0]["buttons"]&1 and isinstance(down[0]["pointerId"],int),"original true press owner missing or activated early"
            pointer=down[0]["pointerId"]
            original["captures"]["original-held"]=crop(page,control,side+"-original-held",optical=True,stage=stage,scope=original_scope)
            held=original["captures"]["original-held"]["frame"]
            assert count()==0 and held["active"] and not events_since(control,start,"pointerup") and not events_since(control,start,"click") and hover["paint"]["hash"]!=held["paint"]["hash"],"original held native active/optical frame unchanged or activated"
            if side=="kinora":
                rest=original["captures"]["original-rest"]["frame"]
                def span(frame,first,last):return frame["paint"]["alpha"][last]-frame["paint"]["alpha"][first]
                stock=report["cases"]["official"]["originalScene"]["captures"]
                assert_native_press_geometry(rest,held,stock["original-rest"]["frame"],stock["original-held"]["frame"])
                assert span(held,"left","right")>span(hover,"left","right")+2 and span(held,"top","bottom")>span(hover,"top","bottom")+1,"original fixed optical lift missing"
            page.mouse.up()
            up=events_since(control,start,"pointerup");click=events_since(control,start,"click")
            assert count()==1 and len(up)==len(click)==1 and up[0]["isPrimary"] and all(v["owner"] and v["hit"] and v["pointerId"]==pointer and v["pointerType"]=="mouse" and v["button"]==0 and not v["buttons"] for v in (up[0],click[0])),"original matching native release/click missing or duplicated"
            original["pointerReceipt"]={"down":down[0],"up":up[0],"click":click[0]}
            if side=="kinora":assert status()=="Playing"
            page.mouse.move(max(1,base["x"]-16),max(1,base["y"]-16))
            settle(page,control,optical=True,scope=original_scope)
            focus_tab(page,control)
            original["captures"]["original-focus"]=crop(page,control,side+"-original-focus",optical=True,stage=stage,scope=original_scope)
            assert original["captures"]["original-focus"]["frame"]["focus"] and count()==1
            if side=="kinora":
                actual=original["captures"]["original-focus"]["frame"]["outlineColor"]
                role=control.evaluate("""e=>{const probe=document.createElement('span');probe.style.display='none';probe.style.color=getComputedStyle(e).getPropertyValue('--focus-color').trim();document.body.append(probe);const value=getComputedStyle(probe).color;probe.remove();return value}""")
                assert browser_color_receipt(page,actual)["rgb"]==browser_color_receipt(page,role)["rgb"],"original keyboard focus is not actual Appearance role"
                original["focusRoleWitness"]={"actualOutline":actual,"resolvedRole":role}
            page.keyboard.press("Shift+Tab")
            assert not control.evaluate("e=>e===document.activeElement"),"original keyboard focus did not leave exact control"
        assert stage_receipt(stage)==record["actualStageBefore"],"original scene changed before normalization"
        original["activationBaseline"]=count()
        checkpoint()
        # Normalize backdrop colour only; retain each genuine source's own grid/texture and button.
        # Forced colors uses the browser/OS palette unaltered.
        if not forced:
            color="#e7e9ee" if scheme=="light" else "#20242a"
            stage.evaluate("""(e,c)=>{e.style.setProperty('background-color',c,'important');
               e.style.setProperty('--glass-surface',c);window.dispatchEvent(new Event('resize'))}""",color)
            rgb="rgb(231, 233, 238)" if scheme=="light" else "rgb(32, 36, 42)"
            page.wait_for_function("([e,c])=>getComputedStyle(e).backgroundColor===c",arg=[stage,rgb])
        record["actualStageAfter"]=stage_receipt(stage)
        paired_scope={"stage":stage,"canvas":canvas,"scene":record["actualStageAfter"]}
        baseline=count()
        assert baseline==(0 if forced else 1)
        record["pairedSceneClassification"]="original forced-colors scene (no normalization)" if forced else "explicitly normalized backdrop colour; genuine source texture and button retained"
        if forced and side=="official":
            record["forcedClassification"]="Original upstream forced-colors rendering observed as-is; no assumption of native fallback"
        base,xx,yy=center(control)
        # Capture rest away from the button but inside the visible viewport.
        page.mouse.move(max(1,base["x"]-16),max(1,base["y"]-16))
        record["captures"]["rest"]=crop(page,control,side+"-rest",optical=optical,native_required=native_required,stage=stage,scope=paired_scope)
        page.mouse.move(xx,yy)
        hover=settle(page,control,optical=optical,native_required=native_required,scope=paired_scope)
        start=len(observed(control))
        page.mouse.down()
        assert count()==baseline and events_since(control,start,"pointerdown"),"real press must not activate early"
        record["captures"]["held"]=crop(page,control,side+"-held",optical=optical,native_required=native_required,stage=stage,scope=paired_scope)
        assert count()==baseline,"held frame activated before release"
        if optical:
            held=record["captures"]["held"]["frame"]
            assert hover["paint"]["hash"]!=held["paint"]["hash"],"true held optical raster unchanged"
            if side=="kinora":
                rest=record["captures"]["rest"]["frame"]
                def span(frame,first,last):return frame["paint"]["alpha"][last]-frame["paint"]["alpha"][first]
                assert all(abs(held["rect"][axis]-rest["rect"][axis])<=.5 for axis in ("width","height")),"native base hit geometry changed"
                assert span(held,"left","right")>span(hover,"left","right")+2 and span(held,"top","bottom")>span(hover,"top","bottom")+1,"rendered fixed lens did not actually lift under press"
                record["fixedLensLift"]={"classification":"real painted alpha extent; native host remains fixed","widthDelta":span(held,"left","right")-span(hover,"left","right"),"heightDelta":span(held,"top","bottom")-span(hover,"top","bottom")}
        page.mouse.up()
        assert len(events_since(control,start,"click"))==1,"actual native pointer click missing or duplicated"
        assert count()==baseline+1
        if side=="kinora":assert status()=="Playing"
        page.mouse.move(max(1,base["x"]-16),max(1,base["y"]-16))
        settle(page,control,optical=optical,native_required=native_required,scope=paired_scope)
        focus_tab(page,control)
        record["captures"]["focus"]=crop(page,control,side+"-focus",optical=optical,native_required=native_required,stage=stage,scope=paired_scope)
        if side=="kinora" and not forced:
            actual=record["captures"]["focus"]["frame"]["outlineColor"]
            role=control.evaluate("""e=>{const probe=document.createElement('span');probe.style.display='none';probe.style.color=getComputedStyle(e).getPropertyValue('--focus-color').trim();document.body.append(probe);const value=getComputedStyle(probe).color;probe.remove();return value}""")
            assert browser_color_receipt(page,actual)["rgb"]==browser_color_receipt(page,role)["rgb"],"visible keyboard focus is not actual Appearance role"
            record["focusRoleWitness"]={"actualOutline":actual,"resolvedRole":role,"explicitWarmPreset":args.case=="dark"}
        start=len(observed(control));page.keyboard.press("Enter")
        assert any(e["key"]=="Enter" for e in events_since(control,start,"keydown"))
        clicks=events_since(control,start,"click")
        assert len(clicks)==1 and clicks[0]["detail"]==0 and count()==baseline+2,"native keyboard activation failed"
        if side=="kinora":assert status()=="Playing"
        record["captures"]["keyboard"]=crop(page,control,side+"-keyboard",optical=optical,native_required=native_required,stage=stage,scope=paired_scope)
        if not forced:
            b,x,y=center(control);dx=18
            assert dx>=8 and x+dx<b["x"]+b["width"]-4,"pull must remain inside original native bounds"
            page.mouse.move(x,y);before=settle(page,control,optical=True,scope=paired_scope);start=len(observed(control));prior=count()
            page.mouse.down();page.mouse.move(x+dx,y,steps=5)
            page.wait_for_function("""e=>e.__playEvidence.events.some(v=>v.trusted&&v.type==='pointermove')""",
                                   arg=control)
            moves=events_since(control,start,"pointermove")
            assert any(e["pointerType"]=="mouse" and abs(e["x"]-x)>=8 for e in moves),"no genuine mouse pull from original target"
            if side=="kinora":
                page.wait_for_function("e=>e.getAttribute('data-lab-pulling')==='true'&&Math.abs(parseFloat(e.style.getPropertyValue('--kp-lab-pull-x'))) > 0",
                                       arg=control)
            record["captures"]["pull"]=crop(page,control,side+"-pull",optical=True,stage=stage,scope=paired_scope)
            pulled=record["captures"]["pull"]["frame"]
            assert count()==prior and pulled["paint"]["hash"]!=before["paint"]["hash"],"hold/pull activation or optical evidence failed"
            assert abs(pulled["rect"]["left"]-before["rect"]["left"])>0.5 or pulled["translate"]!=before["translate"],"actual pull did not move native host"
            page.mouse.up()
            # Native upstream demo has no app callback; record its actual click semantics.
            if side=="kinora":
                resting=record["captures"]["rest"]["frame"]["rect"]
                assert all(abs(pulled["rect"][axis]-resting[axis])<=.5 for axis in ("width","height")),"pull resized the native hit target"
                assert count()==prior and status()=="Playing","completed drag activated the Kinora action"
                assert control.get_attribute("data-lab-pulling") is None
            record["drag"]={"originalBounds":b,"dx":dx,"trustedMoves":moves,"before":prior,
                           "after":count(),"trustedNativeClicks":events_since(control,start,"click"),
                           "appActivationSuppressed":count()==prior if side=="kinora" else None}
            page.mouse.move(max(1,b["x"]-16),max(1,b["y"]-16))
            released=settle(page,control,optical=True,scope=paired_scope)
            def midpoint(rect,axis):
                return (rect[axis]+rect[{"left":"right","top":"bottom"}[axis]])/2
            resting=record["captures"]["rest"]["frame"]["rect"]
            assert all(abs(midpoint(released["rect"],axis)-midpoint(before["rect"],axis))<=1 for axis in ("left","top")) and all(abs(released["rect"][axis]-resting[axis])<=1 for axis in ("width","height")),"pull did not return to actual resting position/size"
            record["captures"]["released"]=crop(page,control,side+"-released",optical=True,stage=stage,scope=paired_scope)
            # Next separate genuine click must not be swallowed by drag suppression.
            prior=count();control.click();assert count()==prior+1
        record["events"]=observed(control)
        record["finalPlayCount"]=count()
        if side=="kinora":
            pause=page.get_by_role("group",name="Playback actions",exact=True).get_by_role("button",name="Pause",exact=True)
            assert pause.count()==1
            pause.scroll_into_view_if_needed()
            assert pause.evaluate("e=>e instanceof HTMLButtonElement&&!e.disabled")
            prior=count();pause.click();assert status()=="Paused" and count()==prior
            record["pause"]={"classification":"Kinora-only actual separate Pause fixture, no upstream pair",
                             "capture":crop(page,pause,"kinora-pause",optical=False),"status":status()}
            if not forced:
                page.emulate_media(reduced_motion="reduce")
                control.scroll_into_view_if_needed()
                page.mouse.move(1,1)
                reduced=crop(page,control,"kinora-reduced-motion",optical=False,native_required=True,stage=stage)
                assert not reduced["frame"]["ready"] and not reduced["frame"]["canvasVisible"],"reduced-motion optical lift remained active"
                prior=count();control.click();assert count()==prior+1 and status()=="Playing"
                record["reducedMotion"]={"classification":"Kinora-only actual motion fallback, no upstream pair","capture":reduced,"before":prior,"after":count()}
        record["functional"]=True
    except Exception as exc:
        record["failure"]=repr(exc);record["traceback"]=traceback.format_exc(limit=6)
        report["failures"].append({"side":side,"failure":repr(exc)})
        try:page.screenshot(path=str(out/(side+"-failure.png")),animations="allow",timeout=12000)
        except Exception:pass
    finally:
        if record["blockedExternal"]:report["failures"].append({"side":side,"blockedExternal":record["blockedExternal"]})
        if record["pageErrors"]:report["failures"].append({"side":side,"pageErrors":record["pageErrors"]})
        context.close()

def compose(state):
    a=out/("official-"+state+".png");b=out/("kinora-"+state+".png")
    if not a.is_file() or not b.is_file():
        report["failures"].append({"missingPair":state});return
    with Image.open(a).convert("RGB") as left,Image.open(b).convert("RGB") as right:
        w=max(left.width,right.width,260);h=max(left.height,right.height)
        board=Image.new("RGB",(2*w+48,h+60),"#20242a");draw=ImageDraw.Draw(board)
        draw.text((16,12),"Liquid Glass (reference)",fill="white")
        draw.text((w+32,12),"Kinora (first-party)",fill="white")
        board.paste(left,(16+(w-left.width)//2,38));board.paste(right,(w+32+(w-right.width)//2,38))
        board.save(out/(state+"-side-by-side.png"))

try:
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True,chromium_sandbox=True,timeout=25000)
        report["browserVersion"]=browser.version
        for side in required_cases:
            run_case(browser,side)
            report["completedCases"].append(side)
            checkpoint()
        for state in comparison_states:
            compose(state)
            report["completedComparisons"].append(state)
            checkpoint()
        browser.close()
        report["executionComplete"]=True
except Exception as exc:
    report["failures"].append({"runnerFailure":repr(exc),"traceback":traceback.format_exc(limit=5)})
report["complete"]=bool(
    report["executionComplete"] and report["completedCases"]==required_cases and
    report["completedComparisons"]==comparison_states and set(report["cases"])==set(required_cases) and
    all(record.get("functional") is True and set(record["captures"])==set(required_states)
        and set(record.get("originalScene",{}).get("captures",{}))==set(original_states) for record in report["cases"].values()) and
    "pause" not in report["cases"]["official"] and report["cases"]["kinora"].get("pause",{}).get("capture") and
    (forced or report["cases"]["kinora"].get("reducedMotion",{}).get("capture")) and
    len(set(required_artifacts))==len(required_artifacts)==(26 if forced else 129) and
    {p.name for p in out.glob("*.png")}==set(required_artifacts) and
    all((out/file).is_file() and (out/file).stat().st_size>0 for file in required_artifacts)
)
if report["complete"] and not forced:
    for side,record in report["cases"].items():
        groups=[*record["originalScene"]["captures"].values(),*record["captures"].values()]
        if side=="kinora":groups.extend([record["pause"]["capture"],record["reducedMotion"]["capture"]])
        assert record["browserColorSelftest"]["positive"]["oklch(0.205 0 none)"]["rgb"]==[23,23,23]
        assert len(record["browserColorSelftest"]["rejected"])==4
        for cap in groups:
            evidence=cap["contrast"]
            assert evidence["sourceColorConversion"]["source"]==evidence["sourceColor"]
            assert evidence["sourceColorConversion"]["colorSpace"]=="srgb"
            for row in [evidence["viewportFile"],*evidence["diagnosticFiles"].values()]:
                assert hashlib.sha256((out/row["path"]).read_bytes()).hexdigest()==row["sha256"],row
if report["complete"]:
    report["artifactSha256"]={name:hashlib.sha256((out/name).read_bytes()).hexdigest() for name in required_artifacts}
    assert len(report["artifactSha256"])==len(required_artifacts)
if not report["complete"]:
    report["failures"].append({"incompleteComparisonGroup":args.case})
report["passed"]=report["complete"] and not report["failures"]
checkpoint()
print(json.dumps({"cases":len(report["cases"]),"complete":report["complete"],"passed":report["passed"],
                  "failures":report["failures"],"classification":report["classification"]}))
raise SystemExit(0 if report["passed"] else 1)
