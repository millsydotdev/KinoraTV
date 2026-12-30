#!/usr/bin/env python3
"""Pinned original timed Deploy and isolated local stock-like Kinora fixture."""
import argparse
import base64
import hashlib
import json
import math
import subprocess
import traceback
from pathlib import Path
from urllib.parse import urlparse
from PIL import Image, ImageDraw

UPSTREAM="38ed8b9b2792e80cc6878230f395318a9c1d4d61"
PINS={"src/routes/{-$locale}/light-lab.tsx":"3fbea64c3e8d9aba1dfc81825fd1b3bfae7607ea",
      "src/docs/demos/glass-action-button-basic.tsx":"3b7a31314cdb63f5a733f6eca77db0457da3a697",
      "src/components/liquid-glass/glass-action-button.tsx":"9aa7d4c6fa3b1ac9f31798e591b981ea2d890679"}
SIDES=("official","kinora")
PRODUCT_COMMON=("idle","keyboard-focus","pending","success","reset")
PRODUCT_STATES={"official":PRODUCT_COMMON,"kinora":(*PRODUCT_COMMON,"rejected","retry-pending")}
PRODUCT_SOURCE={"official":{"route":"/light-lab","label":"Deploy to production","pending":"Deploying","success":"Deployed","kind":"original authored local timed promise and page sweep; no rejection fixture or measured request count"},
        "kinora":{"route":"/prism-controls-lab.html","label":"Request playback","pending":"Waiting for TV","success":"Request acknowledged","kind":"actual Lab-only manually resolved/rejected promise, actual request count; no real TV or page sweep"}}
STOCK_COMMON=("idle","keyboard-focus","pressed","pending","success","reset")
STOCK_STATES={"official":STOCK_COMMON,"kinora":STOCK_COMMON}
STOCK_SOURCE={"official":{"route":"/light-lab","label":"Deploy to production","pending":"Deploying","success":"Deployed","kind":"pinned original authored local timed promise and page sweep; no real deployment or network call"},
        "kinora":{"route":"/prism-controls-lab.html?comparison=action-button","label":"Deploy to production","pending":"Deploying","success":"Deployed","kind":"separate DEV-only stock-like fixture; local timed promise only, no deployment or network call"}}
PRODUCT_SAMPLE={"route":"/prism-controls-lab.html","label":"Request playback","purpose":"production playback-request Lab sample with local responder; unchanged and separately qualified"}
STOCK_REFERENCE=False
COMPARISON_MODE="product-request-playback"
COMMON=PRODUCT_COMMON
STATES=PRODUCT_STATES
SOURCE=PRODUCT_SOURCE
ORIGINS={"official":"http://127.0.0.1:4202","kinora":"http://127.0.0.1:4201"}
KNOWN_BLOCKED={"https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap","https://v.akalan.dev/_v/s.js","https://api.github.com/repos/bilalgursen/liquid-glass"}
PHASES=("original","backing","black","white","restored")


def configure_comparison(stock_reference=False):
    global STOCK_REFERENCE,COMPARISON_MODE,COMMON,STATES,SOURCE
    STOCK_REFERENCE=bool(stock_reference)
    COMPARISON_MODE="stock-reference" if STOCK_REFERENCE else "product-request-playback"
    COMMON=STOCK_COMMON if STOCK_REFERENCE else PRODUCT_COMMON
    STATES=STOCK_STATES if STOCK_REFERENCE else PRODUCT_STATES
    SOURCE=STOCK_SOURCE if STOCK_REFERENCE else PRODUCT_SOURCE


def expected_files():
    return [f"{side}-{state}{suffix}.png" for side in SIDES for state in STATES[side] for suffix in ("","-viewport")]+[f"{state}-side-by-side.png" for state in COMMON]+[f"{side}-reduced-idle-contrast-{phase}.png" for side in SIDES for phase in PHASES]


def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()


def clean(path,commit):
    git=lambda *a:subprocess.check_output(["git","-C",path,*a],text=True).strip()
    assert git("rev-parse","HEAD")==commit and not git("status","--porcelain","--untracked-files=no")
    assert not git("ls-files","--others","--exclude-standard","--","src","scripts","package.json","package-lock.json","pnpm-lock.yaml","vite.config.ts")
    if path==".comparison-reference":
        for name,blob in PINS.items():assert git("rev-parse",commit+":"+name)==blob


def rect(r):
    assert all(type(r[k]) in (int,float) and math.isfinite(r[k]) for k in ("left","top","right","bottom"))
    assert r["right"]>r["left"] and r["bottom"]>r["top"];return r


def inside(a,b,tol=.01):
    return a["left"]>=b["left"]-tol and a["top"]>=b["top"]-tol and a["right"]<=b["right"]+tol and a["bottom"]<=b["bottom"]+tol


def clipped(r,items):
    for q in items:
        b=rect(q["rect"])
        if q["x"]:assert r["left"]>=b["left"]-.01 and r["right"]<=b["right"]+.01
        if q["y"]:assert r["top"]>=b["top"]-.01 and r["bottom"]<=b["bottom"]+.01


def theme_expected(side,scheme,forced):
    # Actual same pinned official/Kinora Chromium run51955081359 forced root
    # witness: computed light dark, official inline light, Kinora inline empty.
    assert not forced or scheme=="light"
    return {"theme":scheme if side=="official" or scheme=="light" else "dim",
        "choice":None if side=="official" else ("dim-charcoal" if scheme=="dark" else "light"),
        "selected":scheme if side=="official" else None,"rootScheme":"light dark" if forced else scheme,
        "inlineScheme":scheme if side=="official" else "","preferLight":scheme=="light","preferDark":scheme=="dark","forcedAdjust":"auto"}


def state_expected(side,state):
    if state=="keyboard-focus" or (STOCK_REFERENCE and state=="pressed"):state="idle"
    if side=="official":
        return {"idle":("idle","Deploy to production","",False),"pending":("pending","Deploying","Deploying",True),
            "success":("success","Deployed","Deployed",True),"reset":("idle","Deploy to production","",False)}[state]
    if not STOCK_REFERENCE:
        return {"idle":("ready","Request playback","",False),"pending":("pending","Waiting for TV","Waiting for acknowledgement",True),
            "success":("success","Request acknowledged","Playback acknowledged (Lab sample)",True),
            "reset":("ready","Request playback","",False),"rejected":("error","Retry request","Demo acknowledgement refused; retry is available",False),
            "retry-pending":("pending","Waiting for TV","Waiting for acknowledgement",True)}[state]
    return {"idle":("ready","Deploy to production","",False),"pending":("pending","Deploying","Deploying",True),
        "success":("success","Deployed","Deployed",True),"reset":("ready","Deploy to production","",False)}[state]


def validate(s,vp,side,state,scheme,forced,transient):
    w,h=vp;screen={"left":0,"top":0,"right":w,"bottom":h};v=s["viewport"]
    assert v["width"]==w and v["height"]==h and v["doc"]==v["client"] and v["body"]<=v["client"]<=w
    assert s["theme"]==theme_expected(side,scheme,forced) and s["forced"] is forced
    expected,label,status,disabled=state_expected(side,state)
    assert s["state"]==expected and s["label"]==label and s["status"]==status and s["ariaDisabled"] is disabled
    if side=="kinora":assert s["ariaBusy"] is (expected=="pending") and (not status or s["statusVisible"] is True)
    assert s["native"] is True and s["buttonEnabled"] is True and s["labelVisible"] is True and s["glyphVisible"] is True
    if STOCK_REFERENCE:assert s["pressed"] is (state=="pressed"),"native button press state differs from requested capture"
    if state=="keyboard-focus":assert s["focus"] is s["focusVisible"] is True
    if state=="idle":assert s["focusVisible"] is False
    assert s["glyphKind"]==("spinner" if expected=="pending" else "check" if expected=="success" else "retry" if expected=="error" else "idle")
    box=rect(s["button"]);assert inside(box,screen) and box["right"]-box["left"]>=44 and box["bottom"]-box["top"]>=44
    for r in s["labelRects"]:assert inside(rect(r),box,.5);clipped(r,s["labelClips"])
    assert s["labelRects"] and inside(rect(s["glyph"]),box,.5)
    assert not any(overlap(r,s["glyph"]) for r in s["labelRects"]),"actual label and glyph overlap"
    assert inside(rect(s["glyphNodeRect"]),s["glyph"]) and inside(s["glyphNodeRect"],box)
    clipped(box,s["clips"]);clipped(s["glyph"],s["clips"]);clipped(s["glyphNodeRect"],s["glyphClips"])
    c=s["canvas"]
    if side=="kinora":
        assert not s["canvasPresent"] and c is None and not s["ready"]
        mode="kinora-native"
        assert type(s["count"]) is int and s["count"]>=0
    elif s["ready"] and s["canvasPresent"] and c:
        mode="official-ready-optical"
        assert not s["fallbackVisible"]
        assert type(c["count"]) is int and 0<c["count"]<=c["width"]*c["height"]<=2_000_000
        assert c["dpr"]==1 and c["width"]==max(2,math.floor(c["cssWidth"]*c["dpr"]+.5)) and c["height"]==max(2,math.floor(c["cssHeight"]*c["dpr"]+.5))
        assert len(c["sha256"])==64 and all(x in "0123456789abcdef" for x in c["sha256"]) and inside(rect(c["alpha"]),rect(c["rect"])) and inside(c["alpha"],screen)
        clipped(c["alpha"],s["clips"])
        if transient:assert inside(c["rect"],screen);clipped(c["rect"],s["clips"])
    else:
        assert forced and c is None and not s["ready"] and s["buttonBackground"] not in ("transparent","rgba(0, 0, 0, 0)"),"ordinary official actual optical rendering missing"
        mode="official-actual-css-fallback"
    assert s["renderMode"]==mode
    return [0,0,w,h]


def overlap(a,b):
    return min(a["right"],b["right"])-max(a["left"],b["left"])>1 and min(a["bottom"],b["bottom"])-max(a["top"],b["top"])>1


# The stage/native button/canvas persist; each actual phase independently pins
# the real current label, icon and status nodes. No stale node adoption.
SNAP=r"""(button,p)=>{
 const visible=n=>{for(let x=n;x&&x instanceof Element;x=x.parentElement){const s=getComputedStyle(x);if(s.display==='none'||s.visibility!=='visible'||+s.opacity===0||s.contentVisibility==='hidden')return false}return true};
 const shown=n=>!!n&&visible(n)&&n.checkVisibility({checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true})&&[...n.getClientRects()].some(r=>r.width>0&&r.height>0);
 const rect=n=>{const q=n.getBoundingClientRect();return {left:q.left,top:q.top,right:q.right,bottom:q.bottom}};
 const audit=window.__actionAudit;
 if(!audit||!audit.check(p.persistent)||!audit.check(p.phase)||!button.isConnected||!p.stage.contains(button))throw Error('exact action occurrence retired');
 const stages=p.side==='official'?[...document.querySelectorAll('section')].filter(x=>[...x.querySelectorAll(':scope > h2')].some(h=>h.textContent.trim()==='Action Button')):[...document.querySelectorAll('[data-sample="action-button-stock"][data-comparison-only="true"]')];
 if(stages.length!==1||stages[0]!==p.stage)throw Error('original action stage changed');
 const targets=[...p.stage.querySelectorAll(p.side==='official'?'button[data-glass-host]':'.kp-action-button')];
 if(targets.length!==1||targets[0]!==button)throw Error('actual native button ambiguous');
 const lab=p.side==='kinora',state=lab?button.closest('.kp-action')?.getAttribute('data-action-state'):button.getAttribute('data-state');
 const label=lab?button.querySelector('.kp-action-face > span'): [...button.querySelectorAll(':scope > span[aria-hidden="true"]')].find(x=>x.querySelector('.invisible.absolute'))?.querySelector(':scope > span:not(.invisible)');
 const glyph=lab?button.querySelector('.kp-action-glyph'):button.querySelector(':scope > [data-glass-drop]');
 const status=lab?button.closest('.kp-action')?.querySelector(':scope > [role="status"]'):button.querySelector(':scope > [role="status"].sr-only');
 const canvas=button.querySelector(':scope > canvas'),glyphNode=glyph?.querySelector('svg,.kp-action-spinner');
 const outputs=[...p.stage.querySelectorAll('output[aria-label="Actual action request count"]')];
 if(lab?(outputs.length!==1||outputs[0]!==p.output):outputs.length!==0)throw Error('current persistent action count owner changed');
 let count=null;if(lab){const raw=p.output.textContent;if(!/^(0|[1-9][0-9]*)$/.test(raw)||!Number.isSafeInteger(Number(raw)))throw Error('noncanonical actual request count');count=Number(raw);}
 if(label!==p.label||glyph!==p.glyph||glyphNode!==p.glyphNode||status!==p.status||canvas!==p.canvas)throw Error('current visual/status owner changed');
 const axes=s=>{
   const m=s.transform==='none'?null:new DOMMatrixReadOnly(s.transform);
   if(m&&(!m.is2D||Math.abs(m.b)>1e-6||Math.abs(m.c)>1e-6||m.a<=0||m.d<=0))throw Error('unqualified nonaxis transform');
   if(s.rotate!=='none'||s.perspective!=='none'||s.transformStyle==='preserve-3d')throw Error('unqualified nonaxis transform');
   if(s.scale!=='none'&&s.scale.split(/\s+/).some(v=>!Number.isFinite(Number(v))||Number(v)<=0))throw Error('unqualified CSS scale');
 };
 const clips=n=>{const out=[];for(let a=n.parentElement;a;a=a.parentElement){const s=getComputedStyle(a),x=['hidden','clip','scroll','auto'].includes(s.overflowX),y=['hidden','clip','scroll','auto'].includes(s.overflowY);
   axes(s);
   if(s.clipPath!=='none'||s.contain.split(/\s+/).some(v=>['paint','strict','content'].includes(v)))throw Error('unqualified clipping ancestor');
   const q=a.getBoundingClientRect();
   if(s.maskImage!=='none'){
     // The exact official visible text wrapper deliberately fades its outer
     // eight pixels. Admit only the pinned source's intersected two gradients,
     // then require every actual text range within their fully opaque centre.
     const expected='linear-gradient(to right,transparent,#000 8px,#000 calc(100% - 8px),transparent),linear-gradient(to bottom,transparent,#000 8px,#000 calc(100% - 8px),transparent)';
     // Chromium resolves transparent stops to transparent black. The
     // pinned WebKit declaration serializes intersect as source-in.
     // Compare both complete gradients, including every stop and offset.
     const probe=document.createElement('span');probe.style.maskImage=expected;
     const authored=probe.style.maskImage;
     probe.style.maskImage=expected.replaceAll('transparent','rgba(0,0,0,0)');
     const computed=probe.style.maskImage;
     const mode=s.maskComposite.split(',').map(x=>x.trim());
     const intersect=mode.length===2&&(mode.every(x=>x==='intersect')||
       (a.style.webkitMaskComposite==='source-in'&&mode.every(x=>x==='source-in')));
     if(lab||a!==label.parentElement||!authored||!computed||a.style.maskImage!==authored||
        s.maskImage!==computed||!intersect||!a.offsetWidth||!a.offsetHeight)throw Error('unqualified actual ancestor mask');
     const sx=q.width/a.offsetWidth,sy=q.height/a.offsetHeight;
     out.push({x:true,y:true,rect:{left:q.left+8*sx,top:q.top+8*sy,right:q.right-8*sx,bottom:q.bottom-8*sy}});
   }
   if(!x&&!y)continue;
   if(a===document.scrollingElement){out.push({x,y,rect:{left:0,top:0,right:document.documentElement.clientWidth,bottom:document.documentElement.clientHeight}});continue}
   if(!a.offsetWidth||!a.offsetHeight)throw Error('empty clipping ancestor');const sx=q.width/a.offsetWidth,sy=q.height/a.offsetHeight;
   out.push({x,y,rect:{left:q.left+a.clientLeft*sx,top:q.top+a.clientTop*sy,right:q.left+(a.clientLeft+a.clientWidth)*sx,bottom:q.top+(a.clientTop+a.clientHeight)*sy}})}return out};
 const ranges=[],walker=document.createTreeWalker(label,NodeFilter.SHOW_TEXT);let n;
 while(n=walker.nextNode()){if(!n.textContent.trim())continue;if(!shown(n.parentElement))continue;
   const q=document.createRange();q.selectNodeContents(n);for(const r of q.getClientRects())if(r.width&&r.height)ranges.push({left:r.left,top:r.top,right:r.right,bottom:r.bottom})}
 const allText=[...label.querySelectorAll('span')].filter(x=>x.childNodes.length===1&&x.firstChild.nodeType===Node.TEXT_NODE&&x.textContent.trim());
 const labelVisible=shown(label)&&ranges.length>0&&allText.every(shown);
 const b=rect(button),g=rect(glyph),cs=getComputedStyle(button),ls=getComputedStyle(label);
 let raw=null;
 if(canvas&&shown(canvas)&&canvas.width&&canvas.height){
   const q=rect(canvas),ctx=canvas.getContext('2d'),style=getComputedStyle(canvas),dpr=Math.min(devicePixelRatio||1,2),cssWidth=parseFloat(style.width),cssHeight=parseFloat(style.height);
   axes(style);if(!ctx||canvas.width*canvas.height>2000000||canvas.width!==Math.max(2,Math.round(cssWidth*dpr))||canvas.height!==Math.max(2,Math.round(cssHeight*dpr)))throw Error('actual action canvas CSS/DPR geometry unavailable');
   const bytes=ctx.getImageData(0,0,canvas.width,canvas.height).data;let count=0,l=canvas.width,t=canvas.height,r=-1,d=-1;
   for(let i=3;i<bytes.length;i+=4)if(bytes[i]){const k=(i-3)/4,x=k%canvas.width,y=Math.floor(k/canvas.width);count++;l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);d=Math.max(d,y)}
   if(count){let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
     const sx=(q.right-q.left)/canvas.width,sy=(q.bottom-q.top)/canvas.height;raw={width:canvas.width,height:canvas.height,cssWidth,cssHeight,dpr,rect:q,count,alpha:{left:q.left+l*sx,top:q.top+t*sy,right:q.left+(r+1)*sx,bottom:q.top+(d+1)*sy},rgba:btoa(binary)}}
 }
 const pathData=glyphNode?.querySelectorAll('path'),paths=pathData?[...pathData].map(x=>x.getAttribute('d')).filter(Boolean):[],iconClass=glyphNode?.getAttribute('class')||'';
 const names=iconClass.split(/\s+/);const glyphKind=lab?(glyphNode?.matches('.kp-action-spinner')?'spinner':names.includes('tabler-icon-player-play-filled')?'idle':names.includes('tabler-icon-check')?'check':names.includes('tabler-icon-rotate-clockwise')?'retry':'unknown'):
   glyphNode?.matches('svg[data-glass-spin]')?'spinner':glyphNode?.querySelector('path[data-glass-draw]')?'check':paths.includes('M4 12h14')&&paths.includes('m11 5 7 7-7 7')?'idle':'unknown';
 const ready=button.hasAttribute('data-glass-ready'),root=document.documentElement;
 const mode=lab?'kinora-native':ready&&raw?'official-ready-optical':'official-actual-css-fallback';
 return {viewport:{width:innerWidth,height:innerHeight,doc:root.scrollWidth,client:root.clientWidth,body:document.body.scrollWidth},
   theme:{theme:root.dataset.theme??null,choice:root.dataset.prismAppearanceChoice??null,selected:localStorage.getItem('liquid-glass-theme'),rootScheme:getComputedStyle(root).colorScheme,inlineScheme:root.style.colorScheme,preferLight:matchMedia('(prefers-color-scheme: light)').matches,preferDark:matchMedia('(prefers-color-scheme: dark)').matches,forcedAdjust:getComputedStyle(root).forcedColorAdjust},
   stage:rect(p.stage),scroll:[scrollX,scrollY],state,label:label.textContent.trim(),status:status.textContent.trim(),statusVisible:shown(status),labelVisible,labelRects:ranges,labelClips:clips(label),glyph:g,glyphNodeRect:rect(glyphNode),glyphClips:clips(glyphNode),
   glyphVisible:shown(glyph)&&shown(glyphNode),glyphKind,glyphShape:{paths,iconClass},
   native:button instanceof HTMLButtonElement,buttonEnabled:!button.disabled,pressed:button.matches(':active'),ariaDisabled:button.getAttribute('aria-disabled')==='true',ariaBusy:button.getAttribute('aria-busy')==='true',
   button:b,clips:clips(button),buttonBackground:cs.backgroundColor,canvasPresent:!!canvas,ready,canvas:raw,renderMode:mode,
   fallbackVisible:[...button.querySelectorAll('[data-glass-fallback]')].filter(shown).length,
   count,focus:document.activeElement===button,focusVisible:button.matches(':focus-visible'),
   css:{color:ls.color,background:ls.backgroundColor,border:ls.borderColor,forcedAdjust:ls.forcedColorAdjust},
   reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,forced:matchMedia('(forced-colors: active)').matches,sampleTime:performance.now()};
}"""


def snap(button,args,timed=False):
    s=button.evaluate(SNAP,args);stamp=s.pop("sampleTime");assert type(stamp) in (int,float) and math.isfinite(stamp) and stamp>=0
    if s["canvas"]:
        c=s["canvas"];r=base64.b64decode(c.pop("rgba"),validate=True);assert len(r)==4*c["width"]*c["height"] and sum(v>0 for v in r[3::4])==c["count"]
        c["sha256"]=hashlib.sha256(r).hexdigest()
    return (s,stamp) if timed else s


def phase_geometry(s):
    # Transient pending can resize the button/label,
    # never pretend two bracketing samples represent exact screenshot phase.
    return {k:s[k] for k in ("theme","state","label","status","statusVisible","native","buttonEnabled","ariaDisabled","ariaBusy","glyphKind","count","forced","reduced","renderMode","glyphShape")}


def phase_args(page,base,button):
    lab=base["side"]=="kinora"
    label=button.query_selector(".kp-action-face > span" if lab else ':scope > span[aria-hidden="true"]:has(.invisible.absolute) > span:not(.invisible)')
    glyph=button.query_selector(".kp-action-glyph" if lab else ":scope > [data-glass-drop]")
    status=button.evaluate_handle("e=>e.closest('.kp-action').querySelector(':scope > [role=status]')").as_element() if lab else button.query_selector(':scope > [role="status"].sr-only')
    assert label and glyph and status
    glyph_node=glyph.query_selector("svg,.kp-action-spinner");assert glyph_node
    base["phase"]=admit(page,[label,glyph,glyph_node,status])
    return {**base,"label":label,"glyph":glyph,"glyphNode":glyph_node,"status":status,"phase":base["phase"]}


def capture(page,out,row,side,state,button,base,vp,scheme,forced,transient=False):
    args=phase_args(page,base,button);last=None;stable=0;before=None
    for _ in range(30 if transient else 90):
        candidate,stamp=snap(button,args,timed=True)
        try:validate(candidate,vp,side,state,scheme,forced,transient)
        except AssertionError:
            stable=0;last=None;page.wait_for_timeout(30 if transient else 100);continue
        if transient:before=candidate;before_time=stamp;break
        stable=stable+1 if candidate==last else 1;last=candidate
        if stable>=3:before=candidate;before_time=stamp;break
        page.wait_for_timeout(100)
    assert before is not None,f"actual qualified {side} {state} frame not available"
    full=out/f"{side}-{state}-viewport.png";copy=out/f"{side}-{state}.png"
    page.screenshot(path=str(full),animations="allow")
    after,after_time=snap(button,args,timed=True)
    assert after_time>=before_time
    assert validate(after,vp,side,state,scheme,forced,transient)==[0,0,*vp]
    assert phase_geometry(after)==phase_geometry(before) if transient else after==before
    with Image.open(full) as im:assert im.size==vp;im.load();im.save(copy)
    cap={"before":before,"after":after,"bounds":[0,0,*vp],"transientBracket":transient,"timingBracket":{"beforeMs":before_time,"afterMs":after_time},"viewportSha256":sha(full),"copySha256":sha(copy)}
    row["captures"][state]=cap;return cap


def admit(page,nodes):
    return page.evaluate("""nodes=>{if(!window.__actionAudit){const records=new Map();let n=0;const describe=x=>({tag:x?.nodeName?.slice(0,24)||'unknown',id:(x?.id||'').slice(0,64),classes:(typeof x?.className==='string'?x.className:'').slice(0,96)});const consume=rows=>{for(const row of rows)for(const removed of row.removedNodes)for(const [id,item] of records)if(!item.retired&&(item.ancestry.has(removed)||item.nodes.some(x=>removed===x||removed.contains?.(x)))){item.retired=true;item.retiredBy={removed:describe(removed),exact:item.nodes.some(x=>x===removed),trackedDescendant:item.nodes.some(x=>removed!==x&&removed.contains?.(x)),time:performance.now()};item.retirementId=id}};const observer=new MutationObserver(consume);observer.observe(document,{subtree:true,childList:true});window.__actionAudit={admit(nodes){consume(observer.takeRecords());const ancestry=new Set();for(const x of nodes){if(!x.isConnected)throw Error('cannot pin retired node');for(let a=x;a;a=a.parentNode)ancestry.add(a)}const id=++n;records.set(id,{nodes,ancestry,retired:false,retiredBy:null});while(records.size>64)records.delete(records.keys().next().value);return id},check(id){consume(observer.takeRecords());const r=records.get(id);return !!r&&!r.retired&&r.nodes.every(x=>x.isConnected)},describe(ids){consume(observer.takeRecords());return ids.map(id=>{const r=records.get(id);return {id,known:!!r,retired:!!r?.retired,connected:!!r&&r.nodes.every(x=>x.isConnected),retiredBy:r?.retiredBy||null}})}}}return window.__actionAudit.admit(nodes)}""",nodes)


def one(locator):
    locator.wait_for(state="visible",timeout=45000);assert locator.count()==1;return locator.element_handle()


def trusted_click(page,button):
    button.evaluate("""e=>{if(!e.__actionClicks){e.__actionClicks=[];e.addEventListener('click',v=>e.__actionClicks.push({trusted:v.isTrusted,owner:v.composedPath().includes(e),detail:v.detail,time:v.timeStamp}),{capture:true,passive:true})}}""")
    prior=button.evaluate("e=>e.__actionClicks.length");b=button.bounding_box();assert b;x=b["x"]+b["width"]/2;y=b["y"]+b["height"]/2
    assert button.evaluate("(e,[x,y])=>e.contains(document.elementFromPoint(x,y))",[x,y])
    page.mouse.click(x,y)
    observed=button.evaluate("(e,n)=>e.__actionClicks.slice(n)",prior)
    assert click_receipt(observed),observed
    return observed


def trusted_press(page,button):
    button.evaluate("""e=>{if(!e.__actionPresses){e.__actionPresses=[];e.addEventListener('pointerdown',v=>e.__actionPresses.push({trusted:v.isTrusted,owner:v.target===e&&v.composedPath().includes(e),pointerType:v.pointerType,time:v.timeStamp}),{capture:true,passive:true})}}""")
    prior=button.evaluate("e=>e.__actionPresses.length");b=button.bounding_box();assert b
    x=b["x"]+b["width"]/2;y=b["y"]+b["height"]/2;page.mouse.move(x,y);page.mouse.down()
    events=button.evaluate("(e,n)=>e.__actionPresses.slice(n)",prior)
    assert len(events)==1 and events[0]["trusted"] is True and events[0]["owner"] is True and events[0]["pointerType"]=="mouse" and valid_time(events[0]["time"]),events
    assert button.evaluate("e=>e.matches(':active')"),"trusted pointerdown did not press actual native target"
    return events


def valid_time(v):
    return type(v) in (int,float) and math.isfinite(v) and v>=0


def click_receipt(events):
    return len(events)==1 and {k:v for k,v in events[0].items() if k!="time"}=={"trusted":True,"owner":True,"detail":1} and valid_time(events[0].get("time"))


def key_receipt(events,key):
    return len(events)==1 and {k:v for k,v in events[0].items() if k!="time"}=={"trusted":True,"owner":True,"key":key,"repeat":False} and valid_time(events[0].get("time"))


def trusted_key(page,owner,key):
    owner.evaluate("""e=>{if(!e.__actionKeys){e.__actionKeys=[];e.addEventListener('keydown',v=>e.__actionKeys.push({trusted:v.isTrusted,owner:v.target===e&&v.composedPath().includes(e),key:v.key,repeat:v.repeat,time:v.timeStamp}),{capture:true,passive:true})}}""")
    prior=owner.evaluate("e=>e.__actionKeys.length")
    assert owner.evaluate("e=>e===document.activeElement")
    page.keyboard.press(key)
    events=owner.evaluate("(e,n)=>e.__actionKeys.slice(n)",prior);assert key_receipt(events,key),events
    return events


def native_tab_focus(page,button):
    # Prepare the preceding real native tab stop without clicking/activating
    # any other specimen. The actual move onto the exact target is trusted Tab.
    previous=button.evaluate_handle("""e=>{const visible=x=>x.checkVisibility({checkOpacity:true,checkVisibilityCSS:true,contentVisibilityAuto:true})&&x.getClientRects().length;
      const all=[...document.querySelectorAll('button,[href],input,select,textarea,[tabindex]')].filter(x=>x.tabIndex>=0&&!x.matches(':disabled')&&visible(x));
      if(all.some(x=>x.tabIndex>0))throw Error('noncanonical positive tab order');
      const i=all.indexOf(e);if(i<1)throw Error('actual preceding tab stop missing');return all[i-1]}""").as_element()
    assert previous
    previous.evaluate("e=>e.focus({preventScroll:true})")
    events=trusted_key(page,previous,"Tab")
    assert button.evaluate("e=>e===document.activeElement&&e.matches(':focus-visible')"),"actual Tab did not visibly focus current native target"
    return events


def wait_state(page,button,side,state):
    expected=state_expected(side,state)[0]
    page.wait_for_function("([e,lab,w])=>e.isConnected&&(lab?e.closest('.kp-action')?.getAttribute('data-action-state'):e.getAttribute('data-state'))===w",arg=[button,side=="kinora",expected],timeout=12000)


def contrast(a,b):
    def lum(p):return sum(w*(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for w,v in zip((.2126,.7152,.0722),(n/255 for n in p)))
    x,y=sorted((lum(a),lum(b)));return (y+.05)/(x+.05)


def focus_edge_witness(before,after,rect_,prior_rect,diagnostics=False):
    assert before.size==after.size and rect_==prior_rect
    a=before.convert("RGB");b=after.convert("RGB");w,h=a.size
    l,t,r,d=[round(rect_[k]) for k in ("left","top","right","bottom")]
    candidates=[]
    for name,edge,lo,hi,vertical,sign in (("top",t,l+(r-l)//4,r-(r-l)//4,False,-1),("bottom",d,l+(r-l)//4,r-(r-l)//4,False,1),("left",l,t+(d-t)//4,d-(d-t)//4,True,-1),("right",r,t+(d-t)//4,d-(d-t)//4,True,1)):
        for offset in range(7):
            line=edge+sign*offset;back=edge+sign*(offset+3);longest=run=0
            stable_changed=visible=0;best_contrast=0.0
            for v in range(lo,hi):
                xy=(line,v) if vertical else (v,line);side=(back,v) if vertical else (v,back)
                if not all(0<=x<w and 0<=y<h for x,y in (xy,side)):run=0;continue
                old,new,old_back,new_back=a.getpixel(xy),b.getpixel(xy),a.getpixel(side),b.getpixel(side)
                stable=max(abs(x-y) for x,y in zip(old_back,new_back))<=4
                changed=max(abs(x-y) for x,y in zip(old,new))>=12
                new_contrast=contrast(new,new_back);old_contrast=contrast(old,old_back)
                if stable and changed:
                    stable_changed+=1;best_contrast=max(best_contrast,new_contrast)
                    visible+=new_contrast>=3 and old_contrast<1.8
                new_visible=new_contrast>=3 and old_contrast<1.8
                run=run+1 if stable and changed and new_visible else 0;longest=max(longest,run)
            if diagnostics:candidates.append({"edge":name,"offset":offset,"stableChangedSamples":stable_changed,"samplesMeetingContrast":visible,"maxNewContrast":round(best_contrast,6),"longestContiguousNew":longest})
            else:candidates.append({"edge":name,"offset":offset,"longestContiguousNew":longest})
    receipt={"qualified":any(v["longestContiguousNew"]>=5 for v in candidates),"lines":candidates}
    if diagnostics:receipt.update({"minimumContrast":3.0,"minimumContiguousSamples":5})
    return receipt


def transitions(side):
    chain=("idle","pressed","pending","success","reset") if STOCK_REFERENCE else (("idle","pending","rejected","retry-pending","success","reset") if side=="kinora" else ("idle","pending","success","reset"))
    return list(zip(chain,chain[1:]))


def capture_union(cap):
    a,b=rect(cap["before"]["button"]),rect(cap["after"]["button"])
    return {k:(min(a[k],b[k]) if k in ("left","top") else max(a[k],b[k])) for k in a}


def state_raster_delta(a,b,prior,current):
    from PIL import ImageChops
    assert a.size==b.size
    x,y=rect(prior),rect(current)
    box=(math.floor(min(x["left"],y["left"])),math.floor(min(x["top"],y["top"])),math.ceil(max(x["right"],y["right"])),math.ceil(max(x["bottom"],y["bottom"])))
    assert 0<=box[0]<box[2]<=a.width and 0<=box[1]<box[3]<=a.height
    return {"bounds":list(box),"changedPixels":sum(max(px)>=12 for px in ImageChops.difference(a.crop(box).convert("RGB"),b.crop(box).convert("RGB")).getdata())}


def glyph_witness(actual,backing,black,white,restored,button_rect,rects,whole_viewport_restore=True):
    from PIL import ImageChops,ImageDraw
    a,b,k,w,r=[x.convert("RGB") for x in (actual,backing,black,white,restored)]
    assert all(x.size==a.size for x in (b,k,w,r))
    br=rect(button_rect);bl,bt,brx,bb=math.floor(br["left"]),math.floor(br["top"]),math.ceil(br["right"]),math.ceil(br["bottom"])
    assert 0<=bl<brx<=a.width and 0<=bt<bb<=a.height
    crop=(bl,bt,brx,bb)
    if whole_viewport_restore:assert a.tobytes()==r.tobytes(),"actual full viewport did not restore exactly"
    else:assert a.crop(crop).tobytes()==r.crop(crop).tobytes(),"actual button crop did not restore exactly"
    mask=Image.new("1",a.size);draw=ImageDraw.Draw(mask);button_mask=Image.new("1",a.size);ImageDraw.Draw(button_mask).rectangle((bl,bt,brx-1,bb-1),fill=1);locs=set()
    for q in rects:
        l,t,d,f=math.floor(q["left"]),math.floor(q["top"]),math.ceil(q["right"]),math.ceil(q["bottom"])
        assert 0<=l<d<=a.width and 0<=t<f<=a.height
        draw.rectangle((l,t,d-1,f-1),fill=1);locs.update((x,y) for x in range(l,d) for y in range(t,f))
    label_outside=ImageChops.invert(mask.convert("L"))
    if not whole_viewport_restore:label_outside=ImageChops.multiply(label_outside,button_mask.convert("L"))
    outside_label=label_outside.convert("RGB")
    for im in (b,k,w):assert ImageChops.multiply(ImageChops.difference(a,im),outside_label).getbbox() is None,("non-glyph original scene changed" if whole_viewport_restore else "non-glyph pixels changed within actual button crop")
    def drift(im):
        outside=ImageChops.invert(button_mask.convert("L")).convert("RGB");diff=ImageChops.multiply(ImageChops.difference(a,im),outside)
        box=diff.getbbox();return {"changedPixels":sum(max(px)>0 for px in diff.getdata()),"bounds":list(box) if box else None}
    scores=[contrast(a.getpixel(p),b.getpixel(p)) for p in locs if all(hi-lo>=240 for lo,hi in zip(k.getpixel(p),w.getpixel(p)))]
    assert scores,"no actual glyph cores"
    result={"corePixels":len(scores),"worst":min(scores),"below4_5":sum(x<4.5 for x in scores)}
    if not whole_viewport_restore:result["outsideButtonViewportChanges"]={"backing":drift(b),"black":drift(k),"white":drift(w),"restored":drift(r)}
    return result


def reduced_idle_contrast(page,out,side,button,base,vp,scheme,forced):
    from contextlib import ExitStack
    page.emulate_media(reduced_motion="reduce");wait_state(page,button,side,"reset")
    args=phase_args(page,base,button);previous=None;stable=0
    for _ in range(80):
        s=snap(button,args);validate(s,vp,side,"reset",scheme,forced,False)
        stable=stable+1 if s==previous else 1;previous=s
        if stable>=3:break
        page.wait_for_timeout(100)
    assert stable>=3 and s["reduced"]
    # Untouched original and independently restored diagnostic frames are
    # distinct retained artefacts, not the same file supplied twice.
    original=out/f"{side}-reduced-idle-contrast-original.png"
    page.screenshot(path=str(original),animations="allow");assert snap(button,args)==s
    label=args["label"];prior=label.get_attribute("style");current=prior
    files=[]
    def style(expected,paint=None,restore=False):
        return label.evaluate("""(e,p)=>{if(e.getAttribute('style')!==p.expected)throw Error('exact label style changed');if(p.restore){if(p.prior===null)e.removeAttribute('style');else e.setAttribute('style',p.prior)}else{if(p.forced){e.style.setProperty('forced-color-adjust','none','important');e.style.setProperty('color',p.css.color,'important');e.style.setProperty('background-color',p.css.background,'important');e.style.setProperty('border-color',p.css.border,'important')}e.style.setProperty('-webkit-text-fill-color',p.paint,'important')}return e.getAttribute('style')}""",{"expected":expected,"paint":paint,"restore":restore,"prior":prior,"forced":forced,"css":s["css"]})
    try:
        for phase,paint in zip(PHASES[1:4],("transparent","#000000","#ffffff")):
            current=style(current,paint);expected=s if not forced else {**s,"css":{**s["css"],"forcedAdjust":"none"}}
            assert snap(button,args)==expected
            f=out/f"{side}-reduced-idle-contrast-{phase}.png";page.screenshot(path=str(f),animations="allow");files.append(f)
            assert snap(button,args)==expected
    finally:style(current,restore=True)
    restored=out/f"{side}-reduced-idle-contrast-restored.png";page.screenshot(path=str(restored),animations="allow");assert snap(button,args)==s
    with ExitStack() as stack:
        images=[stack.enter_context(Image.open(p)) for p in [original,*files,restored]]
        witness=glyph_witness(*images,s["button"],s["labelRects"],whole_viewport_restore=not STOCK_REFERENCE)
    if side=="kinora":assert witness["below4_5"]==0
    return {"scope":"actual reduced idle text only, no claim of transient contrast","actual":s,"witness":witness,
        "diagnostics":{phase:sha(f) for phase,f in zip(PHASES,[original,*files,restored])}}


def compose(out,state):
    with Image.open(out/f"official-{state}.png") as a,Image.open(out/f"kinora-{state}.png") as b:
        w,h=a.size;assert b.size==(w,h);board=Image.new("RGB",(2*w+48,h+60),"#20242a");d=ImageDraw.Draw(board)
        d.text((16,12),"Liquid Glass – pinned local Deploy",fill="white")
        d.text((w+32,12),"Kinora – stock-like local Deploy fixture" if STOCK_REFERENCE else "Kinora – Request playback",fill="white")
        board.paste(a,(16,38));board.paste(b,(w+32,38));board.save(out/f"{state}-side-by-side.png")


def run_case(browser,out,report,checkpoint,side,vp,scheme,forced):
    row={"captures":{},"blocked":[],"expectedBlocked":[],"errors":[],"steps":[],"functional":False};report["cases"][side]=row;checkpoint()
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
            # The pinned Light Lab Tuner writes this only in its mount effect.
            # A fresh context has no saved tuning. SSR controls are visible before
            # that point and route hydration can reset scroll after pointer-down.
            page.wait_for_function("()=>localStorage.getItem('glass-light-tuning-2')!==null",timeout=45000)
            stage_locator=page.locator("section").filter(has=page.get_by_role("heading",name="Action Button",exact=True))
            target=stage_locator.locator("button[data-glass-host]")
        else:
            theme="light" if scheme=="light" else "dim-charcoal";page.get_by_label("Lab theme").select_option(theme);page.get_by_label("Material tier").select_option("full")
            page.wait_for_function("v=>document.documentElement.dataset.prismAppearanceChoice===v",arg=theme)
            stage_locator=page.locator('[data-sample="action-button-stock"][data-comparison-only="true"]' if STOCK_REFERENCE else '[data-sample="action-button"]');target=stage_locator.locator(".kp-action-button")
            if STOCK_REFERENCE:assert stage_locator.get_attribute("data-comparison-scenario")=="liquid-glass-action-button-basic-v1"
        stage=one(stage_locator);button=one(target);canvas=button.query_selector(":scope > canvas")
        if side=="official":assert canvas
        else:assert not canvas
        stage.scroll_into_view_if_needed();page.mouse.move(1,1)
        outputs=stage.query_selector_all('output[aria-label="Actual action request count"]');assert len(outputs)==(1 if side=="kinora" else 0)
        output=outputs[0] if outputs else None
        base={"side":side,"stage":stage,"canvas":canvas,"output":output,"persistent":admit(page,[stage,button]+([canvas] if canvas else [])+([output] if output else []))}
        if side=="official" and not forced:page.wait_for_function("e=>e.hasAttribute('data-glass-ready')",arg=button,timeout=20000)
        wait_state(page,button,side,"idle")
        cap=capture(page,out,row,side,"idle",button,base,vp,scheme,forced);checkpoint()
        if side=="kinora":assert cap["before"]["count"]==0
        row["steps"].append({"action":"keyboard-focus","event":native_tab_focus(page,button)})
        focus=capture(page,out,row,side,"keyboard-focus",button,base,vp,scheme,forced);checkpoint()
        with Image.open(out/f"{side}-idle-viewport.png") as a,Image.open(out/f"{side}-keyboard-focus-viewport.png") as b:
            row["focusWitness"]=focus_edge_witness(a,b,focus["before"]["button"],cap["before"]["button"],diagnostics=STOCK_REFERENCE)
        assert row["focusWitness"]["qualified"]
        if STOCK_REFERENCE:
            row["steps"].append({"action":"press","event":trusted_press(page,button)})
            pressed=capture(page,out,row,side,"pressed",button,base,vp,scheme,forced);checkpoint()
            assert pressed["before"]["pressed"] is True and pressed["before"]["native"] is True
            page.mouse.up();page.mouse.move(1,1)
            assert snap(button,phase_args(page,base,button))["pressed"] is False
        row["steps"].append({"action":"activate","event":trusted_click(page,button)})
        wait_state(page,button,side,"pending")
        cap=capture(page,out,row,side,"pending",button,base,vp,scheme,forced,True);checkpoint()
        if side=="kinora" and not STOCK_REFERENCE:
            assert cap["before"]["count"]==1
            # A real repeat pointer and keyboard attempt must not create a
            # second request while the exact local promise remains unresolved.
            row["steps"].append({"action":"repeat-pointer","event":trusted_click(page,button)})
            args=phase_args(page,base,button);after_pointer=snap(button,args);assert after_pointer["count"]==1 and after_pointer["state"]=="pending"
            row["steps"][-1]["countAfter"]=after_pointer["count"]
            keys=trusted_key(page,button,"Enter");wait_state(page,button,side,"pending")
            args=phase_args(page,base,button);after_key=snap(button,args);assert after_key["count"]==1 and after_key["state"]=="pending"
            row["steps"].append({"action":"repeat-keyboard","event":keys,"countAfter":after_key["count"]})
            reject=one(stage_locator.get_by_role("button",name="Reject demo request",exact=True))
            row["steps"].append({"action":"reject","event":trusted_click(page,reject)})
            wait_state(page,button,side,"rejected");cap=capture(page,out,row,side,"rejected",button,base,vp,scheme,forced);checkpoint();assert cap["before"]["count"]==1
            row["steps"].append({"action":"retry","event":trusted_click(page,button)})
            wait_state(page,button,side,"retry-pending");cap=capture(page,out,row,side,"retry-pending",button,base,vp,scheme,forced,True);checkpoint();assert cap["before"]["count"]==2
            accept=one(stage_locator.get_by_role("button",name="Acknowledge demo request",exact=True))
            row["steps"].append({"action":"acknowledge","event":trusted_click(page,accept)})
        elif side=="kinora":
            stock_wait={"action":"await-stock-local-promise","classification":"separate local timed stock-like fixture; no deployment or network request"}
            row["steps"].append(stock_wait)
        else:
            # Original source promise and sweep run unmodified. Do not infer
            # native request count, fake rejection, or compare timing to Kinora.
            row["steps"].append({"action":"await-original-local-promise","classification":"authored local wait; actual rendered success required; no sweep phase timing claim"})
        wait_state(page,button,side,"success")
        if side=="kinora" and STOCK_REFERENCE:stock_wait["settlementObservedAt"]=page.evaluate("performance.now()")
        page.mouse.move(1,1)
        cap=capture(page,out,row,side,"success",button,base,vp,scheme,forced);checkpoint()
        if side=="kinora":assert cap["before"]["count"]==(1 if STOCK_REFERENCE else 2)
        # Success must refuse another real native activation until reset.
        row["steps"].append({"action":"repeat-success","event":trusted_click(page,button)})
        wait_state(page,button,side,"success")
        if side=="kinora":assert snap(button,phase_args(page,base,button))["count"]==(1 if STOCK_REFERENCE else 2)
        reset_name="Start over" if side=="official" or STOCK_REFERENCE else "Reset sample request"
        reset=one(stage_locator.get_by_role("button",name=reset_name,exact=True))
        row["steps"].append({"action":"reset","event":trusted_click(page,reset)})
        wait_state(page,button,side,"reset");page.mouse.move(1,1)
        cap=capture(page,out,row,side,"reset",button,base,vp,scheme,forced);checkpoint()
        if side=="kinora":assert cap["before"]["count"]==(1 if STOCK_REFERENCE else 2)
        row["statePaint"]=[]
        for prior,current in transitions(side):
            with Image.open(out/f"{side}-{prior}-viewport.png") as a,Image.open(out/f"{side}-{current}-viewport.png") as b:
                delta=state_raster_delta(a,b,capture_union(row["captures"][prior]),capture_union(row["captures"][current]))
            assert delta["changedPixels"]>8,"actual state paint did not change inside real button union"
            row["statePaint"].append({"prior":prior,"current":current,**delta})
        row["contrast"]=reduced_idle_contrast(page,out,side,button,base,vp,scheme,forced)
        row["functional"]=True
    except Exception as err:
        row["failure"]=repr(err);row["traceback"]=traceback.format_exc(limit=6)
        try:row["occurrenceAudit"]=page.evaluate("ids=>window.__actionAudit?.describe(ids)||null",[base.get("persistent"),base.get("phase")]) if "base" in locals() else None
        except Exception:row["occurrenceAudit"]="unavailable after page teardown"
        report["failures"].append({"side":side,"failure":repr(err),"occurrenceAudit":row.get("occurrenceAudit")})
    finally:
        if row["blocked"] or row["errors"]:report["failures"].append({"side":side,"blocked":row["blocked"],"pageErrors":row["errors"]})
        ctx.close();checkpoint()


def verify_group(root,commit,run,attempt,scheme,width,candidate=None):
    # Candidate in memory only on the producer; aggregate reads current saved report.
    from contextlib import ExitStack
    vp=(width,844 if width==390 else 900);forced=scheme=="forced";color="dark" if scheme=="dark" else "light";required=expected_files()
    r=json.loads((root/"action-button-comparison-report.json").read_text()) if candidate is None else candidate
    assert (r["kinoraSha"],r["officialSha"],r["runId"],r["runAttempt"],r["scheme"],r["viewport"])==(commit,UPSTREAM,run,attempt,scheme,list(vp))
    assert r.get("comparisonMode","product-request-playback")==COMPARISON_MODE and r["sources"]==SOURCE and r["officialBlobs"]==PINS and r["passed"] is r["complete"] is r["executionComplete"] is True and not r["failures"]
    if STOCK_REFERENCE:assert r["productSample"]==PRODUCT_SAMPLE
    assert r["requiredFiles"]==required and set(r["artifactSha256"])==set(required)=={p.name for p in root.glob("*.png")} and set(r["cases"])==set(SIDES)
    for side in SIDES:
        row=r["cases"][side];assert row["functional"] is True and not row["blocked"] and not row["errors"] and set(row["captures"])==set(STATES[side])
        for state in STATES[side]:
            cap=row["captures"][state];a,b=cap["before"],cap["after"];transient=state in ("pending","retry-pending")
            assert cap["transientBracket"] is transient and (phase_geometry(a)==phase_geometry(b) if transient else a==b)
            stamps=cap["timingBracket"];assert valid_time(stamps["beforeMs"]) and valid_time(stamps["afterMs"]) and stamps["afterMs"]>=stamps["beforeMs"]
            assert cap["bounds"]==validate(a,vp,side,state,color,forced,transient)==validate(b,vp,side,state,color,forced,transient)
            full=root/f"{side}-{state}-viewport.png";copy=root/f"{side}-{state}.png"
            assert cap["viewportSha256"]==sha(full) and cap["copySha256"]==sha(copy)
            with Image.open(full) as f,Image.open(copy) as c:
                assert f.format==c.format=="PNG" and f.size==c.size==vp and f.convert("RGB").tobytes()==c.convert("RGB").tobytes()
        wanted=(["keyboard-focus","press","activate","await-original-local-promise","repeat-success","reset"] if side=="official" else ["keyboard-focus","press","activate","repeat-pointer","repeat-keyboard","await-stock-local-promise","repeat-success","reset"]) if STOCK_REFERENCE else (["keyboard-focus","activate","await-original-local-promise","repeat-success","reset"] if side=="official" else ["keyboard-focus","activate","repeat-pointer","repeat-keyboard","reject","retry","acknowledge","repeat-success","reset"])
        assert [x["action"] for x in row["steps"]]==wanted
        for step in row["steps"]:
            if step["action"]=="keyboard-focus":assert key_receipt(step["event"],"Tab")
            elif step["action"]=="press":assert len(step["event"])==1 and step["event"][0]["trusted"] is True and step["event"][0]["owner"] is True and step["event"][0]["pointerType"]=="mouse" and valid_time(step["event"][0]["time"])
            elif step["action"]=="repeat-keyboard":assert key_receipt(step["event"],"Enter") and step["countAfter"]==1
            elif step["action"] not in ("await-original-local-promise","await-stock-local-promise"):assert click_receipt(step["event"])
            if step["action"]=="repeat-pointer":assert step["countAfter"]==1
        acts={s["action"]:s for s in row["steps"]}
        assert acts["keyboard-focus"]["event"][0]["time"]<=row["captures"]["keyboard-focus"]["timingBracket"]["beforeMs"]
        if STOCK_REFERENCE:assert acts["press"]["event"][0]["time"]<=row["captures"]["pressed"]["timingBracket"]["beforeMs"]
        assert acts["activate"]["event"][0]["time"]<=row["captures"]["pending"]["timingBracket"]["beforeMs"]
        assert acts["reset"]["event"][0]["time"]<=row["captures"]["reset"]["timingBracket"]["beforeMs"]
        if side=="kinora" and STOCK_REFERENCE:
            pending=row["captures"]["pending"]["timingBracket"]
            assert pending["afterMs"]<=acts["repeat-pointer"]["event"][0]["time"]<=acts["repeat-keyboard"]["event"][0]["time"]<=acts["await-stock-local-promise"]["settlementObservedAt"]<=row["captures"]["success"]["timingBracket"]["beforeMs"]
        elif side=="kinora":
            pending=row["captures"]["pending"]["timingBracket"];retry=row["captures"]["retry-pending"]["timingBracket"]
            assert pending["afterMs"]<=acts["repeat-pointer"]["event"][0]["time"]<=acts["repeat-keyboard"]["event"][0]["time"]<=acts["reject"]["event"][0]["time"]
            assert acts["reject"]["event"][0]["time"]<=row["captures"]["rejected"]["timingBracket"]["beforeMs"]
            assert acts["retry"]["event"][0]["time"]<=retry["beforeMs"]<=retry["afterMs"]<=acts["acknowledge"]["event"][0]["time"]
            assert acts["acknowledge"]["event"][0]["time"]<=row["captures"]["success"]["timingBracket"]["beforeMs"]
        chronology=( ["idle","keyboard-focus","pressed","pending","success","reset"] if STOCK_REFERENCE else ( ["idle","keyboard-focus","pending","rejected","retry-pending","success","reset"] if side=="kinora" else ["idle","keyboard-focus","pending","success","reset"] ) )
        for prior,current in zip(chronology,chronology[1:]):
            assert row["captures"][prior]["timingBracket"]["afterMs"]<=row["captures"][current]["timingBracket"]["beforeMs"]
        idle,focus=row["captures"]["idle"]["before"],row["captures"]["keyboard-focus"]["before"]
        assert not idle["focusVisible"] and focus["focusVisible"] and idle["scroll"]==focus["scroll"]
        with Image.open(root/f"{side}-idle-viewport.png") as a,Image.open(root/f"{side}-keyboard-focus-viewport.png") as b:
            witness=focus_edge_witness(a,b,focus["button"],idle["button"],diagnostics=STOCK_REFERENCE)
        assert witness["qualified"] and witness==row["focusWitness"]
        deltas=[]
        for prior,current in transitions(side):
            with Image.open(root/f"{side}-{prior}-viewport.png") as a,Image.open(root/f"{side}-{current}-viewport.png") as b:
                delta=state_raster_delta(a,b,capture_union(row["captures"][prior]),capture_union(row["captures"][current]))
            assert delta["changedPixels"]>8
            deltas.append({"prior":prior,"current":current,**delta})
        assert row["statePaint"]==deltas
        if side=="kinora":
            counts=( (("idle",0),("pending",1),("success",1),("reset",1)) if STOCK_REFERENCE else (("idle",0),("pending",1),("rejected",1),("retry-pending",2),("success",2),("reset",2)) )
            for state,count in counts:assert row["captures"][state]["before"]["count"]==count
        contrast_receipt=row["contrast"];s=contrast_receipt["actual"];assert s["reduced"] and validate(s,vp,side,"reset",color,forced,False)==[0,0,*vp]
        files={phase:root/f"{side}-reduced-idle-contrast-{phase}.png" for phase in PHASES}
        with ExitStack() as stack:
            ims={phase:stack.enter_context(Image.open(p)) for phase,p in files.items()}
            assert all(im.size==vp and im.format=="PNG" for im in ims.values())
            witness=glyph_witness(ims["original"],ims["backing"],ims["black"],ims["white"],ims["restored"],s["button"],s["labelRects"],whole_viewport_restore=not STOCK_REFERENCE)
        assert contrast_receipt["witness"]==witness and contrast_receipt["diagnostics"]=={p:sha(f) for p,f in files.items()}
        if side=="kinora":assert witness["below4_5"]==0
    for state in COMMON:
        with Image.open(root/f"{state}-side-by-side.png") as board,Image.open(root/f"official-{state}.png") as a,Image.open(root/f"kinora-{state}.png") as b:
            w,h=vp;assert board.format=="PNG" and board.size==(2*w+48,h+60)
            for x,im in ((16,a),(w+32,b)):assert board.crop((x,38,x+w,38+h)).convert("RGB").tobytes()==im.convert("RGB").tobytes()
    for f in required:assert sha(root/f)==r["artifactSha256"][f]


def promote_verified(report,verify):
    assert report["executionComplete"] is True and report["complete"] is report["passed"] is False and not report["failures"]
    candidate=json.loads(json.dumps({**report,"complete":True,"passed":True}));verify(candidate);report["complete"]=report["passed"]=True


def main():
    p=argparse.ArgumentParser();p.add_argument("--output");p.add_argument("--official-sha");p.add_argument("--kinora-sha",required=True);p.add_argument("--run-id",required=True);p.add_argument("--run-attempt",required=True);p.add_argument("--scheme",choices=("light","dark","forced"));p.add_argument("--width",type=int,choices=(390,1440));p.add_argument("--verify-aggregate");p.add_argument("--stock-reference",action="store_true",help="opt in to the isolated DEV-only stock-like Deploy fixture; default remains the Request playback gate");a=p.parse_args()
    configure_comparison(a.stock_reference)
    assert len(a.kinora_sha)==40 and all(c in "0123456789abcdef" for c in a.kinora_sha) and a.run_id.isdecimal() and a.run_attempt.isdecimal()
    group=lambda s,w:f"action-button-comparison-{a.kinora_sha}-{s}-{w}-attempt-{a.run_attempt}"+("-stock-reference" if STOCK_REFERENCE else "")
    if a.verify_aggregate:
        base=Path(a.verify_aggregate);assert {d.name for d in base.iterdir()}=={group(s,w) for s in ("light","dark","forced") for w in (390,1440)}
        for s in ("light","dark","forced"):
            for w in (390,1440):
                d=base/group(s,w);reports=list(d.rglob("action-button-comparison-report.json"));assert len(reports)==1
                assert {p.resolve() for p in d.rglob("*.png")}=={(reports[0].parent/f).resolve() for f in expected_files()}
                verify_group(reports[0].parent,a.kinora_sha,a.run_id,a.run_attempt,s,w)
        print("Six exact Action Button original-scene artifact groups verified");return
    assert a.output and a.official_sha==UPSTREAM and a.scheme and a.width
    clean(".",a.kinora_sha);clean(".comparison-reference",UPSTREAM)
    out=Path(a.output);out.mkdir(parents=True,exist_ok=False);vp=(a.width,844 if a.width==390 else 900);forced=a.scheme=="forced";required=expected_files()
    classification=("Pinned official local timed Deploy vs isolated Kinora DEV-only stock-like local Deploy fixture; no deployment/network call" if STOCK_REFERENCE else "Actual official local timed Deploy vs Kinora Lab manually acknowledged Request playback; distinct behavior, product state gate and whole-viewport restore")
    report={"classification":classification,"comparisonMode":COMPARISON_MODE,"sources":SOURCE,"productSample":PRODUCT_SAMPLE if STOCK_REFERENCE else None,"officialBlobs":PINS,"kinoraSha":a.kinora_sha,"officialSha":UPSTREAM,"runId":a.run_id,"runAttempt":a.run_attempt,"scheme":a.scheme,"viewport":vp,"requiredFiles":required,"cases":{},"failures":[],"executionComplete":False,"complete":False,"passed":False}
    def checkpoint():
        target=out/"action-button-comparison-report.json";tmp=target.with_suffix(".tmp");tmp.write_text(json.dumps(report,indent=2)+"\n");tmp.replace(target)
    checkpoint()
    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True,chromium_sandbox=True,timeout=25000);report["browserVersion"]=browser.version
            for side in SIDES:run_case(browser,out,report,checkpoint,side,vp,"dark" if a.scheme=="dark" else "light",forced)
            browser.close()
        for state in COMMON:
            if all(state in report["cases"][side]["captures"] for side in SIDES):compose(out,state)
            checkpoint()
        clean(".",a.kinora_sha);clean(".comparison-reference",UPSTREAM);report["executionComplete"]=True
        complete=all(row["functional"] and set(row["captures"])==set(STATES[side]) for side,row in report["cases"].items()) and set(report["cases"])==set(SIDES) and set(required)=={p.name for p in out.glob("*.png")}
        if not complete:report["failures"].append("exact current state matrix incomplete")
        if complete and not report["failures"]:
            report["artifactSha256"]={name:sha(out/name) for name in required}
            promote_verified(report,lambda candidate:verify_group(out,a.kinora_sha,a.run_id,a.run_attempt,a.scheme,a.width,candidate))
    except Exception as err:report["failures"].append({"runner":repr(err),"traceback":traceback.format_exc(limit=6)})
    finally:checkpoint()
    raise SystemExit(0 if report["passed"] else 1)


if __name__=="__main__":main()
