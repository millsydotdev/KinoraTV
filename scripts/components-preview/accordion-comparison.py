#!/usr/bin/env python3
"""Genuine original GlassAccordion pills vs Kinora expanding media accordion."""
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
DEMO="9118ef136c46f296f6ebb5653e3e21748c8d25d6"
COMPONENT="ebf103f4b819fe1e620fb9922e13123f0daeac75"
SIDES=("official","kinora")
STATES=("closed","focus-baseline","keyboard-focus","first-open","next-open","third-open","previous-open","close-button","escape-closed")
ACTIVE={"closed":None,"focus-baseline":None,"keyboard-focus":None,"first-open":0,"next-open":1,"previous-open":1,"close-button":None,"escape-closed":None}
ORIGINS={"official":"http://127.0.0.1:4202","kinora":"http://127.0.0.1:4201"}
KNOWN_BLOCKED={
 "https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap",
 "https://v.akalan.dev/_v/s.js",
 "https://api.github.com/repos/bilalgursen/liquid-glass",
 "https://avatars.githubusercontent.com/f?s=64",
}
SOURCE={"official":{"route":"/docs/accordion","demo":"glass-accordion-basic.tsx","root":"[data-glass-accordion]","card":"[data-glass-accordion-item]","header":"[data-glass-accordion-heading] button",
  "labels":["Shahada","Salah","Zakat","Sawm","Hajj"],"keys":["shahada","salah","zakat","sawm","hajj"],"disabled":[],"controls":["Previous pillar","Next pillar","Close"],
  "content":["Shahada. The testimony that there is no god but Allah, and that Muhammad is His messenger.","Salah. Five prayers a day, at dawn, noon, afternoon, sunset and night, facing the Kaaba.","Zakat. One fortieth of the savings held for a year, given to those in need.","Sawm. The fast of Ramadan: no food or drink from dawn until sunset, for a month.","Hajj. The pilgrimage to Mecca, once in a lifetime for those who are able to make it."]},
 "kinora":{"route":"/prism-controls-lab.html","demo":"[data-sample=accordion-media]","root":".kp-media-accordion","card":".kp-media-accordion-item","header":".kp-media-accordion-header",
  "labels":["Picture","Audio","Unavailable","Accessibility"],"keys":["picture","audio","blocked","accessibility"],"disabled":[2],"controls":["Previous card","Next card","Close card"],
  "content":["Tune the authored sample view. Picture options keep the actual source metadata separate.","Choose the original language for this sample. Audio controls preserve the viewer’s preferences.",None,"Captions and spoken programme descriptions. Use the viewer’s accessibility preferences."]}}
SOURCE_BLOBS={"officialDemo":DEMO,"officialComponent":COMPONENT}

def active_for(side,state):
    return (2 if side=="official" else 3) if state=="third-open" else ACTIVE[state]

def files():
    r=[f"{side}-{state}{suffix}.png" for side in SIDES for state in STATES for suffix in ("","-viewport")]+[f"{state}-side-by-side.png" for state in STATES]
    assert len(r)==len(set(r))==45;return r

def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()

def clean(path,commit):
    git=lambda *a:subprocess.check_output(["git","-C",path,*a],text=True).strip()
    assert git("rev-parse","HEAD")==commit and not git("status","--porcelain","--untracked-files=no")
    assert not git("ls-files","--others","--exclude-standard","--","src","scripts","package.json","package-lock.json","pnpm-lock.yaml","vite.config.ts")
    if path==".comparison-reference":
        assert git("rev-parse",commit+":src/docs/demos/glass-accordion-basic.tsx")==DEMO
        assert git("rev-parse",commit+":src/components/liquid-glass/glass-accordion.tsx")==COMPONENT

def rect(r):
    assert r and all(type(r[k]) in (int,float) and math.isfinite(r[k]) for k in ("left","top","right","bottom"))
    assert r["right"]>r["left"] and r["bottom"]>r["top"]
    return r
def within(a,b,e=.5):
    return a["left"]>=b["left"]-e and a["top"]>=b["top"]-e and a["right"]<=b["right"]+e and a["bottom"]<=b["bottom"]+e
def overlap(a,b):
    return min(a["right"],b["right"])-max(a["left"],b["left"])>1 and min(a["bottom"],b["bottom"])-max(a["top"],b["top"])>1
def clip_contains(r,clips):
    assert isinstance(clips,list)
    for c in clips:
        assert type(c["x"]) is bool and type(c["y"]) is bool and (c["x"] or c["y"])
        b=rect(c["rect"])
        if c["x"]:assert r["left"]>=b["left"]-.01 and r["right"]<=b["right"]+.01,"actual ancestor clips required width"
        if c["y"]:assert r["top"]>=b["top"]-.01 and r["bottom"]<=b["bottom"]+.01,"actual ancestor clips required height"

def required_node(node,owner):
    r=rect(node["rect"]);assert within(r,owner)
    clip_contains(r,node["clips"])
    return r

def expected_theme(side,scheme,forced):
    choice="light" if scheme=="light" else "dim-charcoal"
    return {"theme":scheme if side=="official" else ("light" if scheme=="light" else "dim"),
        "choice":None if side=="official" else choice,"selected":scheme if side=="official" else None,
        "forced":forced,"mediaDark":scheme=="dark","mediaLight":scheme=="light",
        "requestedTheme":None if side=="official" else choice,
        "requestedTier":None if side=="official" else "full","treatment":None if side=="official" else "pills"}

def verify_theme(receipt,side,scheme,forced):
    assert receipt==expected_theme(side,scheme,forced),"actual current theme or matrix media admission differs"

def verify_group_identity(r,commit,run_id,attempt,scheme,viewport,required,provisional=False):
    assert (r["kinoraSha"],r["officialSha"],r["runId"],r["runAttempt"],r["scheme"],r["viewport"])==(commit,UPSTREAM,run_id,attempt,scheme,list(viewport))
    assert r["sources"]==SOURCE and r["sourceBlobs"]==SOURCE_BLOBS,"exact pinned source identities differ"
    assert r["executionComplete"] is True and r["complete"] is (not provisional) and r["passed"] is (not provisional)
    assert not r["failures"] and r["requiredFiles"]==required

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
        for offset in range(-5,7):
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


def validate(v,side,viewport,expected,forced,scheme):
    spec=SOURCE[side];w,h=viewport;screen={"left":0,"top":0,"right":w,"bottom":h}
    vp=v["viewport"];assert vp["width"]==w and vp["height"]==h and vp["doc"]==vp["client"] and vp["body"]<=vp["client"]<=w
    assert v["forced"] is forced and len(v["cards"])==len(spec["labels"])
    assert v["route"]==spec["route"];verify_theme(v["theme"],side,scheme,forced)
    assert [c["contractKey"] for c in v["cards"]]==spec["keys"]
    if side=="official":assert [c["actualKey"] for c in v["cards"]]==spec["keys"]
    else:assert all(c["actualKey"] is None for c in v["cards"])
    assert [c["label"] for c in v["cards"]]==spec["labels"]
    assert [i for i,c in enumerate(v["cards"]) if c["expanded"]]==([] if expected is None else [expected])
    if side=="kinora":assert v["output"]==("No card open" if expected is None else spec["keys"][expected])
    boxes=[]
    for i,c in enumerate(v["cards"]):
        r=rect(c["rect"]);assert within(r,screen) and within(r,v["root"]) and within(r,v["stage"]);clip_contains(r,c["clips"])
        assert all(not overlap(r,prior) for prior in boxes),"actual cards overlap";boxes.append(r)
        assert c["headerIdUnique"]==1 and c["controlsId"] and c["panelIdCount"]<=1
        assert c["disabled"]==(i in spec["disabled"])
        if c["headerVisible"]:
            q=rect(c["headerRect"]);assert within(q,r) and c["headerLabelRects"];clip_contains(q,c["headerClips"])
            for k in c["headerLabelRects"]+c["headerIcons"]:required_node(k,q)
            assert c["disabled"] or c["headerHit"]
            if side=="kinora":assert q["right"]-q["left"]>=44 and q["bottom"]-q["top"]>=44
        else:assert side=="official" and i==expected,"required current header hidden"
        if i==expected:
            p=c["panel"];assert p and p["visible"] and p["id"]==c["controlsId"] and c["panelIdCount"]==1 and p["labelledBy"]==c["headerId"] and p["role"]=="region"
            assert p["text"]==spec["content"][i] and p["textRects"];panel_rect=required_node(p,r)
            for q in p["textRects"]:required_node(q,panel_rect)
            if side=="kinora" and i in (0,1):
                assert len(p["images"])==1;im=p["images"][0]
                assert im["visible"] and im["complete"] and im["naturalWidth"]>0 and im["naturalHeight"]>0 and im["path"]==("/art/low-orbit.jpg" if i==0 else "/art/live-ocean.jpg")
                required_node(im,panel_rect)
            else:assert not p["images"]
        else:
            assert not c["panel"] or not c["panel"]["visible"],"inactive panel exposed"
            if side=="kinora":assert c["panel"] and c["panel"]["inert"] and c["panel"]["ariaHidden"]=="true"
        if side=="official" and not forced:assert c["ready"] and c["canvas"] and c["canvas"]["count"]>0 and c["fallbackVisible"]==0
        if side=="kinora":assert not c["canvasPresent"] and c["canvas"] is None
        if c["canvas"]:
            cv=c["canvas"]
            assert type(cv["width"]) is int and type(cv["height"]) is int and cv["width"]>0 and cv["height"]>0 and cv["width"]*cv["height"]<=2_000_000
            assert type(cv["count"]) is int and 0<cv["count"]<=cv["width"]*cv["height"] and len(cv["sha256"])==64
            assert within(rect(cv["alpha"]),rect(cv["rect"]),.01) and within(cv["alpha"],screen,0),"actual required card paint clipped"
            clip_contains(cv["alpha"],cv["clips"])
    controls=v["controls"]
    if expected is None:assert not controls
    else:
        assert [c["label"] for c in controls]==spec["controls"]
        enabled=[i for i in range(len(spec["labels"])) if i not in spec["disabled"]]
        pos=enabled.index(expected);assert [c["disabled"] for c in controls]==[pos==0,pos==len(enabled)-1,False]
        for i,c in enumerate(controls):
            r=rect(c["rect"]);assert within(r,screen) and within(r,v["root"]);clip_contains(r,c["clips"])
            for k in c["icons"]:required_node(k,r)
            assert c["hit"] or c["disabled"]
            assert all(not overlap(r,p) for p in boxes) and all(not overlap(r,p["rect"]) for p in controls[:i])
            if side=="kinora":assert r["right"]-r["left"]>=44 and r["bottom"]-r["top"]>=44
            if c["canvas"]:
                assert within(rect(c["canvas"]["alpha"]),screen,0) and within(c["canvas"]["alpha"],c["canvas"]["rect"],.01)
                clip_contains(c["canvas"]["alpha"],c["canvas"]["clips"])
            if side=="official" and not forced:assert c["ready"] and c["canvas"] and c["canvas"]["count"]>0
    # Whole original viewport: required card/control paint and scene context
    # remain unscaled and never a clipped panel-only crop.
    return [0,0,w,h]

SAMPLE=r"""(root,p)=>{
 const visible=n=>{if(!n||!n.isConnected||!n.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true}))return false;for(let a=n;a&&a instanceof Element;a=a.parentElement){const s=getComputedStyle(a);if(s.visibility!=='visible'||s.display==='none'||+s.opacity===0||s.contentVisibility==='hidden')return false}return [...n.getClientRects()].some(r=>r.width>0&&r.height>0)};
 const box=n=>{const r=n.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom}};
 const ranges=n=>{const w=document.createTreeWalker(n,NodeFilter.SHOW_TEXT),rs=[];let t;while(t=w.nextNode()){if(!t.textContent.trim()||!visible(t.parentElement)||t.parentElement.closest('[aria-hidden=true]'))continue;const range=document.createRange();range.selectNodeContents(t);for(const r of range.getClientRects())if(r.width&&r.height)rs.push({rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},clips:clips(t.parentElement,true)})}return rs};
 const clips=(n,includeSelf=false)=>{const result=[];for(let a=includeSelf?n:n.parentElement;a;a=a.parentElement){const s=getComputedStyle(a),x=['hidden','clip','auto','scroll'].includes(s.overflowX),y=['hidden','clip','auto','scroll'].includes(s.overflowY);const m=s.transform==='none'?null:new DOMMatrixReadOnly(s.transform);if(m&&(Math.abs(m.b)>1e-6||Math.abs(m.c)>1e-6||!m.is2D||m.a<=0||m.d<=0))throw Error('unqualified transformed ancestor');if(!x&&!y)continue;if(a===document.scrollingElement){result.push({x,y,rect:{left:0,top:0,right:document.documentElement.clientWidth,bottom:document.documentElement.clientHeight}});continue}const r=a.getBoundingClientRect();if(!a.offsetWidth||!a.offsetHeight)throw Error('empty clipping ancestor');const sx=r.width/a.offsetWidth,sy=r.height/a.offsetHeight;result.push({x,y,rect:{left:r.left+a.clientLeft*sx,top:r.top+a.clientTop*sy,right:r.left+(a.clientLeft+a.clientWidth)*sx,bottom:r.top+(a.clientTop+a.clientHeight)*sy}})}return result};
 const nodeBox=n=>({rect:box(n),clips:clips(n)});
 const hit=n=>{const r=n.getBoundingClientRect();return n.contains(document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2))};
 const ids=[...document.querySelectorAll('[id]')];const matches=id=>ids.filter(n=>n.id===id);
 const canvases=(owner,expected)=>{const list=[...owner.querySelectorAll(':scope > canvas')];if(list.length!==(expected?1:0)||(expected&&list[0]!==expected))throw Error('exact renderer occurrence changed');
  if(!expected||!visible(expected)||!expected.width||!expected.height)return null;const c=expected;if(c.width*c.height>2000000)throw Error('actual canvas bound exceeded');const q=box(c),s=getComputedStyle(c),dpr=Math.min(devicePixelRatio||1,2);
  if(c.width!==Math.max(2,Math.round(parseFloat(s.width)*dpr))||c.height!==Math.max(2,Math.round(parseFloat(s.height)*dpr)))throw Error('actual canvas size mismatch');
  const ctx=c.getContext('2d');if(!ctx)throw Error('actual canvas unreadable');const bytes=ctx.getImageData(0,0,c.width,c.height).data;let count=0,l=c.width,t=c.height,r=-1,b=-1;
  for(let i=3;i<bytes.length;i+=4)if(bytes[i]){count++;const px=(i-3)/4,x=px%c.width,y=Math.floor(px/c.width);l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)}if(!count)return null;
  let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));const sx=(q.right-q.left)/c.width,sy=(q.bottom-q.top)/c.height;
  return {width:c.width,height:c.height,count,rect:q,clips:clips(c),alpha:{left:q.left+l*sx,top:q.top+t*sy,right:q.left+(r+1)*sx,bottom:q.top+(b+1)*sy},rgba:btoa(binary)}};
 const audit=window.__accordionEvidence;if(!audit||!audit.check(p.owner)||p.activeOwner&&!audit.check(p.activeOwner)||!root.isConnected||!p.stage.isConnected||!p.stage.contains(root))throw Error('sticky actual owner retired');
 const roots=[...p.stage.querySelectorAll(p.rootSelector)];if(roots.length!==1||roots[0]!==root||(p.side==='official'&&root.closest('[role=tabpanel]')!==p.stage)||(p.side==='kinora'&&(document.querySelectorAll('[data-sample=accordion-media]').length!==1||document.querySelector('[data-sample=accordion-media]')!==p.stage)))throw Error('actual specimen root ambiguous');
 const actual=[...root.querySelectorAll(p.cardSelector)];if(actual.length!==p.cards.length||actual.some((n,i)=>n!==p.cards[i]))throw Error('actual card inventory changed');
 const cards=p.cards.map((c,i)=>{
   const h=p.headers[i],headers=[...c.querySelectorAll(p.headerSelector)];if(headers.length!==1||headers[0]!==h||!(h instanceof HTMLButtonElement))throw Error('exact native header changed');
   const label=h.textContent.trim(),expanded=h.getAttribute('aria-expanded')==='true',disabled=h.disabled||h.getAttribute('aria-disabled')==='true';
   if(label!==p.labels[i]||!['true','false'].includes(h.getAttribute('aria-expanded'))||!h.id||matches(h.id).length!==1)throw Error('actual native heading authority changed');
   const id=h.getAttribute('aria-controls'),panels=matches(id);if(!id||panels.length>1||panels.some(x=>!c.contains(x)))throw Error('actual current panel identity ambiguous');
   const panel=panels[0]??null;if(expanded&&(panel!==p.panel||!panel||panel.getAttribute('aria-labelledby')!==h.id||panel.getAttribute('role')!=='region'))throw Error('current expanded panel retired');
   const panelVisible=visible(panel),actualImages=panelVisible?[...panel.querySelectorAll('img')]:[];
   if(expanded&&(actualImages.length!==p.panelImages.length||actualImages.some((n,i)=>n!==p.panelImages[i])))throw Error('actual panel image owner retired');
   const images=actualImages.map(n=>({...nodeBox(n),visible:visible(n),path:new URL(n.currentSrc||n.src,location.href).pathname,complete:n.complete,naturalWidth:n.naturalWidth,naturalHeight:n.naturalHeight}));
   const headerVisible=visible(h);
   return {contractKey:p.keys[i],actualKey:p.side==='official'?c.getAttribute('data-glass-accordion-item'):null,label,expanded,disabled,rect:box(c),clips:clips(c),headerId:h.id,headerIdUnique:matches(h.id).length,controlsId:id,panelIdCount:panels.length,headerRect:box(h),headerClips:headerVisible?clips(h):[],headerVisible,headerHit:headerVisible&&hit(h),headerFocus:h===document.activeElement,headerFocusVisible:h.matches(':focus-visible'),headerLabelRects:headerVisible?ranges(h):[],headerIcons:headerVisible?[...h.querySelectorAll('svg')].filter(visible).map(nodeBox):[],
    panel:panel?{id:panel.id,role:panel.getAttribute('role'),labelledBy:panel.getAttribute('aria-labelledby'),visible:panelVisible,ariaHidden:panel.getAttribute('aria-hidden'),inert:panel.inert,rect:box(panel),clips:panelVisible?clips(panel):[],text:(panelVisible?panel.innerText:panel.textContent).trim().replace(/\s+/g,' '),textRects:panelVisible?ranges(panel):[],images,focused:panel===document.activeElement}:null,
    ready:c.hasAttribute('data-glass-ready'),canvasPresent:!!p.canvases[i],canvas:canvases(c,p.canvases[i]),fallbackVisible:[...c.querySelectorAll(':scope > [data-glass-fallback]')].filter(visible).length};
 });
 const eligible=[...root.querySelectorAll('button')].filter(n=>p.controlLabels.includes(n.getAttribute('aria-label'))&&visible(n));
 if(eligible.length!==p.controls.length||eligible.some(n=>!p.controls.includes(n)))throw Error('actual toolbar occurrence changed');
 const controls=p.controls.map((n,i)=>{if(n.getAttribute('aria-label')!==p.controlLabels[i]||!visible(n))throw Error('actual current toolbar changed');return {label:n.getAttribute('aria-label'),rect:box(n),disabled:n.disabled||n.getAttribute('aria-disabled')==='true',hit:hit(n),icons:[...n.querySelectorAll('svg')].filter(visible).map(nodeBox),ready:n.hasAttribute('data-glass-ready'),canvas:canvases(n,p.controlCanvases[i]),clips:clips(n),focused:n===document.activeElement}});
 const theme={theme:document.documentElement.dataset.theme??null,choice:document.documentElement.dataset.prismAppearanceChoice??null,selected:localStorage.getItem('liquid-glass-theme'),forced:matchMedia('(forced-colors: active)').matches,mediaDark:matchMedia('(prefers-color-scheme: dark)').matches,mediaLight:matchMedia('(prefers-color-scheme: light)').matches,requestedTheme:p.themeSelect?.value??null,requestedTier:p.tierSelect?.value??null,treatment:p.treatment?.value??null};
 const s=getComputedStyle(p.stage);return {route:location.pathname,theme,viewport:{width:innerWidth,height:innerHeight,doc:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,body:document.body.scrollWidth},root:box(root),stage:box(p.stage),scroll:[scrollX,scrollY],stageStyle:{inline:p.stage.getAttribute('style'),background:s.backgroundColor,texture:s.backgroundImage},forced:matchMedia('(forced-colors: active)').matches,cards,controls,output:p.output?p.output.textContent.trim():null};
}"""

def snapshot(root,args):
    v=root.evaluate(SAMPLE,args)
    for item in [*v["cards"],*v["controls"]]:
        if item["canvas"]:
            c=item["canvas"];raw=base64.b64decode(c.pop("rgba"),validate=True);assert len(raw)==4*c["width"]*c["height"]<=8_000_000;c["sha256"]=hashlib.sha256(raw).hexdigest()
    return v

def one(locator):
    locator.wait_for(state="visible",timeout=45000);assert locator.count()==1
    value=locator.element_handle();assert value;return value

def admit(page,nodes):
    return page.evaluate("""nodes=>{if(!window.__accordionEvidence){
      const records=new Map();let seq=0;const consume=rows=>{for(const row of rows)for(const removed of row.removedNodes)for(const item of records.values())if(item.ancestry.has(removed)||item.nodes.some(n=>removed===n||removed.contains?.(n)))item.retired=true};
      const observer=new MutationObserver(consume);observer.observe(document,{childList:true,subtree:true});
      window.__accordionEvidence={admit(nodes){consume(observer.takeRecords());const ancestry=new Set();for(const n of nodes){if(!n.isConnected)throw Error('cannot admit retired node');for(let a=n;a;a=a.parentNode)ancestry.add(a)}const id=++seq;records.set(id,{nodes,ancestry,retired:false});return id},check(id){consume(observer.takeRecords());const r=records.get(id);return !!r&&!r.retired&&r.nodes.every(n=>n.isConnected)}}}
      return window.__accordionEvidence.admit(nodes)}""",nodes)

def stable(page,root,args):
    prev=None;count=0
    for _ in range(120):
        s=snapshot(root,args)
        if s==prev:count+=1
        else:prev=s;count=1
        if count>=3:return s
        page.wait_for_timeout(100)
    raise AssertionError("actual accordion ownership/layout/raster did not settle")

def retain_diagnostic_screenshot(page,out,row,side,state):
    path=out/f"diagnostic-{side}-{state}-viewport.png"
    entry={"file":path.name,"captured":False}
    try:
        page.screenshot(path=str(path),animations="allow",timeout=5000)
        entry.update({"captured":True,"bytes":path.stat().st_size,"sha256":sha(path)})
    except Exception as exc:
        entry["failure"]=type(exc).__name__
    row.setdefault("diagnosticCaptures",[]).append(entry)
    return entry

def geometry_diagnostic(sample):
    return {
        "viewport":sample.get("viewport"),"root":sample.get("root"),"stage":sample.get("stage"),
        "cards":[{"key":c.get("contractKey"),"expanded":c.get("expanded"),"disabled":c.get("disabled"),
            "rect":c.get("rect"),"clips":c.get("clips"),"headerRect":c.get("headerRect"),
            "headerVisible":c.get("headerVisible"),"panel":None if not c.get("panel") else {
                "rect":c["panel"].get("rect"),"clips":c["panel"].get("clips"),"visible":c["panel"].get("visible"),
                "textRects":c["panel"].get("textRects"),"images":[{"rect":im.get("rect"),"clips":im.get("clips"),"visible":im.get("visible")} for im in c["panel"].get("images",[])]}}
            for c in sample.get("cards",[])],
        "controls":[{"label":c.get("label"),"rect":c.get("rect"),"clips":c.get("clips"),"visible":True} for c in sample.get("controls",[])]
    }

def readiness_diagnostic(page,nodes):
    return page.evaluate("""nodes=>nodes.map((e,index)=>({index,connected:e.isConnected,ready:e.hasAttribute('data-glass-ready'),
      canvases:[...e.querySelectorAll(':scope > canvas')].map(c=>{const r=c.getBoundingClientRect(),s=getComputedStyle(c);return {connected:c.isConnected,width:c.width,height:c.height,rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},display:s.display,visibility:s.visibility,opacity:s.opacity}}),
      fallbackVisible:[...e.querySelectorAll(':scope > [data-glass-fallback]')].filter(n=>n.isConnected&&n.getClientRects().length&&getComputedStyle(n).visibility==='visible'&&getComputedStyle(n).display!=='none').length}))""",nodes)

def panel_identity_diagnostic(root,args):
    return root.evaluate("""(root,p)=>p.headers.map((h,index)=>{
      const id=h.getAttribute('aria-controls'),matches=[...document.querySelectorAll('[id]')].filter(n=>n.id===id);
      return {index,label:h.textContent.trim().slice(0,48),expanded:h.getAttribute('aria-expanded'),controlsId:id,
        matches:matches.slice(0,8).map(n=>({tag:n.tagName,id:n.id,role:n.getAttribute('role'),ariaHidden:n.getAttribute('aria-hidden'),
          hidden:n.hidden,visible:!!n.getClientRects().length,inStage:p.stage.contains(n),inRoot:root.contains(n),
          ancestors:(()=>{const a=[];for(let e=n.parentElement;e&&a.length<5;e=e.parentElement)a.push({tag:e.tagName,id:e.id||null,role:e.getAttribute('role'),className:String(e.className||'').slice(0,80)});return a})()})),
        totalMatches:matches.length};
    })""",args)

def capture(page,out,row,side,state,root,args,viewport,expected,forced,scheme):
    try:
        before=stable(page,root,args)
    except Exception as exc:
        if side=="official" and "actual current panel identity ambiguous" in str(exc):
            try:row["panelIdentityDiagnostic"]={"state":state,"panels":panel_identity_diagnostic(root,args)}
            except Exception as diagnostic_exc:row["panelIdentityDiagnostic"]={"state":state,"failure":type(diagnostic_exc).__name__}
            retain_diagnostic_screenshot(page,out,row,side,state)
        raise
    try:
        bounds=validate(before,side,viewport,expected,forced,scheme)
    except AssertionError as exc:
        row["validationDiagnostic"]={"state":state,"failure":str(exc)[:240],"actual":geometry_diagnostic(before)}
        retain_diagnostic_screenshot(page,out,row,side,state)
        raise
    full=out/f"{side}-{state}-viewport.png";detail=out/f"{side}-{state}.png"
    page.screenshot(path=str(full),animations="allow")
    after=snapshot(root,args);assert after==before,"actual current accordion changed during screenshot"
    with Image.open(full) as im:
        im.load();assert im.size==tuple(viewport);im.crop(bounds).save(detail)
    row["captures"][state]={"bounds":bounds,"actual":before,"viewportSha256":sha(full),"cropSha256":sha(detail)}
    return before

def observe(e):
    e.evaluate("""e=>{if(!e.__accordionEvents){e.__accordionEvents=[];for(const type of ['pointerdown','pointerup','click','keydown'])e.addEventListener(type,v=>e.__accordionEvents.push({type,trusted:v.isTrusted,owner:v.composedPath().includes(e),detail:v.detail??null,key:v.key??null,pointerId:v.pointerId??null,pointerType:v.pointerType??null}),{capture:true,passive:true})}}""")
    return e.evaluate("e=>e.__accordionEvents.length")

def click(page,e):
    start=observe(e);b=e.bounding_box();assert b and b["width"]>0 and b["height"]>0
    x,y=b["x"]+b["width"]/2,b["y"]+b["height"]/2
    assert e.evaluate("(e,[x,y])=>e.contains(document.elementFromPoint(x,y))",[x,y])
    page.mouse.click(x,y)
    events=e.evaluate("(e,n)=>e.__accordionEvents.slice(n)",start)
    ev=[v for v in events if v["trusted"] and v["owner"]];assert [v["type"] for v in ev]==["pointerdown","pointerup","click"] and ev[0]["pointerId"]==ev[1]["pointerId"]==ev[2]["pointerId"] and ev[2]["detail"]==1
    return ev

def key_activate(page,e,key):
    assert e.evaluate("e=>e===document.activeElement&&e.matches(':focus-visible')")
    start=observe(e);page.keyboard.press(key)
    events=e.evaluate("(e,n)=>e.__accordionEvents.slice(n)",start)
    assert any(v["type"]=="keydown" and v["trusted"] and v["owner"] and v["key"]==(" " if key=="Space" else key) for v in events)
    assert len([v for v in events if v["type"]=="click" and v["trusted"] and v["owner"] and v["detail"]==0])==1
    return events

def compose(out,state):
    with Image.open(out/f"official-{state}.png") as aa,Image.open(out/f"kinora-{state}.png") as bb:
        a=aa.convert("RGB");b=bb.convert("RGB");w=max(300,a.width,b.width);h=max(a.height,b.height)
        board=Image.new("RGB",(2*w+48,h+65),"#20242a");d=ImageDraw.Draw(board)
        d.text((16,12),"Liquid Glass original pills",fill="white");d.text((w+32,12),"Kinora expanding media cards",fill="white")
        board.paste(a,(16+(w-a.width)//2,40));board.paste(b,(w+32+(w-b.width)//2,40));board.save(out/f"{state}-side-by-side.png")

def run_case(browser,out,report,checkpoint,side,viewport,scheme,forced):
    row={"captures":{},"steps":[],"blocked":[],"expectedBlocked":[],"errors":[],"functional":False};report["cases"][side]=row;checkpoint()
    ctx=browser.new_context(viewport={"width":viewport[0],"height":viewport[1]},device_scale_factor=1,color_scheme=scheme,forced_colors="active" if forced else "none",service_workers="block",locale="en-GB")
    def route(req):
        u=urlparse(req.request.url)
        if f"{u.scheme}://{u.netloc}"==ORIGINS[side] or u.scheme in ("data","blob","about"):req.continue_()
        else:(row["expectedBlocked"] if side=="official" and req.request.url in KNOWN_BLOCKED else row["blocked"]).append(req.request.url);req.abort("blockedbyclient")
    ctx.route("**/*",route)
    def websocket(ws):
        u=urlparse(ws.url)
        if u.scheme=="ws" and u.netloc==urlparse(ORIGINS[side]).netloc:ws.connect_to_server()
        else:row["blocked"].append(ws.url);ws.close(code=1008,reason="external forbidden")
    ctx.route_web_socket("**/*",websocket)
    if side=="official":ctx.add_init_script(f"localStorage.setItem('liquid-glass-theme','{scheme}')")
    page=ctx.new_page();page.on("pageerror",lambda err:row["errors"].append(str(err)))
    spec=SOURCE[side];themeSelect=tierSelect=treatment=None
    try:
        page.goto(ORIGINS[side]+spec["route"],wait_until="domcontentloaded",timeout=60000)
        if side=="official":
            # The docs UI hides its source-filename badge at mobile widths.
            # The pinned demo blob is verified by clean() before launch; qualify
            # the visible fixture through its actual tabpanel and native labels.
            stage=page.get_by_role("tabpanel").filter(has=page.get_by_role("button",name=spec["labels"][0],exact=True))
            stage_owner=one(stage)
        else:
            theme="light" if scheme=="light" else "dim-charcoal"
            themeLocator=page.get_by_label("Lab theme");tierLocator=page.get_by_label("Material tier")
            themeLocator.select_option(theme);tierLocator.select_option("full")
            themeSelect=one(themeLocator);tierSelect=one(tierLocator)
            page.wait_for_function("v=>document.documentElement.dataset.prismAppearanceChoice===v",arg=theme)
            stage=page.locator(spec["demo"]);stage_owner=one(stage)
            treatment=one(stage.get_by_label("Accordion treatment"))
        row["theme"]=page.evaluate("""([theme,tier,treatment])=>({theme:document.documentElement.dataset.theme??null,choice:document.documentElement.dataset.prismAppearanceChoice??null,selected:localStorage.getItem('liquid-glass-theme'),forced:matchMedia('(forced-colors: active)').matches,mediaDark:matchMedia('(prefers-color-scheme: dark)').matches,mediaLight:matchMedia('(prefers-color-scheme: light)').matches,requestedTheme:theme?.value??null,requestedTier:tier?.value??null,treatment:treatment?.value??null})""",[themeSelect,tierSelect,treatment])
        verify_theme(row["theme"],side,scheme,forced)
        root=one(stage.locator(spec["root"]));root.scroll_into_view_if_needed();page.mouse.move(1,1)
        cards=root.query_selector_all(spec["card"]);assert len(cards)==len(spec["keys"])
        headers=[c.query_selector(spec["header"]) for c in cards];assert all(headers)
        canvases=[c.query_selector(":scope > canvas") for c in cards]
        output=stage_owner.query_selector('output[aria-label="Selected media accordion item"]') if side=="kinora" else None
        owner=admit(page,[stage_owner,root,*cards,*headers,*[c for c in canvases if c],*([output] if output else []),*[n for n in (themeSelect,tierSelect,treatment) if n]])
        common={"side":side,"stage":stage_owner,"rootSelector":spec["root"],"cardSelector":spec["card"],"headerSelector":spec["header"],"labels":spec["labels"],"keys":spec["keys"],"controlLabels":spec["controls"],"cards":cards,"headers":headers,"canvases":canvases,"output":output,"owner":owner,"themeSelect":themeSelect,"tierSelect":tierSelect,"treatment":treatment}
        def scope(index):
            page.wait_for_function("""([headers,index])=>headers.every((h,i)=>h.isConnected&&h.getAttribute('aria-expanded')===(i===index?'true':'false'))""",arg=[headers,index],timeout=12000)
            if index is None:
                page.wait_for_function("""([root,labels])=>![...root.querySelectorAll('button')].some(n=>labels.includes(n.getAttribute('aria-label'))&&!n.closest('[inert]')&&n.getClientRects().length&&+getComputedStyle(n.parentElement).opacity>0)""",arg=[root,spec["controls"]],timeout=12000)
                return {**common,"panel":None,"panelImages":[],"controls":[],"controlCanvases":[],"activeOwner":None}
            panel_id=headers[index].get_attribute("aria-controls");assert panel_id
            page.wait_for_function("e=>{const p=document.getElementById(e.getAttribute('aria-controls'));return !!p&&p.isConnected}",arg=headers[index],timeout=12000)
            panel=headers[index].evaluate_handle("e=>document.getElementById(e.getAttribute('aria-controls'))").as_element()
            assert panel and panel.evaluate("e=>e.isConnected&&e.getAttribute('role')==='region'")
            panel.wait_for_element_state("visible",timeout=12000)
            controls=[one(stage.get_by_role("button",name=name,exact=True)) for name in spec["controls"]]
            controlCanvases=[c.query_selector(":scope > canvas") for c in controls]
            if side=="official" and not forced:
                try:
                    page.wait_for_function("nodes=>nodes.every(e=>e.hasAttribute('data-glass-ready'))",arg=controls,timeout=12000)
                except Exception as exc:
                    row["rendererReadinessDiagnostic"]={"state":"open-controls","failure":type(exc).__name__,"controls":readiness_diagnostic(page,controls)}
                    retain_diagnostic_screenshot(page,out,row,side,"open-controls-renderer-readiness");checkpoint()
                    raise
            if side=="kinora" and index in (0,1):page.wait_for_function("e=>{let i=e.querySelector('img');return i&&i.complete&&i.naturalWidth>0}",arg=panel,timeout=12000)
            images=panel.query_selector_all("img")
            token=admit(page,[panel,*images,*controls,*[c for c in controlCanvases if c]])
            for image in images:assert image.evaluate("async e=>{await e.decode();return e.isConnected&&e.complete&&e.naturalWidth>0}")
            return {**common,"panel":panel,"panelImages":images,"controls":controls,"controlCanvases":controlCanvases,"activeOwner":token}
        def take(state,index,args):
            assert active_for(side,state)==index
            # Keep the complete comparison component in the real viewport. The
            # docs page otherwise leaves the expanded card below the fold and
            # the official glass renderer correctly defers offscreen canvases.
            framing=page.evaluate("""(e,t)=>{window.scrollBy(0,e.getBoundingClientRect().top-t);const r=e.getBoundingClientRect();
              return {top:r.top,bottom:r.bottom,height:innerHeight}}""",root,120)
            assert framing["top"]>=0 and framing["bottom"]<=framing["height"],{"state":state,"rootViewport":framing}
            if side=="official" and not forced:
                try:
                    page.wait_for_function("cards=>cards.every(c=>c.hasAttribute('data-glass-ready'))",arg=cards,timeout=12000)
                except Exception as exc:
                    row["rendererReadinessDiagnostic"]={"state":state,"failure":type(exc).__name__,"cards":readiness_diagnostic(page,cards)}
                    retain_diagnostic_screenshot(page,out,row,side,state+"-renderer-readiness");checkpoint()
                    raise
            s=capture(page,out,row,side,state,root,args,viewport,index,forced,scheme);checkpoint();return s
        closed=scope(None);take("closed",None,closed)
        first=headers[0]
        for _ in range(450):
            if first.evaluate("e=>e===document.activeElement"):break
            page.keyboard.press("Tab")
        assert first.evaluate("e=>e===document.activeElement&&e.matches(':focus-visible')")
        page.keyboard.press("Shift+Tab");assert not first.evaluate("e=>e===document.activeElement");root.scroll_into_view_if_needed()
        baseline=take("focus-baseline",None,closed)
        page.keyboard.press("Tab");assert first.evaluate("e=>e===document.activeElement&&e.matches(':focus-visible')")
        focused=take("keyboard-focus",None,closed)
        assert baseline["scroll"]==focused["scroll"] and baseline["stageStyle"]==focused["stageStyle"] and not baseline["cards"][0]["headerFocusVisible"] and focused["cards"][0]["headerFocusVisible"]
        with Image.open(out/f"{side}-focus-baseline-viewport.png") as a,Image.open(out/f"{side}-keyboard-focus-viewport.png") as b:
            witness=focus_edge_witness(a,b,focused["cards"][0]["headerRect"],baseline["cards"][0]["headerRect"])
        assert witness["qualified"],"actual new keyboard focus raster not visible";row["focusEdgeWitness"]=witness
        row["steps"].append({"name":"enter-first","events":key_activate(page,first,"Enter")})
        active=scope(0);opened=take("first-open",0,active)
        c=opened["cards"][0];assert (c["panel"]["focused"] if side=="official" else c["headerFocus"])
        old=baseline["cards"][0]["rect"];new=c["rect"];region=(max(0,math.floor(min(old["left"],new["left"]))),max(0,math.floor(min(old["top"],new["top"]))),min(viewport[0],math.ceil(max(old["right"],new["right"]))),min(viewport[1],math.ceil(max(old["bottom"],new["bottom"]))))
        with Image.open(out/f"{side}-focus-baseline-viewport.png") as a,Image.open(out/f"{side}-first-open-viewport.png") as b:
            changed=sum(max(px)>=12 for px in ImageChops.difference(a.crop(region).convert("RGB"),b.crop(region).convert("RGB")).getdata())
        assert changed>64,"actual opened card raster unchanged";row["openPaintWitness"]={"bounds":list(region),"changedPixels":changed}
        assert c["rect"]["bottom"]-c["rect"]["top"]>baseline["cards"][0]["rect"]["bottom"]-baseline["cards"][0]["rect"]["top"]+4,"actual card did not expand"
        row["steps"].append({"name":"next","events":click(page,active["controls"][1])})
        active=scope(1);s=take("next-open",1,active);assert (s["controls"][1]["focused"] if side=="official" else s["cards"][1]["headerFocus"])
        row["steps"].append({"name":"next-again","events":click(page,active["controls"][1])})
        index=2 if side=="official" else 3;active=scope(index);s=take("third-open",index,active);assert (s["controls"][1]["focused"] if side=="official" else s["cards"][index]["headerFocus"])
        row["steps"].append({"name":"previous","events":click(page,active["controls"][0])})
        active=scope(1);s=take("previous-open",1,active);assert (s["controls"][0]["focused"] if side=="official" else s["cards"][1]["headerFocus"])
        row["steps"].append({"name":"close","events":click(page,active["controls"][2])})
        closed=scope(None);page.wait_for_function("e=>document.activeElement===e",arg=headers[1],timeout=12000)
        take("close-button",None,closed)
        # Return to the same exact native header by keyboard before Space.
        page.keyboard.press("Shift+Tab");assert not headers[1].evaluate("e=>e===document.activeElement")
        page.keyboard.press("Tab");assert headers[1].evaluate("e=>e===document.activeElement&&e.matches(':focus-visible')")
        row["steps"].append({"name":"space-reopen","events":key_activate(page,headers[1],"Space")})
        active=scope(1)
        current=active["panel"] if side=="official" else headers[1]
        page.wait_for_function("e=>document.activeElement===e",arg=current,timeout=12000)
        start=observe(current);page.keyboard.press("Escape")
        ev=current.evaluate("(e,n)=>e.__accordionEvents.slice(n)",start)
        assert any(v["type"]=="keydown" and v["key"]=="Escape" and v["trusted"] and v["owner"] for v in ev)
        row["steps"].append({"name":"escape","events":ev})
        closed=scope(None);page.wait_for_function("e=>e===document.activeElement",arg=headers[1],timeout=12000)
        if side=="kinora":
            start=observe(headers[1]);page.keyboard.press("ArrowDown");assert headers[3].evaluate("e=>e===document.activeElement") and all(h.get_attribute("aria-expanded")=="false" for h in headers)
            arrow=headers[1].evaluate("(e,n)=>e.__accordionEvents.slice(n)",start);assert any(v["type"]=="keydown" and v["key"]=="ArrowDown" and v["trusted"] and v["owner"] for v in arrow)
            start=observe(headers[3]);page.keyboard.press("Home");assert first.evaluate("e=>e===document.activeElement") and all(h.get_attribute("aria-expanded")=="false" for h in headers)
            home=headers[3].evaluate("(e,n)=>e.__accordionEvents.slice(n)",start);assert any(v["type"]=="keydown" and v["key"]=="Home" and v["trusted"] and v["owner"] for v in home)
            row["disabledKeyboardSkip"]={"arrow":arrow,"home":home}
        take("escape-closed",None,closed);row["functional"]=True
    except Exception as err:row["failure"]=repr(err);row["traceback"]=traceback.format_exc(limit=6);report["failures"].append({"side":side,"failure":repr(err)})
    finally:
        if row["blocked"] or row["errors"]:report["failures"].append({"side":side,"blocked":row["blocked"],"errors":row["errors"]})
        ctx.close();checkpoint()

def verify_group(root,commit,run_id,attempt,scheme,width,provisional=False):
    viewport=(width,844 if width==390 else 900);forced=scheme=="forced";required=files()
    r=json.loads((root/"accordion-comparison-report.json").read_text())
    verify_group_identity(r,commit,run_id,attempt,scheme,viewport,required,provisional)
    media_scheme="dark" if scheme=="dark" else "light"
    assert set(r["artifactSha256"])==set(required)=={p.name for p in root.glob("*.png")} and set(r["cases"])==set(SIDES)
    for side in SIDES:
        row=r["cases"][side];assert row["functional"] and not row["blocked"] and not row["errors"] and set(row["captures"])==set(STATES)
        verify_theme(row["theme"],side,media_scheme,forced)
        assert [x["name"] for x in row["steps"]]==["enter-first","next","next-again","previous","close","space-reopen","escape"]
        for step in row["steps"]:
            events=[v for v in step["events"] if v["trusted"] and v["owner"]]
            if step["name"] in ("next","next-again","previous","close"):
                assert [v["type"] for v in events]==["pointerdown","pointerup","click"] and events[0]["pointerId"]==events[1]["pointerId"]==events[2]["pointerId"] and events[2]["detail"]==1
            else:
                key={"enter-first":"Enter","space-reopen":" ","escape":"Escape"}[step["name"]]
                assert any(v["type"]=="keydown" and v["key"]==key for v in events)
                if key!="Escape":assert len([v for v in events if v["type"]=="click" and v["detail"]==0])==1
        if side=="kinora":
            for name,key in (("arrow","ArrowDown"),("home","Home")):assert any(v["type"]=="keydown" and v["key"]==key and v["trusted"] and v["owner"] for v in row["disabledKeyboardSkip"][name])
        for state in STATES:
            cap=row["captures"][state];assert cap["bounds"]==validate(cap["actual"],side,viewport,active_for(side,state),forced,media_scheme)
            f=f"{side}-{state}-viewport.png";c=f"{side}-{state}.png"
            assert cap["viewportSha256"]==r["artifactSha256"][f] and cap["cropSha256"]==r["artifactSha256"][c]
            with Image.open(root/f) as a,Image.open(root/c) as b:
                a.load();b.load();assert a.format==b.format=="PNG" and a.size==b.size==viewport and a.convert("RGB").tobytes()==b.convert("RGB").tobytes()
        prior=row["captures"]["focus-baseline"]["actual"];current=row["captures"]["keyboard-focus"]["actual"]
        assert prior["scroll"]==current["scroll"] and prior["stageStyle"]==current["stageStyle"] and not prior["cards"][0]["headerFocusVisible"] and current["cards"][0]["headerFocusVisible"]
        with Image.open(root/f"{side}-focus-baseline-viewport.png") as a,Image.open(root/f"{side}-keyboard-focus-viewport.png") as b:
            witness=focus_edge_witness(a,b,current["cards"][0]["headerRect"],prior["cards"][0]["headerRect"])
        assert witness["qualified"] and witness==row["focusEdgeWitness"]
        opened=row["captures"]["first-open"]["actual"];first=opened["cards"][0];old=prior["cards"][0]["rect"];new=first["rect"]
        assert (first["panel"]["focused"] if side=="official" else first["headerFocus"]) and new["bottom"]-new["top"]>old["bottom"]-old["top"]+4
        region=(max(0,math.floor(min(old["left"],new["left"]))),max(0,math.floor(min(old["top"],new["top"]))),min(viewport[0],math.ceil(max(old["right"],new["right"]))),min(viewport[1],math.ceil(max(old["bottom"],new["bottom"]))))
        with Image.open(root/f"{side}-focus-baseline-viewport.png") as a,Image.open(root/f"{side}-first-open-viewport.png") as b:
            changed=sum(max(px)>=12 for px in ImageChops.difference(a.crop(region).convert("RGB"),b.crop(region).convert("RGB")).getdata())
        assert changed>64 and row["openPaintWitness"]=={"bounds":list(region),"changedPixels":changed}
        for state,index,control in (("next-open",1,1),("third-open",2 if side=="official" else 3,1),("previous-open",1,0)):
            s=row["captures"][state]["actual"];assert (s["controls"][control]["focused"] if side=="official" else s["cards"][index]["headerFocus"])
        assert row["captures"]["close-button"]["actual"]["cards"][1]["headerFocus"] and row["captures"]["escape-closed"]["actual"]["cards"][1 if side=="official" else 0]["headerFocus"]
    for state in STATES:
        with Image.open(root/f"{state}-side-by-side.png") as board,Image.open(root/f"official-{state}.png") as a,Image.open(root/f"kinora-{state}.png") as b:
            board.load();w=max(300,a.width,b.width);h=max(a.height,b.height);assert board.format=="PNG" and board.size==(2*w+48,h+65)
            for x,im in ((16+(w-a.width)//2,a),(w+32+(w-b.width)//2,b)):
                assert board.crop((x,40,x+im.width,40+im.height)).convert("RGB").tobytes()==im.convert("RGB").tobytes()
    for name in required:assert sha(root/name)==r["artifactSha256"][name]

def main():
    p=argparse.ArgumentParser();p.add_argument("--output");p.add_argument("--official-sha");p.add_argument("--kinora-sha",required=True);p.add_argument("--run-id",required=True);p.add_argument("--run-attempt",required=True);p.add_argument("--scheme",choices=("light","dark","forced"));p.add_argument("--width",type=int,choices=(390,1440));p.add_argument("--verify-aggregate");a=p.parse_args()
    assert len(a.kinora_sha)==40 and all(c in "0123456789abcdef" for c in a.kinora_sha) and a.run_id.isdecimal() and a.run_attempt.isdecimal()
    group=lambda s,w:f"accordion-comparison-{a.kinora_sha}-{s}-{w}-attempt-{a.run_attempt}"
    if a.verify_aggregate:
        base=Path(a.verify_aggregate);assert {d.name for d in base.iterdir()}=={group(s,w) for s in ("light","dark","forced") for w in (390,1440)}
        for s in ("light","dark","forced"):
            for w in (390,1440):
                d=base/group(s,w);reports=list(d.rglob("accordion-comparison-report.json"));assert len(reports)==1
                assert {p.resolve() for p in d.rglob("*.png")}=={(reports[0].parent/f).resolve() for f in files()}
                verify_group(reports[0].parent,a.kinora_sha,a.run_id,a.run_attempt,s,w)
        print("Six exact Accordion original-scene groups verified");return
    assert a.output and a.official_sha==UPSTREAM and a.scheme and a.width
    clean(".",a.kinora_sha);clean(".comparison-reference",UPSTREAM)
    out=Path(a.output);out.mkdir(parents=True,exist_ok=False);viewport=(a.width,844 if a.width==390 else 900);forced=a.scheme=="forced";required=files()
    report={"classification":"Genuine original expanding pills/card scenes, distinct content and native focus strategies, no superiority claim","sources":SOURCE,"sourceBlobs":SOURCE_BLOBS,"kinoraSha":a.kinora_sha,"officialSha":UPSTREAM,"runId":a.run_id,"runAttempt":a.run_attempt,"scheme":a.scheme,"viewport":viewport,"requiredFiles":required,"cases":{},"failures":[],"executionComplete":False,"complete":False,"passed":False}
    def checkpoint():
        target=out/"accordion-comparison-report.json";tmp=target.with_suffix(".tmp");tmp.write_text(json.dumps(report,indent=2)+"\n");tmp.replace(target)
    checkpoint()
    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True,chromium_sandbox=True,timeout=25000);report["browserVersion"]=browser.version
            for side in SIDES:run_case(browser,out,report,checkpoint,side,viewport,"dark" if a.scheme=="dark" else "light",forced)
            browser.close()
        for state in STATES:
            if all(state in report["cases"][side]["captures"] for side in SIDES):compose(out,state)
            checkpoint()
        clean(".",a.kinora_sha);clean(".comparison-reference",UPSTREAM);report["executionComplete"]=True
        inventory_complete=all(row["functional"] and set(row["captures"])==set(STATES) for row in report["cases"].values()) and set(report["cases"])==set(SIDES) and set(required)=={p.name for p in out.glob("*.png")}
        if inventory_complete:report["artifactSha256"]={name:sha(out/name) for name in required}
        if not inventory_complete:report["failures"].append("exact required state inventory incomplete")
    except Exception as error:report["failures"].append({"runner":repr(error),"traceback":traceback.format_exc(limit=6)})
    finally:checkpoint()
    if report["executionComplete"] and not report["failures"]:
        try:
            verify_group(out,a.kinora_sha,a.run_id,a.run_attempt,a.scheme,a.width,provisional=True)
            # The sole positive receipt is atomically published only after
            # independent exact source, geometry, native input and PNG checks.
            report["passed"]=report["complete"]=True
        except Exception as error:report["failures"].append({"inventory":repr(error)})
        checkpoint()
    raise SystemExit(0 if report["passed"] else 1)

if __name__=="__main__":main()
