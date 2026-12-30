#!/usr/bin/env python3
"""Original live weather/calendar GlassCard vs static Kinora metadata PrismCard; no parity or superiority claim."""
import argparse
from datetime import date
import base64
import hashlib
from io import BytesIO
import json
import math
import subprocess
import traceback
from pathlib import Path
from urllib.parse import urlparse
from PIL import Image, ImageChops, ImageDraw

UPSTREAM = "38ed8b9b2792e80cc6878230f395318a9c1d4d61"
PINS = {
    "src/routes/{-$locale}/light-lab.tsx": "3fbea64c3e8d9aba1dfc81825fd1b3bfae7607ea",
    "src/docs/demos/glass-card-basic.tsx": "25c7bf1bd3d459b667da60b2da1243efeaf7b039",
    "src/components/liquid-glass/glass-card.tsx": "e53514b2682a473d960ca8a8c542b27c0df02aab",
}
SIDES = ("official", "kinora")
SOURCE = {"official": {"route":"/light-lab","specimen":"original Card section; weather and responsive calendar cards over live rows"},
          "kinora":{"route":"/prism-controls-lab.html","specimen":"existing authored technical-metadata PrismCard (static content, not decoded media)"}}
ORIGINS={"official":"http://127.0.0.1:4202","kinora":"http://127.0.0.1:4201"}
KNOWN_BLOCKED={"https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap","https://v.akalan.dev/_v/s.js","https://api.github.com/repos/bilalgursen/liquid-glass"}
PHASES=("backing","black","white","restored")


def states(forced):
    return ("reduced",) if forced else ("moving-a","moving-b","hover","reduced")


def expected_files(forced):
    return [f"{side}-{state}{suffix}.png" for side in SIDES for state in states(forced) for suffix in ("","-viewport")]+[f"{state}-side-by-side.png" for state in states(forced)]+[f"{side}-reduced-contrast-{phase}.png" for side in SIDES for phase in PHASES]


def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def clean(path,commit):
    git=lambda *a:subprocess.check_output(["git","-C",path,*a],text=True).strip()
    assert git("rev-parse","HEAD")==commit and not git("status","--porcelain","--untracked-files=no")
    assert not git("ls-files","--others","--exclude-standard","--","src","scripts","package.json","package-lock.json","pnpm-lock.yaml","vite.config.ts")
    if path==".comparison-reference":
        for p,blob in PINS.items():assert git("rev-parse",commit+":"+p)==blob


def rect(r):
    assert all(type(r[k]) in (int,float) and math.isfinite(r[k]) for k in ("left","top","right","bottom"))
    assert r["right"]>r["left"] and r["bottom"]>r["top"]
    return r


def inside(a,b,tol=.01):
    return a["left"]>=b["left"]-tol and a["top"]>=b["top"]-tol and a["right"]<=b["right"]+tol and a["bottom"]<=b["bottom"]+tol


def clips(r,items):
    for index,item in enumerate(items):
        b=rect(item["rect"])
        detail=(f"clipIndex={index} owner={item.get('owner')} "
                f"overflowX={item.get('overflowX')} overflowY={item.get('overflowY')} "
                f"alphaBounds={r!r} clipClientRect={b!r} "
                f"ownerOuterRect={item.get('outerRect')} "
                f"clientBox={item.get('clientBox')}")
        if item["x"]:
            assert r["left"]>=b["left"]-.01 and r["right"]<=b["right"]+.01, f"actual alpha outside x clip: {detail}"
        if item["y"]:
            assert r["top"]>=b["top"]-.01 and r["bottom"]<=b["bottom"]+.01, f"actual alpha outside y clip: {detail}"


def overlap(a,b):
    return min(a["right"],b["right"])-max(a["left"],b["left"])>1 and min(a["bottom"],b["bottom"])-max(a["top"],b["top"])>1


def labels_for(side,index):
    if side=="kinora":
        return ["Technical badges","Authored source and current-stream labels, not decoded measurement.","4K","HDR10","5.1","HEVC","AD","Live","Rec","Catch-up"]
    if index==0:return ["Istanbul","16°","Cloudy","H:19° L:15°"]
    return None  # native current weekday/day; not a generated calendar


def expected_theme(side,scheme,forced=False):
    # Exact hosted Chromium witness from the same pinned 18d1eba source,
    # official reference38ed8b9, Play run51955081359 artifact17914487765
    # (SHA bc9225479078cdc53b568271d3ba34eed5872ea9e0f2ac4eaada0060b530c2b3):
    # forced root computed color-scheme is "light dark" for both sides;
    # official inline scheme stays light while Kinora's inline scheme is empty.
    assert not forced or scheme=="light"
    common={"rootScheme":"light dark" if forced else scheme,
            "mediaScheme":scheme,"preferLight":scheme=="light","preferDark":scheme=="dark","forcedAdjust":"auto"}
    if side=="official":return {**common,"theme":scheme,"choice":None,"selected":scheme,"inlineScheme":scheme}
    return {**common,"theme":"dim" if scheme=="dark" else "light","choice":"dim-charcoal" if scheme=="dark" else "light","selected":None,"inlineScheme":""}


def validate_date(receipt):
    assert set(receipt)=={"year","month","day","weekday","locale","timeZone"}
    assert all(type(receipt[k]) is int for k in ("year","month","day"))
    d=date(receipt["year"],receipt["month"],receipt["day"])
    assert receipt["locale"]=="en-GB" and isinstance(receipt["timeZone"],str) and receipt["timeZone"]
    assert receipt["weekday"]==("Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday")[d.weekday()]
    return d


def validate(s,viewport,side,forced,moving,scheme):
    w,h=viewport;screen={"left":0,"top":0,"right":w,"bottom":h};vp=s["viewport"]
    assert vp["width"]==w and vp["height"]==h and vp["doc"]==vp["client"] and vp["body"]<=vp["client"]<=w
    assert s["forced"] is forced and inside(rect(s["stage"]),screen)
    assert s["theme"]==expected_theme(side,scheme,forced),"actual current browser/root theme admission changed"
    if side=="official":native_date=validate_date(s["nativeDate"])
    else:assert s["nativeDate"] is None
    cards=s["cards"];assert len(cards)==(2 if side=="official" else 1)
    shown=[c for c in cards if c["visible"]]
    if side=="official":
        assert cards[0]["visible"] and cards[1]["visible"] is (s["containerWidth"]>=452)
    else:assert len(shown)==1
    for i,c in enumerate(shown):
        box=rect(c["rect"]);assert inside(box,screen) and inside(box,s["stage"]) and c["noninteractive"] is True
        clips(box,c["clips"])
        if i:assert not overlap(box,shown[i-1]["rect"])
        text=[v["text"] for v in c["labels"]];expected=labels_for(side,i)
        if expected is None:
            assert len(text)==6 and text[0]==s["nativeDate"]["weekday"] and text[1]==str(native_date.day),"actual displayed calendar does not match native page Date"
            assert text[2:]==["Design review","10:00 · Studio","Team standup","14:30 · Room 4"]
        else:assert text==expected
        for j,label in enumerate(c["labels"]):
            assert label["visible"] is True and 0<label["opacity"]<=1 and label["rects"]
            assert all(inside(rect(r),box) for r in label["rects"])
            for r in label["rects"]:clips(r,label["clips"])
            for prior in c["labels"][:j]:assert all(not overlap(r,q) for r in label["rects"] for q in prior["rects"]),"semantic text overlap"
        for icon in c["icons"]:assert inside(rect(icon),box)
        if side=="official" and i==0:assert len(c["icons"])==2
        if side=="kinora":
            assert all(v["ariaLabel"] for v in c["labels"][2:])
            assert not c["canvasPresent"] and c["canvas"] is None and not c["ready"]
            mode="kinora-native-static"
        elif c["ready"] and c["canvasPresent"] and c["canvas"]:
            mode="official-ready-optical"
        else:
            assert forced and not c["ready"] and c["canvas"] is None and c["css"]["background"] not in ("rgba(0, 0, 0, 0)","transparent"),"ordinary actual Card renderer unavailable"
            mode="official-actual-css-fallback"
        assert c["renderMode"]==mode
        if c["canvas"]:
            p=c["canvas"];assert type(p["count"]) is int and 0<p["count"]<=p["width"]*p["height"]<=2_000_000 and len(p["sha256"])==64
            assert inside(rect(p["alpha"]),rect(p["rect"])) and inside(p["alpha"],screen)
            clips(p["alpha"],c["clips"])
            if moving:assert inside(p["rect"],screen);clips(p["rect"],c["clips"])
    assert all(not c["labels"] and c["canvas"] is None for c in cards if not c["visible"])
    return [0,0,w,h]


# Every node is pinned at admission, including responsive hidden calendar/card canvases.
# Sticky mutation retirement is independent of numeric geometry, and source scene is untouched.
SNAP=r"""(stage,p)=>{
 const audit=window.__cardAudit;if(!audit||!audit.check(p.token)||!stage.isConnected)throw Error('exact Card owner retired');
 const visible=n=>{for(let x=n;x&&x instanceof Element;x=x.parentElement){const s=getComputedStyle(x);if(s.display==='none'||s.visibility!=='visible'||+s.opacity===0||s.contentVisibility==='hidden')return false}return true};
 const hasBox=n=>visible(n)&&n.checkVisibility({checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true})&&[...n.getClientRects()].some(r=>r.width>0&&r.height>0);
 const rect=n=>{const r=n.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom}};
 const stages=p.side==='official'?[...document.querySelectorAll('section')].filter(x=>[...x.querySelectorAll(':scope > h2')].some(h=>h.textContent.trim()==='Card')):[...document.querySelectorAll('[data-sample="technical-badges"]')];
 if(stages.length!==1||stages[0]!==stage)throw Error('original Card scene changed');
 const current=p.side==='official'?[...stage.querySelectorAll('[data-bleed] > [data-glass-host]')]:[stage];
 if(current.length!==p.cards.length||current.some((c,i)=>c!==p.cards[i]))throw Error('actual card occurrence changed');
 const clips=n=>{const out=[];for(let a=n.parentElement;a;a=a.parentElement){const s=getComputedStyle(a),x=['hidden','clip','scroll','auto'].includes(s.overflowX),y=['hidden','clip','scroll','auto'].includes(s.overflowY);
   if(s.clipPath!=='none'||s.maskImage!=='none'||s.contain.split(' ').some(v=>['paint','strict','content'].includes(v)))throw Error('unqualified clipped ancestor');
   if(!x&&!y)continue;
   const owner={tag:a.tagName.toLowerCase(),id:a.id||null,className:typeof a.className==='string'?a.className:null};
   const clientBox={left:a.clientLeft,top:a.clientTop,width:a.clientWidth,height:a.clientHeight};
   if(a===document.scrollingElement){out.push({x,y,owner,overflowX:s.overflowX,overflowY:s.overflowY,outerRect:rect(a),clientBox,rect:{left:0,top:0,right:document.documentElement.clientWidth,bottom:document.documentElement.clientHeight}});continue}
   const q=a.getBoundingClientRect();if(!a.offsetWidth||!a.offsetHeight)throw Error('empty clipping ancestor');const sx=q.width/a.offsetWidth,sy=q.height/a.offsetHeight;
   out.push({x,y,owner,overflowX:s.overflowX,overflowY:s.overflowY,outerRect:rect(a),clientBox,rect:{left:q.left+a.clientLeft*sx,top:q.top+a.clientTop*sy,right:q.left+(a.clientLeft+a.clientWidth)*sx,bottom:q.top+(a.clientTop+a.clientHeight)*sy}})}
   return out};
 const textNodes=n=>[...n.childNodes].filter(x=>x.nodeType===Node.TEXT_NODE&&x.textContent.trim());
 const labelsFor=c=>[...c.querySelectorAll(p.side==='official'?'p,li span':'h2,p,.tech-badge')].filter(n=>textNodes(n).length);
 const cards=current.map((c,i)=>{
   const canvases=[...c.querySelectorAll(':scope > canvas')],cvs=p.canvases[i];if(canvases.length!==(cvs?1:0)||(cvs&&canvases[0]!==cvs))throw Error('current canvas changed');
   const labels=labelsFor(c);if(labels.length!==p.labels[i].length||labels.some((x,j)=>x!==p.labels[i][j]))throw Error('current text owner changed');
   if(!hasBox(c))return {visible:false,canvas:null,labels:[]};
   const cs=getComputedStyle(c);if(c.matches('button,a,input,[role=button],[role=link]')||c.tabIndex>=0)throw Error('card is unexpectedly interactive');
   let canvas=null;
   if(cvs&&hasBox(cvs)&&cvs.width&&cvs.height){
     const q=rect(cvs),x=cvs.getContext('2d');if(!x||cvs.width*cvs.height>2000000)throw Error('actual canvas unqualified');
     const bytes=x.getImageData(0,0,cvs.width,cvs.height).data;let count=0,l=cvs.width,t=cvs.height,r=-1,b=-1;
     for(let j=3;j<bytes.length;j+=4)if(bytes[j]){const k=(j-3)/4,x=k%cvs.width,y=Math.floor(k/cvs.width);count++;l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)}
     if(count){let binary='';for(let j=0;j<bytes.length;j+=32768)binary+=String.fromCharCode(...bytes.subarray(j,j+32768));
       const sx=(q.right-q.left)/cvs.width,sy=(q.bottom-q.top)/cvs.height;
       canvas={width:cvs.width,height:cvs.height,count,rect:q,alpha:{left:q.left+l*sx,top:q.top+t*sy,right:q.left+(r+1)*sx,bottom:q.top+(b+1)*sy},rgba:btoa(binary)}}
   }
   const text=labels.map(n=>{const s=getComputedStyle(n),rects=[];let opacity=1;for(let a=n;a;a=a.parentElement)opacity*=Number(getComputedStyle(a).opacity);
     for(const node of textNodes(n)){const range=document.createRange();range.selectNodeContents(node);for(const r of range.getClientRects())if(r.width>0&&r.height>0)rects.push({left:r.left,top:r.top,right:r.right,bottom:r.bottom})}
     return {text:textNodes(n).map(x=>x.textContent.trim()).join(' '),visible:hasBox(n),rects,clips:clips(n),opacity,ariaLabel:n.getAttribute('aria-label'),color:s.color,background:s.backgroundColor,border:s.borderColor,forcedAdjust:s.forcedColorAdjust}});
   const ready=c.hasAttribute('data-glass-ready'),mode=p.side==='kinora'?'kinora-native-static':ready&&canvas?'official-ready-optical':'official-actual-css-fallback';
   return {visible:true,rect:rect(c),clips:clips(c),labels:text,icons:[...c.querySelectorAll('svg')].filter(hasBox).map(rect),noninteractive:true,
      ready,canvasPresent:!!cvs,canvas,renderMode:mode,css:{background:cs.backgroundColor,shadow:cs.boxShadow,filter:cs.backdropFilter,transform:cs.transform},hover:c.matches(':hover')};
 });
 const v={width:innerWidth,height:innerHeight,doc:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,body:document.body.scrollWidth};
 const container=p.side==='official'?stage.querySelector('[data-bleed]'):stage;
 const root=document.documentElement,now=new Date(),calendar=new Intl.DateTimeFormat(undefined,{weekday:'long'});
 const theme={theme:root.dataset.theme??null,choice:root.dataset.prismAppearanceChoice??null,selected:localStorage.getItem('liquid-glass-theme'),rootScheme:getComputedStyle(root).colorScheme,inlineScheme:root.style.colorScheme,mediaScheme:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light',preferLight:matchMedia('(prefers-color-scheme: light)').matches,preferDark:matchMedia('(prefers-color-scheme: dark)').matches,forcedAdjust:getComputedStyle(root).forcedColorAdjust};
 const nativeDate=p.side==='official'?{year:now.getFullYear(),month:now.getMonth()+1,day:now.getDate(),weekday:now.toLocaleDateString(undefined,{weekday:'long'}),locale:calendar.resolvedOptions().locale,timeZone:calendar.resolvedOptions().timeZone}:null;
 return {viewport:v,stage:rect(stage),containerWidth:container.clientWidth,scroll:[scrollX,scrollY],cards,theme,nativeDate,
   reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,forced:matchMedia('(forced-colors: active)').matches};
}"""


def snap(stage,args):
    s=stage.evaluate(SNAP,args)
    for card in s["cards"]:
        if card["canvas"]:
            c=card["canvas"];r=base64.b64decode(c.pop("rgba"),validate=True);assert len(r)==4*c["width"]*c["height"]
            assert sum(v>0 for v in r[3::4])==c["count"];c["sha256"]=hashlib.sha256(r).hexdigest()
    return s


def geometry(s):
    return {**s,"cards":[{**c,"canvas":None if not c["canvas"] else {k:c["canvas"][k] for k in ("width","height","rect")}} for c in s["cards"]]}


def settle(page,stage,args,moving):
    last=None;count=0
    for _ in range(90):
        s=snap(stage,args);v=geometry(s) if moving else s
        count=count+1 if v==last else 1;last=v
        if count>=3:return s
        page.wait_for_timeout(100)
    raise AssertionError("actual Card did not settle")


def capture(page,out,row,side,state,stage,args,vp,forced,moving,scheme):
    before=settle(page,stage,args,moving)
    try:
        box=validate(before,vp,side,forced,moving,scheme)
    except AssertionError as error:
        if "actual alpha outside" in str(error):
            try:
                row.setdefault("clipBoundaryProbes",[]).append({"state":state,
                    "validationFailure":str(error),**composed_clip_edges(page,before)})
            except Exception as probe_error:
                row.setdefault("clipBoundaryProbeErrors",[]).append(repr(probe_error))
        raise
    full=out/f"{side}-{state}-viewport.png";detail=out/f"{side}-{state}.png"
    page.screenshot(path=str(full),animations="allow")
    after=snap(stage,args);assert (geometry(before)==geometry(after) if moving else before==after)
    assert validate(after,vp,side,forced,moving,scheme)==box
    with Image.open(full) as im:assert im.size==vp;im.load();im.crop(box).save(detail)
    result={"before":before,"after":after,"bounds":box,"animatedBracket":moving,"viewportSha256":sha(full),"cropSha256":sha(detail)}
    row["captures"][state]=result;return result


def contrast(a,b):
    def lum(p):
        return sum(w*(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for w,v in zip((.2126,.7152,.0722),(n/255 for n in p)))
    x,y=sorted((lum(a),lum(b)));return (y+.05)/(x+.05)


def all_labels(s):return [v for c in s["cards"] if c["visible"] for v in c["labels"]]


def pixel_delta(actual,reference,mask):
    assert actual.size==reference.size==mask.size
    a=actual.convert("RGB");b=reference.convert("RGB");m=mask.convert("L")
    ap=a.load();bp=b.load();mp=m.load();w,h=a.size
    bins={"all":[0,None],"withinLabels":[0,None],"outsideLabels":[0,None]}
    for y in range(h):
        for x in range(w):
            if ap[x,y]==bp[x,y]:continue
            key="withinLabels" if mp[x,y] else "outsideLabels"
            for name in ("all",key):
                item=bins[name];item[0]+=1
                if item[1] is None:item[1]=[x,y,x+1,y+1]
                else:
                    q=item[1];q[0]=min(q[0],x);q[1]=min(q[1],y);q[2]=max(q[2],x+1);q[3]=max(q[3],y+1)
    return {name:{"changedPixels":count,"bounds":bounds} for name,(count,bounds) in bins.items()}


def clip_edge_rects(clip,viewport,image_size,margin=3):
    sx=image_size[0]/viewport[0];sy=image_size[1]/viewport[1]
    l,t,r,b=(clip[k] for k in ("left","top","right","bottom"))
    left=math.floor(l*sx);top=math.floor(t*sy);right=math.ceil(r*sx);bottom=math.ceil(b*sy)
    mx=max(1,math.ceil(margin*sx));my=max(1,math.ceil(margin*sy));w,h=image_size
    clamp=lambda x,limit:max(0,min(limit,x))
    rects={"left":[clamp(left-mx,w),clamp(top,h),clamp(left+mx,w),clamp(bottom,h)],
           "right":[clamp(right-mx,w),clamp(top,h),clamp(right+mx,w),clamp(bottom,h)],
           "top":[clamp(left,w),clamp(top-my,h),clamp(right,w),clamp(top+my,h)],
           "bottom":[clamp(left,w),clamp(bottom-my,h),clamp(right,w),clamp(bottom+my,h)]}
    return {name:rect for name,rect in rects.items() if rect[2]>rect[0] and rect[3]>rect[1]}


def composed_clip_edges(page,snapshot,margin=3):
    raw=page.screenshot(animations="allow")
    with Image.open(BytesIO(raw)) as shot:image=shot.convert("RGB")
    viewport=(snapshot["viewport"]["width"],snapshot["viewport"]["height"]);edges=[]
    for card_index,card in enumerate(snapshot["cards"]):
        if not card["visible"]:continue
        for clip_index,clip in enumerate(card["clips"]):
            bands={}
            for edge,box in clip_edge_rects(clip["rect"],viewport,image.size,margin).items():
                crop=image.crop(box);stream=BytesIO();crop.save(stream,format="PNG");png=stream.getvalue()
                bands[edge]={"pixelRect":box,"size":list(crop.size),"pngSha256":hashlib.sha256(png).hexdigest(),
                             "pngBase64":base64.b64encode(png).decode("ascii")}
            edges.append({"cardIndex":card_index,"clipIndex":clip_index,"owner":clip["owner"],
                          "overflowX":clip["overflowX"],"overflowY":clip["overflowY"],
                          "outerRect":clip["outerRect"],"clientBox":clip["clientBox"],
                          "cssClientRect":clip["rect"],"bands":bands})
    return {"viewport":list(image.size),"viewportPngSha256":hashlib.sha256(raw).hexdigest(),
            "edgeMarginCssPx":margin,"edges":edges}


def glyph_witness(actual,backing,black,white,restored,labels,receipt=None):
    from PIL import ImageDraw
    ims=[im.convert("RGB") for im in (actual,backing,black,white,restored)]
    a,b,k,w,r=ims;assert all(im.size==a.size for im in ims)
    mask=Image.new("1",a.size);draw=ImageDraw.Draw(mask);scores=[]
    for label in labels:
        locs=set()
        for q in label["rects"]:
            l,t,d,f=math.floor(q["left"]),math.floor(q["top"]),math.ceil(q["right"]),math.ceil(q["bottom"])
            assert 0<=l<d<=a.width and 0<=t<f<=a.height
            draw.rectangle((l,t,d-1,f-1),fill=1);locs.update((x,y) for x in range(l,d) for y in range(t,f))
    restored_delta=pixel_delta(a,r,mask)
    if receipt is not None:receipt["originalVsRestored"]=restored_delta
    assert restored_delta["all"]["changedPixels"]==0,f"full original viewport not restored: {restored_delta}"
    phase_deltas={name:pixel_delta(a,im,mask) for name,im in (("backing",b),("black",k),("white",w))}
    if receipt is not None:receipt["originalVsProbePhases"]=phase_deltas
    for label in labels:
        locs={(x,y) for q in label["rects"]
              for x in range(math.floor(q["left"]),math.ceil(q["right"]))
              for y in range(math.floor(q["top"]),math.ceil(q["bottom"]))}
        # No need to invent opaque paint for a deliberately 80%-opaque native
        # label: independent opposite fills expose its actual effective-alpha
        # full core. Keep the actual unmodified original/backing contrast.
        expected=round(255*label["opacity"]);assert expected>=128
        values=[contrast(a.getpixel(p),b.getpixel(p)) for p in locs if all(abs((hi-lo)-expected)<=8 for lo,hi in zip(k.getpixel(p),w.getpixel(p)))]
        assert values,f"no independently exposed actual glyph core: {label['text']}"
        scores.append({"text":label["text"],"corePixels":len(values),"worst":min(values),"below4_5":sum(v<4.5 for v in values)})
    for name,delta in phase_deltas.items():
        assert delta["outsideLabels"]["changedPixels"]==0,f"non-glyph scene changed during {name}: {delta}"
    return scores


def diagnostics(page,out,side,stage,args,cap,forced,record):
    before=cap["before"];nodes=[n for c,ls in zip(before["cards"],args["labels"]) if c["visible"] for n in ls];labels=all_labels(before)
    record["contrastProbeGeometry"]={"baseline":geometry(before),"phases":{},"restored":None}
    assert snap(stage,args)==before,"contrast probe baseline geometry differs from captured original"
    originals=[n.get_attribute("style") for n in nodes];last=list(originals);files=[]
    try:
        for phase,paint in zip(PHASES[:3],("transparent","#000000","#ffffff")):
            for i,n in enumerate(nodes):
                last[i]=n.evaluate("""(e,p)=>{if(e.getAttribute('style')!==p.expected)throw Error('actual label style changed');if(p.forced){e.style.setProperty('forced-color-adjust','none','important');e.style.setProperty('color',p.css.color,'important');e.style.setProperty('background-color',p.css.background,'important');e.style.setProperty('border-color',p.css.border,'important')}e.style.setProperty('-webkit-text-fill-color',p.paint,'important');return e.getAttribute('style')}""",{"expected":last[i],"forced":forced,"css":labels[i],"paint":paint})
            expected=before
            if forced:expected={**before,"cards":[{**c,"labels":[{**v,"forcedAdjust":"none"} for v in c["labels"]]} for c in before["cards"]]}
            phase_snapshot=snap(stage,args)
            record["contrastProbeGeometry"]["phases"][phase]={"expected":geometry(expected),
                "observed":geometry(phase_snapshot),"exact":phase_snapshot==expected}
            assert phase_snapshot==expected
            f=out/f"{side}-reduced-contrast-{phase}.png";page.screenshot(path=str(f),animations="allow");files.append(f)
            record["contrastProbeGeometry"]["phases"][phase]["screenshotSha256"]=sha(f)
            phase_after=snap(stage,args)
            record["contrastProbeGeometry"]["phases"][phase]["afterScreenshotExact"]=phase_after==expected
            assert phase_after==expected
    finally:
        for n,orig,expected in zip(nodes,originals,last):
            n.evaluate("""(e,p)=>{if(e.getAttribute('style')!==p.expected)throw Error('actual label style changed before restore');if(p.orig===null)e.removeAttribute('style');else e.setAttribute('style',p.orig)}""",{"orig":orig,"expected":expected})
    restored_snapshot=snap(stage,args)
    record["contrastProbeGeometry"]["restored"]={"observed":geometry(restored_snapshot),
        "exact":restored_snapshot==before}
    assert restored_snapshot==before
    f=out/f"{side}-reduced-contrast-restored.png";page.screenshot(path=str(f),animations="allow");files.append(f)
    restored_after=snap(stage,args)
    record["contrastProbeGeometry"]["restored"]["screenshotSha256"]=sha(f)
    record["contrastProbeGeometry"]["restored"]["afterScreenshotExact"]=restored_after==before
    assert restored_after==before
    from contextlib import ExitStack
    with ExitStack() as stack:
        images=[stack.enter_context(Image.open(p)) for p in [out/f"{side}-reduced-viewport.png",*files]]
        pixel_receipt={}
        record["contrastProbePixels"]=pixel_receipt
        witness=glyph_witness(*images,labels,pixel_receipt)
    # Reference failures are retained honestly for comparison; the first-party
    # native Card must satisfy every actual sampled label, not the median.
    if side=="kinora":assert all(x["below4_5"]==0 for x in witness),"Kinora Card actual glyph contrast failed"
    return {"labels":witness,"diagnostics":{phase:sha(f) for phase,f in zip(PHASES,files)}}


def compose(out,state):
    with Image.open(out/f"official-{state}.png") as a,Image.open(out/f"kinora-{state}.png") as b:
        w,h=a.size;assert b.size==(w,h);board=Image.new("RGB",(2*w+48,h+60),"#20242a");d=ImageDraw.Draw(board)
        d.text((16,12),"Liquid Glass – original live weather/calendar",fill="white");d.text((w+32,12),"Kinora – original static metadata Card",fill="white")
        board.paste(a,(16,38));board.paste(b,(w+32,38));board.save(out/f"{state}-side-by-side.png")


def one(loc):
    loc.wait_for(state="visible",timeout=45000);assert loc.count()==1;return loc.element_handle()


def admit(page,nodes):
    return page.evaluate("""nodes=>{const records=new Map();let retired=false;const ancestry=new Set();for(const n of nodes){if(!n.isConnected)throw Error('owner unavailable');for(let a=n;a;a=a.parentNode)ancestry.add(a)}const consume=rows=>{if(rows.some(r=>[...r.removedNodes].some(n=>ancestry.has(n)||nodes.some(x=>n.contains?.(x)))))retired=true};const observer=new MutationObserver(consume);observer.observe(document,{subtree:true,childList:true});window.__cardAudit={check(id){consume(observer.takeRecords());return id===1&&!retired&&nodes.every(n=>n.isConnected)}};return 1}""",nodes)


def change(a,b,card):
    r=rect(card["rect"]);box=[math.ceil(r["left"]+4),math.ceil(r["top"]+4),math.floor(r["right"]-4),math.floor(r["bottom"]-4)]
    return sum(max(p)>=12 for p in ImageChops.difference(a.crop(box).convert("RGB"),b.crop(box).convert("RGB")).getdata())


def run_case(browser,out,report,checkpoint,side,vp,scheme,forced):
    row={"captures":{},"blocked":[],"expectedBlocked":[],"errors":[],"functional":False};report["cases"][side]=row;checkpoint()
    ctx=browser.new_context(viewport={"width":vp[0],"height":vp[1]},device_scale_factor=1,color_scheme=scheme,forced_colors="active" if forced else "none",reduced_motion="reduce" if forced else "no-preference",locale="en-GB",service_workers="block")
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
    page=ctx.new_page();page.on("pageerror",lambda e:row["errors"].append(str(e)))
    try:
        page.goto(ORIGINS[side]+SOURCE[side]["route"],wait_until="domcontentloaded",timeout=60000)
        if side=="official":
            stage=one(page.locator("section").filter(has=page.get_by_role("heading",name="Card",exact=True)))
            cards=stage.query_selector_all("[data-bleed] > [data-glass-host]");assert len(cards)==2
            page.wait_for_function("c=>{const p=c.querySelectorAll('p');return p.length>=2&&/^\\d+$/.test(p[1].textContent.trim())}",arg=cards[1])
        else:
            theme="light" if scheme=="light" else "dim-charcoal";page.get_by_label("Lab theme").select_option(theme);page.get_by_label("Material tier").select_option("full")
            page.wait_for_function("v=>document.documentElement.dataset.prismAppearanceChoice===v",arg=theme)
            stage=one(page.locator('[data-sample="technical-badges"].ds-card.kp-card'));cards=[stage]
        stage.scroll_into_view_if_needed();page.mouse.move(1,1)
        row["theme"]=page.evaluate("""()=>{const root=document.documentElement;return {theme:root.dataset.theme??null,choice:root.dataset.prismAppearanceChoice??null,selected:localStorage.getItem('liquid-glass-theme'),rootScheme:getComputedStyle(root).colorScheme,inlineScheme:root.style.colorScheme,mediaScheme:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light',preferLight:matchMedia('(prefers-color-scheme: light)').matches,preferDark:matchMedia('(prefers-color-scheme: dark)').matches,forcedAdjust:getComputedStyle(root).forcedColorAdjust}}""")
        assert row["theme"]==expected_theme(side,scheme,forced)
        canvases=[c.query_selector(":scope > canvas") for c in cards]
        if side=="official":assert all(canvases)
        labels=[]
        for c in cards:
            loc=c.query_selector_all("p,li span" if side=="official" else "h2,p,.tech-badge")
            labels.append([n for n in loc if n.evaluate("e=>[...e.childNodes].some(x=>x.nodeType===Node.TEXT_NODE&&x.textContent.trim())")])
        token=admit(page,[stage,*cards,*[n for n in canvases if n],*[n for ls in labels for n in ls]])
        args={"side":side,"cards":cards,"canvases":canvases,"labels":labels,"token":token}
        if side=="official" and not forced:page.wait_for_function("cs=>cs.every(c=>!c.getClientRects().length||c.hasAttribute('data-glass-ready'))",arg=cards,timeout=20000)
        if not forced:
            moving=side=="official"
            a=capture(page,out,row,side,"moving-a",stage,args,vp,forced,moving,scheme);checkpoint();page.wait_for_timeout(450)
            b=capture(page,out,row,side,"moving-b",stage,args,vp,forced,moving,scheme);checkpoint()
            assert geometry(a["before"])==geometry(b["before"]),"actual moving/static card layout changed between comparison frames"
            with Image.open(out/f"{side}-moving-a-viewport.png") as aa,Image.open(out/f"{side}-moving-b-viewport.png") as bb:
                changes=[change(aa,bb,c) for c in a["before"]["cards"] if c["visible"]]
            assert any(x>8 for x in changes) if moving else all(x==0 for x in changes)
            if moving:assert any(c["canvas"]["sha256"]!=d["canvas"]["sha256"] for c,d in zip(a["before"]["cards"],b["before"]["cards"]) if c["visible"])
            row["motionPixels"]=changes
            owner=cards[0];owner.evaluate("e=>{e.__cardHover=[];e.addEventListener('pointerenter',v=>e.__cardHover.push({trusted:v.isTrusted,mouse:v.pointerType==='mouse',owner:v.currentTarget===e}),{passive:true})}")
            box=owner.bounding_box();assert box;x=box["x"]+box["width"]/2;y=box["y"]+box["height"]/2
            assert owner.evaluate("(e,[x,y])=>e.contains(document.elementFromPoint(x,y))",[x,y])
            page.mouse.move(x,y)
            page.wait_for_function("e=>e.matches(':hover')&&e.__cardHover.some(v=>v.trusted&&v.mouse&&v.owner)",arg=owner)
            row["hover"]=owner.evaluate("e=>e.__cardHover")
            h=capture(page,out,row,side,"hover",stage,args,vp,forced,moving,scheme);checkpoint()
            assert h["before"]["cards"][0]["hover"] and h["before"]["cards"][0]["rect"]==b["before"]["cards"][0]["rect"]
            page.mouse.move(1,1);page.emulate_media(reduced_motion="reduce")
        cap=capture(page,out,row,side,"reduced",stage,args,vp,forced,False,scheme);checkpoint()
        assert cap["before"]["reduced"];page.wait_for_timeout(400);assert snap(stage,args)==cap["after"]
        row["contrast"]=diagnostics(page,out,side,stage,args,cap,forced,row);row["functional"]=True
    except Exception as err:
        row["failure"]=repr(err);row["traceback"]=traceback.format_exc(limit=6);report["failures"].append({"side":side,"failure":repr(err)})
    finally:
        if row["blocked"] or row["errors"]:report["failures"].append({"side":side,"blocked":row["blocked"],"pageErrors":row["errors"]})
        ctx.close();checkpoint()


def verify_group(root,commit,run,attempt,scheme,width,candidate=None):
    from contextlib import ExitStack
    vp=(width,844 if width==390 else 900);forced=scheme=="forced";required=expected_files(forced)
    r=json.loads((root/"card-comparison-report.json").read_text()) if candidate is None else candidate
    assert (r["kinoraSha"],r["officialSha"],r["runId"],r["runAttempt"],r["scheme"],r["viewport"])==(commit,UPSTREAM,run,attempt,scheme,list(vp))
    assert r["sources"]==SOURCE and r["officialBlobs"]==PINS and r["passed"] is r["complete"] is r["executionComplete"] is True and not r["failures"]
    assert r["requiredFiles"]==required and set(r["artifactSha256"])==set(required)=={p.name for p in root.glob("*.png")} and set(r["cases"])==set(SIDES)
    for side in SIDES:
        row=r["cases"][side];assert row["functional"] is True and not row["blocked"] and not row["errors"] and set(row["captures"])==set(states(forced))
        root_scheme="dark" if scheme=="dark" else "light"
        assert row["theme"]==expected_theme(side,root_scheme,forced)
        dates=[]
        for state in states(forced):
            cap=row["captures"][state];a,b=cap["before"],cap["after"];moving=side=="official" and state!="reduced"
            assert cap["animatedBracket"] is moving and (geometry(a)==geometry(b) if moving else a==b)
            assert cap["bounds"]==validate(a,vp,side,forced,moving,root_scheme)==validate(b,vp,side,forced,moving,root_scheme)
            if side=="official":dates.extend([a["nativeDate"],b["nativeDate"]])
            full=root/f"{side}-{state}-viewport.png";copy=root/f"{side}-{state}.png"
            assert cap["viewportSha256"]==sha(full) and cap["cropSha256"]==sha(copy)
            with Image.open(full) as f,Image.open(copy) as c:
                assert f.format==c.format=="PNG" and f.size==c.size==vp and f.convert("RGB").tobytes()==c.convert("RGB").tobytes()
        if dates:assert all(d==dates[0] for d in dates),"actual native page Date changed across comparison states"
        cap=row["captures"]["reduced"];assert cap["before"]["reduced"]
        files=[root/f"{side}-reduced-contrast-{p}.png" for p in PHASES]
        with ExitStack() as stack:
            images=[stack.enter_context(Image.open(p)) for p in [root/f"{side}-reduced-viewport.png",*files]]
            assert all(im.size==vp and im.format=="PNG" for im in images)
            witness=glyph_witness(*images,all_labels(cap["before"]))
        assert row["contrast"]=={"labels":witness,"diagnostics":{p:sha(f) for p,f in zip(PHASES,files)}}
        if side=="kinora":assert all(x["below4_5"]==0 for x in witness)
        if not forced:
            a,b=row["captures"]["moving-a"]["before"],row["captures"]["moving-b"]["before"]
            assert geometry(a)==geometry(b)
            with Image.open(root/f"{side}-moving-a-viewport.png") as aa,Image.open(root/f"{side}-moving-b-viewport.png") as bb:changes=[change(aa,bb,c) for c in a["cards"] if c["visible"]]
            assert row["motionPixels"]==changes and (any(x>8 for x in changes) if side=="official" else all(x==0 for x in changes))
            if side=="official":assert any(c["canvas"]["sha256"]!=d["canvas"]["sha256"] for c,d in zip(a["cards"],b["cards"]) if c["visible"])
            assert any(e["trusted"] and e["mouse"] and e["owner"] for e in row["hover"]) and row["captures"]["hover"]["before"]["cards"][0]["hover"]
    for state in states(forced):
        with Image.open(root/f"{state}-side-by-side.png") as board,Image.open(root/f"official-{state}.png") as a,Image.open(root/f"kinora-{state}.png") as b:
            w,h=vp;assert board.format=="PNG" and board.size==(2*w+48,h+60)
            for x,im in ((16,a),(w+32,b)):assert board.crop((x,38,x+w,38+h)).convert("RGB").tobytes()==im.convert("RGB").tobytes()
    for f in required:assert sha(root/f)==r["artifactSha256"][f]


def promote_verified(report,verify):
    # Candidate flags exist only in process memory until independent validation
    # completes. Earlier atomic checkpoints retain false flags even if killed.
    assert report["executionComplete"] is True and report["complete"] is report["passed"] is False and not report["failures"]
    candidate=json.loads(json.dumps({**report,"complete":True,"passed":True}))
    verify(candidate)
    report["complete"]=report["passed"]=True


def main():
    p=argparse.ArgumentParser();p.add_argument("--output");p.add_argument("--official-sha");p.add_argument("--kinora-sha",required=True);p.add_argument("--run-id",required=True);p.add_argument("--run-attempt",required=True);p.add_argument("--scheme",choices=("light","dark","forced"));p.add_argument("--width",type=int,choices=(390,1440));p.add_argument("--verify-aggregate");a=p.parse_args()
    assert len(a.kinora_sha)==40 and all(c in "0123456789abcdef" for c in a.kinora_sha) and a.run_id.isdecimal() and a.run_attempt.isdecimal()
    group=lambda s,w:f"card-comparison-{a.kinora_sha}-{s}-{w}-attempt-{a.run_attempt}"
    if a.verify_aggregate:
        base=Path(a.verify_aggregate);assert {d.name for d in base.iterdir()}=={group(s,w) for s in ("light","dark","forced") for w in (390,1440)}
        for s in ("light","dark","forced"):
            for w in (390,1440):
                d=base/group(s,w);reports=list(d.rglob("card-comparison-report.json"));assert len(reports)==1
                assert {p.resolve() for p in d.rglob("*.png")}=={(reports[0].parent/f).resolve() for f in expected_files(s=="forced")}
                verify_group(reports[0].parent,a.kinora_sha,a.run_id,a.run_attempt,s,w)
        print("Six exact Card original-scene artifact groups verified");return
    assert a.output and a.official_sha==UPSTREAM and a.scheme and a.width
    clean(".",a.kinora_sha);clean(".comparison-reference",UPSTREAM)
    out=Path(a.output);out.mkdir(parents=True,exist_ok=False);vp=(a.width,844 if a.width==390 else 900);forced=a.scheme=="forced";required=expected_files(forced)
    report={"classification":"Actual original live weather/calendar GlassCard versus static authored metadata PrismCard; different purposes, no optical parity or superiority claim","sources":SOURCE,"officialBlobs":PINS,"kinoraSha":a.kinora_sha,"officialSha":UPSTREAM,"runId":a.run_id,"runAttempt":a.run_attempt,"scheme":a.scheme,"viewport":vp,"requiredFiles":required,"cases":{},"failures":[],"executionComplete":False,"complete":False,"passed":False}
    def checkpoint():
        target=out/"card-comparison-report.json";tmp=target.with_suffix(".tmp");tmp.write_text(json.dumps(report,indent=2)+"\n");tmp.replace(target)
    checkpoint()
    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True,chromium_sandbox=True,timeout=25000);report["browserVersion"]=browser.version
            for side in SIDES:run_case(browser,out,report,checkpoint,side,vp,"dark" if a.scheme=="dark" else "light",forced)
            browser.close()
        for state in states(forced):
            if all(state in report["cases"][side]["captures"] for side in SIDES):compose(out,state)
            checkpoint()
        clean(".",a.kinora_sha);clean(".comparison-reference",UPSTREAM);report["executionComplete"]=True
        complete=all(row["functional"] and set(row["captures"])==set(states(forced)) for row in report["cases"].values()) and set(report["cases"])==set(SIDES) and set(required)=={p.name for p in out.glob("*.png")}
        if not complete:report["failures"].append("exact current state matrix incomplete")
        if complete and not report["failures"]:
            report["artifactSha256"]={name:sha(out/name) for name in required}
            promote_verified(report,lambda candidate:verify_group(out,a.kinora_sha,a.run_id,a.run_attempt,a.scheme,a.width,candidate))
    except Exception as err:report["failures"].append({"runner":repr(err),"traceback":traceback.format_exc(limit=6)})
    finally:checkpoint()
    raise SystemExit(0 if report["passed"] else 1)


if __name__=="__main__":main()
