#!/usr/bin/env python3
"""Genuine original Dialog form specimens; scope is comparison evidence, not superiority."""
import argparse
import base64
import hashlib
import json
import math
import subprocess
import traceback
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image, ImageDraw, ImageChops

UPSTREAM="38ed8b9b2792e80cc6878230f395318a9c1d4d61"
STATES=("closed","open","keyboard-focus","cancelled","outside-dismissed","escape-dismissed","applied")
SIDES=("official","kinora")
KNOWN_BLOCKED={
 "https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap",
 "https://v.akalan.dev/_v/s.js",
 "https://api.github.com/repos/bilalgursen/liquid-glass",
}
ORIGINS={"official":"http://127.0.0.1:4202","kinora":"http://127.0.0.1:4201"}
SOURCE={"official":{"path":"/docs/dialog","demo":"glass-dialog-basic.tsx","trigger":"Spring launch","title":"Rename Board",
                    "description":"Everyone on the team will see the new name.","field":"Board name","commit":"Save"},
        "kinora":{"path":"/prism-controls-lab.html?study=component-parity&family=dialog","demo":"main[data-parity-family=dialog][data-parity-route=rename-board]",
                  "trigger":"Spring launch","title":"Rename Board","description":"Everyone on the team will see the new name.",
                  "field":"Board name","commit":"Save"}}

def clean_checkout(path,sha):
    git=lambda *a:subprocess.check_output(["git","-C",path,*a],text=True).strip()
    assert git("rev-parse","HEAD")==sha
    assert not git("status","--porcelain","--untracked-files=no"),"tracked source changed"
    assert not git("ls-files","--others","--exclude-standard","--","src","scripts","package.json","package-lock.json","pnpm-lock.yaml","vite.config.ts"),"untracked source input"

def expected_files():
    return [f"{side}-{state}{suffix}.png" for side in SIDES for state in STATES for suffix in ("","-viewport")]+[f"{state}-side-by-side.png" for state in STATES]

def difference(a,b,bounds):
    assert a.size==b.size
    delta=ImageChops.difference(a.crop(bounds).convert("RGB"),b.crop(bounds).convert("RGB"))
    # Per-pixel max RGB delta, not noise/metadata or exact colour equality.
    return sum(max(px)>=12 for px in delta.getdata())

def contrast(a,b):
    def luminance(rgb):
        channels=[v/255 for v in rgb]
        return sum(w*(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for w,v in zip((.2126,.7152,.0722),channels))
    x,y=sorted((luminance(a),luminance(b)))
    return (y+.05)/(x+.05)


def focus_edge_witness(before,after,rect,prior_rect):
    assert before.size==after.size and rect==prior_rect,"actual focus target moved"
    a=before.convert("RGB");b=after.convert("RGB");w,h=a.size
    l,t,r,d=[round(rect[k]) for k in ("left","top","right","bottom")]
    # Sample straight central portions, not rounded corners or label pixels.
    candidates=[]
    for name,edge,lo,hi,vertical,sign in (("top",t,l+(r-l)//4,r-(r-l)//4,False,-1),
       ("bottom",d,l+(r-l)//4,r-(r-l)//4,False,1),
       ("left",l,t+(d-t)//4,d-(d-t)//4,True,-1),
       ("right",r,t+(d-t)//4,d-(d-t)//4,True,1)):
        for offset in range(0,7):
            line=edge+sign*offset;back=edge+sign*(offset+3)
            longest=run=0
            for v in range(lo,hi):
                xy=(line,v) if vertical else (v,line);side=(back,v) if vertical else (v,back)
                if not all(0<=x<w and 0<=y<h for x,y in (xy,side)):run=0;continue
                old,new,old_back,new_back=a.getpixel(xy),b.getpixel(xy),a.getpixel(side),b.getpixel(side)
                stable=max(abs(x-y) for x,y in zip(old_back,new_back))<=4
                changed=max(abs(x-y) for x,y in zip(old,new))>=12
                new_visible=contrast(new,new_back)>=3 and contrast(old,old_back)<1.8
                run=run+1 if stable and changed and new_visible else 0;longest=max(longest,run)
            candidates.append({"edge":name,"offset":offset,"longestContiguousNew":longest})
    return {"qualified":any(v["longestContiguousNew"]>=5 for v in candidates),"lines":candidates}


def compose(out,state):
    with Image.open(out/f"official-{state}.png") as aa, Image.open(out/f"kinora-{state}.png") as bb:
        a=aa.convert("RGB");b=bb.convert("RGB")
        w=max(300,a.width,b.width);h=max(a.height,b.height)
        result=Image.new("RGB",(2*w+48,h+60),"#20242a")
        draw=ImageDraw.Draw(result)
        draw.text((16,12),"Liquid Glass reference",fill="white")
        draw.text((w+32,12),"Kinora first-party",fill="white")
        result.paste(a,(16+(w-a.width)//2,38))
        result.paste(b,(w+32+(w-b.width)//2,38))
        result.save(out/f"{state}-side-by-side.png")

SNAPSHOT=r"""(e,p)=>{
 const visible=n=>{for(let x=n;x&&x instanceof Element;x=x.parentElement){const s=getComputedStyle(x);if(s.display==='none'||s.visibility==='hidden'||+s.opacity===0)return false}return true}
 const box=n=>{const r=n.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
 if(!e.isConnected||e.ownerDocument!==document||!visible(e)||!p.trigger.isConnected||p.trigger.ownerDocument!==document||!p.stage.isConnected||!p.stage.contains(p.trigger))throw Error('exact occurrence retired');
 const vp={width:innerWidth,height:innerHeight,clientWidth:document.documentElement.clientWidth,docWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth};
 const audit=window.__dialogOwnerAudit;
 if(!audit||!audit.check(p.persistent)||p.occurrence&&!audit.check(p.occurrence)||p.canvasOccurrence&&!audit.check(p.canvasOccurrence))throw Error('sticky occurrence retired');
 const named=[...p.stage.querySelectorAll('button')].filter(b=>visible(b)&&b.textContent.trim()===p.triggerName);
 if(named.length!==1||named[0]!==p.trigger)throw Error('current exact native trigger ambiguous');
 if(p.side==='kinora'&&(document.querySelectorAll('main[data-parity-family="dialog"][data-parity-route="rename-board"]').length!==1||document.querySelector('main[data-parity-family="dialog"][data-parity-route="rename-board"]')!==p.stage))throw Error('exact DEV rename-board stage changed');
 if(p.side==='official'&&p.trigger.closest('[role="tabpanel"]')!==p.stage)throw Error('exact official preview changed');
 const dialogs=[...document.querySelectorAll('[role="dialog"],dialog[open]')].filter(n=>visible(n)&&n.getClientRects().length);
 const titleId=e.getAttribute('aria-labelledby'),descId=e.getAttribute('aria-describedby'),allIds=[...document.querySelectorAll('[id]')];
 const titles=allIds.filter(n=>n.id===titleId),descs=allIds.filter(n=>n.id===descId);
 if(p.opened){
   if(dialogs.length!==1||dialogs[0]!==e||e.getAttribute('aria-modal')!=='true'||!titleId||!descId||titleId===descId||titles.length!==1||descs.length!==1||titles[0]!==p.title||descs[0]!==p.description||!e.contains(p.title)||!e.contains(p.description))throw Error('exact current unique modal/ARIA owner changed');
 }else if(dialogs.length)throw Error('unexpected current dialog');
 const r=box(e),style=getComputedStyle(e),focus=document.activeElement,stageStyle=getComputedStyle(p.stage);
 const scene={rect:box(p.stage),scrollX:scrollX,scrollY:scrollY,inline:p.stage.getAttribute("style"),background:stageStyle.backgroundColor,texture:stageStyle.backgroundImage};
 const check=n=>{if(!n.isConnected||!e.contains(n)||!visible(n))throw Error('semantic owner retired');
   const b=box(n),s=getComputedStyle(n),hit=document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2);
   return {rect:b,hit:n.contains(hit),focus:n===focus,focusVisible:n.matches(':focus-visible'),outline:s.outlineStyle,outlineWidth:s.outlineWidth,outlineOffset:s.outlineOffset,outlineColor:s.outlineColor,shadow:s.boxShadow,color:s.color,background:s.backgroundColor,ariaLabel:n.getAttribute('aria-label'),value:n instanceof HTMLInputElement?n.value:null,inputFits:n instanceof HTMLInputElement?n.scrollWidth<=n.clientWidth+1:null,icons:[...n.querySelectorAll('svg')].filter(visible).map(box)}};
 const labels=[];
 for(const n of p.labels){if(!e.contains(n)||!visible(n))throw Error('exact label retired');
   const w=document.createTreeWalker(n,NodeFilter.SHOW_TEXT);let t,rects=[];
   while(t=w.nextNode()){if(!t.textContent.trim())continue;const range=document.createRange();range.selectNodeContents(t);
     for(const q of range.getClientRects())if(q.width&&q.height)rects.push({left:q.left,top:q.top,right:q.right,bottom:q.bottom});}
   if(!rects.length)throw Error('label not painted');
   labels.push({text:n.textContent.trim(),rects,owner:box(n)});
 }
 const actualCanvases=[...e.querySelectorAll('canvas')];
 if(p.canvases&&(actualCanvases.length!==p.canvases.length||actualCanvases.some((c,i)=>c!==p.canvases[i])))throw Error('exact canvas occurrence retired');
 const canvas=[],hiddenCanvases=[];
 // Preserve every canvas occurrence above, but require paint bounds only for
 // a canvas with visible style and positive CSS layout area. A zero-area
 // canvas cannot paint into the viewport and is retained as an explicit
 // hidden receipt instead of being silently dropped or admitted as visible.
 for(const c of actualCanvases){
   const q=box(c),style=getComputedStyle(c),styleVisible=visible(c),layoutBoxes=c.getClientRects().length;
   if(!styleVisible||!layoutBoxes||q.width<=0||q.height<=0){
     hiddenCanvases.push({width:c.width,height:c.height,rect:q,styleVisible,layoutBoxes,display:style.display,visibility:style.visibility,opacity:style.opacity});
     continue;
   }
   if(c.width*c.height>2000000||!c.width||!c.height)throw Error('unqualified canvas size');
   const ctx=c.getContext('2d');if(!ctx)throw Error('actual visible canvas not readable');
   const bytes=ctx.getImageData(0,0,c.width,c.height).data;let count=0,l=c.width,t=c.height,r=-1,b=-1;
   for(let i=3;i<bytes.length;i+=4)if(bytes[i]){count++;const px=(i-3)/4,x=px%c.width,y=Math.floor(px/c.width);l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)}
   let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
   const paintBox=box(c),sx=paintBox.width/c.width,sy=paintBox.height/c.height;
   canvas.push({width:c.width,height:c.height,rect:paintBox,count,alpha:count?{left:paintBox.left+l*sx,top:paintBox.top+t*sy,right:paintBox.left+(r+1)*sx,bottom:paintBox.top+(b+1)*sy}:null,rgba:btoa(binary)});
 }
 return {viewport:vp,scene,rect:r,labels,actions:p.actions.map(check),focusInside:e.contains(focus),focused:focus===p.trigger?"trigger":focus?.getAttribute('aria-label')??focus?.textContent?.trim().slice(0,80),modal:e.getAttribute('aria-modal'),labelledBy:titleId,describedBy:descId,ariaTitleIdCount:titles.length,ariaDescriptionIdCount:descs.length,background:style.backgroundColor,opacity:style.opacity,filter:style.backdropFilter,shadow:style.boxShadow,canvas,hiddenCanvases,transform:style.transform};
}"""

def snapshot(owner,args):
    s=owner.evaluate(SNAPSHOT,args)
    for c in s["canvas"]:
        raw=base64.b64decode(c.pop("rgba"),validate=True)
        assert len(raw)==4*c["width"]*c["height"]<=8_000_000
        c["sha256"]=hashlib.sha256(raw).hexdigest()
    return s

def contained(r,b,e=.5):
    return all((r["left"]>=b["left"]-e,r["top"]>=b["top"]-e,r["right"]<=b["right"]+e,r["bottom"]<=b["bottom"]+e))

def overlap(a,b):
    return min(a["right"],b["right"])-max(a["left"],b["left"])>1 and min(a["bottom"],b["bottom"])-max(a["top"],b["top"])>1

def finite_rect(r,dimensions=False):
    axes=("left","top","right","bottom")
    assert all(type(r[k]) in (int,float) and math.isfinite(r[k]) for k in axes)
    assert r["right"]>r["left"] and r["bottom"]>r["top"]
    if dimensions:
        assert all(type(r[k]) in (int,float) and math.isfinite(r[k]) and r[k]>0 for k in ("width","height"))
        assert abs(r["width"]-(r["right"]-r["left"]))<=.01 and abs(r["height"]-(r["bottom"]-r["top"]))<=.01
    return r

def validate_hidden_canvases(canvases):
    assert isinstance(canvases,list)
    for c in canvases:
        assert type(c["width"]) is int and type(c["height"]) is int and c["width"]>0 and c["height"]>0 and c["width"]*c["height"]<=2_000_000
        r=c["rect"]
        axes=("left","top","right","bottom")
        assert all(type(r[k]) in (int,float) and math.isfinite(r[k]) for k in axes)
        assert r["right"]>=r["left"] and r["bottom"]>=r["top"]
        assert type(r["width"]) in (int,float) and type(r["height"]) in (int,float)
        assert r["width"]>=0 and r["height"]>=0
        assert abs(r["width"]-(r["right"]-r["left"]))<=.01 and abs(r["height"]-(r["bottom"]-r["top"]))<=.01
        assert type(c["layoutBoxes"]) is int and c["layoutBoxes"]>=0 and type(c["styleVisible"]) is bool
        assert not (c["styleVisible"] and c["layoutBoxes"]>0 and r["width"]>0 and r["height"]>0),"painted-area canvas was misclassified as hidden"


def validate(s,viewport,opened,official,forced):
    w,h=viewport;screen={"left":0,"top":0,"right":w,"bottom":h}
    vp=s["viewport"]
    validate_hidden_canvases(s["hiddenCanvases"])
    assert vp["width"]==w and vp["height"]==h and vp["docWidth"]==vp["clientWidth"] and vp["bodyWidth"]<=vp["clientWidth"]<=w,vp
    r=finite_rect(s["rect"],True);assert contained(r,screen)
    spec=SOURCE["official" if official else "kinora"]
    assert len(s["actions"])==(3 if opened else 1)
    if opened:assert [v["text"] for v in s["labels"]]==[spec["title"],spec["description"],"Cancel",spec["commit"]]
    else:assert len(s["labels"])==1 and s["labels"][0]["text"] in (spec["trigger"],"Evening study")
    for row in s["labels"]:
        assert row["text"] and contained(finite_rect(row["owner"],True),r) and row["rects"]
        assert all(contained(finite_rect(x),row["owner"]) and contained(x,r) for x in row["rects"]),row
    action_rects=[a["rect"] for a in s["actions"]]
    for i,a in enumerate(s["actions"]):
        assert contained(finite_rect(a["rect"],True),r) and a["hit"] is True,a
        assert all(contained(finite_rect(icon,True),a["rect"]) for icon in a["icons"]),"actual action icon clipped"
        if a["value"] is not None:assert a["ariaLabel"] and a["inputFits"],"actual current native input label/value clipped"
        if not official:assert a["rect"]["height"]>=44 and a["rect"]["width"]>=44,a
        assert all(not overlap(a["rect"],b) for b in action_rects[:i]),"overlapping actions"
    for i,a in enumerate(s["labels"]):
        assert all(not overlap(x,y) for b in s["labels"][:i] for x in a["rects"] for y in b["rects"]),"overlapping labels"
    if opened:
        assert s["modal"]=="true" and s["labelledBy"] and s["describedBy"] and s["labelledBy"]!=s["describedBy"] and s["ariaTitleIdCount"]==s["ariaDescriptionIdCount"]==1 and s["focusInside"] is True
        field=s["actions"][0];assert field["ariaLabel"]==spec["field"] and isinstance(field["value"],str) and field["inputFits"] is True
        if official and not forced:assert any(c["count"]>0 for c in s["canvas"]),"actual upstream optical paint absent"
    else:assert s["actions"],"native trigger not measured"
    # The scrim is intentionally outside the required native control/panel
    # subtree. Every visible nonempty control/panel canvas must be wholly
    # observable; the full viewport cannot excuse offscreen required paint.
    for c in s["canvas"]:
        assert type(c["width"]) is int and type(c["height"]) is int and c["width"]>0 and c["height"]>0 and c["width"]*c["height"]<=2_000_000
        assert type(c["count"]) is int and 0<=c["count"]<=c["width"]*c["height"]
        assert len(c["sha256"])==64 and all(ch in "0123456789abcdef" for ch in c["sha256"])
        assert finite_rect(c["rect"],True)
        if c["count"]:assert contained(finite_rect(c["alpha"]),c["rect"],0) and contained(c["alpha"],screen,0),"required visible canvas paint clipped outside viewport"
        else:assert c["alpha"] is None
    return (0,0,w,h)

def settle(page,owner,args):
    prev=None;stable=0
    for _ in range(90):
        s=snapshot(owner,args)
        if s==prev:stable+=1
        else:prev=s;stable=1
        if stable>=3:return s
        page.wait_for_timeout(100)
    raise AssertionError("exact actual visible ownership/raster did not settle")

def start_owner_audit(page):
    page.evaluate("""()=>{const records=new Map();let next=0;
      const consume=rows=>{for(const row of rows)for(const removed of row.removedNodes)for(const item of records.values())if(item.ancestry.has(removed)||item.nodes.some(n=>removed===n||removed.contains?.(n)))item.retired=true};
      const observer=new MutationObserver(consume);observer.observe(document,{childList:true,subtree:true});
      window.__dialogOwnerAudit={admit(nodes){consume(observer.takeRecords());if(nodes.some(n=>!n.isConnected))throw Error(\'cannot admit retired node\');const ancestry=new Set();for(const n of nodes)for(let p=n;p;p=p.parentNode)ancestry.add(p);const id=++next;records.set(id,{nodes,ancestry,retired:false});return id},check(id){consume(observer.takeRecords());const r=records.get(id);return !!r&&!r.retired&&r.nodes.every(n=>n.isConnected)}}}""")


def admit(page,nodes):
    return page.evaluate("nodes=>window.__dialogOwnerAudit.admit(nodes)",nodes)


def pin_canvas(page,owner,args):
    settle(page,owner,args)
    canvases=owner.query_selector_all("canvas")
    return {**args,"canvases":canvases,"canvasOccurrence":admit(page,canvases)}


def one(locator):
    locator.wait_for(state="visible",timeout=45000);assert locator.count()==1
    handle=locator.element_handle();assert handle
    return handle

def center(e):
    b=e.bounding_box();assert b and b["width"]>0 and b["height"]>0
    return b["x"]+b["width"]/2,b["y"]+b["height"]/2

def trusted_click(page,e):
    # Passive, exact occurrence observer. No DOM activation or style changes.
    e.evaluate("""e=>{if(!e.__dialogClicks){e.__dialogClicks=[];e.addEventListener('click',v=>e.__dialogClicks.push({trusted:v.isTrusted,owner:v.composedPath().includes(e),detail:v.detail}),{capture:true,passive:true})}}""")
    prior=e.evaluate("e=>e.__dialogClicks.length")
    x,y=center(e)
    assert e.evaluate("(e,[x,y])=>e.contains(document.elementFromPoint(x,y))",[x,y])
    page.mouse.click(x,y)
    events=e.evaluate("(e,n)=>e.__dialogClicks.slice(n)",prior)
    assert len(events)==1 and events[0]["trusted"] and events[0]["owner"] and events[0]["detail"]==1,events

def enter_text(page,e,value):
    trusted_click(page,e)
    page.keyboard.press("Control+a");page.keyboard.type(value)
    assert e.input_value()==value and e.evaluate("e=>e===document.activeElement"),"actual current editable field did not receive text"


def sha_file(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def capture(page,out,record,side,state,owner,args,viewport,opened,forced):
    scope=args
    before=settle(page,owner,scope)
    bounds=validate(before,viewport,opened,side=="official",forced)
    full=out/f"{side}-{state}-viewport.png";crop=out/f"{side}-{state}.png"
    page.screenshot(path=str(full),animations="allow")
    after=snapshot(owner,scope)
    assert after==before,"exact pane/semantic owner/raster changed during screenshot"
    with Image.open(full) as im:
        assert im.size==tuple(viewport);im.load();im.crop(bounds).save(crop)
    record["captures"][state]={"bounds":bounds,"actual":before,"viewportSha256":sha_file(full),"cropSha256":sha_file(crop),"visiblePaintCoverage":"entire original viewport; no clamped optical/shadow crop","canvasAlphaBeyondViewport":[c["alpha"] for c in before["canvas"] if c["alpha"] and not contained(c["alpha"],{"left":0,"top":0,"right":viewport[0],"bottom":viewport[1]})]}
    return bounds

def run_case(browser,out,report,checkpoint,side,viewport,scheme,forced):
    r={"captures":{},"blocked":[],"expectedBlocked":[],"pageErrors":[],"steps":[],"functional":False}
    report["cases"][side]=r;checkpoint()
    ctx=browser.new_context(viewport={"width":viewport[0],"height":viewport[1]},device_scale_factor=1,color_scheme=scheme,
                            forced_colors="active" if forced else "none",service_workers="block",locale="en-GB")
    def route(request):
        url=request.request.url;u=urlparse(url)
        if f"{u.scheme}://{u.netloc}"==ORIGINS[side] or u.scheme in ("data","blob","about"):request.continue_()
        else:
            (r["expectedBlocked"] if side=="official" and url in KNOWN_BLOCKED else r["blocked"]).append(url)
            request.abort("blockedbyclient")
    ctx.route("**/*",route)
    def ws(socket):
        u=urlparse(socket.url)
        if u.scheme=="ws" and u.netloc==urlparse(ORIGINS[side]).netloc:socket.connect_to_server()
        else:r["blocked"].append(socket.url);socket.close(code=1008,reason="external disabled")
    ctx.route_web_socket("**/*",ws)
    if side=="official":ctx.add_init_script(f"localStorage.setItem('liquid-glass-theme','{scheme}')")
    page=ctx.new_page();page.on("pageerror",lambda error:r["pageErrors"].append(str(error)))
    spec=SOURCE[side]
    try:
        route=spec["path"]
        if side=="kinora" and scheme=="light":route+="&theme=light"
        page.goto(ORIGINS[side]+route,wait_until="domcontentloaded",timeout=60000)
        if side=="official":
            marker=page.get_by_text(spec["demo"],exact=True);assert one(marker)
            stage=page.get_by_role("tabpanel").filter(has=page.get_by_role("button",name=spec["trigger"],exact=True))
            stage.wait_for(state="visible");assert stage.count()==1
        else:
            theme="light" if scheme=="light" else "kinora-default"
            stage=page.locator(spec["demo"]);assert one(stage)
        r["theme"]=page.evaluate("""()=>({theme:document.documentElement.dataset.theme,choice:document.documentElement.dataset.prismAppearanceChoice,forced:matchMedia('(forced-colors: active)').matches,scheme:getComputedStyle(document.documentElement).colorScheme,selected:localStorage.getItem('liquid-glass-theme')})""")
        assert r["theme"]["forced"]==forced
        if side=="official":assert r["theme"]["theme"]==r["theme"]["selected"]==scheme
        else:assert r["theme"]["choice"]==theme
        stage_owner=one(stage);trigger=one(stage.get_by_role("button",name=spec["trigger"],exact=True))
        trigger.scroll_into_view_if_needed()
        assert trigger.evaluate("(e,s)=>e instanceof HTMLButtonElement&&!e.disabled&&s.contains(e)",stage_owner)
        page.mouse.move(1,1)
        dialog=page.get_by_role("dialog",name=spec["title"],exact=True)
        assert not dialog.is_visible()
        result=lambda:trigger.inner_text().strip()
        initial=result();assert initial==spec["trigger"]
        committed_value=spec["trigger"]
        start_owner_audit(page)
        persistent=admit(page,[stage_owner,trigger])
        closed_args=pin_canvas(page,trigger,{"side":side,"persistent":persistent,"opened":False,"triggerName":spec["trigger"],"stage":stage_owner,"trigger":trigger,"labels":[trigger],"actions":[trigger]})
        capture(page,out,r,side,"closed",trigger,closed_args,viewport,False,forced);checkpoint()

        def opened():
            trusted_click(page,trigger);panel=one(dialog)
            assert panel.evaluate("e=>e.getAttribute('aria-modal')==='true'")
            title=one(dialog.get_by_role("heading",name=spec["title"],exact=True))
            desc=one(dialog.get_by_text(spec["description"],exact=True))
            assert panel.evaluate("""(e,[title,desc])=>document.getElementById(e.getAttribute('aria-labelledby'))===title&&document.getElementById(e.getAttribute('aria-describedby'))===desc""",[title,desc])
            field=one(dialog.get_by_role("textbox",name=spec["field"],exact=True))
            cancel=one(dialog.get_by_role("button",name="Cancel",exact=True))
            commit=one(dialog.get_by_role("button",name=spec["commit"],exact=True))
            actions=[field,cancel,commit]
            assert panel.evaluate("e=>e.contains(document.activeElement)")
            expected=committed_value
            assert field.input_value()==expected,"reopen did not restore committed native field value"
            occurrence=admit(page,[panel,title,desc,*actions])
            scope=pin_canvas(page,panel,{"side":side,"persistent":persistent,"occurrence":occurrence,"opened":True,"triggerName":closed_args["triggerName"],"stage":stage_owner,"trigger":trigger,"title":title,"description":desc,"labels":[title,desc,cancel,commit],"actions":actions})
            return panel,field,cancel,commit,scope
        def dismissed(panel,reason):
            dialog.wait_for(state="hidden",timeout=12000)
            page.wait_for_function("e=>e.isConnected&&document.activeElement===e",arg=trigger,timeout=12000)
            assert not panel.evaluate("e=>e.isConnected&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden'")
            r["steps"].append(reason)
        def remains_initial():
            assert result()==initial,"cancel/dismiss committed the sample"
        panel,field,cancel,commit,args=opened()
        # Current pane may use different default focus strategy. Require real
        # modal containment and wrap rather than demanding identical initial focus.
        page.mouse.move(1,1)
        open_bounds=capture(page,out,r,side,"open",panel,args,viewport,True,forced);checkpoint()
        closed_scene=r["captures"]["closed"]["actual"]["scene"];open_scene=r["captures"]["open"]["actual"]["scene"]
        assert closed_scene==open_scene,"opening changed original stage scroll/layout/backdrop; no matched paint claim"
        with Image.open(out/f"{side}-closed-viewport.png") as a,Image.open(out/f"{side}-open-viewport.png") as b:
            changed=difference(a,b,open_bounds)
            assert changed>max(64,(open_bounds[2]-open_bounds[0])*(open_bounds[3]-open_bounds[1])//50),"actual open pane pixels did not change"
            r["openPixelChange"]=changed
        # Real Tab and reverse Tab across all actual focusable actions.
        first=args["actions"][0];last=args["actions"][-1]
        for _ in range(12):
            if last.evaluate("e=>e===document.activeElement"):break
            page.keyboard.press("Tab");assert panel.evaluate("e=>e.contains(document.activeElement)"),"native focus left modal"
        assert last.evaluate("e=>e===document.activeElement")
        page.keyboard.press("Tab");assert first.evaluate("e=>e===document.activeElement"),"actual forward focus wrap failed"
        page.keyboard.press("Shift+Tab");assert last.evaluate("e=>e===document.activeElement"),"actual reverse focus wrap failed"
        assert last.evaluate("e=>e.matches(':focus-visible')")
        capture(page,out,r,side,"keyboard-focus",panel,args,viewport,True,forced);checkpoint()
        before_focus=r["captures"]["open"]["actual"];after_focus=r["captures"]["keyboard-focus"]["actual"]
        prior=before_focus["actions"][-1];current=after_focus["actions"][-1]
        assert not prior["focusVisible"] and current["focusVisible"] and before_focus["scene"]==after_focus["scene"],"actual focus witness did not compare same stable unfocused target"
        with Image.open(out/f"{side}-open-viewport.png") as a,Image.open(out/f"{side}-keyboard-focus-viewport.png") as b:
            r["focusEdgeWitness"]=focus_edge_witness(a,b,current["rect"],prior["rect"])
            assert r["focusEdgeWitness"]["qualified"],"no newly visible actual focus edge against stable adjacent backing"
        enter_text(page,field,"Unapplied local study")
        trusted_click(page,cancel);dismissed(panel,"cancel");remains_initial()
        capture(page,out,r,side,"cancelled",trigger,closed_args,viewport,False,forced);checkpoint()

        panel,field,_,_,args=opened();enter_text(page,field,"Unapplied outside study")
        # A real outside pointer must hit a viewport-covering backdrop or the
        # actual native top-layer dialog outside its panel bounds, never a
        # foreign underlying link/control. No synthetic dispatch.
        outside=panel.evaluate("""e=>{const r=e.getBoundingClientRect();for(const [x,y] of [[5,5],[innerWidth-5,5],[5,innerHeight-5],[innerWidth-5,innerHeight-5],[innerWidth/2,5]]){
          if(x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom)continue;
          const hit=document.elementFromPoint(x,y);if(!hit)continue;
          const s=getComputedStyle(hit),b=hit.getBoundingClientRect();
          if((hit===e&&e instanceof HTMLDialogElement&&e.open)||(hit!==e&&!e.contains(hit)&&b.width>=innerWidth-2&&b.height>=innerHeight-2&&s.position==='fixed'&&(hit.hasAttribute('data-glass-skip')||hit.classList.contains('ds-modal-backdrop'))))return {x,y,kind:hit===e?'native-top-layer':'backdrop'};
        }return null}""")
        assert outside,"actual owned outside hit not available"
        page.evaluate("""p=>{const hit=document.elementFromPoint(p.x,p.y);if(!hit)throw Error('outside hit retired');window.__dialogOutside=null;document.addEventListener('pointerdown',v=>{window.__dialogOutside={trusted:v.isTrusted,owner:v.composedPath().includes(hit),x:v.clientX,y:v.clientY,button:v.button}},{once:true,capture:true,passive:true})}""",outside)
        page.mouse.click(outside["x"],outside["y"])
        observed=page.evaluate("()=>window.__dialogOutside")
        assert observed=={"trusted":True,"owner":True,"x":outside["x"],"y":outside["y"],"button":0},observed
        dismissed(panel,"outside");remains_initial();r["outsideHit"]={**outside,"event":observed}
        capture(page,out,r,side,"outside-dismissed",trigger,closed_args,viewport,False,forced);checkpoint()

        panel,field,_,_,args=opened();enter_text(page,field,"Unapplied escape study")
        page.keyboard.press("Escape");dismissed(panel,"escape");remains_initial()
        capture(page,out,r,side,"escape-dismissed",trigger,closed_args,viewport,False,forced);checkpoint()

        panel,field,_,commit,args=opened();enter_text(page,field,"Evening study")
        if side=="official":
            assert field.evaluate("e=>e===document.activeElement")
            page.keyboard.press("Enter") # actual method=dialog form submit, not simulated
        else:
            # The dedicated DEV fixture has an explicit native Save button,
            # not an invented form submit.
            for _ in range(12):
                if commit.evaluate("e=>e===document.activeElement"):break
                page.keyboard.press("Tab");assert panel.evaluate("e=>e.contains(document.activeElement)")
            assert commit.evaluate("e=>e===document.activeElement&&e.matches(':focus-visible')")
            page.keyboard.press("Enter")
        dismissed(panel,"apply");assert result()=="Evening study"
        committed_value="Evening study"
        closed_args["triggerName"]=committed_value
        panel,field,cancel,_,args=opened();assert field.input_value()==committed_value
        trusted_click(page,cancel);dismissed(panel,"reopened-applied");assert result()==committed_value
        capture(page,out,r,side,"applied",trigger,closed_args,viewport,False,forced);checkpoint()
        assert r["steps"]==["cancel","outside","escape","apply","reopened-applied"]
        r["functional"]=True
    except Exception as error:
        r["failure"]=repr(error);r["traceback"]=traceback.format_exc(limit=6)
        report["failures"].append({"side":side,"failure":repr(error)})
    finally:
        if r["blocked"] or r["pageErrors"]:report["failures"].append({"side":side,"blocked":r["blocked"],"pageErrors":r["pageErrors"]})
        ctx.close();checkpoint()

def promote_verified(report,verify):
    # Candidate flags exist only in process memory until independent validation
    # completes. Earlier atomic checkpoints retain false flags even if killed.
    assert report["executionComplete"] is True and report["complete"] is report["passed"] is False and not report["failures"]
    candidate=json.loads(json.dumps({**report,"complete":True,"passed":True}))
    verify(candidate)
    report["complete"]=report["passed"]=True


def verify_group(root,sha,run_id,attempt,scheme,width,candidate=None):
    viewport=(width,844 if width==390 else 900)
    report=json.loads((root/"dialog-comparison-report.json").read_text()) if candidate is None else candidate
    assert report["kinoraSha"]==sha and report["officialSha"]==UPSTREAM and report["runId"]==run_id and report["runAttempt"]==attempt
    assert report["scheme"]==scheme and report["viewport"]==list(viewport)
    assert report["executionComplete"] is report["complete"] is report["passed"] is True and not report["failures"]
    files=expected_files();assert report["requiredFiles"]==files and set(report["artifactSha256"])==set(files)
    assert {p.name for p in root.glob("*.png")}==set(files)
    assert set(report["cases"])==set(SIDES)
    for side in SIDES:
        row=report["cases"][side]
        assert row["functional"] is True and row["steps"]==["cancel","outside","escape","apply","reopened-applied"] and not row["blocked"] and not row["pageErrors"]
        assert row["focusEdgeWitness"]["qualified"] is True and set(row["captures"])==set(STATES)
        for state in STATES:
            cap=row["captures"][state]
            opened=state in ("open","keyboard-focus")
            assert cap["bounds"]==list(validate(cap["actual"],viewport,opened,side=="official",scheme=="forced"))==[0,0,*viewport]
            assert not cap["canvasAlphaBeyondViewport"],"capture reported clipped required paint"
            full=f"{side}-{state}-viewport.png";crop=f"{side}-{state}.png"
            assert cap["viewportSha256"]==report["artifactSha256"][full] and cap["cropSha256"]==report["artifactSha256"][crop]
            with Image.open(root/full) as a,Image.open(root/crop) as b:
                a.load();b.load()
                assert a.format==b.format=="PNG" and a.size==b.size==viewport
                assert a.convert("RGB").tobytes()==b.convert("RGB").tobytes(),"original visible frame crop changed pixels"
        prior=row["captures"]["open"]["actual"];current=row["captures"]["keyboard-focus"]["actual"]
        pa=prior["actions"][-1];ca=current["actions"][-1]
        assert pa["focusVisible"] is False and ca["focusVisible"] is True and prior["scene"]==current["scene"]
        with Image.open(root/f"{side}-open-viewport.png") as before,Image.open(root/f"{side}-keyboard-focus-viewport.png") as after:
            witness=focus_edge_witness(before,after,ca["rect"],pa["rect"])
        assert witness["qualified"] is True and witness==row["focusEdgeWitness"],"independent focus raster witness disagrees"
    for state in STATES:
        pair=f"{state}-side-by-side.png";w=max(300,viewport[0]);h=viewport[1]
        with Image.open(root/pair) as board, Image.open(root/f"official-{state}.png") as a, Image.open(root/f"kinora-{state}.png") as b:
            board.load();assert board.format=="PNG" and board.size==(2*w+48,h+60)
            x=16+(w-viewport[0])//2;y=w+32+(w-viewport[0])//2
            assert board.crop((x,38,x+viewport[0],38+h)).convert("RGB").tobytes()==a.convert("RGB").tobytes()
            assert board.crop((y,38,y+viewport[0],38+h)).convert("RGB").tobytes()==b.convert("RGB").tobytes()
    for name in files:assert sha_file(root/name)==report["artifactSha256"][name]
    return True


def main():
    p=argparse.ArgumentParser();p.add_argument("--output");p.add_argument("--official-sha");p.add_argument("--kinora-sha",required=True)
    p.add_argument("--scheme",choices=("light","dark","forced"));p.add_argument("--width",type=int,choices=(390,1440));p.add_argument("--run-id",required=True);p.add_argument("--run-attempt",required=True);p.add_argument("--verify-aggregate")
    a=p.parse_args();assert len(a.kinora_sha)==40 and all(c in "0123456789abcdef" for c in a.kinora_sha) and a.run_id.isdecimal() and a.run_attempt.isdecimal()
    if a.verify_aggregate:
        assert not any((a.output,a.official_sha,a.scheme,a.width))
        base=Path(a.verify_aggregate);expected={f"dialog-comparison-{a.kinora_sha}-{s}-{w}-attempt-{a.run_attempt}" for s in ("light","dark","forced") for w in (390,1440)}
        assert {p.name for p in base.iterdir()}==expected,"missing/unexpected matrix groups"
        for s in ("light","dark","forced"):
            for w in (390,1440):
                directory=base/f"dialog-comparison-{a.kinora_sha}-{s}-{w}-attempt-{a.run_attempt}"
                reports=list(directory.rglob("dialog-comparison-report.json"));assert len(reports)==1
                assert {p.resolve() for p in directory.rglob("*.png")}=={(reports[0].parent/name).resolve() for name in expected_files()},"unexpected PNG outside admitted group"
                verify_group(reports[0].parent,a.kinora_sha,a.run_id,a.run_attempt,s,w)
        print("All six exact original Dialog evidence reports and PNG pixel/hash inventories verified");return
    assert a.output and a.official_sha==UPSTREAM and a.scheme and a.width
    clean_checkout(".",a.kinora_sha);clean_checkout(".comparison-reference",a.official_sha)
    out=Path(a.output);out.mkdir(parents=True,exist_ok=False);viewport=(a.width,844 if a.width==390 else 900)
    report={"classification":"Genuine original scene Dialog form comparison; different native implementation/copy, no superiority claim","officialSha":a.official_sha,"kinoraSha":a.kinora_sha,"runId":a.run_id,"runAttempt":a.run_attempt,"viewport":viewport,"scheme":a.scheme,"sources":SOURCE,"requiredFiles":expected_files(),"cases":{},"failures":[],"executionComplete":False,"complete":False,"passed":False}
    def checkpoint():
        path=out/"dialog-comparison-report.json";tmp=path.with_suffix(".tmp");tmp.write_text(json.dumps(report,indent=2)+"\n");tmp.replace(path)
    checkpoint()
    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True,chromium_sandbox=True,timeout=25000);report["browserVersion"]=browser.version
            for side in SIDES:run_case(browser,out,report,checkpoint,side,viewport,"dark" if a.scheme=="dark" else "light",a.scheme=="forced")
            browser.close()
        for state in STATES:
            if all(state in report["cases"][side]["captures"] for side in SIDES):compose(out,state)
            checkpoint()
        clean_checkout(".",a.kinora_sha);clean_checkout(".comparison-reference",a.official_sha)
        report["executionComplete"]=True
        files=expected_files();assert len(files)==len(set(files))==35
        complete=report["executionComplete"] and set(report["cases"])==set(SIDES) and all(
            report["cases"][side]["functional"] and set(report["cases"][side]["captures"])==set(STATES) for side in SIDES
        ) and {x.name for x in out.glob("*.png")}==set(files)
        if complete:
            report["artifactSha256"]={}
            for file in files:
                with Image.open(out/file) as im:
                    im.load();assert im.width>0 and im.height>0 and im.format=="PNG"
                    if file.endswith("-viewport.png"):assert im.size==viewport
                report["artifactSha256"][file]=sha_file(out/file)
            if not report["failures"]:
                promote_verified(report,lambda candidate:verify_group(out,a.kinora_sha,a.run_id,a.run_attempt,a.scheme,a.width,candidate))
        if not complete:report["failures"].append("required scene matrix incomplete")
    except Exception as error:report["failures"].append({"runnerFailure":repr(error),"traceback":traceback.format_exc(limit=6)})
    finally:checkpoint()
    raise SystemExit(0 if report["passed"] else 1)

if __name__=="__main__":main()
