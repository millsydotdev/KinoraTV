#!/usr/bin/env python3
"""Pinned, actual Popover comparison; functional/material evidence, not superiority."""
import argparse
import base64
import hashlib
import json
import math
import os
import re
import subprocess
import time
import traceback
from pathlib import Path
from urllib.parse import urlparse

OFFICIAL='38ed8b9b2792e80cc6878230f395318a9c1d4d61'
GROUPS={'desktop-light':(1440,900,'light',False,False),'desktop-dark':(1440,900,'dark',False,False),'desktop-forced':(1440,900,'light',True,False),
        'mobile-light':(390,844,'light',False,True),'mobile-dark':(390,844,'dark',False,True),'mobile-forced':(390,844,'light',True,True)}
CASES=('official','kinora-matched','kinora-original')
STATES=('closed','open','selected','keyboard-baseline','keyboard-focus','reopen','escape-closed','outside-open','outside-closed')
ORIGINS={'official':'http://127.0.0.1:4202','kinora':'http://127.0.0.1:4201'}
KNOWN_EXTERNAL={
  'https://fonts.googleapis.com/css2?family=Cal+Sans&family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap':'upstream font CSS; system fallback',
  'https://v.akalan.dev/_v/s.js':'upstream telemetry; blocked',
  'https://api.github.com/repos/bilalgursen/liquid-glass':'upstream stars widget; blocked',
  'https://avatars.githubusercontent.com/f?s=64':'pinned individual backer avatar; blocked by capture policy',
}
def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def expected_pngs():
    return {f'{case}-{state}{suffix}.png' for case in CASES for state in STATES for suffix in ('-viewport','-scene')} | {f'{state}-{kind}-side-by-side.png' for state in STATES for kind in ('viewport','scene')}

def inside(rect,width,height,tolerance=.75):
    return rect and rect['width']>0 and rect['height']>0 and rect['left']>=-tolerance and rect['top']>=-tolerance and rect['right']<=width+tolerance and rect['bottom']<=height+tolerance
def overlaps(a,b):
    return bool(a and b and min(a['right'],b['right'])-max(a['left'],b['left'])>.75 and min(a['bottom'],b['bottom'])-max(a['top'],b['top'])>.75)

def exact_sources(kinora_sha):
    for cwd,sha in (('.',kinora_sha),('.comparison-reference',OFFICIAL)):
        assert subprocess.check_output(['git','-C',cwd,'rev-parse','HEAD'],text=True).strip()==sha,'exact checkout identity changed'
        for args in (['diff','--quiet','--no-ext-diff'],['diff','--cached','--quiet','--no-ext-diff']):
            subprocess.run(['git','-C',cwd,*args,'--'],check=True)
        assert not subprocess.check_output(['git','-C',cwd,'status','--porcelain','--untracked-files=no'],text=True).strip(),'tracked source changed'
    assert subprocess.check_output(['git','-C','.comparison-reference','rev-parse','HEAD:src/docs/demos/glass-popover-basic.tsx'],text=True).strip()=='dd838834a2fc412e0358eef94d72c41971391da2'
    assert subprocess.check_output(['git','-C','.comparison-reference','rev-parse','HEAD:src/components/liquid-glass/glass-popover.tsx'],text=True).strip()=='23c762a03a404c159d3f1362670537ed5c030cc5'

def persist_report(out,report):
    report['inventory']={f.name:digest(f) for f in sorted(out.glob('*.png'))}
    temporary=out/'.comparison-report.tmp'
    temporary.write_text(json.dumps(report,indent=2)+'\n')
    os.replace(temporary,out/'comparison-report.json')

# All required canvas/DOM geometry is taken from the actual mounted reference
# or actual first-party stage. No injection of CSS, mock paint or hidden control.
SNAPSHOT=r"""(el,arg)=>{
 const scene=el, trigger=arg.trigger, panel=arg.panel, official=arg.official;
 if(!scene.isConnected||!trigger.isConnected||!scene.contains(trigger)||panel&&!panel.isConnected)throw Error('capture owner disconnected');
 const box=n=>{const r=n.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
 const style=n=>{const s=getComputedStyle(n);return {display:s.display,visibility:s.visibility,opacity:s.opacity,color:s.color,background:s.backgroundColor,backgroundImage:s.backgroundImage,backdrop:s.backdropFilter,border:s.borderColor,borderStyle:s.borderStyle,borderWidth:s.borderWidth,radius:s.borderRadius,shadow:s.boxShadow,outline:s.outlineStyle,outlineWidth:s.outlineWidth,outlineOffset:s.outlineOffset,outlineColor:s.outlineColor,forcedAdjust:s.forcedColorAdjust}};
 const visible=n=>{for(let p=n;p;p=p.parentElement){const s=getComputedStyle(p);if(p.hidden||p.inert||p.getAttribute('aria-hidden')==='true'||s.display==='none'||s.visibility!=='visible'||Number(s.opacity)<=0||s.contentVisibility==='hidden')return false}return true};
 const byId=(owner,attribute)=>{const id=owner.getAttribute(attribute);if(!id||/\s/.test(id))return null;const n=document.getElementById(id);return n&&document.querySelectorAll('#'+CSS.escape(id)).length===1?n:null};
 const title=panel?byId(panel,'aria-labelledby'):null,description=panel?byId(panel,'aria-describedby'):null;
 const ownership=panel?{panelId:panel.id,controlId:trigger.getAttribute('aria-controls'),controlOwns:byId(trigger,'aria-controls')===panel,
   titleId:title?.id??null,descriptionId:description?.id??null,titleInside:!!title&&panel.contains(title)&&visible(title),descriptionInside:!!description&&panel.contains(description)&&visible(description),
   title:title?.textContent.trim()??null,description:description?.textContent.trim()??null}:null;
 // Split the browser's resolved shadow list outside parentheses. This
 // conservative declared paint envelope is additional to exact canvas alpha,
 // not a claim that every pixel in the CSS blur envelope is opaque.
 const shadowParts=value=>{let parts=[],depth=0,start=0;for(let i=0;i<value.length;i++){if(value[i]==='(')depth++;else if(value[i]===')')depth--;else if(value[i]===','&&depth===0){parts.push(value.slice(start,i));start=i+1}}parts.push(value.slice(start));return parts};
 const paintBox=n=>{
   const r=box(n),s=style(n);let l=0,t=0,rr=0,b=0;
   const outline=s.outline!=='none'&&s.outline!=='hidden'?Math.max(0,(parseFloat(s.outlineWidth)||0)+(parseFloat(s.outlineOffset)||0)):0;
   l=t=rr=b=outline;
   for(const part of shadowParts(s.shadow)){
     if(part==='none'||/\binset\b/.test(part))continue;
     const lengths=[...part.matchAll(/(-?[\d.]+)px/g)].map(x=>Number(x[1]));
     if(lengths.length<2||lengths.length>4)throw Error('unqualified computed outer shadow');
     const [x,y,blur=0,spread=0]=lengths,reach=Math.max(0,Math.ceil(1.5*blur+Math.max(0,spread)));
     l=Math.max(l,reach-x);rr=Math.max(rr,reach+x);t=Math.max(t,reach-y);b=Math.max(b,reach+y);
   }
   return {left:r.left-l,right:r.right+rr,top:r.top-t,bottom:r.bottom+b,width:r.width+l+rr,height:r.height+t+b};
 };
 const layer=panel||trigger, layerStyle=style(layer), panelStyle=panel?style(panel):null, targetStyle=style(trigger);
 const canvas=official?layer.querySelector(':scope > canvas'):null;
 let painted=null;
 if(canvas){
   const s=getComputedStyle(canvas),r=box(canvas);
   // The genuine popup starts with a 0px presentation canvas. Do not request
   // its context until its runtime has assigned real dimensions and layout.
   const expectedWidth=Math.round(parseFloat(s.width)*Math.min(devicePixelRatio||1,2)),
         expectedHeight=Math.round(parseFloat(s.height)*Math.min(devicePixelRatio||1,2));
   const resized=canvas.width===expectedWidth&&canvas.height===expectedHeight&&expectedWidth>2&&expectedHeight>2&&!(canvas.width===300&&canvas.height===150);
   if(resized&&r.width>0&&r.height>0&&s.visibility==='visible'&&s.display!=='none'&&Number(s.opacity)>.001&&
      (panel?panel.hasAttribute('data-glass-tone')&&!panel.hasAttribute('data-glass-off'):trigger.hasAttribute('data-glass-ready'))){
     // A probe is only an admission hint. Never read pixels, acquire a
     // context, encode a PNG or present its output as a material sample.
     if(arg.probe)painted={width:canvas.width,height:canvas.height,rect:r};
     else {
     const ctx=canvas.getContext('2d');
     if(ctx){
       const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
       let count=0,opaque=0,interior=0,x0=canvas.width,y0=canvas.height,x1=0,y1=0;
       const face=box(layer);
       for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
         const a=pixels[(y*canvas.width+x)*4+3];if(a){
           count++;x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x+1);y1=Math.max(y1,y+1);
           const vx=r.left+(x+.5)*r.width/canvas.width,vy=r.top+(y+.5)*r.height/canvas.height;
           if(vx>face.left+face.width*.25&&vx<face.right-face.width*.25&&vy>face.top+face.height*.25&&vy<face.bottom-face.height*.25)interior++;
         }if(a>=250)opaque++;
       }
       if(count)painted={width:canvas.width,height:canvas.height,alphaCount:count,opaqueCount:opaque,interiorAlphaCount:interior,
         extent:{left:r.left+x0*r.width/canvas.width,right:r.left+x1*r.width/canvas.width,top:r.top+y0*r.height/canvas.height,bottom:r.top+y1*r.height/canvas.height,width:(x1-x0)*r.width/canvas.width,height:(y1-y0)*r.height/canvas.height},
         png:canvas.toDataURL('image/png')};
     }
     }
   }
 }
 const nodes=panel?[...panel.querySelectorAll('h2,p,button')]:[];
 const labels=nodes.map(n=>{
   const rect=box(n),ranges=[],walk=document.createTreeWalker(n,NodeFilter.SHOW_TEXT);
   while(walk.nextNode()){
     const text=walk.currentNode;if(!text.textContent.trim()||!visible(text.parentElement))continue;
     const range=document.createRange();range.selectNodeContents(text);
     for(const r of range.getClientRects())if(r.width>0&&r.height>0)ranges.push({left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height});
   }
   const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
   return {tag:n.tagName,text:n.textContent.trim(),ariaLabel:n.getAttribute('aria-label'),rect,paint:paintBox(n),visible:visible(n),ranges,disabled:n.matches(':disabled,[aria-disabled=true]'),
     centerHit:!!hit&&(n===hit||n.contains(hit)),scrollWidth:n.scrollWidth,clientWidth:n.clientWidth,style:style(n)};
 });
 const list=panel?.querySelector('[data-glass-list]');
 const root=document.documentElement,visual=window.visualViewport,active=document.activeElement;
 const activeInPanel=!!panel&&panel.contains(active);
 const referenceShadow=panel?.querySelector(':scope > [data-glass-card-shadow]');
 return {scene:box(scene),trigger:box(trigger),triggerPaint:paintBox(trigger),panel:panel?box(panel):null,panelPaint:panel?paintBox(panel):null,
   referenceShadowPaint:referenceShadow&&Number(getComputedStyle(referenceShadow).opacity)>0?paintBox(referenceShadow):null,
   ...(arg.probe?{probeShadow:referenceShadow?{rect:box(referenceShadow),inset:getComputedStyle(referenceShadow).inset,radius:getComputedStyle(referenceShadow).borderRadius,opacity:getComputedStyle(referenceShadow).opacity}:null}:{}),
   labels,layerStyle,panelStyle,targetStyle,ownership,focusVisible:trigger.matches(':focus-visible'),
   triggerVisible:visible(trigger),panelVisible:panel?visible(panel):null,
   active:active===trigger?'trigger':activeInPanel?'panel':active===document.body||active===root?'document':'outside',
   expanded:trigger.getAttribute('aria-expanded'),canvas:painted,
   officialFallback:layer.hasAttribute('data-glass-off'),officialReady:trigger.hasAttribute('data-glass-ready'),
   officialListOpacity:list?getComputedStyle(list).opacity:null,officialArriving:panel?.hasAttribute('data-glass-arriving')??false,
   kinoraMaterial:panel?.getAttribute('data-material-surface')??null,kinoraPositioned:panel?.getAttribute('data-positioned')??null,kinoraState:panel?.getAttribute('data-state')??null,
   document:{clientWidth:root.clientWidth,scrollWidth:root.scrollWidth,bodyScrollWidth:document.body.scrollWidth,visualWidth:visual?.width??innerWidth,visualHeight:visual?.height??innerHeight,
   forced:matchMedia('(forced-colors: active)').matches,schemeDark:matchMedia('(prefers-color-scheme: dark)').matches,colorScheme:getComputedStyle(root).colorScheme,theme:root.getAttribute('data-theme'),material:root.dataset.materialStyle??null,scrollX,scrollY}};
}"""
def snapshot(scene,trigger,panel,official):
    value=scene.evaluate(SNAPSHOT,{'trigger':trigger,'panel':panel,'official':official})
    if value['canvas']:
        encoded=value['canvas'].pop('png')
        assert encoded.startswith('data:image/png;base64,'),'actual presentation PNG unavailable'
        value['canvas']['sha256']=hashlib.sha256(base64.b64decode(encoded.split(',',1)[1],validate=True)).hexdigest()
    return value

def readiness(value,opened,official,forced):
    if value['expanded']!=('true' if opened else 'false'):return False
    if official:
        if forced:
            # Real forced-colour environment can retain its actual upstream
            # optics; report it separately, never classify as a normal win.
            css_fallback=(value['officialFallback'] if opened else not value['officialReady']) and value['layerStyle']['visibility']=='visible' and value['layerStyle']['opacity']=='1' and value['layerStyle']['borderStyle']!='none'
            return value['document']['forced'] and (css_fallback or value['canvas'] and value['canvas']['interiorAlphaCount']>0) and (not opened or value['officialListOpacity'] in (None,'1') or value['officialFallback'])
        return bool(value['canvas'] and value['canvas']['alphaCount']>0 and value['canvas']['interiorAlphaCount']>0 and not value['officialFallback'] and
                    (value['officialListOpacity']=='1' and not value['officialArriving'] if opened else value['officialReady']))
    if opened:
        return value['kinoraMaterial']=='popover' and value['kinoraPositioned']=='true' and value['kinoraState']=='open' and value['layerStyle']['opacity']=='1' and value['layerStyle']['visibility']=='visible' and (forced or value['layerStyle']['backdrop'] not in ('none',''))
    return value['targetStyle']['visibility']=='visible' and value['targetStyle']['opacity']=='1'

# Observe only real in-page rAFs. A lightweight stable DOM/shape witness
# prevents expensive GPU readback from competing with the reference morph.
# It has NO authority to admit a capture: the full raster gate below is unchanged.
PROBE = r"""async (el,arg)=>{
 const sample=(SNAPSHOT_SOURCE);
 const started=performance.now(),deadline=started+arg.budgetMs;
 let previous=null,priorFields=null,stable=0,frames=0,readyFrames=0,longestStable=0;
 const retained=[],changedCounts={};
 const receipt=(settled,reason)=>({kind:'reference-shape-probe-only',settled,reason,frames,readyFrames,longestStable,elapsedMs:Math.round(performance.now()-started),changedCounts,samples:retained});
 while(performance.now()<deadline){
   let value;
   try{value=sample(el,{...arg,probe:true})}catch{return receipt(false,'owner-or-probe-error')}
   const ready=!!(value.expanded==='true'&&value.panelVisible&&value.canvas&&!value.officialFallback&&value.officialListOpacity==='1'&&!value.officialArriving);
   const key=JSON.stringify(value);
   stable=ready&&key===previous?stable+1:0;
   // Diagnostic detail only. Compare every original field exactly and keep
   // the existing admission predicate; no rounding or ignored keys.
   const fields=Object.fromEntries(Object.entries(value).map(([k,v])=>[k,JSON.stringify(v)]));
   const changed=Object.keys(fields).filter(k=>!priorFields||fields[k]!==priorFields[k]);
   for(const k of changed)changedCounts[k]=Math.min(1000000,(changedCounts[k]??0)+1);
   priorFields=fields;
   frames++;if(ready)readyFrames++;
   longestStable=Math.max(longestStable,stable);
   retained.push({frame:frames,elapsedMs:Math.round(performance.now()-started),ready,stable,changed,
     expanded:value.expanded,panelVisible:value.panelVisible,panel:value.panel,trigger:value.trigger,canvas:value.canvas,
     shadow:value.probeShadow,layer:value.layerStyle,fallback:value.officialFallback,arriving:value.officialArriving,listOpacity:value.officialListOpacity});
   if(retained.length>7)retained.splice(1,1);
   previous=ready?key:null;
   if(stable>=2)return receipt(true,'settled');
   const remaining=deadline-performance.now();
   if(remaining<=0)return receipt(false,'deadline');
   const frame=await new Promise(resolve=>{
     let timer;
     const raf=requestAnimationFrame(()=>{clearTimeout(timer);resolve(true)});
     timer=setTimeout(()=>{cancelAnimationFrame(raf);resolve(false)},remaining);
   });
   if(!frame)return receipt(false,'frame-deadline');
 }
 return receipt(false,'deadline');
}""".replace('SNAPSHOT_SOURCE',SNAPSHOT)

def wait_reference_shape(scene,trigger,panel,deadline,material_trace=None):
    remaining=deadline-time.monotonic()
    if remaining<=0:return False
    result=scene.evaluate(PROBE,{'trigger':trigger,'panel':panel,'official':True,'budgetMs':remaining*1000})
    assert isinstance(result,dict) and result.get('kind')=='reference-shape-probe-only' and type(result.get('settled')) is bool,'invalid reference shape diagnostic'
    if material_trace is not None:
        # Retain a bounded first/latest diagnostic even when NO full raster
        # observation was possible. Explicitly distinct from full samples.
        material_trace.append(result)
        if len(material_trace)>12:del material_trace[1]
    return result['settled']

def settle_capture(page,scene,trigger,panel,official,forced,state,case,material_trace=None):
    opened=panel is not None
    # The only authoritative samples remain the three original full,
    # byte-exact actual snapshots, within the same eight-second deadline.
    deadline=time.monotonic()+8
    previous=None;stable=0
    use_probe=official and opened and not forced
    needs_probe=use_probe
    while stable<2:
        assert time.monotonic()<deadline,f'{case} {state}: actual material/geometry did not settle'
        if needs_probe:
            assert wait_reference_shape(scene,trigger,panel,deadline,material_trace),f'{case} {state}: actual reference shape did not settle'
            assert time.monotonic()<deadline,'shape witness arrived after deadline'
            previous=None;stable=0;needs_probe=False
        value=snapshot(scene,trigger,panel,official)
        assert time.monotonic()<deadline,'material receipt arrived after deadline'
        ready=readiness(value,opened,official,forced)
        changed=previous is not None and value!=previous
        if ready:
            stable=stable+1 if value==previous else 0
        else:stable=0
        if material_trace is not None:
            # Bounded diagnostic samples, never admitted frames.
            row={'ready':bool(ready),'stable':stable,'changed':[key for key in value if previous is None or value[key]!=previous[key]],
                 'expanded':value['expanded'],'panel':value['panel'],'trigger':value['trigger'],'layer':value['layerStyle'],'canvas':value['canvas'],
                 'fallback':value['officialFallback'],'arriving':value['officialArriving'],'listOpacity':value['officialListOpacity'],'document':value['document']}
            material_trace.append(row)
            if len(material_trace)>12:del material_trace[1]
        previous=value
        if use_probe and (not ready or changed):
            # A changed full sample retires the cheap witness immediately.
            # Do not replace any full sample with a geometry-only probe.
            needs_probe=True
        if stable<2 and not needs_probe:page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(resolve))')
    return value

def capture(page,scene,trigger,panel,official,forced,width,height,scheme,out,state,case,typography=None,material_trace=None):
    opened=panel is not None
    value=settle_capture(page,scene,trigger,panel,official,forced,state,case,material_trace)
    assert value['document']['forced']==forced
    assert value['document']['schemeDark']==(scheme=='dark'),'actual browser color scheme differs'
    assert scheme in value['document']['colorScheme'].split(),'actual computed root color scheme differs'
    if official:assert value['document']['theme']==scheme,'actual reference theme differs'
    assert abs(value['document']['visualWidth']-width)<1 and abs(value['document']['visualHeight']-height)<1,'wrong effective mobile/desktop viewport'
    assert max(value['document']['scrollWidth'],value['document']['bodyScrollWidth'])<=value['document']['clientWidth']+1,'horizontal document overflow'
    # Only the optional surrounding context may be clipped. Every actual
    # control, label, visible outline, declared shadow envelope and painted
    # canvas extent remains wholly inside this original viewport.
    required=[value['trigger'],value['triggerPaint']]
    if opened:required.extend([value['panel'],value['panelPaint']])
    if value['canvas']:required.append(value['canvas']['extent'])
    if value['referenceShadowPaint']:required.append(value['referenceShadowPaint'])
    assert all(inside(r,width,height,0) for r in required),'required control or paint extent clipped by original viewport'
    # During the genuine reference morph the trigger is still its owner,
    # though its label is hidden by the open glass. Closed trigger must be visible.
    if not opened:assert value['triggerVisible'],'actual closed trigger hidden'
    if opened:
        owner=value['ownership'];expected_title='Playback options' if case=='kinora-original' else 'Remind me'
        expected_description='Choose a local sample action.' if case=='kinora-original' else 'We will send one notification, then leave you alone.'
        assert value['panelVisible'] and owner and owner['panelId'] and owner['controlId']==owner['panelId'] and owner['controlOwns'],'exact trigger-to-current-panel ARIA ownership missing'
        assert owner['titleId'] and owner['descriptionId'] and owner['titleInside'] and owner['descriptionInside'] and owner['title']==expected_title and owner['description']==expected_description,'actual current title/description ARIA ownership missing'
        for node in value['labels']:
            assert node['visible'] and inside(node['rect'],width,height,0) and inside(node['paint'],width,height,0),'actual panel item hidden or its paint clipped by viewport'
            required.extend([node['rect'],node['paint']])
            assert node['rect']['left']>=value['panel']['left']-.75 and node['rect']['right']<=value['panel']['right']+.75 and node['rect']['top']>=value['panel']['top']-.75 and node['rect']['bottom']<=value['panel']['bottom']+.75,'actual item escaped panel'
            assert node['scrollWidth']<=node['clientWidth']+1,'actual item text overflow'
            for text in node['ranges']:
                assert inside(text,width,height,0),'actual text range clipped by viewport'
                required.append(text)
                assert text['left']>=node['rect']['left']-.75 and text['right']<=node['rect']['right']+.75 and text['top']>=node['rect']['top']-.75 and text['bottom']<=node['rect']['bottom']+.75,'actual text run escaped its item'
            if node['tag']=='BUTTON' and not node['disabled']:
                assert node['centerHit'],'actual item covered by another element'
                if not official:assert node['rect']['width']>=44 and node['rect']['height']>=44,'first-party action target below 44 CSS px'
        for i,node in enumerate(value['labels']):
            assert all(not overlaps(node['rect'],peer['rect']) for peer in value['labels'][i+1:]),'actual sibling semantic items overlap'
        expected_actions=('Remember','Apply','Unavailable') if case=='kinora-original' else ('In an hour','Tonight at 8','Tomorrow morning')
        actions={label:[n for n in value['labels'] if n['tag']=='BUTTON' and (n['ariaLabel'] or n['text'])==label] for label in expected_actions}
        assert all(len(nodes)==1 and nodes[0]['ranges'] for nodes in actions.values()),'actual expected action or text geometry absent'
        for label,nodes in actions.items():assert nodes[0]['disabled']==(label=='Unavailable'),'actual disabled action semantics changed'
        expected_description='Choose a local sample action.' if case=='kinora-original' else 'We will send one notification, then leave you alone.'
        assert any(n['tag']=='P' and n['text']==expected_description and n['ranges'] for n in value['labels']),'actual description missing'
        assert any(n['tag']=='H2' and n['text']==('Playback options' if case=='kinora-original' else 'Remind me') and n['ranges'] for n in value['labels']),'actual title missing'
        if official:assert value['active'] in ('panel','trigger'),'reference focus not owned by its popup/trigger'
        else:assert value['active']=='panel','first-party focus not owned by open panel'
    if not official and not opened:assert value['trigger']['height']>=44 and value['trigger']['width']>=44,'first-party trigger target below 44 CSS px'
    file=out/f'{case}-{state}-viewport.png'
    diagnostics=out/'diagnostics';diagnostics.mkdir(exist_ok=True)
    pending=diagnostics/f'{case}-{state}-unadmitted-viewport.png'
    pending_scene=diagnostics/f'{case}-{state}-unadmitted-scene.png'
    pin=typography.pin(trigger,panel) if typography else None
    try:
        font_before=typography.labels(trigger,panel) if typography else None
        page.screenshot(path=str(pending),animations='allow')
        current=snapshot(scene,trigger,panel,official)
        assert current==value,f'{case} {state}: current painted frame/DOM/geometry changed across screenshot'
        if typography:
            assert typography.labels(trigger,panel)==font_before,'actual glyph font/DOM owner changed across raster'
            assert pin.evaluate('p=>p.finish()'),'actual text owner changed during raster attribution'
            value['typography']=font_before
    finally:
        if pin:
            pin.evaluate('p=>p.cancel()')
            pin.dispose()
    # The contextual crop retains the actual visible scene, anchor, panel and
    # painted extent. The underlying viewport remains the primary evidence.
    parts=[value['scene'],*required]
    value['optionalContextClipped']=not inside(value['scene'],width,height,0)
    crop=(max(0,math.floor(min(r['left'] for r in parts))),max(0,math.floor(min(r['top'] for r in parts))),
          min(width,math.ceil(max(r['right'] for r in parts))),min(height,math.ceil(max(r['bottom'] for r in parts))))
    assert crop[2]>crop[0] and crop[3]>crop[1]
    with Image.open(pending) as image:
        assert image.size==(width,height),'screenshot dimensions changed'
        image.load();image.crop(crop).save(pending_scene)
    os.replace(pending,file)
    os.replace(pending_scene,out/f'{case}-{state}-scene.png')
    value['requiredPaintBounds']=required
    value['contextualCrop']=crop
    value['viewportSha256']=digest(file)
    value['sceneSha256']=digest(out/f'{case}-{state}-scene.png')
    if typography:value['typographyRaster']={'viewportSha256':value['viewportSha256'],'sceneSha256':value['sceneSha256']}
    value['paintedExtentClipped']=False
    value['materialClassification']='forced-color actual accessibility state' if forced else 'official painted canvas' if official else 'first-party CSS material; not WebGL equivalence'
    return value

def shadow_parts(value):
    """Split browser-resolved CSS shadow list only at top-level commas."""
    values=[];start=0;depth=0
    for i,char in enumerate(value):
        if char=='(':depth+=1
        elif char==')':depth-=1
        elif char==',' and depth==0:values.append(value[start:i].strip());start=i+1
    values.append(value[start:].strip())
    return values

def parse_focus_color(value):
    """Bounded actual computed sRGB/rgba marker, not a chosen colour."""
    value=value.strip()
    if value.startswith('color(srgb ') and value.endswith(')'):
        tokens=value[len('color(srgb '):-1].replace('/',' ').split()
        assert len(tokens) in (3,4),'invalid computed sRGB focus ink'
        rgb=[float(v[:-1])/100 if v.endswith('%') else float(v) for v in tokens[:3]]
        alpha=float(tokens[3][:-1])/100 if len(tokens)==4 and tokens[3].endswith('%') else float(tokens[3]) if len(tokens)==4 else 1
        rgb=[round(x*255) for x in rgb]
    else:
        match=re.fullmatch(r'rgba?\((.*)\)',value)
        assert match,'unsupported resolved focus indicator colour: '+value
        tokens=match.group(1).replace(',',' ').replace('/',' ').split()
        assert len(tokens) in (3,4)
        rgb=[round(float(v[:-1])*2.55) if v.endswith('%') else round(float(v)) for v in tokens[:3]]
        alpha=float(tokens[3][:-1])/100 if len(tokens)==4 and tokens[3].endswith('%') else float(tokens[3]) if len(tokens)==4 else 1
    assert all(0<=v<=255 for v in rgb) and 0<alpha<=1,'invisible or out-of-range focus ink'
    return [*rgb,alpha]

def focus_markers(before,after):
    original=before['targetStyle'];style=after['targetStyle']
    markers=[]
    if style['outline'] not in ('none','hidden') and float(style['outlineWidth'].removesuffix('px'))>=1 and any(style[key]!=original[key] for key in ('outline','outlineWidth','outlineColor','outlineOffset')):
        width=float(style['outlineWidth'].removesuffix('px'));offset=float(style['outlineOffset'].removesuffix('px'))
        markers.append({'type':'outline','color':style['outlineColor'],'rgba':parse_focus_color(style['outlineColor']),'lo':offset-1,'hi':offset+width+1})
    # Only an added near-zero-blur concentric ring can count here, never
    # a disappearing old shadow or a diffuse glow somewhere on the page.
    old=shadow_parts(original['shadow'])
    for part in shadow_parts(style['shadow']):
        if part in old or part=='none' or re.search(r'\binset\b',part):continue
        lengths=[float(v) for v in re.findall(r'(-?[\d.]+)px',part)]
        if len(lengths)<3 or len(lengths)>4:continue
        x,y,blur=lengths[:3];spread=lengths[3] if len(lengths)==4 else 0
        if x!=0 or y!=0 or blur>1 or spread<1:continue
        marker=re.search(r'(?:rgba?\([^)]*\)|color\(srgb [^)]*\))',part)
        if marker:markers.append({'type':'shadow-ring','color':marker.group(0),'rgba':parse_focus_color(marker.group(0)),'lo':0,'hi':spread+1})
    return markers

def contrast(a,b):
    def lum(rgb):
        channels=[v/255 for v in rgb]
        return sum(w*(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for w,v in zip((.2126,.7152,.0722),channels))
    low,high=sorted((lum(a),lum(b)))
    return (high+.05)/(low+.05)

def focus_raster(root,case,before,after):
    assert not before['focusVisible'] and after['focusVisible'] and after['active']=='trigger','actual keyboard focus precedent missing'
    assert before['trigger']==after['trigger'] and before['document']['scrollX']==after['document']['scrollX'] and before['document']['scrollY']==after['document']['scrollY'],'focus comparison moved the actual trigger or viewport'
    r=after['trigger'];markers=focus_markers(before,after)
    assert markers,'actual visible focus outline/ring style missing'
    files=[root/f'{case}-{state}-viewport.png' for state in ('keyboard-baseline','keyboard-focus')]
    assert all(digest(file)==cap['viewportSha256'] for file,cap in zip(files,(before,after))),'focus witness viewport digest mismatch'
    witness=[]
    with Image.open(files[0]) as old,Image.open(files[1]) as new:
        a,b=old.convert('RGB'),new.convert('RGB')
        assert a.size==b.size
        for side in ('left','right','top','bottom'):
            hits=[]
            for marker in markers:
                for shift in (-3,-2,-1,0,1,2,3):
                    for d in range(max(-8,math.ceil(marker['lo'])),min(14,math.floor(marker['hi']))+1):
                        if side in ('left','right'):
                            x=round(r[side]+d*(-1 if side=='left' else 1));y=round((r['top']+r['bottom'])/2)+shift
                        else:
                            x=round((r['left']+r['right'])/2)+shift;y=round(r[side]+d*(-1 if side=='top' else 1))
                        if not (0<=x<a.width and 0<=y<a.height):continue
                        prior=a.getpixel((x,y));current=b.getpixel((x,y));rgb=marker['rgba'][:3];alpha=marker['rgba'][3]
                        expected=[round(src*alpha+base*(1-alpha)) for src,base in zip(rgb,prior)]
                        # Positive, newly painted focus ink near its resolved
                        # colour and at least 3:1 against the same real pixel
                        # before focus. Removing a dark edge cannot qualify by
                        # raw difference alone or by using the old colour.
                        if max(abs(v-t) for v,t in zip(current,expected))<=30 and max(abs(v-t) for v,t in zip(prior,expected))>=40 and contrast(current,prior)>=3:
                            hits.append({'xy':[x,y],'before':list(prior),'after':list(current),'marker':marker,'contrast':contrast(current,prior)})
            unique={tuple(hit['xy']):hit for hit in hits}
            assert len(unique)>=2,f'actual newly painted keyboard focus indicator missing on {side}'
            witness.append({'side':side,'actualPositiveSamples':list(unique.values())})
    return witness

def exact_handle(locator,label):
    locator.wait_for(state='visible',timeout=15000)
    assert locator.count()==1,f'{label}: expected exactly one mounted target'
    handle=locator.element_handle();assert handle is not None
    return handle

def hit_action(page,handle,mobile):
    hit=handle.evaluate("""e=>{const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,n=document.elementFromPoint(x,y);return {x,y,ok:!!n&&(n===e||e.contains(n))&&!e.matches(':disabled,[aria-disabled=true]')}}""")
    assert hit['ok'],'real action is covered, disabled or clipped'
    if mobile:page.touchscreen.tap(hit['x'],hit['y'])
    else:page.mouse.click(hit['x'],hit['y'])

def outside_action(page,scene,trigger,panel,mobile,original):
    point=scene.evaluate("""(e,arg)=>{const area=arg.original?e.closest('main.kp-lab'):e;if(!area)throw Error('actual outside region missing');const r=area.getBoundingClientRect(),p=arg.panel?.getBoundingClientRect(),t=arg.trigger.getBoundingClientRect();const inside=(b,x,y)=>b&&x>=b.left-2&&x<=b.right+2&&y>=b.top-2&&y<=b.bottom+2;
      for(let y=Math.max(8,r.top+8);y<Math.min(innerHeight-8,r.bottom-8);y+=12)for(let x=Math.max(8,r.left+8);x<Math.min(innerWidth-8,r.right-8);x+=12){const hit=document.elementFromPoint(x,y);if(hit&&area.contains(hit)&&!inside(p,x,y)&&!inside(t,x,y)&&!hit.closest('button,input,a,select,textarea,[role=button],[tabindex]'))return {x,y}}
      return null}""",{'panel':panel,'trigger':trigger,'original':original})
    assert point,'no genuine visible noninteractive outside point in actual stage'
    if mobile:page.touchscreen.tap(point['x'],point['y'])
    else:page.mouse.click(point['x'],point['y'])
    return point

def case(browser,case_name,group,out,report,font_fixture=None):
    width,height,scheme,forced,mobile=GROUPS[group];official=case_name=='official';matched=case_name=='kinora-matched';original=case_name=='kinora-original'
    origin=ORIGINS['official' if official else 'kinora']
    title='Playback options' if original else 'Remind me'
    initial='Show sample options' if original else 'Remind me'
    chosen='Remember' if original else 'In an hour'
    receipt={'captures':{},'blockedExternal':[],'expectedBlockedExternal':[],'pageErrors':[],'consoleErrors':[],'functional':False}
    if font_fixture:receipt['fontResponses']=[]
    report['cases'][case_name]=receipt
    persist_report(out,report)
    ctx=browser.new_context(viewport={'width':width,'height':height},device_scale_factor=1,color_scheme=scheme,forced_colors='active' if forced else 'none',reduced_motion='no-preference',is_mobile=mobile,has_touch=mobile,service_workers='block')
    def route(rt):
        if font_fixture and official and font_fixture.fulfill(rt,receipt['fontResponses']):return
        u=urlparse(rt.request.url)
        if f'{u.scheme}://{u.netloc}'==origin or u.scheme in ('data','blob','about'):rt.continue_()
        else:
            if official and rt.request.url in KNOWN_EXTERNAL:receipt['expectedBlockedExternal'].append({'url':rt.request.url,'reason':KNOWN_EXTERNAL[rt.request.url]})
            else:receipt['blockedExternal'].append(rt.request.url)
            rt.abort('blockedbyclient')
    ctx.route('**/*',route)
    def websocket(ws):
        u=urlparse(ws.url)
        if u.scheme=='ws' and u.netloc==urlparse(origin).netloc:ws.connect_to_server()
        else:receipt['blockedExternal'].append(ws.url);ws.close(code=1008,reason='external forbidden')
    ctx.route_web_socket('**/*',websocket)
    if official:ctx.add_init_script(f"try{{localStorage.setItem('liquid-glass-theme','{scheme}')}}catch{{}}")
    page=ctx.new_page();page.on('pageerror',lambda e:receipt['pageErrors'].append(str(e)));page.on('console',lambda m:receipt['consoleErrors'].append(m.text) if m.type=='error' else None)
    try:
        typography=None
        if font_fixture:
            from popover_typography import TypographySession
            typography=TypographySession(ctx,page,official)
        page.goto(origin+('/docs/popover' if official else '/prism-controls-lab.html'),wait_until='domcontentloaded',timeout=60000)
        if official:
            # Wait for the real renderer before the initial native scroll.
            # Forced colours can legitimately present the CSS fallback.
            if not forced:
                page.wait_for_selector('[data-glass-host][data-glass-ready]',state='attached',timeout=45000)
            first=page.get_by_role('button',name=initial,exact=True).and_(page.locator('[data-glass-host]'))
            trigger=exact_handle(first,'official basic reminder trigger')
            scene_locator=first.locator("xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' h-[30rem] ')][1]")
            scene=exact_handle(scene_locator,'official authored grid scene')
            panel_locator=page.locator('[data-glass-popup]').filter(has=page.get_by_role('heading',name=title,exact=True))
        else:
            page.get_by_label('Lab theme').select_option('light' if scheme=='light' else 'spatial-glass')
            page.get_by_label('Material tier').select_option('full')
            card=page.locator('[data-sample="popover-reminder-comparison"]' if matched else '[data-sample="popover"]')
            assert card.count()==1,'exact Lab sample missing'
            scene_locator=card.locator('.kp-popover-comparison-scene') if matched else card
            scene=exact_handle(scene_locator,'actual first-party scene')
            trigger=exact_handle(card.get_by_role('button',name=initial,exact=True).and_(card.locator('.kp-popover-trigger')),'actual native trigger')
            panel_locator=card.locator('.kp-popover-panel')
        trigger.scroll_into_view_if_needed(timeout=10000)
        # A centre-open panel needs real viewport room; native scroll only.
        trigger.evaluate("e=>e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})")
        def closed(expect_focus=False):
            page.wait_for_function("e=>e.isConnected&&e.getAttribute('aria-expanded')==='false'",arg=trigger,timeout=10000)
            panel_locator.wait_for(state='hidden',timeout=12000)
            if expect_focus:page.wait_for_function('e=>e===document.activeElement',arg=trigger,timeout=5000)
        def opened():
            page.wait_for_function("e=>e.isConnected&&e.getAttribute('aria-expanded')==='true'",arg=trigger,timeout=10000)
            panel=exact_handle(panel_locator,'actual open popover panel')
            assert panel.evaluate("e=>e.getAttribute('role')==='dialog'"),'actual dialog role missing'
            assert page.get_by_role('dialog',name=title,exact=True).count()==1,'actual unique accessible dialog missing'
            return panel
        def cap(state,panel=None):
            trace=[]
            try:
                actual=capture(page,scene,trigger,panel,official,forced,width,height,scheme,out,state,case_name,typography,trace)
            except Exception:
                receipt['failedMaterialObservation']={'state':state,'samples':trace}
                raise
            receipt['captures'][state]=actual
            persist_report(out,report)
        closed();cap('closed')
        # Passive native initial-action diagnostic: no injected click,
        # focus, scroll or repeat may repair a failed first action.
        pointer_trace=trigger.evaluate_handle("""e=>{
          const rows=[],rect=n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};
          const label=n=>n instanceof Element?{tag:n.tagName,role:n.getAttribute('role'),popup:n.getAttribute('aria-haspopup'),text:(n.textContent||'').trim().slice(0,80)}:null;
          const sample=(phase,event)=>{if(rows.length>=96)return;const r=e.getBoundingClientRect(),x=event&&'clientX' in event?event.clientX:r.x+r.width/2,y=event&&'clientY' in event?event.clientY:r.y+r.height/2;
           const hit=document.elementFromPoint(x,y),target=event&&event.target;
           rows.push({phase,type:event?.type||null,trusted:event?.isTrusted??null,pointerType:event?.pointerType??null,pointerId:event?.pointerId??null,button:event?.button??null,
            x,y,scrollX,scrollY,rect:rect(e),connected:e.isConnected,expanded:e.getAttribute('aria-expanded'),target:label(target),targetOwns:target instanceof Node&&(target===e||e.contains(target)),
            hit:label(hit),hitOwns:!!hit&&(hit===e||e.contains(hit)),focus:label(document.activeElement)})};
          const types=['pointerdown','pointerup','pointercancel','touchstart','touchend','touchcancel','mousedown','mouseup','click','focusin','focusout','scroll'];
          const listener=event=>{sample('capture',event);queueMicrotask(()=>sample('after-dispatch',event))};
          for(const type of types)window.addEventListener(type,listener,{capture:true,passive:true});
          return {rows,sample,stop:()=>{for(const type of types)window.removeEventListener(type,listener,true)}};
        }""")
        initial_action_finished=False
        try:
            pointer_trace.evaluate("t=>t.sample('before-action',null)")
            hit_action(page,trigger,mobile)
            pointer_trace.evaluate("t=>t.sample('after-action',null)")
            panel=opened();cap('open',panel)
            initial_action_finished=True
        finally:
            try:
                receipt['initialPointerTrace']=pointer_trace.evaluate("t=>{t.sample('terminal',null);t.stop();return t.rows}")
                pointer_trace.dispose()
            except Exception as trace_error:
                receipt['initialPointerTraceFailure']=repr(trace_error)
                # Do not replace the original action/material failure with a
                # secondary diagnostic error. A positive action still needs
                # a successful diagnostic read; never silently pass.
                if initial_action_finished:raise
            persist_report(out,report)
        action=exact_handle(page.get_by_role('dialog',name=title,exact=True).get_by_role('button',name=chosen,exact=True),'actual selection')
        hit_action(page,action,mobile);closed(expect_focus=not mobile)
        if original:assert card.get_by_role('status').inner_text()=='Remembered','first-party callback missing'
        else:
            assert page.get_by_role('button',name=chosen,exact=True).and_(page.locator('[data-glass-host]' if official else '.kp-popover-trigger')).count()==1,'selected trigger label did not update'
            if matched:assert card.get_by_label('Local reminder selection').inner_text()==chosen,'first-party actual reminder selection missing'
        cap('selected')
        # Real pointer/touch on a noninteractive scene pixel establishes a
        # non-keyboard-focus baseline, not an injected class or blurred fake.
        outside_action(page,scene,trigger,None,mobile,original)
        trigger.evaluate("e=>e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})")
        cap('keyboard-baseline')
        assert not receipt['captures']['keyboard-baseline']['focusVisible'],'pointer baseline still keyboard-focused'
        # Test genuine Tab focus, actual positive focus-ring pixels, keyboard
        # open and Escape; never substitute HTMLElement.focus().
        if trigger.evaluate('e=>e===document.activeElement'):
            page.keyboard.press('Tab')
            assert not trigger.evaluate('e=>e===document.activeElement'),'actual Tab could not leave trigger'
            page.keyboard.press('Shift+Tab')
        for _ in range(320):
            if trigger.evaluate('e=>e===document.activeElement'):break
            page.keyboard.press('Tab')
        assert trigger.evaluate('e=>e===document.activeElement'),'actual Tab navigation did not reach trigger'
        trigger.evaluate("e=>e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})")
        cap('keyboard-focus')
        receipt['focusRasterWitness']=focus_raster(out,case_name,receipt['captures']['keyboard-baseline'],receipt['captures']['keyboard-focus'])
        persist_report(out,report)
        page.keyboard.press('Enter');panel=opened();cap('reopen',panel)
        page.keyboard.press('Escape');closed(expect_focus=True);cap('escape-closed')
        hit_action(page,trigger,mobile);panel=opened();cap('outside-open',panel)
        receipt['outsidePoint']=outside_action(page,scene,trigger,panel,mobile,original)
        closed(expect_focus=not official);cap('outside-closed')
        if original:
            assert card.get_by_role('status').inner_text()=='Remembered','dismissal changed actual selection'
        receipt['functional']=True
    except Exception as exc:
        receipt['failure']=repr(exc);receipt['traceback']=traceback.format_exc(limit=5);report['failures'].append(case_name)
    finally:
        if receipt['blockedExternal'] or receipt['pageErrors']:report['failures'].append(case_name+' external or page failure')
        ctx.close()
        persist_report(out,report)

def compose(out,admitted):
    dest=out if admitted else out/'diagnostics'
    dest.mkdir(exist_ok=True)
    for state in STATES:
        for kind in ('viewport','scene'):
            paths=[out/f'{name}-{state}-{kind}.png' for name in ('official','kinora-matched')]
            if not all(p.is_file() for p in paths):continue
            with Image.open(paths[0]) as a,Image.open(paths[1]) as b:
                left,right=a.convert('RGB'),b.convert('RGB')
                width=max(left.width,right.width);height=max(left.height,right.height)
                canvas=Image.new('RGB',(width*2+32,height+48),'#20242a')
                draw=ImageDraw.Draw(canvas);draw.text((8,8),'Liquid Glass - source',fill='white');draw.text((width+24,8),'Kinora - first party',fill='white')
                canvas.paste(left,(8,34));canvas.paste(right,(width+24,34));canvas.save(dest/f'{state}-{kind}-side-by-side.png')

def verify_group(root,sha,run_id,attempt,group,expected_complete=True,typography=False):
    report=json.loads((root/'comparison-report.json').read_text())
    assert ('typographyVariant' in report) is typography,'fallback/typography receipts must not be interchanged'
    if typography:
        from popover_typography import verify_typography
        verify_typography(root,report)
    assert report['officialSha']==OFFICIAL and report['kinoraSha']==sha and report['group']==group
    assert report['runId']==run_id and report['runAttempt']==attempt and report['complete'] is expected_complete and report['trackedCleanBefore'] is True and report['trackedCleanAfter'] is True and not report['failures']
    assert set(report['cases'])==set(CASES)
    width,height,scheme,forced,mobile=GROUPS[group]
    for case,item in report['cases'].items():
        assert item['functional'] and set(item['captures'])==set(STATES) and not item['blockedExternal'] and not item['pageErrors']
        for state,cap in item['captures'].items():
            opened=state in ('open','reopen','outside-open')
            assert cap['document']['forced']==forced and cap['document']['schemeDark']==(scheme=='dark') and cap['expanded']==('true' if opened else 'false')
            assert readiness(cap,opened,case=='official',forced)
            assert cap['viewportSha256']==report['inventory'][f'{case}-{state}-viewport.png']
            assert cap['sceneSha256']==report['inventory'][f'{case}-{state}-scene.png']
            assert cap['paintedExtentClipped'] is False and cap['requiredPaintBounds'] and all(inside(r,width,height,0) for r in cap['requiredPaintBounds'])
            if opened:
                owner=cap['ownership'];assert owner['controlOwns'] and owner['panelId']==owner['controlId'] and owner['titleInside'] and owner['descriptionInside']
        assert focus_raster(root,case,item['captures']['keyboard-baseline'],item['captures']['keyboard-focus'])==item['focusRasterWitness']
    names=expected_pngs()
    assert set(report['inventory'])==names and {p.name for p in root.glob('*.png')}==names
    assert all(digest(root/name)==report['inventory'][name] for name in names)
    # Decode every required image; CRC/header-only checks do not establish
    # actual complete PNG content. Re-derive every contextual crop from its
    # original viewport and compare unscaled left/right pixel areas of each
    # side-by-side artifact, independent of the producer's report.
    def decoded(name):
        file=root/name
        with Image.open(file) as proof:
            assert proof.format=='PNG' and getattr(proof,'n_frames',1)==1
            proof.verify()
        with Image.open(file) as actual:
            actual.load();return actual.convert('RGB')
    for case,item in report['cases'].items():
        for state,cap in item['captures'].items():
            rect=cap['contextualCrop']
            assert len(rect)==4 and all(isinstance(x,int) for x in rect) and 0<=rect[0]<rect[2]<=width and 0<=rect[1]<rect[3]<=height
            assert all(r['left']>=rect[0] and r['top']>=rect[1] and r['right']<=rect[2] and r['bottom']<=rect[3] for r in cap['requiredPaintBounds']),'required painted area omitted from contextual crop'
            with decoded(f'{case}-{state}-viewport.png') as actual,decoded(f'{case}-{state}-scene.png') as scene:
                assert actual.size==(width,height)
                expected=actual.crop(rect)
                assert scene.size==expected.size and scene.tobytes()==expected.tobytes(),'context crop differs from original viewport pixels'
    for state in STATES:
        for kind in ('viewport','scene'):
            with decoded(f'official-{state}-{kind}.png') as left,decoded(f'kinora-matched-{state}-{kind}.png') as right,decoded(f'{state}-{kind}-side-by-side.png') as pair:
                w=max(left.width,right.width);h=max(left.height,right.height)
                assert pair.size==(w*2+32,h+48)
                assert pair.crop((8,34,8+left.width,34+left.height)).tobytes()==left.tobytes(),'left reference pixels changed'
                assert pair.crop((w+24,34,w+24+right.width,34+right.height)).tobytes()==right.tobytes(),'right first-party pixels changed'

def main():
    p=argparse.ArgumentParser();p.add_argument('--output');p.add_argument('--official-sha');p.add_argument('--kinora-sha',required=True);p.add_argument('--group',choices=GROUPS);p.add_argument('--run-id',required=True);p.add_argument('--run-attempt',required=True);p.add_argument('--verify-aggregate');p.add_argument('--repository-fonts');p.add_argument('--verify-typography')
    a=p.parse_args();assert len(a.kinora_sha)==40 and all(c in '0123456789abcdef' for c in a.kinora_sha)
    global Image,ImageDraw
    from PIL import Image,ImageDraw
    if a.verify_typography:
        assert not a.repository_fonts and not a.verify_aggregate
        verify_group(Path(a.verify_typography),a.kinora_sha,a.run_id,a.run_attempt,'desktop-light',typography=True)
        print('Exact current repository-TTF Popover evidence verified; no CDN or superiority claim.');return
    if a.verify_aggregate:
        assert not a.repository_fonts
        dest=Path(a.verify_aggregate)
        expected={f'popover-comparison-{a.kinora_sha}-{g}-attempt-{a.run_attempt}' for g in GROUPS}
        assert {x.name for x in dest.iterdir()}==expected
        for g in GROUPS:
            root=dest/f'popover-comparison-{a.kinora_sha}-{g}-attempt-{a.run_attempt}'
            reports=list(root.rglob('comparison-report.json'));assert len(reports)==1
            verify_group(reports[0].parent,a.kinora_sha,a.run_id,a.run_attempt,g)
        print(json.dumps({'groups':len(GROUPS),'verifiedPngs':len(expected_pngs())*len(GROUPS),'classification':'exact evidence only; human visual superiority remains separate'}));return
    from playwright.sync_api import sync_playwright
    assert a.official_sha==OFFICIAL and a.group and a.output
    out=Path(a.output);out.mkdir(parents=True,exist_ok=False)
    report={'classification':'actual source/material/functional evidence only; no automatic superiority or release acceptance','officialSha':OFFICIAL,'kinoraSha':a.kinora_sha,'group':a.group,'runId':a.run_id,'runAttempt':a.run_attempt,'cases':{},'failures':[],'complete':False,'trackedCleanBefore':False,'trackedCleanAfter':False,
            'referenceDifference':'official reminder icons and morph canvas vs first-party text actions and Appearance CSS. Original first-party playback sample is separate; no normalized stage.'}
    persist_report(out,report)
    fixture=None
    try:
        exact_sources(a.kinora_sha);report['trackedCleanBefore']=True;persist_report(out,report)
        if a.repository_fonts:
            from popover_typography import FontFixture,MANIFEST,CLASSIFICATION
            assert a.group=='desktop-light','supplement is one bounded independent group'
            fixture=FontFixture(a.repository_fonts,out)
            report['typographyVariant']=CLASSIFICATION;report['fontSource']=MANIFEST
            report['classification']='Controlled same-family repository-TTF actual glyph/raster evidence; original fallback comparison unchanged; no CDN equivalence or superiority.'
            persist_report(out,report)
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True,chromium_sandbox=True,timeout=25000)
            report['browserVersion']=browser.version
            for name in CASES:case(browser,name,a.group,out,report,fixture)
            browser.close()
        compose(out,not report['failures'])
    except Exception as exc:report['failures'].append(repr(exc))
    try:
        exact_sources(a.kinora_sha)
        if fixture:fixture.check()
        report['trackedCleanAfter']=True
    except Exception as exc:report['failures'].append('tracked source postcheck failed: '+repr(exc))
    persist_report(out,report)
    if set(report['inventory'])!=expected_pngs():report['failures'].append('incomplete exact PNG inventory')
    if not report['failures']:
        # Validate the complete inventory while the durable report is still
        # incomplete. Only a successful validator can atomically publish GO.
        try:verify_group(out,a.kinora_sha,a.run_id,a.run_attempt,a.group,expected_complete=False,typography=bool(a.repository_fonts));report['complete']=True
        except Exception as exc:report['failures'].append('final evidence verification: '+repr(exc))
    persist_report(out,report)
    print(json.dumps({'group':a.group,'cases':len(report['cases']),'failures':report['failures'],'pngs':len(report['inventory'])}))
    if report['failures']:raise SystemExit(1)
if __name__=='__main__':main()
