#!/usr/bin/env node
// Actual production Setup rendering. The screenshot itself supplies the painted
// backgrounds including alpha-composited Studio checklist fills; no mock DOM.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createRequire,stripTypeScriptTypes} from 'node:module'
import path from 'node:path'
import {pairedInkCrop,sampleInkPair,settleInkFrames} from './setup-ink-differential.mjs'

const root=path.resolve(process.env.REPO||'.'), origin=new URL(process.env.KINORA_ORIGIN), out=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(out&&origin.origin==='http://127.0.0.1:'+origin.port&&origin.pathname==='/'&&!origin.search&&!origin.hash)
const git=(...args)=>execFileSync('git',args,{cwd:root}).toString().trim()
const sha=b=>createHash('sha256').update(b).digest('hex')
const head=git('rev-parse','HEAD')
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
assert.equal(git('status','--porcelain','--untracked-files=no'),'')
const index=await readFile(path.join(root,'dist/index.html'))
assert.equal(sha(Buffer.from(await (await fetch(origin,{redirect:'error'})).arrayBuffer())),sha(index))
const pins={}
for(const name of ['src/screens/Setup.css','src/components/SetupChecklist.css','src/screens/Setup.tsx','src/components/SetupChecklist.tsx','src/components/Sidebar.css']) pins[name]=sha(await readFile(path.join(root,name)))
pins['scripts/e2e/setup-ink-differential.mjs']=sha(await readFile(path.join(root,'scripts/e2e/setup-ink-differential.mjs')))
const report={head,tree:git('rev-parse','HEAD^{tree}'),index:sha(index),pins,observations:[],failures:[]}
const req=createRequire(process.env.PW_REQUIRE),{chromium}=req('playwright-core')
// Theme/material are pure author-owned modules. Derive actual named palette
// inputs from their source, never reimplement the appearance token resolver.
async function pureModule(name){
 const source=await readFile(path.join(root,name),'utf8')
 assert.ok(!/^import\s/m.test(source),name+' no longer pure; update this operator')
 pins[name]=sha(Buffer.from(source))
 const outputText=stripTypeScriptTypes(source,{mode:'transform'})
 return import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'))
}
const {THEME_PRESETS}=await pureModule('src/lib/theme.ts')
const {classicMaterial}=await pureModule('src/lib/material.ts')
assert.ok(THEME_PRESETS.length>0&&new Set(THEME_PRESETS.map(p=>p.id)).size===THEME_PRESETS.length)
const cases=[
 [320,640,'desktop','large',null],[390,844,'desktop','standard',null],[740,390,'desktop','standard',null],
 [768,1024,'desktop','standard',null],[1024,768,'desktop','standard',null],[1440,900,'desktop','standard',null],
 [1440,900,'desktop','large',null],[1920,1080,'desktop','standard',null],
 [1920,1080,'tv','standard',null],[1920,1080,'tv','large',null],[3840,2160,'tv','standard',null],
 ...THEME_PRESETS.flatMap(p=>[[1440,900,'desktop','standard',p],[390,844,'desktop','standard',p]]),
 [1440,900,'desktop','standard',{id:'light-base',theme:'light',accent:'teal',accentHex:'#0b7d74',glowIntensity:.62}],
]
let offlineInterestRows=0
report.cases=cases.map(([width,height,mode,textSize,preset])=>({width,height,mode,textSize,preset:preset?.id??'default'}))
await mkdir(out,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true,chromiumSandbox:true})
try{
 for(const [width,height,mode,textSize,preset] of cases){
  const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,hasTouch:width<=390,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await context.newPage();page.setDefaultTimeout(10000)
  const label=`${width}-${mode}-${textSize}-${preset?.id??'default'}`, errors=[], blocked=[], shots=[]
  page.on('pageerror',e=>errors.push(e.message))
  await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return route.continue();blocked.push(route.request().resourceType());return route.abort()})
  await page.addInitScript(({mode,textSize,preset,classicMaterial})=>{
   const prefs={viewMode:mode,textSize}
   if(preset&&preset.profile!=='spatial')Object.assign(prefs,{
    theme:preset.theme,themeMode:preset.theme,accent:preset.accent,customAccent:preset.accentHex,appearanceVersion:3,
    appearance:{accentDistribution:'balanced',accentIntensity:preset.glowIntensity,secondaryAccentMode:'inherited',secondaryAccent:null,environmentTint:null,roleOverrides:{}},
    ...(preset.profile==='classic'?{material:classicMaterial}:{})
   })
   // Authored isolated profile is needed before seeding its preferences. Existing or corrupt user data is never cleared.
   if(localStorage.length===0){
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Authored visual fixture',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    localStorage.setItem('kinora.prefs.v2',JSON.stringify(prefs))
    // Authored supported input bindings: actual keyboard events enter Kinora’s normal resolver.
    localStorage.setItem('kinora.inputConfig.v1',JSON.stringify({customKeyBindings:{pageUp:'PageUp',pageDown:'PageDown'}}))
   }
  },{mode,textSize,preset,classicMaterial})
  const capture=async(name,locator,circle=false)=>{
   await locator.scrollIntoViewIfNeeded()
   await page.evaluate(()=>document.fonts.ready)
   const geometry=()=>locator.evaluate(node=>{
    const r=node.getBoundingClientRect(),style=getComputedStyle(node),main=document.querySelector('.shell.is-setup > main')
    return {x:r.x,y:r.y,w:r.width,h:r.height,ink:style.color,docWidth:document.documentElement.scrollWidth,text:node.textContent.trim(),scroll:[window.scrollX,window.scrollY,main?.scrollTop??0],viewport:[innerWidth,innerHeight,devicePixelRatio],backing:[style.backgroundColor,style.backgroundImage,style.borderColor,style.borderWidth,style.boxShadow,style.backdropFilter,style.webkitBackdropFilter,style.opacity]}
   })
   const rect=await geometry()
   assert.ok(rect.w>0&&rect.h>0&&rect.x>=-1&&rect.y>=-1&&rect.x+rect.w<=width+1&&rect.y+rect.h<=height+1,JSON.stringify(rect))
   assert.ok(rect.docWidth<=width+1)
   assert.equal(rect.viewport[2],1,'Screenshot crop requires actual DPR 1')
   // Wait for real, consecutive identical painted frames in each of the
   // three states. A transient compositor stripe is not stable evidence.
   // Byte-identical PNGs necessarily have identical pixels; otherwise
   // compare the actual full-view RGBA arrays, without a numeric tolerance.
   const sameFrame=async(a,b)=>{
    if(a.equals(b))return true
    return page.evaluate(async({first,second})=>{
     const images=await Promise.all([first,second].map(async source=>{const i=new Image();i.src=source;await i.decode();return i}))
     if(images.some(i=>i.naturalWidth!==innerWidth||i.naturalHeight!==innerHeight))throw Error('Stability screenshot dimensions differ from viewport')
     const canvas=document.createElement('canvas');canvas.width=innerWidth;canvas.height=innerHeight
     const ctx=canvas.getContext('2d',{willReadFrequently:true})
     const pixels=images.map(i=>{ctx.clearRect(0,0,innerWidth,innerHeight);ctx.drawImage(i,0,0);return ctx.getImageData(0,0,innerWidth,innerHeight).data})
     return pixels[0].every((value,index)=>value===pixels[1][index])
    },{first:'data:image/png;base64,'+a.toString('base64'),second:'data:image/png;base64,'+b.toString('base64')})
   }
   const stableFrame=async(state,finalFile)=>{
    const result=await settleInkFrames(async()=>{
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
     assert.deepEqual(await geometry(),rect,'Ink state changed geometry before '+state+' capture')
     const bytes=await page.screenshot({animations:'disabled'})
     assert.deepEqual(await geometry(),rect,'Ink state changed geometry after '+state+' capture')
     return bytes
    },sameFrame)
    // Preserve every unique screenshot, including discarded unstable paints.
    // Duplicate hashes refer to the same immutable retained PNG bytes.
    const files=new Map(),last=result.frames.at(-1),lastHash=sha(last)
    if(result.stable){await writeFile(path.join(out,finalFile),last);files.set(lastHash,finalFile)}
    const frames=[]
    for(const [index,bytes] of result.frames.entries()){
     const hash=sha(bytes)
     if(!files.has(hash)){
      const file=label+'-'+name+'-'+state+'-frame-'+(index+1)+'.png'
      await writeFile(path.join(out,file),bytes);files.set(hash,file)
     }
     frames.push({sha256:hash,file:files.get(hash)})
    }
    shots.push({name,stability:{state,stable:result.stable,frames}})
    assert.ok(result.stable,'No two consecutive exact full-frame paints for '+name+' '+state)
    return last
   }
   const file=label+'-'+name+'.png',hiddenFile=label+'-'+name+'-ink-hidden.png',restoredFile=label+'-'+name+'-ink-restored.png'
   const bytes=await stableFrame('normal',file)
   // Keep the normal screenshot untouched. Only the specific text fill or
   // the marker's icon is hidden for the paired backing diagnostic.
   const mask=await locator.evaluate(node=>{
    const icons=[...node.querySelectorAll('svg')]
    if(icons.length>1||(!icons.length&&!node.textContent.trim()))throw Error('Measured ink shape not uniquely supported')
    const target=icons[0]??node,old=target.getAttribute('style')
    // Preserve the SVG's paint/layout participation. Toggling visibility
    // changes Chromium's damage/compositing path and has produced a stable
    // one-pixel backing stripe on restoration even with unchanged geometry.
    // The current production check icon is stroke-only, paths inherit its
    // stroke and any fill would be an unsupported diagnostic (fail closed).
    let svgProof=null
    if(icons.length){
     const paths=[...target.querySelectorAll('*')]
     const shape=el=>{const s=getComputedStyle(el),r=el.getBoundingClientRect();return {tag:el.localName,rect:[r.x,r.y,r.width,r.height],visibility:s.visibility,fill:s.fill,stroke:s.stroke}}
     svgProof={root:shape(target),paths:paths.map(shape)}
     if(!paths.length||paths.some(el=>el.localName!=='path')||svgProof.root.visibility!=='visible'||svgProof.root.fill!=='none'||svgProof.paths.some(s=>s.visibility!=='visible'||s.fill!=='none')||!svgProof.paths.some(s=>s.stroke===getComputedStyle(node).color))throw Error('Unsupported SVG ink paint contract')
     target.style.setProperty('stroke','transparent','important')
    }else target.style.setProperty('-webkit-text-fill-color','transparent','important')
    return {kind:icons.length?'svg':'text',old,svgProof}
   })
   let diagnostic,hiddenGeometry
   try {
    hiddenGeometry=await geometry()
    assert.deepEqual(hiddenGeometry,rect,'Hiding only ink changed geometry, backing or scroll')
    const masked=await locator.evaluate((node,{kind,svgProof})=>{
     const target=kind==='svg'?node.querySelector('svg'):node,style=getComputedStyle(target)
     const transparent=value=>value==='rgba(0, 0, 0, 0)'||value==='transparent'
     if(kind!=='svg')return transparent(style.webkitTextFillColor)
     const shape=el=>{const s=getComputedStyle(el),r=el.getBoundingClientRect();return {tag:el.localName,rect:[r.x,r.y,r.width,r.height],visibility:s.visibility,fill:s.fill,stroke:s.stroke}}
     const root=shape(target),paths=[...target.querySelectorAll('*')].map(shape)
     const unchanged=(before,after)=>before.tag===after.tag&&JSON.stringify(before.rect)===JSON.stringify(after.rect)&&before.visibility===after.visibility&&before.fill===after.fill
     return transparent(root.stroke)&&unchanged(svgProof.root,root)&&paths.length===svgProof.paths.length&&paths.every((s,i)=>unchanged(svgProof.paths[i],s)&&(svgProof.paths[i].stroke==='none'?s.stroke==='none':transparent(s.stroke)))
    },mask)
    assert.equal(masked,true,'Diagnostic did not hide exact measured ink')
    diagnostic=await stableFrame('hidden',hiddenFile)
   }finally{
    await locator.evaluate((node,{kind,old})=>{
     const target=kind==='svg'?node.querySelector('svg'):node
     if(old===null)target.removeAttribute('style')
     else target.setAttribute('style',old)
    },mask)
   }
   const restored=await geometry()
   assert.deepEqual(restored,rect,'Restoring ink changed geometry, backing or scroll')
   // Third normal paint proves no inside-ROI transient animation, room
   // background shift or sampling artifact survived hiding/restoring ink.
   const restoredBytes=await stableFrame('restored',restoredFile)
   assert.deepEqual(await geometry(),rect,'Restored normal paint changed geometry, backing or scroll')
   const crop=pairedInkCrop(rect,width,height,mask.kind==='text'&&!circle)
   const pair=await page.evaluate(async({normal,hidden,restored,rect,crop})=>{
    const images=await Promise.all([normal,hidden,restored].map(async source=>{const image=new Image();image.src=source;await image.decode();return image}))
    if(images.some(image=>image.naturalWidth!==innerWidth||image.naturalHeight!==innerHeight))throw Error('Paired screenshot dimensions differ from actual viewport')
    const {x,y,w,h,inner}=crop
    const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h
    const ctx=canvas.getContext('2d',{willReadFrequently:true}),pixels=images.map(image=>{ctx.clearRect(0,0,w,h);ctx.drawImage(image,x,y,w,h,0,0,w,h);return Array.from(ctx.getImageData(0,0,w,h).data)})
    const color=document.createElement('canvas');color.width=color.height=1;const colorCtx=color.getContext('2d')
    colorCtx.fillStyle=rect.ink;colorCtx.fillRect(0,0,1,1)
    const ink=Array.from(colorCtx.getImageData(0,0,1,1).data).slice(0,3)
    return {normal:pixels[0],hidden:pixels[1],restored:pixels[2],width:w,height:h,inner,ink}
   },{normal:'data:image/png;base64,'+bytes.toString('base64'),hidden:'data:image/png;base64,'+diagnostic.toString('base64'),restored:'data:image/png;base64,'+restoredBytes.toString('base64'),rect,crop})
   const pixels=sampleInkPair({...pair,circle,subpixelText:mask.kind==='text'&&!circle})
   const evidence={name,file,sha256:sha(bytes),hiddenFile,hiddenSha256:sha(diagnostic),restoredFile,restoredSha256:sha(restoredBytes),mask:mask.kind,svgProof:mask.svgProof,rect,crop,pixels};shots.push(evidence)
   assert.ok(pixels.valid,JSON.stringify(evidence))
   assert.ok(pixels.contrast>=4.5,JSON.stringify(evidence))
  }
  try{
   await page.goto(new URL('/setup',origin).href)
   const heading=page.getByRole('heading',{level:1,name:mode==='tv'?'Your personal media center, your way':'Welcome to Kinora'})
   await heading.waitFor()
   const fontProof=await page.evaluate(async()=>{await document.fonts.ready; const canvas=document.createElement('canvas').getContext('2d');canvas.font='20px Arial';return {width:canvas.measureText('Kinora typography').width,loaded:[...document.fonts].filter(font=>font.family.includes('Hanken Grotesk')&&font.status==='loaded').length}})
   assert.ok(fontProof.width>0&&fontProof.loaded>0,'Visual renderer font prerequisite failed: '+JSON.stringify(fontProof))
   shots.push({fontProof})
   await capture('welcome-wordmark',page.locator('.setup-head .logo-badge'))
   await capture('welcome-version',page.locator('.setup-welcome .setup-version-brand'))
   if(mode==='desktop'){
    const advanced=page.getByRole('button',{name:'Advanced Setup',exact:true})
    if(width<=390) await advanced.tap();else await advanced.press('Enter')
    const studio=page.locator('.setup-studio');await studio.waitFor()
    if(!preset&&((width===390&&height===844)||(width===740&&height===390))){
     // Both narrow main and landscape desktop Studio have real scrolling
     // content. Keep focus on an actual selectable button while exercising
     // the configured Page keys through the production input resolver.
     const owner=width===390?page.locator('.shell.is-setup > main'):studio.locator('.setup-studio-workspace-scroll')
     const target=studio.locator('.setup-studio-paths > button').first()
     await target.focus()
     assert.ok(await target.evaluate(node=>document.activeElement===node))
     await page.evaluate(()=>{window.__kinoraSetupPageProof=[];window.addEventListener('kinora:input-action',event=>{if(event.detail.action==='pageUp'||event.detail.action==='pageDown')window.__kinoraSetupPageProof.push({action:event.detail.action,key:event.detail.rawInput,source:event.detail.source})})})
     const before=await owner.evaluate(node=>({top:node.scrollTop,height:node.clientHeight,scrollHeight:node.scrollHeight}))
     assert.ok(before.scrollHeight-before.height>before.top+1,JSON.stringify({label,before}))
     await page.keyboard.press('PageDown')
     await page.waitForFunction(({selector,top})=>document.querySelector(selector).scrollTop>top+1,{selector:width===390?'.shell.is-setup > main':'.setup-studio-workspace-scroll',top:before.top})
     const down=await owner.evaluate(node=>node.scrollTop)
     assert.ok(await target.evaluate(node=>document.activeElement===node),'Mapped PageDown moved focus')
     await page.keyboard.press('PageUp')
     await page.waitForFunction(({selector,top})=>document.querySelector(selector).scrollTop<top-1,{selector:width===390?'.shell.is-setup > main':'.setup-studio-workspace-scroll',top:down})
     const up=await owner.evaluate(node=>node.scrollTop)
     assert.ok(await target.evaluate(node=>document.activeElement===node),'Mapped PageUp moved focus')
     const actions=await page.evaluate(()=>window.__kinoraSetupPageProof)
     assert.deepEqual(actions.map(({action,key})=>({action,key})),[{action:'pageDown',key:'PageDown'},{action:'pageUp',key:'PageUp'}])
     shots.push({mappedPageKeys:{scrollOwner:width===390?'setup-main':'studio-workspace',before,down,up,actions,focusRetained:true}})
    }
    if(preset){
     // Spatial deliberately starts with only view/text preferences, exercising
     // the real default resolver rather than writing an artificial preset.
     // Every named case must actually paint the exact theme/accent token;
     // a remembered raw preference alone is not visual admission evidence.
     const selected=await page.evaluate(()=>{
      const root=document.documentElement,prefs=JSON.parse(localStorage.getItem('kinora.prefs.v2'))
      return {theme:root.dataset.theme,inlineAccent:root.style.getPropertyValue('--accent').trim(),computedAccent:getComputedStyle(root).getPropertyValue('--accent').trim(),storedAccent:prefs.accent??null,hasStoredAccent:Object.hasOwn(prefs,'accent'),storedCustomAccent:prefs.customAccent??null}
     })
     shots.push({selectedPalette:{id:preset.id,...selected}})
     assert.equal(selected.theme,preset.theme)
     assert.equal(selected.inlineAccent,preset.accentHex.toLowerCase())
     assert.equal(selected.computedAccent,preset.accentHex.toLowerCase())
     if(preset.profile==='spatial'){
      assert.equal(selected.hasStoredAccent,false,'Fresh Spatial case must exercise unconfigured default accent')
     }else{
      assert.equal(selected.storedAccent,preset.accent)
      assert.equal(selected.storedCustomAccent,preset.accentHex)
     }
    }
    await capture('studio-wordmark',studio.locator('.setup-studio-nav .logo-badge'))
    await capture('studio-version',studio.locator('.setup-version-brand'))
    const marker=studio.locator('.setup-checklist--studio .setup-checklist-item:not([data-state="complete"]) .setup-checklist-marker').first()
    await capture('studio-number',marker,true)
    // Actual visible optional rows: no text range may leave its own row or
    // overlap another lane. All labels and descriptions start on one grid.
    const rows=studio.locator('.setup-studio-interests .setup-interest')
    assert.equal(await rows.count(),5)
    const interestFrames=[]
    for(let i=0;i<5;i++){
     const row=rows.nth(i);await row.scrollIntoViewIfNeeded()
     const geometry=await row.evaluate(node=>{
      const r=node.getBoundingClientRect(),box=el=>{const b=el.getBoundingClientRect();return {left:b.left-r.left,right:b.right-r.left,top:b.top-r.top,bottom:b.bottom-r.top}}
      const ranges=el=>{const range=document.createRange();range.selectNodeContents(el);return [...range.getClientRects()].map(b=>({left:b.left-r.left,right:b.right-r.left,top:b.top-r.top,bottom:b.bottom-r.top}))}
      const label=node.querySelector('.setup-interest-label'),desc=node.querySelector('small'),icon=node.querySelector(':scope > svg')
      const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
      const absolute=el=>{if(!el)return null;const b=el.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height}}
      const main=node.closest('.shell.is-setup > main'),banner=document.querySelector('.shell.is-setup > .offline-banner'),scroll=[]
      for(let el=node.parentElement;el;el=el.parentElement){const style=getComputedStyle(el);if(/auto|scroll|hidden/.test(style.overflowY))scroll.push({tag:el.tagName,classes:el.className,overflow:style.overflowY,top:el.scrollTop,clientHeight:el.clientHeight,scrollHeight:el.scrollHeight,rect:absolute(el)})}
      return {name:node.dataset.interest,w:r.width,h:r.height,row:absolute(node),main:absolute(main),mainScrollWidth:main?.scrollWidth??0,mainClientWidth:main?.clientWidth??0,banner:absolute(banner),bannerPosition:banner?getComputedStyle(banner).position:null,online:navigator.onLine,viewport:{width:innerWidth,height:innerHeight},scroll,hitTarget:hit?{tag:hit.tagName,classes:hit.getAttribute('class'),role:hit.getAttribute('role')}:null,label:box(label),description:box(desc),icon:box(icon),labels:ranges(label),descriptions:ranges(desc),hit:hit===node||node.contains(hit),text:desc.textContent,scrollWidth:desc.scrollWidth,clientWidth:desc.clientWidth}
     })
     interestFrames.push(geometry)
     // Retain geometry before any assertion, including an actual occluding
     // element and both scrollport/notice rectangles on a failing row.
     shots.push({interestGeometry:geometry})
     assert.ok(geometry.main&&geometry.row.top>=geometry.main.top-1&&geometry.row.bottom<=geometry.main.bottom+1&&geometry.row.left>=geometry.main.left-1&&geometry.row.right<=geometry.main.right+1&&geometry.mainScrollWidth<=geometry.mainClientWidth+1,JSON.stringify(geometry))
     if(!geometry.online){
      assert.ok(geometry.banner&&geometry.banner.height>0&&geometry.bannerPosition==='relative'&&geometry.main.top>=geometry.banner.bottom-1,JSON.stringify(geometry))
      offlineInterestRows++
     }
     assert.ok(geometry.hit&&geometry.w>0&&geometry.h>0&&geometry.text&&geometry.labels.length&&geometry.descriptions.length,JSON.stringify(geometry))
     assert.ok([...geometry.labels,...geometry.descriptions].every(b=>b.left>=-1&&b.right<=geometry.w+1&&b.top>=-1&&b.bottom<=geometry.h+1),JSON.stringify(geometry))
     assert.ok(geometry.labels.every(a=>geometry.descriptions.every(b=>a.right<=b.left+1||b.right<=a.left+1||a.bottom<=b.top+1||b.bottom<=a.top+1)),JSON.stringify(geometry))
     assert.ok(geometry.scrollWidth<=geometry.clientWidth+1,JSON.stringify(geometry))
     if(i===0||i===4){
      const bytes=await page.screenshot({animations:'disabled'}),file=label+'-interest-'+i+'.png'
      await writeFile(path.join(out,file),bytes);shots.push({file,sha256:sha(bytes),geometry})
     }
    }
    for(const lane of ['label','description','icon']){
     const xs=interestFrames.map(r=>r[lane].left)
     assert.ok(Math.max(...xs)-Math.min(...xs)<=1,JSON.stringify({lane,interestFrames}))
    }
    // Preserve actual selection/clear and checked semantics, not geometry alone.
    const interest=rows.last(),old=await interest.getAttribute('aria-pressed')
    if(width<=390)await interest.tap();else await interest.press('Enter')
    assert.equal(await interest.getAttribute('aria-pressed'),old==='true'?'false':'true')
    if(width<=390)await interest.tap();else await interest.press('Enter')
    assert.equal(await interest.getAttribute('aria-pressed'),old)
    shots.push({interestFrames})
    // Complete a real appearance step; do not seed a fake completed marker.
    const advance=studio.getByRole('button',{name:'Continue setup',exact:true})
    if(width<=390)await advance.tap();else await advance.press('Enter')
    const apply=page.getByRole('button',{name:/^(Keep current look|Apply to this profile) & Continue$/})
    await apply.waitFor()
    if(width<=390)await apply.tap();else await apply.press('Enter')
    const complete=page.locator('.setup-checklist--header .setup-checklist-item[data-state="complete"] .setup-checklist-marker').first()
    await complete.waitFor()
    assert.equal(await complete.locator('svg').count(),1)
    await capture('completed-check',complete,true)
    // The hosted loopback-only environment really reports offline. Verify
    // the existing user dismiss action also reclaims the complete Setup
    // viewport after genuine visual checks, without faking online state.
    if(width===390&&!await page.evaluate(()=>navigator.onLine)){
     const notice=page.getByRole('alert').filter({hasText:'You are currently offline'})
     await notice.waitFor()
     const before=await page.locator('.shell.is-setup > main').boundingBox()
     await notice.getByRole('button',{name:'Dismiss offline notice'}).tap()
     await notice.waitFor({state:'detached'})
     const after=await page.locator('.shell.is-setup > main').boundingBox()
     assert.ok(before&&after&&after.y<before.y&&after.height>before.height,JSON.stringify({before,after}))
     shots.push({offlineDismissal:{before,after}})
    }
   }
   assert.deepEqual(errors,[])
   report.observations.push({label,shots,errors,blocked})
  }catch(error){
   const bytes=await page.screenshot({animations:'disabled'});await writeFile(path.join(out,label+'-failure.png'),bytes)
   report.failures.push({label,error:String(error),shots,errors,blocked})
   throw error
  }finally{await context.close()}
 }
 report.offlineInterestRows=offlineInterestRows
 assert.ok(offlineInterestRows>0,'Hosted visual run did not exercise any actual offline interest row')
}finally{await browser.close();await writeFile(path.join(out,'setup-ink-191.json'),JSON.stringify(report,null,2))}
