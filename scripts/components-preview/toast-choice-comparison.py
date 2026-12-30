#!/usr/bin/env python3
"""Pinned actual Toast choice-light evidence. Only native inputs and real copied pixels."""
import argparse
import base64
import hashlib
import json
import subprocess
import time
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image, ImageChops
from component_evidence_receipts import actual_crop, png_receipt, inventory_complete, atomic_checkpoint

UPSTREAM="38ed8b9b2792e80cc6878230f395318a9c1d4d61"
ORIGINS={"official":"http://127.0.0.1:4202","kinora":"http://127.0.0.1:4201"}
SOURCES={"src/components/liquid-glass/glass-toast.tsx":"5115424743557eb1a30edb8e5776ede99e76ba0b",
         "src/docs/demos/glass-toast-basic.tsx":"41e7e3ea769cd255fd10b76d084f4bfee8f7f021"}
CASES=("light","dark","forced","reduced")
VIEWPORT=(1440,900)
BLOCKED={"https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap",
         "https://v.akalan.dev/_v/s.js","https://api.github.com/repos/bilalgursen/liquid-glass"}
OWNER=r"""(host,p)=>{
 const a=p.action,side=p.side;
 const uniqueText=(value)=>{const w=document.createTreeWalker(host,NodeFilter.SHOW_TEXT),found=[];let n;while(n=w.nextNode())if(n.textContent.trim()===value)found.push(n);if(found.length!==1)throw Error('Title/message occurrence ambiguous');return found[0]};
 const title=uniqueText('Event created'),message=uniqueText('Friday, June 12 at 10:00');
 const closes=[...host.querySelectorAll('button[aria-label="'+(side==='official'?'Close':'Dismiss toast')+'"]')];
 if(closes.length!==1)throw Error('Exact close occurrence missing');const close=closes[0];
 const state={a,title,message,close,retired:false,canvas:undefined,ancestry:new Set(),events:[]};
 const admit=n=>{for(let q=n;q;q=q.parentNode)state.ancestry.add(q)};
 for(const n of [host,a,title,message,close])admit(n);
 const scan=records=>{for(const record of records)for(const removed of record.removedNodes)if([...state.ancestry].some(n=>removed===n||removed.contains(n)))state.retired=true};
 const observer=new MutationObserver(scan);observer.observe(document,{subtree:true,childList:true});
 state.check=()=>{scan(observer.takeRecords());
  if(state.retired||!host.isConnected||!a.isConnected||a.closest('[data-glass-host]')!==host||!host.contains(title)||!host.contains(message)||!host.contains(close))throw Error('Exact native toast ancestry retired');
  const liveCloses=[...host.querySelectorAll('button[aria-label="'+(side==='official'?'Close':'Dismiss toast')+'"]')];
  if(uniqueText('Event created')!==title||uniqueText('Friday, June 12 at 10:00')!==message||liveCloses.length!==1||liveCloses[0]!==close)throw Error('Exact title/message/close occurrence became ambiguous or replaced');
  const candidates=[...document.querySelectorAll(side==='official'?'[data-glass-toast]':'.ds-toast')].filter(h=>h.isConnected&&h.textContent.includes('Event created')&&h.textContent.includes('Friday, June 12 at 10:00'));
  const liveActions=[...host.querySelectorAll('button[data-glass-pick]')].filter(e=>e.textContent.trim()==='Undo');
  if(candidates.length!==1||candidates[0]!==host||liveActions.length!==1||liveActions[0]!==a)throw Error('Exact current toast/Undo occurrence ambiguous');
  if(state.canvas!==undefined&&host.querySelector(':scope > canvas')!==state.canvas)throw Error('Exact copied canvas occurrence changed');
 };
 state.pin=()=>{state.check();state.canvas=host.querySelector(':scope > canvas');if(state.canvas)admit(state.canvas);state.check()};
 state.finish=()=>{scan(observer.takeRecords());observer.disconnect();return {retired:state.retired,connected:host.isConnected,events:state.events.slice()}};
 Object.defineProperty(host,'__toastChoiceOwner',{value:state});
 for(const type of ['keydown','keyup','pointerdown','pointerup','pointercancel','click'])a.addEventListener(type,e=>{
  scan(observer.takeRecords());
  const pointer=type.startsWith('pointer');
  state.events.push({type,key:e.key??null,detail:e.detail??null,trusted:e.isTrusted,owner:e.composedPath().includes(a),focus:document.activeElement===a,retired:state.retired,
   active:a.matches(':active'),button:pointer?e.button:null,buttons:pointer?e.buttons:null,pointerId:pointer?e.pointerId:null,primary:pointer?e.isPrimary:null,
   x:pointer||type==='click'?e.clientX:null,y:pointer||type==='click'?e.clientY:null,hit:pointer?a.contains(document.elementFromPoint(e.clientX,e.clientY)):null});
 },{capture:true,passive:true});
 state.check();
}"""
SAMPLE=r"""(host,p)=>{
 const owner=host.__toastChoiceOwner;owner.check();const a=owner.a;
 const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
 const visible=e=>{for(let q=e;q&&q instanceof Element;q=q.parentElement){const s=getComputedStyle(q);if(s.display==='none'||s.visibility!=='visible'||Number(s.opacity)<=0)return false}return true};
 const contains=(outer,inner)=>inner.left>=outer.left-.5&&inner.top>=outer.top-.5&&inner.right<=outer.right+.5&&inner.bottom<=outer.bottom+.5;
 const viewport={left:0,top:0,right:innerWidth,bottom:innerHeight};
 const clip=(r,node,include)=>{let b={...viewport};const chain=[];for(let q=include?node:node.parentElement;q;q=q.parentElement){
  const s=getComputedStyle(q),qr=rect(q),isClip=x=>/^(hidden|clip|scroll|auto)$/.test(x);
  const nonNone=x=>!!x&&x!=='none';
  if(nonNone(s.clipPath)||nonNone(s.maskImage)||nonNone(s.webkitMaskImage)||nonNone(s.maskBorderSource)||(s.clip&&s.clip!=='auto'))throw Error('Unqualified mask or nonrectangular ancestor clipping');
  // The required state is a settled, unit-scale screen-space receipt. Do not
  // mix untransformed client-box dimensions with an independently scaled/
  // rotated ancestor or an ancestor that transforms the clipping chain.
  const paintContain=/(^|\s)(paint|strict|content)(\s|$)/.test(s.contain);
  const cx=isClip(s.overflowX)||paintContain,cy=isClip(s.overflowY)||paintContain;
  // The genuine pinned official Undo intentionally scales to .97 while
  // active. It is admitted only on that exact non-clipping native action,
  // never on any containing layer, and actual screen geometry is retained.
  const allowedNativeActionScale=q===a&&p.side==='official'&&p.state.endsWith('held')&&a.classList.contains('active:scale-[0.97]')&&!cx&&!cy;
  let mx=1,my=1;
  if(nonNone(s.transform)){const m=new DOMMatrixReadOnly(s.transform);
   const off=[m.m12,m.m13,m.m14,m.m21,m.m23,m.m24,m.m31,m.m32,m.m34,m.m43];if(Math.abs(m.m33-1)>.0001||Math.abs(m.m44-1)>.0001||off.some(x=>Math.abs(x)>.0001))throw Error('Nonaxis ancestor transform');mx=m.m11;my=m.m22}
  const scales=nonNone(s.scale)?s.scale.split(/\s+/).map(x=>x.endsWith('%')?Number(x.slice(0,-1))/100:Number(x)):[1];
  if(scales.length>3||!scales.every(Number.isFinite)||(scales[2]??1)!==1)throw Error('Unqualified independent ancestor scale');
  const sx=mx*scales[0],sy=my*(scales[1]??scales[0]);
  if((Math.abs(sx-1)>.0001||Math.abs(sy-1)>.0001)&&!(allowedNativeActionScale&&Math.abs(sx-.97)<=.0001&&Math.abs(sy-.97)<=.0001))throw Error('Unqualified nonunit ancestor scale');
  if(nonNone(s.rotate)&&!(/^(?:[xyz] )?0(?:deg|rad|turn)?$/.test(s.rotate)))throw Error('Unqualified independent ancestor rotation');
  if(nonNone(s.perspective)||(s.zoom&&s.zoom!=='normal'&&Number(s.zoom)!==1))throw Error('Unqualified ancestor perspective/zoom');
  const rootViewport=q===document.documentElement||q===document.body;
  const left=qr.left+q.clientLeft,top=qr.top+q.clientTop,right=left+q.clientWidth,bottom=top+q.clientHeight;
  chain.push({tag:q.tagName,allowedNativeActionScale,scaleX:sx,scaleY:sy,overflowX:s.overflowX,overflowY:s.overflowY,contain:s.contain,cx,cy,rootViewport,client:{left,top,right,bottom},
    transform:s.transform??'',scale:s.scale??'',rotate:s.rotate??'',perspective:s.perspective??null,zoom:s.zoom??'',maskImage:s.maskImage??null,webkitMaskImage:s.webkitMaskImage??null,maskBorderSource:s.maskBorderSource??null,clipPath:s.clipPath??null,legacyClip:s.clip??''});
  if(!rootViewport){if(cx){b.left=Math.max(b.left,left);b.right=Math.min(b.right,right)}if(cy){b.top=Math.max(b.top,top);b.bottom=Math.min(b.bottom,bottom)}}
 }if(!contains(b,r))throw Error('Actual required text/control/focus clipped');return {...b,chain}};
 const textReceipt=n=>{const range=document.createRange();range.selectNodeContents(n);const boxes=[...range.getClientRects()].filter(b=>b.width>0&&b.height>0).map(b=>({left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height}));if(!boxes.length||!visible(n.parentElement))throw Error('Actual text hidden');return {text:n.textContent.trim(),rects:boxes,clips:boxes.map(b=>clip(b,n.parentElement,true))}};
 const textNode=[...a.childNodes].filter(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim()==='Undo');
 let label;if(textNode.length===1)label=textReceipt(textNode[0]);else{const w=document.createTreeWalker(a,NodeFilter.SHOW_TEXT),found=[];let n;while(n=w.nextNode())if(n.textContent.trim()==='Undo')found.push(n);if(found.length!==1)throw Error('Actual Undo glyph owner missing');label=textReceipt(found[0])}
 if(!(a instanceof HTMLButtonElement)||a.disabled||!a.hasAttribute('data-glass-pick')||!visible(host)||!visible(a))throw Error('Native choice invalid');
 const r=rect(host),q=rect(a),s=getComputedStyle(a),ps=getComputedStyle(a,'::before');
 const x=(q.left+q.right)/2,y=(q.top+q.bottom)/2;if(!a.contains(document.elementFromPoint(x,y)))throw Error('Current native choice center blocked');
 const focused=document.activeElement===a,focusVisible=focused&&a.matches(':focus-visible'),active=a.matches(':active'),hover=a.matches(':hover');
 const focusWanted=p.state==='focus'||p.state==='held';
 if(focusWanted&&!focusVisible)throw Error('Actual keyboard focus missing');
 if(p.state==='pre'&&focused)throw Error('Pre-focus contaminated');
 if(p.state.startsWith('pointer')&&!hover)throw Error('Actual pointer hover lost');
 if(p.state==='held'||p.state==='pointer-held'){if(!active)throw Error('Native held active state absent')}
 else if(active)throw Error('Premature active state');
 const colorRGBA=color=>{const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');if(!ctx||!CSS.supports('color',color))throw Error('Actual computed CSS color unsupported');ctx.fillStyle=color;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data]};
 let focusRect=null,focusClip=null;
 if(focusVisible){const width=parseFloat(s.outlineWidth),offset=parseFloat(s.outlineOffset);if(s.outlineStyle==='none'||s.outlineStyle==='hidden'||width<2||offset<0)throw Error('Actual native focus outline absent');const d=width+offset;focusRect={left:q.left-d,top:q.top-d,right:q.right+d,bottom:q.bottom+d};focusClip=clip(focusRect,a,false)}
 const close=owner.close,closeRect=rect(close),closeVisible=visible(close);
 const closeReceipt={rect:closeRect,visible:closeVisible,opacity:Number(getComputedStyle(close).opacity),clip:closeVisible?clip(closeRect,close,false):null,hit:false};
 if(closeVisible){const cx=(closeRect.left+closeRect.right)/2,cy=(closeRect.top+closeRect.bottom)/2;closeReceipt.hit=close.contains(document.elementFromPoint(cx,cy));if(!closeReceipt.hit)throw Error('Actual close center blocked')}
 if((p.side==='kinora'||p.state!=='pre')&&!closeVisible)throw Error('Actual close not visible');
 if(p.side==='kinora'&&(!contains(r,closeRect)||closeRect.width<44||closeRect.height<44||q.width<44||q.height<44))throw Error('Native standard targets smaller than 44 or outside host');
 const title=textReceipt(owner.title),message=textReceipt(owner.message);
 if(![...title.rects,...message.rects].every(b=>contains(r,b))||!label.rects.every(b=>contains(q,b)))throw Error('Actual glyphs outside their owner');
 const expectedPath=p.side==='official'?'/docs/toast':'/prism-controls-lab.html';
 const root=document.documentElement,theme={path:location.pathname,theme:root.dataset.theme,choice:root.dataset.prismAppearanceChoice,official:localStorage.getItem('liquid-glass-theme'),scheme:getComputedStyle(root).colorScheme,dark:matchMedia('(prefers-color-scheme: dark)').matches,forced:matchMedia('(forced-colors: active)').matches,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches};
 if(theme.path!==expectedPath||theme.dark!==(p.scheme==='dark')||theme.forced!==(p.case==='forced')||theme.reduced!==(p.case==='reduced')||(p.side==='official'?theme.theme!==p.scheme||theme.official!==p.scheme:theme.choice!==p.choice))throw Error('Current actual route/theme retired');
 const c=host.querySelector(':scope > canvas'),ready=host.hasAttribute('data-glass-ready');
 const result={host:r,action:q,actionClip:clip(q,a,false),actionScale:s.scale??'none',actionTransform:s.transform??'none',officialActiveScaleClass:a.classList.contains('active:scale-[0.97]'),title,message,label,close:closeReceipt,focusRect,focusClip,focused,focusVisible,active,hover,outline:s.outlineStyle,
  outlineWidth:s.outlineWidth,outlineOffset:s.outlineOffset,outlineColor:s.outlineColor,outlineRGBA:focusVisible?colorRGBA(s.outlineColor):null,ink:s.color,inkRGBA:colorRGBA(s.color),theme,
  pseudo:{background:ps.backgroundColor,border:ps.borderColor,shadow:ps.boxShadow,size:[ps.width,ps.height]},
  ready,canvasPresent:!!c,canvasVisible:!!c&&visible(c),scroll:[scrollX,scrollY],dpr:devicePixelRatio,paint:null};
 if(c&&visible(c)){
  const cs=getComputedStyle(c),cr=rect(c),dpr=Math.min(devicePixelRatio||1,2);
  const ew=Math.max(2,Math.round(parseFloat(cs.width)*dpr)),eh=Math.max(2,Math.round(parseFloat(cs.height)*dpr));
  if(!ready||c.width!==ew||c.height!==eh||c.width*c.height>2000000||!c.width||!c.height||cr.width<=0||cr.height<=0)return result;
  const ctx=c.getContext('2d');if(!ctx)throw Error('No actual copied canvas context');
  const data=ctx.getImageData(0,0,c.width,c.height).data;
  let alpha=0,l=c.width,t=c.height,rr=-1,b=-1;
  for(let i=3;i<data.length;i+=4)if(data[i]){const n=(i-3)/4,x=n%c.width,y=Math.floor(n/c.width);alpha++;l=Math.min(l,x);t=Math.min(t,y);rr=Math.max(rr,x);b=Math.max(b,y)}
  if(!alpha)return result;
  let binary='';for(let i=0;i<data.length;i+=32768)binary+=String.fromCharCode(...data.subarray(i,i+32768));
  const bounds={left:cr.left+l*cr.width/c.width,top:cr.top+t*cr.height/c.height,right:cr.left+(rr+1)*cr.width/c.width,bottom:cr.top+(b+1)*cr.height/c.height};
  if(!contains(cr,bounds))throw Error('Actual alpha outside its copied canvas');
  result.canvas=cr;result.canvasOpacity=Number(cs.opacity);let effectiveOpacity=1;for(let n=c;n&&n instanceof Element;n=n.parentElement)effectiveOpacity*=Number(getComputedStyle(n).opacity);result.canvasEffectiveOpacity=effectiveOpacity;result.paint={width:c.width,height:c.height,alpha,rgba:btoa(binary),bounds,clip:clip(bounds,c,true)};
 }
 owner.check();return result;
}"""

def git(*args):
    return subprocess.check_output(["git",*args],text=True).strip()

def sample(host,params,optical,allow_pending=False):
    v=host.evaluate(SAMPLE,params)
    assert v["dpr"]==1,v
    paint=v["paint"]
    if optical:
        if allow_pending and not (v['ready'] and v['canvasVisible'] and paint):return None,None
        assert v["ready"] and v["canvasVisible"] and paint,v
        raw=base64.b64decode(paint.pop("rgba"),validate=True)
        assert len(raw)==paint["width"]*paint["height"]*4
        paint["sha256"]=hashlib.sha256(raw).hexdigest()
    else:
        if allow_pending and (v['ready'] or v['canvasVisible'] or paint is not None):return None,None
        assert not v["ready"] and not v["canvasVisible"] and paint is None,v
        raw=None
    return v,raw

def signature(v):
    return json.dumps(v,sort_keys=True)

def current_stable(page,host,params,optical,baseline=None):
    deadline=time.monotonic()+5
    previous=None; repeats=0
    while time.monotonic()<deadline:
        v,raw=sample(host,params,optical,allow_pending=True)
        if v is None:previous=None;repeats=0;page.wait_for_timeout(80);continue
        sig=signature(v)
        if (baseline is None or not optical or v["paint"]["sha256"]!=baseline["paint"]["sha256"]) and sig==previous: repeats+=1
        else: repeats=1
        if repeats>=3 and (baseline is None or not optical or v["paint"]["sha256"]!=baseline["paint"]["sha256"]):return v,raw
        previous=sig
        page.wait_for_timeout(80)
    raise AssertionError("Actual same-owner stable current frame not reached")

def css_scale(transform,scale):
    import math
    import re
    mx=my=1
    if transform not in ("","none"):
        m=re.fullmatch(r"(matrix|matrix3d)\(([^)]+)\)",transform);assert m
        values=[float(x) for x in m[2].split(",")];assert all(math.isfinite(x) for x in values)
        if m[1]=="matrix":
            assert len(values)==6 and abs(values[1])<=.0001 and abs(values[2])<=.0001
            mx,my=values[0],values[3]
        else:
            assert len(values)==16 and all(abs(values[i]-(1 if i in (10,15) else 0))<=.0001 for i in range(16) if i not in (0,5,12,13))
            mx,my=values[0],values[5]
    factors=[1] if scale in ("","none") else [float(x[:-1])/100 if x.endswith("%") else float(x) for x in scale.split()]
    assert 1<=len(factors)<=3 and all(math.isfinite(x) for x in factors) and (len(factors)<3 or factors[2]==1)
    return mx*factors[0],my*factors[min(1,len(factors)-1)]

def same_choice_geometry(before,after):
    for key in ("host","scroll","dpr"):
        assert before[key]==after[key],f"Choice owner moved while held: {key}"
    a,b=before["action"],after["action"]
    initial=css_scale(before["actionTransform"],before["actionScale"])
    current=css_scale(after["actionTransform"],after["actionScale"])
    assert all(abs(x-1)<=.0001 for x in initial)
    if all(abs(x-1)<=.0001 for x in current):assert a==b
    else:
        assert after["theme"]["path"]=="/docs/toast" and after["officialActiveScaleClass"] and after["active"] and all(abs(x-.97)<=.0001 for x in current)
        assert abs(b["width"]-.97*a["width"])<=.5 and abs(b["height"]-.97*a["height"])<=.5
        assert all(abs((a[k]+a[j])-(b[k]+b[j]))<=1 for k,j in (("left","right"),("top","bottom")))
    l=max(a["left"],b["left"]);t=max(a["top"],b["top"]);r=min(a["right"],b["right"]);bottom=min(a["bottom"],b["bottom"])
    assert l<r and t<bottom
    return {"left":l,"top":t,"right":r,"bottom":bottom,"width":r-l,"height":bottom-t}

def choice_delta(before,after,raw_before,raw_after):
    a=same_choice_geometry(before,after)
    assert before["canvas"]==after["canvas"]
    p=before["paint"];q=after["paint"]
    assert p["width"]==q["width"] and p["height"]==q["height"]
    c=before["canvas"];w=p["width"];h=p["height"]
    assert isinstance(w,int) and isinstance(h,int) and w>0 and h>0 and len(raw_before)==len(raw_after)==w*h*4
    changed=0;admitted=0
    for y in range(h):
        sy=c["top"]+(y+.5)*c["height"]/h
        if not a["top"]<=sy<a["bottom"]:continue
        for x in range(w):
            sx=c["left"]+(x+.5)*c["width"]/w
            if not a["left"]<=sx<a["right"]:continue
            i=4*(y*w+x)
            if not (raw_before[i+3] and raw_after[i+3]):continue
            admitted+=1
            if raw_before[i:i+3]!=raw_after[i:i+3]:changed+=1
    assert admitted>=32 and changed>=16,{"actualCommonAlphaPixels":admitted,"actualChangedRGBPixels":changed}
    return {"actualCommonAlphaPixels":admitted,"actualChangedRGBPixels":changed}

def capture(page,host,params,v,out,name,files,optical):
    before,raw=sample(host,params,optical)
    assert signature(v)==signature(before),"Current frame changed before capture"
    r=required_rects(v,optical)
    box=actual_crop(r,VIEWPORT)
    full=out/f"{name}-viewport.png";crop=out/f"{name}.png"
    page.screenshot(path=str(full),animations="allow")
    after,_=sample(host,params,optical)
    assert signature(before)==signature(after),"Current frame changed during screenshot"
    with Image.open(full) as image:
        assert image.size==VIEWPORT
        image.crop(box).save(crop)
    for f in (full,crop):files[f.name]=png_receipt(f)
    if optical:
        optical_file=out/f"{name}-canvas.png"
        Image.frombytes("RGBA",(v["paint"]["width"],v["paint"]["height"]),raw).save(optical_file)
        files[optical_file.name]=png_receipt(optical_file)
    return {"sample":v,"crop":list(box)}

def required_rects(v,optical):
    r=[v["host"],v["action"],*v["title"]["rects"],*v["message"]["rects"],*v["label"]["rects"]]
    if v["close"]["visible"]:r.append(v["close"]["rect"])
    if v["focusRect"]:r.append(v["focusRect"])
    if optical:r.append(v["paint"]["bounds"])
    return r

def cases_for(case):return ["official","kinora"] if case in ("light","dark") else ["kinora"]
STATES=("pre","focus","held","pointer-rest","pointer-held")
def required_for(case):
    files=[f"{side}-{state}{suffix}.png" for side in cases_for(case) for state in STATES for suffix in ("","-viewport")]
    return files+[f"{side}-{state}-canvas.png" for side in cases_for(case) for state in STATES]+[f"{state}-pair.png" for state in STATES] if len(cases_for(case))==2 else files

def clean_sources(reference=True):
    assert git("status","--porcelain","--untracked-files=no")=="","Kinora tracked checkout changed"
    if reference:assert git("-C",".comparison-reference","status","--porcelain","--untracked-files=no")=="","Official tracked checkout changed"
    return {"kinora":git("rev-parse","HEAD"),"official":git("-C",".comparison-reference","rev-parse","HEAD") if reference else None,"trackedClean":True}

def focus_receipt(page,trigger):
    return page.evaluate("""t=>{if(!t.isConnected)throw Error("Exact trigger retired");const e=document.activeElement;return {triggerFocused:e===t,tag:e?.tagName??null,
      label:e?.getAttribute('aria-label')??e?.textContent?.trim().slice(0,80)??null}}""",trigger)

def current_status(stage,side):
    if side!="kinora":return None
    return stage.evaluate("""e=>{if(!e.isConnected)throw Error("Exact Lab event owner retired");const nodes=e.querySelectorAll(`[aria-label="Sample event state"]`);if(nodes.length!==1)throw Error("Actual event state ambiguous");const node=nodes[0];if(Object.prototype.hasOwnProperty.call(e,"__toastStatusOwner")&&e.__toastStatusOwner!==node)throw Error("Actual event state occurrence replaced");if(!Object.prototype.hasOwnProperty.call(e,"__toastStatusOwner"))Object.defineProperty(e,"__toastStatusOwner",{value:node});return node.innerText.trim()}""")

def exact_events(events,mode):
    expected=("keydown","keyup","click") if mode=="key" else ("pointerdown","pointerup","click")
    assert len(events)==3 and tuple(e["type"] for e in events)==expected
    assert all(e["trusted"] and e["owner"] and not e["retired"] for e in events),events
    down,up,click=events
    if mode=="key":
        assert down["key"]==up["key"]==" " and down["focus"] and up["focus"] and click["detail"]==0,events
    else:
        assert down["pointerId"]==up["pointerId"] and down["primary"] is True and up["primary"] is True
        assert down["button"]==up["button"]==0 and down["buttons"]==1 and up["buttons"]==0 and down["hit"] is True and up["hit"] is True,events
        assert click["detail"]==1 and abs(down["x"]-up["x"])<=1 and abs(down["y"]-up["y"])<=1 and abs(click["x"]-up["x"])<=1 and abs(click["y"]-up["y"])<=1,events
    return True

def outside_choice_glyph(x,y,before,after):
    # Text movement (including the reference's real .97 active scale) is not
    # a visible optical-material sample. Exclude both actual glyph boxes and
    # their 2-CSS-pixel antialias fringe, without relaxing raw alpha thresholds.
    return not any(r["left"]-2<=x+.5<=r["right"]+2 and r["top"]-2<=y+.5<=r["bottom"]+2
                   for r in (*before["label"]["rects"],*after["label"]["rects"]))

def viewport_witness(out,side,states,optical):
    # Final composited viewport pixels, independently of the raw copied canvas.
    # The exact same physical native choice and screen backing are paired.
    from math import ceil,floor
    from statistics import median
    def approx(x,y,t=3):return max(abs(a-b) for a,b in zip(x[:3],y[:3]))<=t
    def contrast(a,b):
        def lum(c):
            x=[v/255 for v in c[:3]];x=[v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in x]
            return .2126*x[0]+.7152*x[1]+.0722*x[2]
        lo,hi=sorted((lum(a),lum(b)));return (hi+.05)/(lo+.05)

    def stable_backing(before,after,frames):
        # Neither toast, its actual optical alpha, its corner close nor its
        # real focus outline belongs to the adjacent page backing witness.
        rects=[r for frame in frames for r in required_rects(frame,optical)]
        l=min(r["left"] for r in rects);t=min(r["top"] for r in rects)
        rr=max(r["right"] for r in rects);b=max(r["bottom"] for r in rects)
        xs=range(ceil(l+.3*(rr-l)),floor(l+.7*(rr-l)))
        ys=range(ceil(t+.3*(b-t)),floor(t+.7*(b-t)))
        points={(x,y) for x in xs for y in (floor(t)-3,ceil(b)+2)}
        points|={(x,y) for y in ys for x in (floor(l)-3,ceil(rr)+2)}
        points={(x,y) for x,y in points if 0<=x<before.width and 0<=y<before.height}
        assert len(points)>=8 and all(approx(before.getpixel(p),after.getpixel(p)) for p in points),{"adjacentBackingPixels":len(points)}
        return len(points)

    def ink_pixels(frame,image):
        a=frame["action"];ink=frame["inkRGBA"];assert ink[3]==255
        box=frame["label"]["rects"];hits=[]
        for r in box:
            for y in range(ceil(r["top"]),floor(r["bottom"])):
                for x in range(ceil(r["left"]),floor(r["right"])):
                    if approx(image.getpixel((x,y)),ink):hits.append((x,y))
        assert len(set(hits))>=4,"Actual native Undo glyph not visibly painted"
        samples=[]
        for y in range(ceil(a["top"]+.25*a["height"]),floor(a["bottom"]-.25*a["height"])):
            for x in range(ceil(a["left"]+.15*a["width"]),floor(a["right"]-.15*a["width"])):
                if not any(r["left"]-2<=x<=r["right"]+2 and r["top"]-2<=y<=r["bottom"]+2 for r in box):samples.append(image.getpixel((x,y)))
        assert len(samples)>=8
        bg=tuple(median([x[i] for x in samples]) for i in range(3))
        ratio=contrast(ink,bg);assert ratio>=4.5,{"actualNativeGlyphContrast":ratio}
        return {"glyphPixels":len(set(hits)),"contrast":ratio}

    def current_choice(before,after,first,second,first_state,second_state):
        q=same_choice_geometry(before,after);assert after["active"]
        changed=0;correlated=0
        if optical:
            assert before["canvas"]==after["canvas"] and before["paint"]["width"]==after["paint"]["width"] and before["paint"]["height"]==after["paint"]["height"]
            c=before["canvas"];w=before["paint"]["width"];h=before["paint"]["height"]
            with Image.open(out/f"{side}-{first_state}-canvas.png") as im0,Image.open(out/f"{side}-{second_state}-canvas.png") as im1:
                raw0=im0.tobytes();raw1=im1.tobytes()
            assert len(raw0)==len(raw1)==w*h*4
        for y in range(ceil(q["top"]+.15*q["height"]),floor(q["bottom"]-.15*q["height"])):
            for x in range(ceil(q["left"]+.15*q["width"]),floor(q["right"]-.15*q["width"])):
                if approx(first.getpixel((x,y)),second.getpixel((x,y))):continue
                changed+=1
                if optical and outside_choice_glyph(x,y,before,after):
                    xx=floor((x+.5-c["left"])*w/c["width"]);yy=floor((y+.5-c["top"])*h/c["height"])
                    if not (0<=xx<w and 0<=yy<h):continue
                    i=4*(yy*w+xx)
                    if raw0[i+3] and raw1[i+3] and raw0[i:i+3]!=raw1[i:i+3]:correlated+=1
        assert changed>=(16 if optical else 4),{"actualCompositedChoicePixels":changed}
        if optical:assert correlated>=16,{"actualCompositedPixelsWithCurrentRawOpticalDelta":correlated}
        receipt={"changedViewportPixels":changed,"stableAdjacentBackingPixels":stable_backing(first,second,[before,after])}
        if optical:receipt["correlatedCurrentRawOpticalPixels"]=correlated
        return receipt

    pre,focus,held=(states[k]["sample"] for k in ("pre","focus","held"))
    assert all(pre[k]==focus[k] for k in ("host","action","scroll","dpr"))
    same_choice_geometry(focus,held)
    assert not pre["focusVisible"] and focus["focusVisible"] and held["active"]
    ring=focus["focusRect"];a=focus["action"];expected=focus["outlineRGBA"];assert ring and expected[3]==255
    width=float(focus["outlineWidth"].removesuffix("px"));offset=float(focus["outlineOffset"].removesuffix("px"))
    assert width>=2 and 0<=offset<=8
    with Image.open(out/f"{side}-pre-viewport.png") as im0,Image.open(out/f"{side}-focus-viewport.png") as im1,Image.open(out/f"{side}-held-viewport.png") as im2:
        before=im0.convert("RGB");focused=im1.convert("RGB");pressed=im2.convert("RGB")
        witness=[]
        for y,adj in ((range(ceil(ring["top"]),floor(a["top"]-offset)),floor(ring["top"])-2),
                      (range(ceil(a["bottom"]+offset),floor(ring["bottom"])),ceil(ring["bottom"])+1)):
            if not 0<=adj<before.height:continue
            for x in range(ceil(a["left"]+.35*a["width"]),floor(a["left"]+.65*a["width"])):
                for yy in y:
                    if not 0<=yy<before.height:continue
                    p=(x,yy);q=(x,adj);b=before.getpixel(p);f=focused.getpixel(p)
                    if approx(f,expected) and not approx(b,f) and approx(before.getpixel(q),focused.getpixel(q)) and contrast(f,focused.getpixel(q))>=3:
                        witness.append(p)
        assert len(set(witness))>=6,{"actualFocusRingPixels":len(set(witness))}
        receipt={"focusRingPixels":len(set(witness)),"focusStableAdjacentBackingPixels":stable_backing(before,focused,[pre,focus]),
                 "keyboardChoice":current_choice(focus,held,focused,pressed,"focus","held")}
        if not optical:receipt["focusGlyph"]=ink_pixels(focus,focused);receipt["heldGlyph"]=ink_pixels(held,pressed)
    pr,ph=(states[k]["sample"] for k in ("pointer-rest","pointer-held"))
    assert pr["hover"] and ph["active"]
    with Image.open(out/f"{side}-pointer-rest-viewport.png") as ri,Image.open(out/f"{side}-pointer-held-viewport.png") as hi:
        rest=ri.convert("RGB");hold=hi.convert("RGB")
        receipt["pointerChoice"]=current_choice(pr,ph,rest,hold,"pointer-rest","pointer-held")
        if not optical:receipt["pointerHeldGlyph"]=ink_pixels(ph,hold)
    return receipt

def main(args):
    from playwright.sync_api import sync_playwright
    assert args.official_sha==UPSTREAM and git("rev-parse","HEAD")==args.kinora_sha and git("-C",".comparison-reference","rev-parse","HEAD")==UPSTREAM
    assert all(git("-C",".comparison-reference","rev-parse",f"HEAD:{p}")==sha for p,sha in SOURCES.items())
    out=Path(args.output);out.mkdir(parents=True,exist_ok=False)
    optical=args.case in ("light","dark");scheme="dark" if args.case=="dark" else "light"
    report={"scope":"Original official first Toast demo only dismisses its queue item (no onAction); Kinora actually undoes authored local event. Native keyboard and pointer choice receipts; no visual superiority claim",
      "officialSha":UPSTREAM,"kinoraSha":args.kinora_sha,"runId":args.run_id,"runAttempt":args.attempt,"sources":SOURCES,"case":args.case,"viewport":list(VIEWPORT),
      "sourceBefore":clean_sources(),"passed":False,"complete":False,"completedSides":[],"files":{},"sides":{}}
    checkpoint=lambda:atomic_checkpoint(out/"toast-choice-report.json",report)
    checkpoint()
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True,chromium_sandbox=True,timeout=25000)
            for side in cases_for(args.case):
                row={"states":{},"modes":{}}
                report["sides"][side]=row
                for mode in ("key","pointer"):
                    # Fresh independent page: the official NEWS index must
                    # restart and the exact same first authored event is used.
                    receipt={"external":[],"allowedBlocked":[],"pageErrors":[],"complete":False}
                    row["modes"][mode]=receipt;checkpoint()
                    context=browser.new_context(viewport={"width":VIEWPORT[0],"height":VIEWPORT[1]},device_scale_factor=1,
                      color_scheme=scheme,forced_colors="active" if args.case=="forced" else "none",
                      reduced_motion="reduce" if args.case=="reduced" else "no-preference",service_workers="block",locale="en-GB")
                    def route(req):
                        url=req.request.url;u=urlparse(url)
                        if f"{u.scheme}://{u.netloc}"==ORIGINS[side] or u.scheme in ("data","blob","about"):req.continue_()
                        else:
                            (receipt["allowedBlocked"] if side=="official" and url in BLOCKED else receipt["external"]).append(url)
                            req.abort("blockedbyclient")
                    def websocket(ws):
                        if urlparse(ws.url).scheme=="ws" and urlparse(ws.url).netloc==urlparse(ORIGINS[side]).netloc:ws.connect_to_server()
                        else:receipt["external"].append(ws.url);ws.close(code=1008,reason="External websocket forbidden")
                    context.route("**/*",route);context.route_web_socket("**/*",websocket)
                    if side=="official":context.add_init_script(f"try{{localStorage.setItem('liquid-glass-theme','{scheme}')}}catch{{}}")
                    page=context.new_page();page.on("pageerror",lambda e:receipt["pageErrors"].append(str(e)))
                    held=False
                    try:
                        page.goto(ORIGINS[side]+("/docs/toast" if side=="official" else "/prism-controls-lab.html"),wait_until="domcontentloaded",timeout=60000)
                        theme=None
                        if side=="official":
                            stage=page.locator('[data-slot="tabs"]').filter(has=page.get_by_text("glass-toast-basic.tsx",exact=True))
                            trigger=stage.get_by_role("button",name="Notify",exact=True)
                        else:
                            theme="dim-charcoal" if scheme=="dark" else "light"
                            page.get_by_label("Lab theme").select_option(theme)
                            page.get_by_label("Material tier").select_option("full")
                            page.wait_for_function("(choice)=>document.documentElement.dataset.prismAppearanceChoice===choice",arg=theme)
                            if optical:page.wait_for_function("""()=>{const r=document.documentElement,s=getComputedStyle(r);return r.dataset.materialStyle==='optical'&&s.getPropertyValue('--material-notification-tier-effective').trim()==='full'&&s.getPropertyValue('--material-notification-filter-effective').trim()!=='none'}""",timeout=10000)
                            stage=page.locator('[data-sample="toast"]');trigger=stage.get_by_role("button",name="Notify event",exact=True)
                        trigger.wait_for(state="visible",timeout=45000);assert stage.count()==trigger.count()==1
                        trigger=trigger.element_handle();stage=stage.element_handle()
                        assert trigger and stage and trigger.evaluate("(e,s)=>e.isConnected&&s.isConnected&&s.contains(e)&&e instanceof HTMLButtonElement&&!e.disabled",stage)
                        if side=="official":
                            # Passive evidence only: if the pinned demo does not
                            # produce a toast, distinguish a delivered trusted
                            # Notify click from a route/queue lifecycle failure.
                            trigger.evaluate("""e=>{
                              const r={tag:e.tagName,text:(e.innerText||e.textContent||'').trim(),
                                connected:e.isConnected,disabled:e.disabled,events:[]};
                              window.__toastChoiceNotifyProbe=r;
                              for(const type of ['pointerdown','pointerup','click'])
                                e.addEventListener(type,ev=>r.events.push({type,trusted:ev.isTrusted,
                                  detail:ev.detail??null,button:ev.button??null,buttons:ev.buttons??null,
                                  pointerId:ev.pointerId??null,primary:ev.isPrimary??null,
                                  x:ev.clientX??null,y:ev.clientY??null,targetTag:ev.target?.tagName??null,
                                  targetText:(ev.target?.innerText||ev.target?.textContent||'').trim(),
                                  pathContainsTarget:ev.composedPath().includes(e)}),
                                  {capture:true,once:true,passive:true});
                            }""")
                        receipt["initialStatus"]=current_status(stage,side)
                        if side=="kinora":assert receipt["initialStatus"]=="Event not saved"
                        trigger.click()
                        clicked_at=time.monotonic()
                        locator=page.get_by_role("button",name="Undo",exact=True)
                        try:
                            locator.wait_for(state="visible",timeout=4000)
                        except Exception:
                            # Keep the exact accessible-name/visibility gate. Capture the real
                            # post-click DOM so a failure distinguishes missing toast, missing
                            # action, hidden action, and accessible-name mismatch.
                            receipt["undoTimeout"]={
                              "elapsedMs":round((time.monotonic()-clicked_at)*1000),
                              "url":page.url,
                              "candidates":page.evaluate("""()=>{
                                const visible=e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();
                                  return s.display!=='none'&&s.visibility==='visible'&&Number(s.opacity)>0&&r.width>0&&r.height>0};
                                const describe=e=>{const r=e.getBoundingClientRect(),h=e.closest('[data-glass-toast],.ds-toast,[data-glass-host]');
                                  return {tag:e.tagName,role:e.getAttribute('role'),text:(e.innerText||e.textContent||'').trim(),
                                    ariaLabel:e.getAttribute('aria-label'),ariaLabelledBy:e.getAttribute('aria-labelledby'),
                                    hidden:e.hidden,disabled:!!e.disabled,visible:visible(e),
                                    rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},
                                    host:h?{tag:h.tagName,className:typeof h.className==='string'?h.className:null,
                                      text:(h.innerText||h.textContent||'').trim()}:null};};
                                const controls=[...document.querySelectorAll('button,[role="button"],a')]
                                  .filter(e=>/undo|event created|friday, june 12 at 10:00/i.test(
                                    [e.innerText,e.textContent,e.getAttribute('aria-label')].join(' ')))
                                  .map(describe);
                                const hosts=[...document.querySelectorAll('[data-glass-toast],.ds-toast,[data-glass-host]')]
                                  .map(describe);
                                return {controls,hosts};
                              }""")
                            }
                            if side=="official":
                                receipt["officialNotifyProbe"]=page.evaluate("""()=>({
                                  ...(window.__toastChoiceNotifyProbe||{missing:true}),
                                  toastHosts:[...document.querySelectorAll('[data-glass-toast],.ds-toast,[data-glass-host]')]
                                    .filter(e=>e.matches('[data-glass-toast],.ds-toast')||e.querySelector('[data-glass-pick]'))
                                    .map(e=>({tag:e.tagName,role:e.getAttribute('role'),
                                      text:(e.innerText||e.textContent||'').trim().slice(0,240),
                                      connected:e.isConnected,visible:(()=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return s.display!=='none'&&s.visibility==='visible'&&Number(s.opacity)>0&&r.width>0&&r.height>0})()}))
                                })""")
                            checkpoint()
                            raise
                        assert locator.count()==1
                        action=locator.element_handle();host=action.evaluate_handle("a=>a.closest('[data-glass-host]')").as_element()
                        assert host and host.evaluate("(h,a)=>h.contains(a)&&h.textContent.includes('Event created')&&h.textContent.includes('Friday, June 12 at 10:00')",action)
                        if side=="kinora":assert action.evaluate("a=>a.hasAttribute('data-glass-skip')")
                        host.evaluate(OWNER,{"action":action,"side":side})
                        receipt["beforeStatus"]=current_status(stage,side)
                        receipt["beforeFocus"]=focus_receipt(page,trigger)
                        if side=="kinora":assert receipt["beforeStatus"]=="Event created"
                        page.wait_for_function("(h)=>h.isConnected&&!h.hasAttribute('data-arriving')",arg=host,timeout=2500)
                        params={"side":side,"scheme":scheme,"case":args.case,"choice":theme}
                        def stable(state,baseline=None):
                            return current_stable(page,host,{**params,"state":state},optical,baseline)
                        def retain(state,frame):
                            row["states"][state]=capture(page,host,{**params,"state":state},frame,out,f"{side}-{state}",report["files"],optical)
                            checkpoint()
                        if mode=="key":
                            pre,_=stable("pre")
                            host.evaluate("h=>h.__toastChoiceOwner.pin()")
                            retain("pre",pre)
                            if side=="official":page.keyboard.press("F6")
                            for _ in range(20):
                                if action.evaluate("a=>a===document.activeElement&&a.matches(':focus-visible')"):break
                                page.keyboard.press("Tab")
                            page.wait_for_function("(h)=>Number(getComputedStyle(h.__toastChoiceOwner.close).opacity)>0",arg=host,timeout=1500)
                            before,raw=stable("focus");retain("focus",before)
                            receipt["preGestureEvents"]=host.evaluate("h=>{const s=h.__toastChoiceOwner;s.check();return s.events.slice()}")
                            page.keyboard.down("Space");held=True
                            changed,held_raw=stable("held",before);retain("held",changed)
                            event="keydown";release=lambda:page.keyboard.up("Space")
                        else:
                            q=action.bounding_box();assert q
                            center=(q["x"]+q["width"]/2,q["y"]+q["height"]/2)
                            page.mouse.move(*center)
                            page.wait_for_function("(h)=>Number(getComputedStyle(h.__toastChoiceOwner.close).opacity)>0",arg=host,timeout=1500)
                            before,raw=stable("pointer-rest")
                            host.evaluate("h=>h.__toastChoiceOwner.pin()")
                            retain("pointer-rest",before)
                            receipt["center"]=[(before["action"]["left"]+before["action"]["right"])/2,(before["action"]["top"]+before["action"]["bottom"])/2]
                            assert all(abs(x-y)<=1 for x,y in zip(center,receipt["center"]))
                            receipt["preGestureEvents"]=host.evaluate("h=>{const s=h.__toastChoiceOwner;s.check();return s.events.slice()}")
                            page.mouse.down(button="left");held=True
                            changed,held_raw=stable("pointer-held",before);retain("pointer-held",changed)
                            event="pointerdown";release=lambda:page.mouse.up(button="left")
                        if optical:receipt["choiceLight"]=choice_delta(before,changed,raw,held_raw)
                        else:assert not changed["canvasVisible"] and not changed["ready"]
                        observed=host.evaluate("h=>{const s=h.__toastChoiceOwner;s.check();return s.events.slice()}")
                        prefix=receipt["preGestureEvents"]
                        assert observed[:len(prefix)]==prefix
                        observed=observed[len(prefix):]
                        assert len(observed)==1 and observed[0]["type"]==event and observed[0]["trusted"] and observed[0]["owner"] and not observed[0]["retired"],observed
                        assert current_status(stage,side)==receipt["beforeStatus"],"Choice activated before release"
                        release();held=False
                        locator.wait_for(state="hidden",timeout=4000)
                        page.wait_for_function("(h)=>!h.isConnected",arg=host,timeout=4000)
                        final=host.evaluate("h=>h.__toastChoiceOwner.finish()")
                        assert final["retired"] and not final["connected"] and final["events"][:len(prefix)]==prefix
                        events=final["events"][len(prefix):];exact_events(events,mode)
                        if mode=="pointer":
                            assert all(abs(events[0][axis]-coordinate)<=1 for axis,coordinate in zip(("x","y"),receipt["center"]))
                        receipt["actualTrustedEvents"]=events;receipt["ownerRetiredAfterRelease"]=True
                        receipt["afterStatus"]=current_status(stage,side);receipt["afterFocus"]=focus_receipt(page,trigger)
                        receipt["outcome"]="official-queue-dismissed-no-callback" if side=="official" else "kinora-local-undo"
                        if side=="kinora":
                            assert receipt["afterStatus"]=="Event not saved"
                            if mode=="key":assert receipt["afterFocus"]["triggerFocused"],"Actual keyboard focus did not return to trigger"
                        receipt["actualHostDetached"]=True
                    finally:
                        if held:
                            try:
                                if mode=="key":page.keyboard.up("Space")
                                else:page.mouse.up(button="left")
                            except Exception:pass
                        context.close()
                    assert not receipt["external"] and not receipt["pageErrors"],receipt
                    receipt["complete"]=True;checkpoint()
                row["viewportRaster"]=viewport_witness(out,side,row["states"],optical)
                report["completedSides"].append(side);checkpoint()
            browser.close()
        if optical:
            for state in STATES:
                path=out/f"{state}-pair.png"
                with Image.open(out/f"official-{state}.png") as left,Image.open(out/f"kinora-{state}.png") as right:
                    pair=Image.new("RGB",(left.width+right.width,max(left.height,right.height)),(128,128,128))
                    pair.paste(left,(0,0));pair.paste(right,(left.width,0));pair.save(path)
                report["files"][path.name]=png_receipt(path)
        report["sourceAfter"]=clean_sources()
        verify_case(out,report,args.case,args.kinora_sha,args.run_id,args.attempt,provisional=True)
        report["complete"]=report["passed"]=True;checkpoint()
    except BaseException as error:
        report["complete"]=report["passed"]=False;report["failure"]=str(error);checkpoint();raise

def contained(outer,inner):
    return all(inner[k]>=outer[k]-.5 for k in ("left","top")) and all(inner[k]<=outer[k]+.5 for k in ("right","bottom")) and inner["right"]>inner["left"] and inner["bottom"]>inner["top"]

def strict_clip(receipt,inner,allow_official_active=False):
    import math
    import re
    b={"left":0,"top":0,"right":VIEWPORT[0],"bottom":VIEWPORT[1]}
    chain=receipt["chain"];assert chain
    for q in chain:
        assert all(q[k] in (None,"","none") for k in ("maskImage","webkitMaskImage","maskBorderSource","clipPath","perspective"))
        assert q["legacyClip"] in ("","auto") and q["zoom"] in ("","normal","1")
        assert q["rotate"] in ("","none") or re.fullmatch(r"(?:[xyz] )?0(?:deg|rad|turn)?",q["rotate"])
        sx,sy=css_scale(q["transform"],q["scale"])
        assert abs(sx-q["scaleX"])<=.0001 and abs(sy-q["scaleY"])<=.0001
        paint=bool(set(q["contain"].split())&{"paint","strict","content"})
        cx=q["overflowX"] in ("hidden","clip","scroll","auto") or paint
        cy=q["overflowY"] in ("hidden","clip","scroll","auto") or paint
        assert q["cx"] is cx and q["cy"] is cy and q["rootViewport"]==(q["tag"] in ("HTML","BODY"))
        if q["allowedNativeActionScale"]:assert allow_official_active and q["tag"]=="BUTTON" and not cx and not cy
        if abs(sx-1)>.0001 or abs(sy-1)>.0001:
            assert q["allowedNativeActionScale"] and abs(sx-.97)<=.0001 and abs(sy-.97)<=.0001
        c=q["client"];assert all(math.isfinite(c[k]) for k in b)
        if not q["rootViewport"]:
            if cx:b["left"]=max(b["left"],c["left"]);b["right"]=min(b["right"],c["right"])
            if cy:b["top"]=max(b["top"],c["top"]);b["bottom"]=min(b["bottom"],c["bottom"])
    assert all(abs(b[k]-receipt[k])<1e-6 for k in b)
    return contained(b,inner)

def verify_geometry(v,side,state,optical):
    view={"left":0,"top":0,"right":VIEWPORT[0],"bottom":VIEWPORT[1]}
    assert v["dpr"]==1 and contained(view,v["host"]) and contained(v["host"],v["action"]) and strict_clip(v["actionClip"],v["action"])
    for name,expected,outer in (("title","Event created",v["host"]),("message","Friday, June 12 at 10:00",v["host"]),("label","Undo",v["action"])):
        t=v[name];assert t["text"]==expected and t["rects"] and len(t["rects"])==len(t["clips"])
        assert all(contained(outer,r) and strict_clip(c,r,name=='label' and side=='official' and state.endswith('held') and v['officialActiveScaleClass']) and contained(view,r) for r,c in zip(t["rects"],t["clips"]))
    c=v["close"]
    if side=="kinora" or state!="pre":assert c["visible"] and c["hit"]
    if c["visible"]:assert c["clip"] and strict_clip(c["clip"],c["rect"]) and contained(view,c["rect"])
    if side=="kinora":
        assert contained(v["host"],c["rect"]) and c["rect"]["width"]>=44 and c["rect"]["height"]>=44
        assert v["action"]["width"]>=44 and v["action"]["height"]>=44
    if state in ("focus","held"):assert v["focusVisible"] and v["focused"] and v["focusRect"] and contained(view,v["focusRect"]) and strict_clip(v["focusClip"],v["focusRect"])
    if state=="pre":assert not v["focused"] and not v["focusVisible"]
    if state.startswith("pointer"):assert v["hover"]
    assert v["active"]==(state in ("held","pointer-held"))
    if optical:assert v["ready"] and v["canvasVisible"] and v["paint"] and v["paint"]["alpha"]>0 and contained(view,v["paint"]["bounds"]) and v["paint"]["clip"]["chain"][0]["tag"]=="CANVAS" and strict_clip(v["paint"]["clip"],v["paint"]["bounds"]) and contained(v["canvas"],v["paint"]["bounds"]) and 0<v["canvasOpacity"]<=1 and 0<v["canvasEffectiveOpacity"]<=1
    else:assert not v["ready"] and not v["canvasVisible"] and v["paint"] is None

def actual_alpha_bounds(raw,p,c):
    w=p["width"];h=p["height"];assert len(raw)==4*w*h
    count=0;l=w;t=h;r=-1;b=-1
    for i in range(3,len(raw),4):
        if raw[i]:
            n=(i-3)//4;x=n%w;y=n//w
            count+=1;l=min(l,x);t=min(t,y);r=max(r,x);b=max(b,y)
    assert count==p["alpha"] and count>0
    bounds={"left":c["left"]+l*c["width"]/w,"top":c["top"]+t*c["height"]/h,"right":c["left"]+(r+1)*c["width"]/w,"bottom":c["top"]+(b+1)*c["height"]/h}
    assert all(abs(bounds[k]-p["bounds"][k])<1e-6 for k in bounds)
    return bounds

def verify_case(out,report,case,sha,run_id,attempt,provisional=False):
    assert report["officialSha"]==UPSTREAM and report["kinoraSha"]==sha and report["sources"]==SOURCES
    assert report["runId"]==run_id and report["runAttempt"]==attempt
    assert report["case"]==case and report["viewport"]==list(VIEWPORT)
    assert report["complete"] is (not provisional) and report["passed"] is (not provisional)
    assert report["sourceBefore"]==report["sourceAfter"]=={"kinora":sha,"official":UPSTREAM,"trackedClean":True}
    sides=cases_for(case);optical=len(sides)==2;scheme="dark" if case=="dark" else "light"
    assert report["completedSides"]==sides and set(report["sides"])==set(sides)
    for side in sides:
        row=report["sides"][side];assert set(row["modes"])=={"key","pointer"} and set(row["states"])==set(STATES)
        raws={}
        for state in STATES:
            receipt=row["states"][state];v=receipt["sample"];theme=v["theme"];verify_geometry(v,side,state,optical)
            assert theme["path"]==("/docs/toast" if side=="official" else "/prism-controls-lab.html")
            assert theme["dark"]==(scheme=="dark") and theme["forced"]==(case=="forced") and theme["reduced"]==(case=="reduced")
            if side=="official":assert theme["theme"]==theme["official"]==theme["scheme"]==scheme
            else:assert theme["choice"]==("dim-charcoal" if scheme=="dark" else "light")
            box=actual_crop(required_rects(v,optical),VIEWPORT);assert list(box)==receipt["crop"]
            with Image.open(out/f"{side}-{state}-viewport.png") as full,Image.open(out/f"{side}-{state}.png") as cropped:
                assert full.size==VIEWPORT and cropped.size==(box[2]-box[0],box[3]-box[1])
                assert ImageChops.difference(full.crop(box).convert("RGB"),cropped.convert("RGB")).getbbox() is None
            if optical:
                with Image.open(out/f"{side}-{state}-canvas.png") as pixels:
                    assert pixels.mode=="RGBA" and pixels.size==(v["paint"]["width"],v["paint"]["height"])
                    raws[state]=pixels.tobytes()
                assert hashlib.sha256(raws[state]).hexdigest()==v["paint"]["sha256"]
                actual_alpha_bounds(raws[state],v["paint"],v["canvas"])
        for mode,before,held in (("key","focus","held"),("pointer","pointer-rest","pointer-held")):
            m=row["modes"][mode]
            assert m["complete"] is True and not m["external"] and not m["pageErrors"] and m["actualHostDetached"] and m["ownerRetiredAfterRelease"]
            assert exact_events(m["actualTrustedEvents"],mode)
            assert m["beforeFocus"]["tag"] and m["afterFocus"]["tag"]
            if side=="official":
                assert m["outcome"]=="official-queue-dismissed-no-callback" and m["initialStatus"] is None and m["beforeStatus"] is None and m["afterStatus"] is None
            else:
                assert m["outcome"]=="kinora-local-undo" and m["initialStatus"]==m["afterStatus"]=="Event not saved" and m["beforeStatus"]=="Event created"
                if mode=="key":assert m["beforeFocus"]["triggerFocused"] and m["afterFocus"]["triggerFocused"]
            a,b=(row["states"][k]["sample"] for k in (before,held))
            if mode=="pointer":
                expected=[(a["action"]["left"]+a["action"]["right"])/2,(a["action"]["top"]+a["action"]["bottom"])/2]
                assert m["center"]==expected
                assert all(abs(m["actualTrustedEvents"][0][axis]-coordinate)<=1 for axis,coordinate in zip(("x","y"),expected))
            if optical:
                assert a["paint"]["sha256"]!=b["paint"]["sha256"]
                assert choice_delta(a,b,raws[before],raws[held])==m["choiceLight"]
        assert viewport_witness(out,side,row["states"],optical)==row["viewportRaster"]
    if optical:
        for state in STATES:
            with Image.open(out/f"official-{state}.png") as left,Image.open(out/f"kinora-{state}.png") as right,Image.open(out/f"{state}-pair.png") as pair:
                assert pair.size==(left.width+right.width,max(left.height,right.height))
                for image,x in ((left,0),(right,left.width)):
                    assert ImageChops.difference(pair.crop((x,0,x+image.width,image.height)).convert("RGB"),image.convert("RGB")).getbbox() is None
    assert inventory_complete(out,required_for(case),report["files"])
    return True

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--output");parser.add_argument("--official-sha",required=True)
    parser.add_argument("--kinora-sha",required=True);parser.add_argument("--case",choices=CASES)
    parser.add_argument("--verify-root");parser.add_argument("--attempt",required=True);parser.add_argument("--run-id",required=True)
    args=parser.parse_args()
    assert args.run_id.isdecimal() and args.attempt.isdecimal() and int(args.attempt)>0 and len(args.kinora_sha)==40 and all(c in "0123456789abcdef" for c in args.kinora_sha)
    if args.verify_root:
        assert args.official_sha==UPSTREAM and args.attempt and not args.output and not args.case
        assert clean_sources(reference=False)=={"kinora":args.kinora_sha,"official":None,"trackedClean":True}
        directory=Path(args.verify_root)
        names={f"toast-choice-{args.kinora_sha}-{case}-attempt-{args.attempt}" for case in CASES}
        assert {x.name for x in directory.iterdir()}==names
        for case in CASES:
            out=directory/f"toast-choice-{args.kinora_sha}-{case}-attempt-{args.attempt}"/"toast-choice-evidence"
            report=json.loads((out/"toast-choice-report.json").read_text())
            verify_case(out,report,case,args.kinora_sha,args.run_id,args.attempt)
        assert clean_sources(reference=False)=={"kinora":args.kinora_sha,"official":None,"trackedClean":True}
    else:
        assert args.output and args.case
        main(args)
