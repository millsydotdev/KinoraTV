#!/usr/bin/env python3
"""Original GlassBadge New vs Kinora PrismBadge Live; distinct published variants."""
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
from play_contrast_witness import browser_color_receipt, contrast, exact_core_witness

UPSTREAM="38ed8b9b2792e80cc6878230f395318a9c1d4d61"
DEMO="162baa1fec83e2d6e6c65f8c50ad945d04250cc1"
COMPONENT="ec26e2d10f03c79d49b631d08d42593e207c7b84"
SIDES=("official","kinora")
ORIGINS={"official":"http://127.0.0.1:4202","kinora":"http://127.0.0.1:4201"}
KNOWN_BLOCKED={
 "https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap",
 "https://v.akalan.dev/_v/s.js",
 "https://api.github.com/repos/bilalgursen/liquid-glass",
}
SOURCE={"official":{"route":"/light-lab","specimen":"Badge section, unmodified glass-badge-basic.tsx","label":"New","kind":"decorative flowing short-word badge"},
        "kinora":{"route":"/prism-controls-lab.html","specimen":"Playback controls heading, existing PrismBadge tone=live","label":"Live","kind":"static broadcast status"}}
KINORA_NEW_SOURCE={"route":"/prism-controls-lab.html","specimen":"DEV stock-glass-badge-new card fixture","label":"New","kind":"decorative CSS-flowing short-word badge; not a production status"}

def kinora_source(specimen):
    return KINORA_NEW_SOURCE if specimen=="new" else SOURCE["kinora"]

def animated_bracket(side,state,specimen="live"):
    return state!="reduced" and (side=="official" or side=="kinora" and specimen=="new")

def states(forced):
    return ("reduced",) if forced else ("moving-a","moving-b","hover","reduced")

def expected_files(forced):
    names=[f"{side}-{state}{suffix}.png" for side in SIDES for state in states(forced) for suffix in ("","-viewport")]
    names += [f"{state}-side-by-side.png" for state in states(forced)]
    names += [f"kinora-reduced-contrast-{phase}.png" for phase in ("backing","black","white","restored")]
    assert len(names)==len(set(names))==(9 if forced else 24)
    return names

def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def clean(path,commit):
    git=lambda *a:subprocess.check_output(["git","-C",path,*a],text=True).strip()
    assert git("rev-parse","HEAD")==commit and not git("status","--porcelain","--untracked-files=no")
    assert not git("ls-files","--others","--exclude-standard","--","src","scripts","package.json","package-lock.json","pnpm-lock.yaml","vite.config.ts")
    if path==".comparison-reference":
        assert git("rev-parse",commit+":src/docs/demos/glass-badge-basic.tsx")==DEMO
        assert git("rev-parse",commit+":src/components/liquid-glass/glass-badge.tsx")==COMPONENT

def finite_rect(r):
    assert all(type(r[k]) in (float,int) and math.isfinite(r[k]) for k in ("left","top","right","bottom"))
    assert r["right"]>r["left"] and r["bottom"]>r["top"]
    return r

def within(a,b,eps=0):
    return a["left"]>=b["left"]-eps and a["top"]>=b["top"]-eps and a["right"]<=b["right"]+eps and a["bottom"]<=b["bottom"]+eps

def clip_contains(r,clips):
    for clip in clips:
        box=finite_rect(clip["rect"])
        if clip["x"]:assert r["left"]>=box["left"]-.01 and r["right"]<=box["right"]+.01,"actual ancestor clips required width"
        if clip["y"]:assert r["top"]>=box["top"]-.01 and r["bottom"]<=box["bottom"]+.01,"actual ancestor clips required height"


def bounds(s,viewport,moving=False):
    w,h=viewport;screen={"left":0,"top":0,"right":w,"bottom":h}
    vp=s["viewport"];assert vp["width"]==w and vp["height"]==h and vp["doc"]==vp["client"] and vp["body"]<=vp["client"]<=w
    r=finite_rect(s["host"]);assert within(r,screen) and r["right"]-r["left"]>=20 and r["bottom"]-r["top"]>=16
    stage=finite_rect(s["stage"]);assert within(r,stage,.5)
    clip_contains(r,s["ancestorClips"])
    assert s["label"] in ("New","Live") and s["noninteractive"] is True
    if s["visibleLabel"]:
        assert s["labelRects"] and all(within(finite_rect(q),r,.5) for q in s["labelRects"])
    c=s["canvas"]
    if c:
        assert type(c["width"]) is int and type(c["height"]) is int and c["width"]>0 and c["height"]>0 and c["width"]*c["height"]<=2_000_000
        assert type(c["count"]) is int and 0<c["count"]<=c["width"]*c["height"] and len(c["sha256"])==64
        assert within(finite_rect(c["alpha"]),finite_rect(c["rect"]),.01) and within(c["alpha"],screen),"actual optical badge paint clipped"
        clip_contains(c["alpha"],s["ancestorClips"])
        if moving:
            # End-point alpha cannot prove an intermediate moving frame. Its
            # entire possible canvas envelope must be on-screen and unclipped.
            assert within(c["rect"],screen),"moving canvas envelope clipped by viewport"
            clip_contains(c["rect"],s["ancestorClips"])
        r={k:(min(r[k],c["alpha"][k]) if k in ("left","top") else max(r[k],c["alpha"][k])) for k in r}
    return [math.floor(r["left"]),math.floor(r["top"]),math.ceil(r["right"]),math.ceil(r["bottom"])]

def qualify_render(v,side,forced,specimen="live"):
    assert v["forced"] is forced
    if side=="kinora":
        expected=kinora_source(specimen)["label"]
        assert v["label"]==expected and v["canvasPresent"] is False and v["canvas"] is None and v["ready"] is False and not v["fallbacks"] and v["visibleLabel"] is True
        if specimen=="new":assert v["decorativeFlow"]["running"] is (not v["reduced"] and not forced),"actual CSS decorative flow lifecycle differs from motion preference"
        return "kinora-native-decorative-css" if specimen=="new" else "kinora-native-static"
    assert side=="official" and v["label"]=="New"
    canvas=v["canvas"]
    if v["ready"] is True and v["canvasPresent"] is True and canvas and canvas["count"]>0 and not v["fallbacks"]:
        return "official-ready-optical"
    assert forced,"ordinary official rendered canvas missing, empty or fallback visible"
    assert v["ready"] is False and canvas is None and v["reduced"] is True and len(v["fallbacks"])==1,"forced official render is not one actual centered fallback"
    f=v["fallbacks"][0];host=finite_rect(v["host"])
    assert f["text"]=="New" and f["ariaHidden"]=="true" and f["marquee"] is False and f["textAlign"]=="center" and f["directText"] is True
    assert within(finite_rect(f["rect"]),host,.5) and len(f["textRects"])==1
    r=finite_rect(f["textRects"][0]);assert within(r,f["rect"],.5) and within(r,host,.5)
    assert abs((r["left"]+r["right"])-(host["left"]+host["right"]))<=2,"actual fallback text not centered"
    return "official-actual-centered-dom-fallback"


def pixel_change(a,b,box):
    assert a.size==b.size
    return sum(max(v)>=12 for v in ImageChops.difference(a.crop(box).convert("RGB"),b.crop(box).convert("RGB")).getdata())

def restoration_diff(actual,restored,bounds):
    """Record exact full-frame and badge-ROI deltas without relaxing ROI equality."""
    a=actual.convert("RGB");b=restored.convert("RGB");assert a.size==b.size
    l,t,r,bot=bounds;assert 0<=l<r<=a.width and 0<=t<bot<=a.height
    full=ImageChops.difference(a,b);crop=ImageChops.difference(a.crop(bounds),b.crop(bounds))
    changed=lambda im:sum(any(pixel) for pixel in im.getdata())
    full_box=full.getbbox();crop_box=crop.getbbox()
    full_changed=changed(full);badge_changed=changed(crop)
    return {"fullChangedPixels":full_changed,"fullDiffBounds":None if full_box is None else [full_box[0],full_box[1],full_box[2]-1,full_box[3]-1],
            "badgeChangedPixels":badge_changed,
            "badgeDiffBounds":None if crop_box is None else [crop_box[0]+l,crop_box[1]+t,crop_box[2]-1+l,crop_box[3]-1+t],
            "outsideBadgeChangedPixels":full_changed-badge_changed,
            "fullViewportRestored":full_changed==0,"badgeCropRestored":badge_changed==0,
            "originalFullViewportWitness":"PASS" if full_changed==0 else "FAIL"}

def sample_contrast(image,host,ink):
    """Conservative local raster sample, not glyph reconstruction/WCAG certification.
    Only actual near-ink pixels in the central label zone with independently
    different adjacent backing qualify. No rim, shadow or CSS-only ratio.
    """
    im=image.convert("RGB");r=finite_rect(host)
    l,t,rr,b=[math.ceil(r["left"]+5),math.ceil(r["top"]+3),math.floor(r["right"]-5),math.floor(r["bottom"]-3)]
    assert 0<=l<rr<=im.width and 0<=t<b<=im.height
    scores=[]
    for y in range(t,b):
        for x in range(l,rr):
            fg=im.getpixel((x,y))
            if max(abs(a-b) for a,b in zip(fg,ink))>18:continue
            candidates=[]
            for dx,dy in ((-2,0),(2,0),(0,-2),(0,2),(-3,0),(3,0),(0,-3),(0,3)):
                xx,yy=x+dx,y+dy
                if l<=xx<rr and t<=yy<b:
                    bg=im.getpixel((xx,yy))
                    if max(abs(a-b) for a,b in zip(bg,ink))>=45:candidates.append(contrast(fg,bg))
            if candidates:scores.append(min(candidates))
    return {"method":"actual central near-ink pixels versus local differentiated backing samples; not full glyph coverage or WCAG certification",
            "qualifiedPixels":len(scores),"worstUnrounded":min(scores) if scores else None,"below4_5":sum(v<4.5 for v in scores)}

SAMPLE=r"""(e,p)=>{
 const visible=n=>{for(let x=n;x&&x instanceof Element;x=x.parentElement){const s=getComputedStyle(x);if(s.display==='none'||s.visibility!=='visible'||+s.opacity===0||s.contentVisibility==='hidden')return false}return true};
 const visibleBox=n=>visible(n)&&typeof n.checkVisibility==='function'&&n.checkVisibility({checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true})&&[...n.getClientRects()].some(r=>r.width>0&&r.height>0);
 const rect=n=>{const r=n.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom}};
 if(!window.__badgeOwner.check(p.owner)||!e.isConnected||!p.stage.isConnected||!p.stage.contains(e)||!visible(e)||(p.side==='official'?e.offsetParent:e.parentElement)!==p.parent)throw Error('exact original badge owner retired');
 const stages=p.side==='official'?[...document.querySelectorAll('section')].filter(s=>[...s.querySelectorAll(':scope > h2')].some(h=>h.textContent.trim()==='Badge')):p.kinoraSpecimen==='new'?[...document.querySelectorAll('[data-sample="stock-glass-badge-new"]')]:[...document.querySelectorAll('[aria-labelledby="kp-lab-controls"]')];
 if(stages.length!==1||stages[0]!==p.stage)throw Error('exact specimen stage changed');
 const candidates=[...p.stage.querySelectorAll(p.selector)].filter(x=>p.side==='official'||p.kinoraSpecimen==='new'?x.querySelector('.sr-only,.kp-lab-stock-new-badge-label')?.textContent.trim()==='New':x.querySelector('.ds-badge-text')?.textContent.trim()==='Live');
 if(candidates.length!==1||candidates[0]!==e)throw Error('current badge ambiguous');
 const label=p.side==='official'?e.querySelector('.sr-only'):p.kinoraSpecimen==='new'?e.querySelector('.kp-lab-stock-new-marquee-item:first-child > span:first-child'):e.querySelector('.ds-badge-text');
 if(label!==p.label||!label.isConnected||label.textContent.trim()!==p.text)throw Error('current label changed');
 const cs=getComputedStyle(e),stage=getComputedStyle(p.stage),textStyle=getComputedStyle(label);
 const ancestorClips=[];
 for(let a=e.parentElement;a;a=a.parentElement){const s=getComputedStyle(a),x=['hidden','clip','scroll','auto'].includes(s.overflowX),y=['hidden','clip','scroll','auto'].includes(s.overflowY);
   const m=s.transform==='none'?null:new DOMMatrixReadOnly(s.transform);if(m&&(Math.abs(m.b)>1e-6||Math.abs(m.c)>1e-6||!m.is2D||m.a<=0||m.d<=0))throw Error('unqualified transformed ancestor');
   if(!x&&!y)continue;
   if(a===document.scrollingElement){ancestorClips.push({x,y,rect:{left:0,top:0,right:document.documentElement.clientWidth,bottom:document.documentElement.clientHeight}});continue}
   const q=a.getBoundingClientRect();if(!a.offsetWidth||!a.offsetHeight)throw Error('empty clipping ancestor');const sx=q.width/a.offsetWidth,sy=q.height/a.offsetHeight;
   ancestorClips.push({x,y,rect:{left:q.left+a.clientLeft*sx,top:q.top+a.clientTop*sy,right:q.left+(a.clientLeft+a.clientWidth)*sx,bottom:q.top+(a.clientTop+a.clientHeight)*sy}})}
 const actual=[...e.querySelectorAll(':scope > canvas')];if(actual.length!==(p.canvas?1:0)||(p.canvas&&actual[0]!==p.canvas))throw Error('current canvas occurrence changed');
 const c=p.canvas;
 let canvas=null;
 if(c&&visible(c)&&c.width&&c.height){
   if(c.width*c.height>2000000)throw Error('canvas bound exceeded');
   const q=rect(c),style=getComputedStyle(c),dpr=Math.min(devicePixelRatio||1,2);
   const expected={width:Math.max(2,Math.round(parseFloat(style.width)*dpr)),height:Math.max(2,Math.round(parseFloat(style.height)*dpr))};
   if(c.width!==expected.width||c.height!==expected.height)throw Error('current canvas size changed: '+JSON.stringify({intrinsic:{width:c.width,height:c.height},css:{width:style.width,height:style.height},dpr,expected,forced:matchMedia('(forced-colors: active)').matches,ready:e.hasAttribute('data-glass-ready')}));
   const context=c.getContext('2d');if(!context)throw Error('actual canvas not readable');
   const data=context.getImageData(0,0,c.width,c.height).data;
   let count=0,l=c.width,t=c.height,r=-1,b=-1;
   for(let i=3;i<data.length;i+=4)if(data[i]){const px=(i-3)/4,x=px%c.width,y=Math.floor(px/c.width);count++;l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)}
   if(count){let binary='';for(let i=0;i<data.length;i+=32768)binary+=String.fromCharCode(...data.subarray(i,i+32768));
     const sx=(q.right-q.left)/c.width,sy=(q.bottom-q.top)/c.height;
     canvas={width:c.width,height:c.height,count,rect:q,alpha:{left:q.left+l*sx,top:q.top+t*sy,right:q.left+(r+1)*sx,bottom:q.top+(b+1)*sy},rgba:btoa(binary)}}
 }
 const visibleText=p.side==='kinora'&&p.kinoraSpecimen==='new'?e.querySelector('.kp-lab-stock-new-marquee-item:first-child > span:first-child'):label;
 const range=document.createRange();range.selectNodeContents(visibleText);
 const labelRects=p.side==='kinora'&&!(p.kinoraSpecimen==='new'&&!matchMedia('(prefers-reduced-motion: reduce)').matches&&!matchMedia('(forced-colors: active)').matches)?[...range.getClientRects()].filter(r=>r.width&&r.height).map(r=>({left:r.left,top:r.top,right:r.right,bottom:r.bottom})):[];
 const fallback=[...e.querySelectorAll('[data-glass-fallback]')].filter(visibleBox).map(x=>{const s=getComputedStyle(x),range=document.createRange();range.selectNodeContents(x);return {text:x.textContent.trim(),ariaHidden:x.getAttribute('aria-hidden'),marquee:!!x.querySelector('[data-glass-marquee]'),directText:x.childNodes.length===1&&x.firstChild.nodeType===Node.TEXT_NODE,textAlign:s.textAlign,color:s.color,rect:rect(x),textRects:[...range.getClientRects()].filter(r=>r.width&&r.height).map(r=>({left:r.left,top:r.top,right:r.right,bottom:r.bottom}))}});
 const decorativeFlow=p.kinoraSpecimen==='new'?(()=>{const n=e.querySelector('.kp-lab-stock-new-marquee');return {running:n?.dataset.flowRunning==='true',visible:n?.dataset.flowVisible==='true',transform:n?getComputedStyle(n).transform:null}})():null;
 return {viewport:{width:innerWidth,height:innerHeight,doc:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,body:document.body.scrollWidth},
 host:rect(e),stage:rect(p.stage),ancestorClips,
 stageStyle:{inline:p.stage.getAttribute('style'),background:stage.backgroundColor,texture:stage.backgroundImage},scroll:[scrollX,scrollY],
 label:p.text,visibleLabel:p.side==='kinora'&&(p.kinoraSpecimen==='new'?visibleBox(visibleText):visibleBox(label))&&(p.kinoraSpecimen==='new'&&!labelRects.length||labelRects.length>0),labelRects,noninteractive:!e.matches('button,a,input,[role=button]')&&e.tabIndex<0,
 ready:e.hasAttribute('data-glass-ready'),canvas,canvasPresent:!!c,fallbacks:fallback,decorativeFlow,
 typography:{color:p.side==='kinora'?getComputedStyle(visibleText).color:cs.color,font:cs.fontFamily,fontSize:cs.fontSize,weight:cs.fontWeight,lineHeight:cs.lineHeight,background:cs.backgroundColor,border:cs.borderTopColor,forcedAdjust:cs.forcedColorAdjust,labelForcedAdjust:getComputedStyle(visibleText).forcedColorAdjust},
 reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,forced:matchMedia('(forced-colors: active)').matches,
 actualHover:p.parent.matches(':hover')};
}"""

def snap(owner,args):
    v=owner.evaluate(SAMPLE,args)
    if v["canvas"]:
        c=v["canvas"];raw=base64.b64decode(c.pop("rgba"),validate=True)
        assert len(raw)==c["width"]*c["height"]*4<=8_000_000
        c["sha256"]=hashlib.sha256(raw).hexdigest()
    return v

def geometry(s):
    # Animation can change only the actual canvas raster during moving capture.
    # Keep exact canvas dimensions/placement; alpha/bytes separately retained.
    c=s["canvas"]
    return {**s,"canvas":None if not c else {k:c[k] for k in ("width","height","rect")}}

def settle(page,owner,args,animated):
    prev=None;stable=0
    for _ in range(90):
        s=snap(owner,args);current=geometry(s) if animated else s
        if current==prev:stable+=1
        else:prev=current;stable=1
        if stable>=3:return s
        page.wait_for_timeout(100)
    raise AssertionError("actual original badge did not settle")

def one(locator):
    locator.wait_for(state="visible",timeout=45000);assert locator.count()==1
    e=locator.element_handle();assert e
    return e

def admit(page,nodes):
    return page.evaluate("""nodes=>{
      if(!window.__badgeOwner){
        const records=new Map();let seq=0;const consume=rows=>{for(const row of rows)for(const removed of row.removedNodes)for(const item of records.values())if(item.ancestry.has(removed)||item.nodes.some(n=>removed===n||removed.contains?.(n)))item.retired=true};
        const observer=new MutationObserver(consume);observer.observe(document,{childList:true,subtree:true});
        window.__badgeOwner={admit(nodes){consume(observer.takeRecords());const ancestry=new Set();for(const n of nodes){if(!n.isConnected)throw Error('cannot admit retired node');for(let p=n;p;p=p.parentNode)ancestry.add(p)}const id=++seq;records.set(id,{nodes,ancestry,retired:false});return id},check(id){consume(observer.takeRecords());const r=records.get(id);return !!r&&!r.retired&&r.nodes.every(n=>n.isConnected)}}}
      return window.__badgeOwner.admit(nodes)}""",nodes)

def capture(page,out,row,side,state,owner,args,viewport,animated):
    before=settle(page,owner,args,animated)
    render=qualify_render(before,side,before["forced"])
    first_bounds=bounds(before,viewport,animated)
    full=out/f"{side}-{state}-viewport.png";detail=out/f"{side}-{state}.png"
    page.screenshot(path=str(full),animations="allow")
    after=snap(owner,args);assert (geometry(before)==geometry(after) if animated else before==after),"actual current badge presentation changed"
    assert qualify_render(after,side,before["forced"])==render,"actual badge renderer changed during screenshot"
    afterbox=bounds(after,viewport,animated)
    detail_bounds=[min(first_bounds[0],afterbox[0]),min(first_bounds[1],afterbox[1]),max(first_bounds[2],afterbox[2]),max(first_bounds[3],afterbox[3])]
    # Both sides of every moving/hover pair retain the entire original viewport,
    # not an endpoint-derived crop of a potentially different actual frame.
    box=[0,0,*viewport] if state!="reduced" else detail_bounds
    with Image.open(full) as im:
        assert im.size==tuple(viewport);im.load();im.crop(box).save(detail)
    row["captures"][state]={"before":before,"after":after,"bounds":box,"detailBounds":detail_bounds,"animatedBracket":animated,"renderMode":render,
                            "viewportSha256":sha(full),"cropSha256":sha(detail)}
    return row["captures"][state]

def compose(out,state,kinora_specimen="live"):
    with Image.open(out/f"official-{state}.png") as aa,Image.open(out/f"kinora-{state}.png") as bb:
        a=aa.convert("RGB");b=bb.convert("RGB");w=max(300,a.width,b.width);h=max(a.height,b.height)
        board=Image.new("RGB",(2*w+48,h+65),"#20242a");d=ImageDraw.Draw(board)
        d.text((16,12),"Liquid Glass – New (flow)",fill="white")
        label="New (decorative CSS study)" if kinora_specimen=="new" else "Live (status)"
        d.text((w+32,12),f"Kinora – {label}",fill="white")
        board.paste(a,(16+(w-a.width)//2,40));board.paste(b,(w+32+(w-b.width)//2,40))
        board.save(out/f"{state}-side-by-side.png")

def forced_core_role(actual,backing,black,white,bounds,rects,palette):
    # Exact actual glyph cores from opposing sentinel fills. Every admitted
    # full core must be independent system ink/backing RGB, not arbitrary pixels.
    ims=[im.convert("RGB") for im in (actual,backing,black,white)];count=0
    for r in rects:
        for y in range(math.floor(r["top"]),math.ceil(r["bottom"])):
            for x in range(math.floor(r["left"]),math.ceil(r["right"])):
                assert bounds[0]<=x<bounds[2] and bounds[1]<=y<bounds[3]
                dark,light=ims[2].getpixel((x,y)),ims[3].getpixel((x,y))
                if all(w-b>=240 for b,w in zip(dark,light)):
                    count+=1
                    actual_ink=ims[0].getpixel((x,y));actual_backing=ims[1].getpixel((x,y))
                    assert max(abs(a-b) for a,b in zip(actual_ink,palette["CanvasText"]))<=1, f"CanvasText mismatch at ({x},{y}): actual RGB {actual_ink}, expected RGB {palette['CanvasText']}"
                    assert max(abs(a-b) for a,b in zip(actual_backing,palette["Canvas"]))<=1, f"Canvas backing mismatch at ({x},{y}): actual RGB {actual_backing}, expected RGB {palette['Canvas']}"
    assert count>0,"no exact system-colour glyph core"
    return {"corePixels":count,"actualSystemInk":"CanvasText","actualSystemBacking":"Canvas"}


def forced_palette(page,cap):
    # Independent ephemeral browser system-color probe, never the badge itself.
    system=page.evaluate("""()=>{const e=document.createElement('span');e.style.cssText='position:absolute;visibility:hidden;pointer-events:none;forced-color-adjust:none';document.body.append(e);try{const out={};for(const role of ['Canvas','CanvasText','ButtonText']){e.style.color=role;out[role]=getComputedStyle(e).color}return out}finally{e.remove()}}""")
    probe={k:browser_color_receipt(page,v) for k,v in system.items()}
    palette={k:v["rgb"] for k,v in probe.items()}
    t=cap["before"]["typography"]
    actual={"Canvas":browser_color_receipt(page,t["background"]),"CanvasText":browser_color_receipt(page,t["color"]),"ButtonText":browser_color_receipt(page,t["border"])}
    assert {k:v["rgb"] for k,v in actual.items()}==palette and t["forcedAdjust"]==t["labelForcedAdjust"]=="auto" and not cap["before"]["canvasPresent"],"actual native forced fallback/system roles not qualified"
    return {"probe":probe,"rgb":palette,"actual":actual}


def native_contrast(page,out,owner,args,cap,forced):
    # Actual pair and viewport are already retained. Diagnostics only mutate
    # the exact current label temporarily; layout and owner stay exact.
    label=args["label"];before=cap["before"];original=label.get_attribute("style")
    source=label.evaluate("e=>getComputedStyle(e).color")
    ink=browser_color_receipt(page,source)
    files={};palette=forced_palette(page,cap) if forced else None
    def style(expected,paint=None,restore=False):
        return label.evaluate("""(e,p)=>{if(e.getAttribute('style')!==p.expected)throw Error('native badge style owner changed');if(p.restore){if(p.original===null)e.removeAttribute('style');else e.setAttribute('style',p.original)}else{if(p.forced){e.style.setProperty('forced-color-adjust','none','important');e.style.setProperty('color',p.source,'important')}e.style.setProperty('-webkit-text-fill-color',p.paint,'important')}return e.getAttribute('style')}""",{"expected":expected,"paint":paint,"restore":restore,"original":original,"forced":forced,"source":source})
    last=original
    def diagnostic_snapshot():
        observed=snap(owner,args)
        expected=before
        if forced:expected={**before,"typography":{**before["typography"],"labelForcedAdjust":"none"}}
        assert observed==expected,"actual non-glyph diagnostic owner/geometry changed"
    try:
        for phase,paint in (("backing","transparent"),("black","#000000"),("white","#ffffff")):
            last=style(last,paint);diagnostic_snapshot()
            f=out/f"kinora-reduced-contrast-{phase}.png";page.screenshot(path=str(f),animations="allow");files[phase]=f
            diagnostic_snapshot()
    finally:style(last,restore=True)
    f=out/"kinora-reduced-contrast-restored.png";page.screenshot(path=str(f),animations="allow");files["restored"]=f
    assert snap(owner,args)==before
    with Image.open(out/"kinora-reduced-viewport.png") as a,Image.open(files["backing"]) as b,Image.open(files["black"]) as c,Image.open(files["white"]) as d,Image.open(files["restored"]) as e:
        restoration=restoration_diff(a,e,cap["bounds"])
        cap["restorationDiff"]=restoration
        result=exact_core_witness(a,b,c,d,e,cap["bounds"],before["labelRects"])
        assert restoration["fullViewportRestored"],"actual original viewport not restored exactly"
        role=forced_core_role(a,b,c,d,cap["bounds"],before["labelRects"],palette["rgb"]) if forced else None
        if forced:assert role["corePixels"]==result["corePixels"]
    assert result["below4_5"]==0,"actual native static status glyph contrast failed"
    return {**result,"restorationDiff":restoration,"ink":ink,"diagnostics":{k:sha(v) for k,v in files.items()},"forcedPalette":palette,"forcedCoreRole":role}

def renderer_diagnostic(page,owner):
    """Passive failure context; never promotes a fallback or changes the gate."""
    return page.evaluate("""e=>{const c=e?.querySelector(':scope > canvas'),s=c?getComputedStyle(c):null,r=c?.getBoundingClientRect();
      const fallback=[...e?.querySelectorAll('[data-glass-fallback]')||[]].map(n=>({visible:n.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true})??false,display:getComputedStyle(n).display,visibility:getComputedStyle(n).visibility}));
      return {at:performance.now(),ready:!!e?.hasAttribute('data-glass-ready'),fallback,canvas:c?{intrinsic:{width:c.width,height:c.height},css:{width:s.width,height:s.height},rect:r?{left:r.left,top:r.top,right:r.right,bottom:r.bottom}:null,dpr:devicePixelRatio||1,forced:matchMedia('(forced-colors: active)').matches}:null}}
    """,owner)


def run_case(browser,out,report,checkpoint,side,viewport,scheme,forced,kinora_specimen="live"):
    row={"captures":{},"blocked":[],"expectedBlocked":[],"errors":[],"functional":False};report["cases"][side]=row;checkpoint()
    ctx=browser.new_context(viewport={"width":viewport[0],"height":viewport[1]},device_scale_factor=1,color_scheme=scheme,
        forced_colors="active" if forced else "none",reduced_motion="reduce" if forced else "no-preference",service_workers="block",locale="en-GB")
    def route(req):
        u=urlparse(req.request.url)
        if f"{u.scheme}://{u.netloc}"==ORIGINS[side] or u.scheme in ("data","blob","about"):req.continue_()
        else:
            (row["expectedBlocked"] if side=="official" and req.request.url in KNOWN_BLOCKED else row["blocked"]).append(req.request.url);req.abort("blockedbyclient")
    ctx.route("**/*",route)
    def websocket(ws):
        u=urlparse(ws.url)
        if u.scheme=="ws" and u.netloc==urlparse(ORIGINS[side]).netloc:ws.connect_to_server()
        else:row["blocked"].append(ws.url);ws.close(code=1008,reason="external forbidden")
    ctx.route_web_socket("**/*",websocket)
    if side=="official":ctx.add_init_script(f"localStorage.setItem('liquid-glass-theme','{scheme}')")
    page=ctx.new_page();page.on("pageerror",lambda err:row["errors"].append(str(err)))
    try:
        spec=SOURCE[side];page.goto(ORIGINS[side]+spec["route"],wait_until="domcontentloaded",timeout=60000)
        if side=="official":
            stage=page.locator("section").filter(has=page.get_by_role("heading",name="Badge",exact=True));stage_owner=one(stage)
            owner=one(stage.locator("[data-glass-host]"));selector="[data-glass-host]"
            label=owner.query_selector(".sr-only");parent=owner.evaluate_handle("e=>e.offsetParent").as_element()
            assert label and parent and label.inner_text()=="New"
            assert owner.evaluate("e=>e.querySelectorAll('.sr-only').length===1&&e.querySelector(':scope > canvas').getAttribute('aria-hidden')==='true'")
        else:
            source=kinora_source(kinora_specimen)
            theme="light" if scheme=="light" else "dim-charcoal"
            page.get_by_label("Lab theme").select_option(theme);page.get_by_label("Material tier").select_option("full")
            page.wait_for_function("v=>document.documentElement.dataset.prismAppearanceChoice===v",arg=theme)
            if kinora_specimen=="new":
                stage=page.locator('[data-sample="stock-glass-badge-new"]');stage_owner=one(stage)
                owner=one(stage.locator('[data-stock-badge="new"]'));selector='[data-stock-badge="new"]'
                label=owner.query_selector('.kp-lab-stock-new-marquee-item:first-child > span:first-child');parent=owner.evaluate_handle("e=>e.parentElement").as_element()
                page.wait_for_function("e=>e.querySelector('[data-month-ready=\\\"true\\\"]')",arg=stage_owner)
                assert label and parent and label.inner_text()=="New"
            else:
                stage=page.locator('[aria-labelledby="kp-lab-controls"]');stage_owner=one(stage)
                owner=one(stage.locator(".ds-badge-live"));selector=".ds-badge-live"
                label=owner.query_selector(".ds-badge-text");parent=owner.evaluate_handle("e=>e.parentElement").as_element()
                assert label and parent and label.inner_text()=="Live"
        owner.scroll_into_view_if_needed();page.mouse.move(1,1)
        if side=="kinora" and kinora_specimen=="new":
            expected_flow="false" if forced else "true"
            page.wait_for_function(f"e=>e.dataset.flowVisible==='true'&&e.dataset.flowRunning==='{expected_flow}'",arg=owner.query_selector('.kp-lab-stock-new-marquee'))
        row["theme"]=page.evaluate("""()=>({theme:document.documentElement.dataset.theme,choice:document.documentElement.dataset.prismAppearanceChoice,selected:localStorage.getItem('liquid-glass-theme'),forced:matchMedia('(forced-colors: active)').matches})""")
        assert row["theme"]["forced"]==forced
        if side=="official":assert row["theme"]["theme"]==row["theme"]["selected"]==scheme
        else:assert row["theme"]["choice"]==theme
        canvas=owner.query_selector(":scope > canvas")
        if side=="official":assert canvas
        token=admit(page,[stage_owner,owner,label,parent]+([canvas] if canvas else []))
        args={"side":side,"kinoraSpecimen":kinora_specimen,"stage":stage_owner,"selector":selector,"label":label,"text":spec["label"] if side=="official" else kinora_source(kinora_specimen)["label"],"parent":parent,"canvas":canvas,"owner":token}
        if side=="official" and not forced:
            try:
                page.wait_for_function("e=>e.hasAttribute('data-glass-ready')",arg=owner,timeout=12000)
            except Exception:
                row["rendererTimeoutDiagnostic"]=renderer_diagnostic(page,owner)
                checkpoint()
                raise
        if not forced:
            animated=animated_bracket(side,"moving-a",kinora_specimen)
            a=capture(page,out,row,side,"moving-a",owner,args,viewport,animated);checkpoint()
            page.wait_for_timeout(350)
            b=capture(page,out,row,side,"moving-b",owner,args,viewport,animated);checkpoint()
            assert a["before"]["host"]==b["before"]["host"] and a["before"]["scroll"]==b["before"]["scroll"]
            with Image.open(out/f"{side}-moving-a-viewport.png") as aa,Image.open(out/f"{side}-moving-b-viewport.png") as bb:
                r=a["before"]["host"];box=[math.ceil(r["left"]+4),math.ceil(r["top"]+3),math.floor(r["right"]-4),math.floor(r["bottom"]-3)]
                changed=pixel_change(aa,bb,box)
            if side=="official":assert a["before"]["canvas"] and b["before"]["canvas"] and a["before"]["canvas"]["sha256"]!=b["before"]["canvas"]["sha256"] and changed>8,"actual flowing pixels did not change"
            elif kinora_specimen=="new":assert changed>8,"actual decorative CSS badge pixels did not change"
            else:assert changed==0,"actual static native status changed unexpectedly"
            classification="CSS decorative flow was observed" if kinora_specimen=="new" else "actual flowing canvas vs static status; no measured speed ratio"
            row["motionWitness"]={"actualInteriorChangedPixels":changed,"classification":classification}
            parent.evaluate("""e=>{e.__badgeHover=[];e.addEventListener('pointerenter',v=>e.__badgeHover.push({trusted:v.isTrusted,pointerType:v.pointerType,owner:v.currentTarget===e}),{passive:true})}""")
            b=parent.bounding_box();assert b
            x,y=b["x"]+b["width"]/2,b["y"]+b["height"]/2
            assert parent.evaluate("(e,[x,y])=>e.contains(document.elementFromPoint(x,y))",[x,y])
            page.mouse.move(x,y)
            page.wait_for_function("e=>e.matches(':hover')&&e.__badgeHover.some(v=>v.trusted&&v.pointerType==='mouse'&&v.owner)",arg=parent)
            row["trustedHover"]=parent.evaluate("e=>e.__badgeHover.slice()")
            capture(page,out,row,side,"hover",owner,args,viewport,animated);checkpoint()
            page.mouse.move(1,1)
            page.emulate_media(reduced_motion="reduce")
        cap=capture(page,out,row,side,"reduced",owner,args,viewport,False);checkpoint()
        assert cap["before"]["reduced"] and cap["before"]["forced"]==forced
        page.wait_for_timeout(400);assert snap(owner,args)==cap["after"],"actual reduced badge paint still moving"
        if side=="official" and not forced:assert cap["before"]["canvas"] and cap["before"]["ready"]
        # Official lettering is rendered inside canvas: advisory original
        # raster sample only. Kinora gets exact DOM glyph-core evidence in
        # both normal and forced colour, including independent system roles.
        if side=="kinora":row["contrast"]=native_contrast(page,out,owner,args,cap,forced)
        else:
            source=cap["before"]["fallbacks"][0]["color"] if cap["renderMode"]=="official-actual-centered-dom-fallback" else cap["before"]["typography"]["color"]
            ink=browser_color_receipt(page,source)
            with Image.open(out/f"{side}-reduced-viewport.png") as im:result=sample_contrast(im,cap["before"]["host"],ink["rgb"])
            assert result["qualifiedPixels"]>=4,"no qualified actual central glyph/backing pixels"
            row["contrast"]={**result,"ink":ink,"classification":"advisory actual official raster sample; render mode independently qualified from current canvas or centered DOM fallback"}
        row["functional"]=True
    except Exception as err:
        row["failure"]=repr(err);row["traceback"]=traceback.format_exc(limit=6);report["failures"].append({"side":side,"failure":repr(err)})
    finally:
        if row["blocked"] or row["errors"]:report["failures"].append({"side":side,"blocked":row["blocked"],"pageErrors":row["errors"]})
        ctx.close();checkpoint()

def promote_verified(report,verify):
    # Candidate flags exist only in process memory until independent validation
    # completes. Earlier atomic checkpoints retain false flags even if killed.
    assert report["executionComplete"] is True and report["complete"] is report["passed"] is False and not report["failures"]
    candidate=json.loads(json.dumps({**report,"complete":True,"passed":True}))
    verify(candidate)
    report["complete"]=report["passed"]=True

def expected_group_names(commit,attempt):
    return {f"badge-comparison-{commit}-{scheme}-{width}-{specimen}-attempt-{attempt}"
            for scheme in ("light","dark","forced") for width in (390,1440) for specimen in ("live","new")}


def verify_group(root,commit,run_id,attempt,scheme,width,candidate=None,expected_specimen=None):
    viewport=(width,844 if width==390 else 900);forced=scheme=="forced";required=expected_files(forced)
    r=json.loads((root/"badge-comparison-report.json").read_text()) if candidate is None else candidate
    specimen=r.get("kinoraSpecimen","live");kinora=kinora_source(specimen)
    if expected_specimen is not None:assert specimen==expected_specimen
    assert (r["kinoraSha"],r["officialSha"],r["runId"],r["runAttempt"],r["scheme"],r["viewport"])==(commit,UPSTREAM,run_id,attempt,scheme,list(viewport))
    assert r["complete"] is r["passed"] is r["executionComplete"] is True and not r["failures"] and r["requiredFiles"]==required
    assert set(r["artifactSha256"])==set(required)=={p.name for p in root.glob("*.png")} and set(r["cases"])==set(SIDES)
    for side in SIDES:
        row=r["cases"][side];assert row["functional"] and not row["blocked"] and not row["errors"] and set(row["captures"])==set(states(forced))
        for state in states(forced):
            cap=row["captures"][state];a,b=cap["before"],cap["after"];moving=animated_bracket(side,state,specimen)
            assert cap["animatedBracket"]==moving and (geometry(a)==geometry(b) if moving else a==b)
            assert qualify_render(a,side,forced,specimen)==qualify_render(b,side,forced,specimen)==cap["renderMode"]
            assert a["label"]==b["label"]==(kinora["label"] if side=="kinora" else SOURCE[side]["label"])
            ab,bb=bounds(a,viewport,moving),bounds(b,viewport,moving);detail=[min(ab[0],bb[0]),min(ab[1],bb[1]),max(ab[2],bb[2]),max(ab[3],bb[3])]
            box=[0,0,*viewport] if state!="reduced" else detail
            assert cap["bounds"]==box and cap["detailBounds"]==detail
            f=f"{side}-{state}-viewport.png";c=f"{side}-{state}.png"
            assert cap["viewportSha256"]==r["artifactSha256"][f] and cap["cropSha256"]==r["artifactSha256"][c]
            with Image.open(root/f) as full,Image.open(root/c) as crop:
                full.load();crop.load();assert full.format==crop.format=="PNG" and full.size==viewport and crop.size==(box[2]-box[0],box[3]-box[1])
                assert full.crop(box).convert("RGB").tobytes()==crop.convert("RGB").tobytes()
        if side=="kinora" and "restorationDiff" in row["captures"]["reduced"]:
            with Image.open(root/"kinora-reduced-viewport.png") as original,Image.open(root/"kinora-reduced-contrast-restored.png") as restored:
                receipt=restoration_diff(original,restored,row["captures"]["reduced"]["bounds"])
                assert row["captures"]["reduced"]["restorationDiff"]==receipt
                assert receipt["fullViewportRestored"] and receipt["originalFullViewportWitness"]=="PASS"
        cap=row["captures"]["reduced"]
        assert cap["before"]["reduced"] and cap["before"]["forced"]==forced
        ink=row["contrast"]["ink"];source=cap["before"]["fallbacks"][0]["color"] if cap["renderMode"]=="official-actual-centered-dom-fallback" else cap["before"]["typography"]["color"]
        assert ink["source"]==source
        if side=="kinora":
            files=[root/f"kinora-reduced-contrast-{p}.png" for p in ("backing","black","white","restored")]
            with Image.open(root/"kinora-reduced-viewport.png") as a,Image.open(files[0]) as b,Image.open(files[1]) as c,Image.open(files[2]) as d,Image.open(files[3]) as e:
                assert all(im.size==viewport and im.format=="PNG" for im in (a,b,c,d,e))
                witness=exact_core_witness(a,b,c,d,e,cap["bounds"],cap["before"]["labelRects"])
                assert a.convert("RGB").tobytes()==e.convert("RGB").tobytes(),"original full-viewport restoration witness failed"
                if forced:
                    palette=row["contrast"]["forcedPalette"];roles={"Canvas","CanvasText","ButtonText"}
                    assert set(palette["rgb"])==set(palette["probe"])==set(palette["actual"])==roles
                    t=cap["before"]["typography"];assert t["forcedAdjust"]==t["labelForcedAdjust"]=="auto" and not cap["before"]["canvasPresent"]
                    for role,key in (("Canvas","background"),("CanvasText","color"),("ButtonText","border")):
                        assert palette["actual"][role]["source"]==t[key] and palette["actual"][role]["rgb"]==palette["probe"][role]["rgb"]==palette["rgb"][role]
                        assert palette["actual"][role]["colorSpace"]==palette["probe"][role]["colorSpace"]=="srgb"
                    role=forced_core_role(a,b,c,d,cap["bounds"],cap["before"]["labelRects"],palette["rgb"])
                    assert role==row["contrast"]["forcedCoreRole"] and role["corePixels"]==witness["corePixels"]
                else:assert row["contrast"]["forcedPalette"] is None and row["contrast"]["forcedCoreRole"] is None
            assert all(row["contrast"][k]==v for k,v in witness.items()) and witness["below4_5"]==0
            assert row["contrast"]["diagnostics"]=={p:sha(f) for p,f in zip(("backing","black","white","restored"),files)}
        else:
            with Image.open(root/f"{side}-reduced-viewport.png") as im:witness=sample_contrast(im,cap["before"]["host"],ink["rgb"])
            assert all(row["contrast"][k]==v for k,v in witness.items()) and witness["qualifiedPixels"]>=4
        if not forced:
            a,b=row["captures"]["moving-a"]["before"],row["captures"]["moving-b"]["before"]
            assert a["host"]==b["host"] and a["scroll"]==b["scroll"]
            p=a["host"];box=[math.ceil(p["left"]+4),math.ceil(p["top"]+3),math.floor(p["right"]-4),math.floor(p["bottom"]-3)]
            with Image.open(root/f"{side}-moving-a-viewport.png") as aa,Image.open(root/f"{side}-moving-b-viewport.png") as bb:changed=pixel_change(aa,bb,box)
            expected_motion=changed>8 if side=="official" or specimen=="new" else changed==0
            assert row["motionWitness"]["actualInteriorChangedPixels"]==changed and expected_motion
            assert any(v["trusted"] and v["owner"] and v["pointerType"]=="mouse" for v in row["trustedHover"]) and row["captures"]["hover"]["before"]["actualHover"] is True
            if side=="official":assert a["canvas"] and b["canvas"] and a["canvas"]["sha256"]!=b["canvas"]["sha256"]
    for state in states(forced):
        with Image.open(root/f"{state}-side-by-side.png") as board,Image.open(root/f"official-{state}.png") as a,Image.open(root/f"kinora-{state}.png") as b:
            board.load();w=max(300,a.width,b.width);h=max(a.height,b.height);assert board.format=="PNG" and board.size==(2*w+48,h+65)
            for x,im in ((16+(w-a.width)//2,a),(w+32+(w-b.width)//2,b)):
                assert board.crop((x,40,x+im.width,40+im.height)).convert("RGB").tobytes()==im.convert("RGB").tobytes()
    for name in required:assert sha(root/name)==r["artifactSha256"][name]

def main():
    p=argparse.ArgumentParser();p.add_argument("--output");p.add_argument("--official-sha");p.add_argument("--kinora-sha",required=True);p.add_argument("--run-id",required=True);p.add_argument("--run-attempt",required=True);p.add_argument("--scheme",choices=("light","dark","forced"));p.add_argument("--width",type=int,choices=(390,1440));p.add_argument("--verify-aggregate");p.add_argument("--kinora-specimen",choices=("live","new"),default="live");a=p.parse_args()
    assert len(a.kinora_sha)==40 and all(c in "0123456789abcdef" for c in a.kinora_sha) and a.run_id.isdecimal() and a.run_attempt.isdecimal()
    group=lambda s,w,specimen:f"badge-comparison-{a.kinora_sha}-{s}-{w}-{specimen}-attempt-{a.run_attempt}"
    if a.verify_aggregate:
        base=Path(a.verify_aggregate);assert {d.name for d in base.iterdir()}==expected_group_names(a.kinora_sha,a.run_attempt)
        for s in ("light","dark","forced"):
            for w in (390,1440):
                for specimen in ("live","new"):
                    d=base/group(s,w,specimen);reports=list(d.rglob("badge-comparison-report.json"));assert len(reports)==1
                    assert {p.resolve() for p in d.rglob("*.png")}=={(reports[0].parent/f).resolve() for f in expected_files(s=="forced")}
                    verify_group(reports[0].parent,a.kinora_sha,a.run_id,a.run_attempt,s,w,expected_specimen=specimen)
        print("Twelve exact Badge live/New original-scene artifact groups verified");return
    assert a.output and a.official_sha==UPSTREAM and a.scheme and a.width
    clean(".",a.kinora_sha);clean(".comparison-reference",UPSTREAM)
    out=Path(a.output);out.mkdir(parents=True,exist_ok=False);viewport=(a.width,844 if a.width==390 else 900);forced=a.scheme=="forced";required=expected_files(forced)
    selected=kinora_source(a.kinora_specimen)
    report={"classification":f"Genuine original decorative New flowing GlassBadge vs Kinora {selected['label']} ({selected['kind']}); different specimens are not claimed as equivalent optical glass or product status. Official canvas contrast remains a conservative local raster sample.",
            "sources":{"official":SOURCE["official"],"kinora":selected},"kinoraSpecimen":a.kinora_specimen,"kinoraSha":a.kinora_sha,"officialSha":UPSTREAM,"runId":a.run_id,"runAttempt":a.run_attempt,"scheme":a.scheme,"viewport":viewport,"requiredFiles":required,"cases":{},"failures":[],"executionComplete":False,"complete":False,"passed":False}
    def checkpoint():
        target=out/"badge-comparison-report.json";tmp=target.with_suffix(".tmp");tmp.write_text(json.dumps(report,indent=2)+"\n");tmp.replace(target)
    checkpoint()
    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True,chromium_sandbox=True,timeout=25000);report["browserVersion"]=browser.version
            for side in SIDES:run_case(browser,out,report,checkpoint,side,viewport,"dark" if a.scheme=="dark" else "light",forced,a.kinora_specimen)
            browser.close()
        for state in states(forced):
            if all(state in report["cases"][side]["captures"] for side in SIDES):compose(out,state,a.kinora_specimen)
            checkpoint()
        clean(".",a.kinora_sha);clean(".comparison-reference",UPSTREAM);report["executionComplete"]=True
        complete=all(row["functional"] and set(row["captures"])==set(states(forced)) for row in report["cases"].values()) and set(report["cases"])==set(SIDES) and set(required)=={p.name for p in out.glob("*.png")}
        if not complete:report["failures"].append("exact required state inventory incomplete")
        if complete:
            report["artifactSha256"]={name:sha(out/name) for name in required}
            if not report["failures"]:
                promote_verified(report,lambda candidate:verify_group(out,a.kinora_sha,a.run_id,a.run_attempt,a.scheme,a.width,candidate))
    except Exception as error:report["failures"].append({"runner":repr(error),"traceback":traceback.format_exc(limit=6)})
    finally:checkpoint()
    raise SystemExit(0 if report["passed"] else 1)

if __name__=="__main__":main()
