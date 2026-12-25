#!/usr/bin/env node
// Real tour guidance material in a loopback preview; no native or hardware claims.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const version = JSON.parse(readFileSync(new URL('../../package.json',import.meta.url),'utf8')).version
const browserModules = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium } = await import(pathToFileURL(path.join(browserModules,'playwright-core/index.mjs')))
const binary = process.env.KINORA_CHROMIUM ? null : (await import(pathToFileURL(path.join(browserModules,'@sparticuz/chromium/build/esm/index.js')))).default
const base = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4191').origin
assert.equal(new URL(base).hostname,'127.0.0.1')
const observerAudit=process.env.KINORA_082_OBSERVER==='1'
const onlySources=process.env.KINORA_TOUR_SOURCES==='1'||observerAudit
const commit=observerAudit?execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim():null
if(observerAudit)assert.equal(commit,process.env.KINORA_E2E_EXPECTED_SHA)
const previewIndex=await fetch(base+'/help')
assert.equal(previewIndex.status,200)
const index=Buffer.from(await previewIndex.arrayBuffer())
assert.deepEqual(index,readFileSync(new URL('../../dist/index.html',import.meta.url)))
const indexSha256=createHash('sha256').update(index).digest('hex')
const launch=async()=>chromium.launch({headless:true,args:binary?.args,executablePath:process.env.KINORA_CHROMIUM ?? await binary.executablePath()})
if(process.env.KINORA_TOUR_PROFILE==='1') for(const touch of [false,true]) {
 const browser=await launch()
 try{await replayTourProfileAuthority(browser,base,version,touch)}
 finally{await browser.close()}
}
if(onlySources) for(const touch of [false,true]){
 const browser=await launch()
 try{await replayDuplicateSourceTargets(browser,base,version,touch)}
 finally{await browser.close()}
}
 if(process.env.KINORA_TOUR_GEOMETRY==='1' || (!onlySources && process.env.KINORA_TOUR_PROFILE!=='1')) for(const [width,height,forcedColors] of [[1440,900,'none'],[390,844,'none'],[390,844,'active']]) {
  const touch=width===390
  const browser=await launch()
  const c=await browser.newContext({viewport:{width,height},hasTouch:touch,forcedColors,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   const p=await c.newPage()
   await p.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort())
   await p.addInitScript(version=>{
      if(localStorage.getItem('kinora.version.v1'))return
      localStorage.setItem('kinora.version.v1',version)
      localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
      localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
   },version)
   const click=l=>touch?l.tap():l.click()
   await p.goto(base+'/help')
   await click(p.getByRole('button',{name:'Guided tour: Appearance and accessibility',exact:true}))
   await p.waitForURL('**/settings/appearance')
   const panel=p.locator('.guided-tour-callout.material-surface[data-material-surface="tourGuidance"]')
   await panel.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
   await p.getByRole('heading',{name:'Choose your Kinora look',exact:true}).waitFor(); await panel.locator('.guided-tour-cue').waitFor()
   const snapshot=()=>panel.evaluate(el=>{
    const style=getComputedStyle(el)
    const root=getComputedStyle(document.documentElement)
    const props=['opacity','elevation','edge','shadow','depth','highlight','blur']
    return {tier:document.documentElement.dataset.materialTier,style:document.documentElement.dataset.materialStyle,
      role:props.map(prop=>[style.getPropertyValue('--material-'+prop+'-effective').trim(),root.getPropertyValue('--material-tourGuidance-'+prop+'-effective').trim()]),
      filter:style.backdropFilter, focusable:[...el.querySelectorAll('button:not(:disabled)')].every(x=>x.getBoundingClientRect().height>=44),
      fitted:el.getBoundingClientRect().top>=0 && el.getBoundingClientRect().bottom<=innerHeight+1}
   })
   const evidence=process.env.KINORA_E2E_EVIDENCE_DIR
   if(evidence) { mkdirSync(evidence,{recursive:true}); await p.screenshot({path:path.join(evidence,'tour-'+width+'-'+forcedColors+'-before.png')}) }
   const before=await snapshot()
   assert.ok(before.role.every(([used,declared])=>used && used===declared),'actual callout resolves its shared guidance role')
   assert.ok(before.focusable && before.fitted)
   if(forcedColors==='active'){
    assert.ok(await p.evaluate(()=>matchMedia('(forced-colors: active)').matches))
    assert.equal(Number.parseFloat(before.role.at(-1)[0]),0)
   }else {
    await click(p.locator('.appearance-product-preset.is-classic'))
    await p.waitForFunction(()=>document.documentElement.dataset.materialStyle==='solid')
    await panel.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
   await p.getByRole('heading',{name:'Choose your Kinora look',exact:true}).waitFor(); await panel.locator('.guided-tour-cue').waitFor()
    if(evidence) await p.screenshot({path:path.join(evidence,'tour-'+width+'-classic.png')})
    const classic=await snapshot()
    assert.equal(Number.parseFloat(classic.role.at(-1)[0]),0)
    assert.ok(classic.role.every(([used,declared])=>used && used===declared))
    await click(p.locator('.appearance-draft-bar').getByRole('button',{name:'Discard preview',exact:true}))
    await p.waitForFunction(expected=>document.documentElement.dataset.materialStyle===expected,before.style)
    assert.deepEqual((await snapshot()).role,before.role)
   }
   if (process.env.KINORA_TOUR_GEOMETRY === '1') {
    const key='kinora.guided_tour.v2.default.appearance'
    const saved=()=>p.evaluate(key=>localStorage.getItem(key),key)
    const beforeStep=await saved()
    assert.deepEqual(JSON.parse(beforeStep),{step:0,stepId:'appearance-preset',status:'in_progress'})
    const dimensions=touch?{width:568,height:320}:{width:1024,height:768}
    await p.setViewportSize(dimensions)
    // Wait for live projection rather than capturing a stale rectangle just after the resize round-trip.
    await p.waitForFunction(()=>{
     const target=document.querySelector('[data-tour="appearance-product-preset"]')
     const svg=document.querySelector('[data-tour-spotlight]')
     const host=document.querySelector('.guided-tour-callout')
     const cut=svg?.querySelector('mask rect[fill="black"]')
     if(!target||!host||!cut||target.getClientRects().length===0) return false
     const view=svg.viewBox.baseVal,r=target.getBoundingClientRect(),b=host.getBoundingClientRect()
     const v=visualViewport
     const permitted=[v?.offsetLeft??0,v?.offsetTop??0,(v?.offsetLeft??0)+(v?.width??innerWidth),(v?.offsetTop??0)+(v?.height??innerHeight)]
     let left=Math.max(r.left,permitted[0]),top=Math.max(r.top,permitted[1]),right=Math.min(r.right,permitted[2]),bottom=Math.min(r.bottom,permitted[3])
     const clips=new Set(['auto','scroll','hidden','clip','overlay'])
     for(let parent=target.parentElement;parent&&parent!==document.body&&parent!==document.documentElement;parent=parent.parentElement){
      const s=getComputedStyle(parent),p=parent.getBoundingClientRect(),x=p.left+parent.clientLeft,y=p.top+parent.clientTop
      if(clips.has(s.overflowX||s.overflow)){left=Math.max(left,x);right=Math.min(right,x+parent.clientWidth)}
      if(clips.has(s.overflowY||s.overflow)){top=Math.max(top,y);bottom=Math.min(bottom,y+parent.clientHeight)}
     }
     if(right<=left||bottom<=top)return false
     const margin=left!==r.left||right!==r.right||top!==r.top||bottom!==r.bottom?0:10
     const x=Math.max(permitted[0],left-margin),y=Math.max(permitted[1],top-margin)
     const coordinates=[x,y,Math.min(permitted[2],right+margin)-x,Math.min(permitted[3],bottom+margin)-y]
     return view.width===innerWidth && view.height===innerHeight &&
      ['x','y','width','height'].every((name,i)=>Math.abs(Number(cut.getAttribute(name))-coordinates[i])<1) &&
      b.left>=permitted[0]-1 && b.top>=permitted[1]-1 && b.right<=permitted[2]+1 && b.bottom<=permitted[3]+1
    })
    const proof=await p.locator('[data-tour-spotlight]').evaluate(svg=>{
     const mask=svg.querySelector('mask rect[fill="black"]'),wash=svg.querySelector('.guided-tour-focus-wash'),ring=svg.querySelector('.guided-tour-ring')
     const attrs=el=>['x','y','width','height','rx'].map(name=>el.getAttribute(name))
     return {hidden:svg.getAttribute('aria-hidden'),pointer:getComputedStyle(svg).pointerEvents,animation:getComputedStyle(ring).animationName,mask:attrs(mask),wash:attrs(wash),ring:attrs(ring)}
    })
    assert.equal(proof.hidden,'true');assert.equal(proof.pointer,'none');assert.equal(proof.animation,'none')
    assert.deepEqual(proof.mask,proof.wash);assert.deepEqual(proof.mask,proof.ring)
    assert.equal(await saved(),beforeStep)
    if(evidence) await p.screenshot({path:path.join(evidence,'tour-reflow-'+width+'-'+forcedColors+'.png'),animations:'disabled'})
    if(touch){
     // Real Chromium visual-viewport change without changing the layout
     // viewport. This is a pinch/zoom proxy, NOT an installed soft keyboard.
     const cdp=await p.context().newCDPSession(p)
     try{
      const layoutBefore=await p.evaluate(()=>({width:innerWidth,height:innerHeight}))
      await cdp.send('Emulation.setPageScaleFactor',{pageScaleFactor:2})
      await p.waitForFunction(()=>visualViewport&&visualViewport.scale>1.5)
      await p.waitForFunction(()=>{
       const v=visualViewport,host=document.querySelector('.guided-tour-callout'),target=document.querySelector('[data-tour="appearance-product-preset"]')
       if(!v||!host||!target)return false
       const b=host.getBoundingClientRect(),r=target.getBoundingClientRect()
       const left=v.offsetLeft,top=v.offsetTop,right=left+v.width,bottom=top+v.height
       let l=Math.max(left,r.left),t=Math.max(top,r.top),rr=Math.min(right,r.right),bb=Math.min(bottom,r.bottom)
       const clips=new Set(['auto','scroll','hidden','clip','overlay'])
       for(let parent=target.parentElement;parent&&parent!==document.body&&parent!==document.documentElement;parent=parent.parentElement){
        const s=getComputedStyle(parent),p=parent.getBoundingClientRect(),x=p.left+parent.clientLeft,y=p.top+parent.clientTop
        if(clips.has(s.overflowX||s.overflow)){l=Math.max(l,x);rr=Math.min(rr,x+parent.clientWidth)}
        if(clips.has(s.overflowY||s.overflow)){t=Math.max(t,y);bb=Math.min(bb,y+parent.clientHeight)}
       }
       const outside=rr<=l||bb<=t
       const ring=document.querySelector('[data-tour-spotlight]')
       const hidden=host.getAttribute('data-target-obscured')==='true'
       const bounded=b.left>=left-1&&b.top>=top-1&&b.right<=right+1&&b.bottom<=bottom+1
       return bounded&&(outside?hidden&&!ring:!hidden&&Boolean(ring))
      })
      const pinched=await p.evaluate(()=>({layout:[innerWidth,innerHeight],visual:[visualViewport.offsetLeft,visualViewport.offsetTop,visualViewport.width,visualViewport.height,visualViewport.scale],targetObscured:document.querySelector('.guided-tour-callout')?.getAttribute('data-target-obscured')??null,spotlight:Boolean(document.querySelector('[data-tour-spotlight]'))}))
      assert.deepEqual(pinched.layout,[layoutBefore.width,layoutBefore.height])
      assert.equal(await saved(),beforeStep)
      if(evidence)await p.screenshot({path:path.join(evidence,'tour-visual-viewport-pinch-'+width+'-'+forcedColors+'.png'),animations:'disabled'})
      console.log('Visual viewport pinch receipt (not OS keyboard)',JSON.stringify(pinched))
     }finally{await cdp.send('Emulation.setPageScaleFactor',{pageScaleFactor:1});await cdp.detach()}
    }
   }   await click(panel.getByRole('button',{name:'Pause tour',exact:true}))
   await panel.waitFor({state:'hidden'})
   console.log('PASS shared active guidance material, preference preview/restore or forced colors',width,forcedColors)
  }finally{await browser.close()}
 }

async function replayTourProfileAuthority(browser, base, version, touch) {
 const context=await browser.newContext({viewport:touch?{width:390,height:844}:{width:1440,height:900},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
 const outside=[],errors=[],pickers=[]
 try {
  await context.route('**/*',r=>{ if(new URL(r.request().url()).origin===base)return r.continue(); outside.push({origin:new URL(r.request().url()).origin,type:r.request().resourceType(),method:r.request().method()});return r.abort() })
  await context.addInitScript(version=>{
   if(localStorage.getItem('kinora.tour-tranche.v356'))return
   const record=JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:['books'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
   localStorage.setItem('kinora.onboarding.v2',record)
   localStorage.setItem('kinora.onboarding.v2.tour-guest',record)
   localStorage.setItem('kinora.version.v1',version)
   localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Fixture Owner',avatarColor:'#0044aa',avatarIcon:'user',isKids:false,createdAt:1},{id:'tour-guest',name:'Fixture Guest',avatarColor:'#008866',avatarIcon:'user',isKids:false,createdAt:2}]))
   const seen=JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
   for(const id of ['default','tour-guest']) localStorage.setItem('kinora.whats_new_seen.v2.'+id,seen)
   localStorage.setItem('kinora.active_profile.v1','default')
   localStorage.setItem('kinora.tour-tranche.v356','1')
  },version)
  const page=await context.newPage()
  page.setDefaultTimeout(7500)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('filechooser',f=>{pickers.push('unexpected open');void f.setFiles([]).catch(e=>errors.push(e.message))})
  const hit=l=>touch?l.tap():l.click()
  const button=name=>page.getByRole('button',{name,exact:true})
  const profile=async(from,to)=>{await hit(button('Profile: Fixture '+from));await hit(page.getByRole('menuitem',{name:'Fixture '+to,exact:true}));await button('Profile: Fixture '+to).waitFor()}
  const callout=page.locator('.guided-tour-callout')
  const raw=id=>page.evaluate(id=>localStorage.getItem('kinora.guided_tour.v2.'+id+'.books-basics'),id)
  const bookBytes=()=>page.evaluate(()=>Object.entries(localStorage).filter(([key])=>/kinora\.(?:reading|bookshelf)/.test(key)).sort())
  const view=async(title,ordinal,missing)=>{
   await page.waitForURL(u=>u.pathname==='/books')
   await callout.getByRole('heading',{name:title,exact:true}).waitFor()
   const progress=callout.getByRole('progressbar',{name:'Tour progress',exact:true})
   assert.equal(await progress.getAttribute('aria-valuenow'),String(ordinal))
   assert.equal(await callout.getAttribute('data-interaction'),'explore')
   if(missing){
    await callout.getByText('My Bookshelf appears after this profile saves a book. You can finish the tour without adding one.',{exact:true}).waitFor()
    assert.equal(await callout.getAttribute('data-target-missing'),'true')
    assert.equal(await page.locator('[data-tour-spotlight]').count(),0)
    await page.waitForFunction(()=>document.querySelector('.guided-tour-callout')?.dataset.placement==='center')
    assert.equal(await callout.evaluate(e=>getComputedStyle(e,'::before').content),'none','detached fallback has no pointer')

   } else {
    await page.locator('[data-tour-spotlight]').waitFor()
    await page.waitForFunction(()=>{const el=document.querySelector('.guided-tour-callout');return el&&el.dataset.placement!=='center'})
    assert.notEqual(await callout.evaluate(e=>getComputedStyle(e,'::before').content),'none','anchored callout retains its pointer')

    await page.waitForFunction(()=>document.activeElement?.matches('[data-tour="book-open"]'))
   }
  }
  const pause=async()=>{await hit(callout.getByRole('button',{name:'Pause tour',exact:true}));await callout.waitFor({state:'hidden'})}
  const help=()=>page.goto(base+'/help')
  const start='Guided tour: Books and reading', resume='Resume Books and reading tour'
  await help()
  const booksBefore=await bookBytes()
  await hit(button(start))
  await view('Open a local book',1,false)
  await hit(callout.getByRole('button',{name:'Next',exact:true}))
  await view('Find a saved book',2,true)
  await pause()
  const owner=await raw('default')
  assert.deepEqual(JSON.parse(owner),{step:1,stepId:'find-saved-book',status:'paused'})
  assert.equal(await raw('tour-guest'),null)
  await help()
  await button(resume).waitFor()
  await profile('Owner','Guest')
  await button(start).waitFor()
  await hit(button(start))
  await view('Open a local book',1,false)
  await pause()
  const guest=await raw('tour-guest')
  assert.deepEqual(JSON.parse(guest),{step:0,stepId:'open-local-book',status:'paused'})
  assert.equal(await raw('default'),owner)
  await help()
  await profile('Guest','Owner')
  await page.reload({waitUntil:'domcontentloaded'})
  await button('Profile: Fixture Owner').waitFor()
  await hit(button(resume))
  await view('Find a saved book',2,true)
  await hit(callout.getByRole('button',{name:'Finish tour',exact:true}))
  await callout.waitFor({state:'hidden'})
  assert.deepEqual(JSON.parse(await raw('default')),{step:1,stepId:'find-saved-book',status:'completed'})
  assert.equal(await raw('tour-guest'),guest)
  assert.deepEqual(await bookBytes(),booksBefore)
  assert.deepEqual(pickers,[])
  assert.deepEqual(outside.filter(entry=>entry.type!=='image'||entry.method!=='GET'),[],'all non-local functional traffic is prohibited; remote poster GETs are blocked')
  console.log(JSON.stringify({touch,blockedPosterAttempts:outside.length,origins:[...new Set(outside.map(entry=>entry.origin))]}))
  assert.deepEqual(errors,[])
  console.log('PASS independent browser route/profile/reload/empty-target tour authority touch='+touch)
 } finally {await context.close()}
}

async function replayDuplicateSourceTargets(browser,origin,appVersion,touch){
 const context=await browser.newContext({viewport:touch?{width:390,height:844}:{width:1440,height:900},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
 const remote=[],errors=[]
 try{
  await context.route('**/*',r=>{
   if(new URL(r.request().url()).origin===origin)return r.continue()
   remote.push(r.request().resourceType())
   return r.abort()
  })
  await context.addInitScript(version=>{
   localStorage.setItem('kinora.version.v1',version)
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:1,completedAt:1,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
  },appVersion)
  if(observerAudit)await context.addInitScript(()=>{
   const Native=window.MutationObserver
   const tracked=new WeakMap()
   const records=window.p082Observers=[]
   // Log the production target observer without changing mutations, callback scheduling or focus.
   window.MutationObserver=class extends Native{
    constructor(callback){
     const row={observeCount:0,disconnectCount:0,batches:0,irrelevant:0,semanticRecords:0,semanticBatches:0}
     super((mutations,observer)=>{
      if(row.observeCount>row.disconnectCount){
       row.batches++
       row.irrelevant+=mutations.filter(m=>m.attributeName==='data-p082-irrelevant').length
       const relevant=mutations.filter(m=>m.attributeName==='aria-checked'&&m.target instanceof HTMLElement&&m.target.dataset.tour==='source-add').length
       row.semanticRecords+=relevant
       if(relevant)row.semanticBatches++
      }
      callback(mutations,observer)
     })
     tracked.set(this,row)
    }
    observe(target,options){
     const row=tracked.get(this)
     if(target===document.body&&options?.subtree&&options.childList&&options.attributeFilter?.includes('aria-checked')&&options.attributeFilter.includes('inert')){
      if(row.observeCount===0)records.push(row)
      row.observeCount++
     }
     return super.observe(target,options)
    }
    disconnect(){
     const row=tracked.get(this)
     if(row.observeCount>row.disconnectCount)row.disconnectCount++
     return super.disconnect()
    }
   }
  })
  const p=await context.newPage()
  p.setDefaultTimeout(7500)
  p.on('pageerror',e=>errors.push(e.message))
  const hit=l=>touch?l.tap():l.press('Enter')
  const coach=p.locator('.guided-tour-callout')
  const ring=p.locator('.guided-tour-ring')
  const marker='[data-tour="source-add"]'
  const header=marker+'.sources-add-header'
  const empty=marker+':not(.sources-add-header)'
  const saved=()=>p.evaluate(()=>localStorage.getItem('kinora.guided_tour.v2.default.getting-started'))
  const sourceRecords=()=>p.evaluate(()=>Object.fromEntries(Object.keys(localStorage).filter(k=>/^kinora\.(sources|playlists|guide|guides|xtream|xtreamSources)(\.|$)/.test(k)).sort().map(k=>[k,localStorage.getItem(k)])))
  const target=selector=>p.waitForFunction(selector=>{
   const e=document.querySelector(selector),r=document.querySelector('.guided-tour-ring')
   if(!e||!r||document.activeElement!==e)return false
   const b=e.getBoundingClientRect()
   return Math.abs(Number(r.getAttribute('x'))-Math.max(0,b.left-10))<1 &&
     Math.abs(Number(r.getAttribute('y'))-Math.max(0,b.top-10))<1 &&
     Math.abs(Number(r.getAttribute('width'))-(b.width+20))<1
  },selector)
  await p.goto(origin+'/help')
  const before=await sourceRecords()
  await hit(p.getByRole('button',{name:'Guided tour: getting started',exact:true}))
  await hit(coach.getByRole('button',{name:/^(Next|Skip this step)$/}).filter({visible:true}).first())
  await p.waitForURL('**/sources')
  await coach.getByRole('heading',{name:'Add a source',exact:true}).waitFor()
  await p.waitForFunction(marker=>document.querySelectorAll(marker).length===2,marker)
  await target(header)
  const progress=await saved()
  let observerProof
  const settle=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))))
  const readObservers=()=>p.evaluate(()=>window.p082Observers.map((row,id)=>({id,...row})))
  if(observerAudit){
   await settle()
   const beforeNoise=await readObservers()
   const active=beforeNoise.filter(o=>o.observeCount>o.disconnectCount)
   assert.equal(active.length,1,'Only one scoped target observer owns this active route')
   const owner=active[0].id
   await p.locator(header).evaluate(el=>{
    for(let i=0;i<40;i++)el.dataset.p082Irrelevant=String(i)
    delete el.dataset.p082Irrelevant
   })
   await settle()
   const noise=(await readObservers()).find(r=>r.id===owner)
   assert.equal(noise.irrelevant,0,'Benign attribute churn is not delivered to the scoped target observer')
   await p.locator(header).evaluate(el=>{
    const old=el.getAttribute('aria-checked')
    for(let i=0;i<40;i++)el.setAttribute('aria-checked',String(Boolean(i%2)))
    if(old===null)el.removeAttribute('aria-checked')
    else el.setAttribute('aria-checked',old)
   })
   await settle()
   const relevant=(await readObservers()).find(r=>r.id===owner)
   assert.equal(relevant.semanticRecords-noise.semanticRecords,41)
   assert.equal(relevant.semanticBatches-noise.semanticBatches,1,'Same-turn relevant DOM changes stay batched')
   assert.equal(await p.locator(header).evaluate(el=>el===document.activeElement),true)
   assert.equal(await saved(),progress)
   observerProof={owner,noise,relevant}
  }
  const setInert=(selector,set)=>p.locator(selector).evaluate((e,set)=>e.toggleAttribute('inert',set),set)
  // Real product links with deliberately changed disposable eligibility. No app
  // state injection or claim that the ordinary page always hides its header.
  await setInert(header,true)
  try{await target(empty)}catch(error){
   assert.fail('Eligible duplicate Add Source was not focused and highlighted on '+(touch?'touch':'desktop')+': '+error.message)
  }
  assert.equal(await saved(),progress)
  await setInert(empty,true)
  await ring.waitFor({state:'hidden'})
  await p.waitForFunction(()=>document.querySelector('.guided-tour-callout')?.dataset.targetMissing==='true')
  await setInert(header,false)
  await target(header)
  assert.equal(await saved(),progress)
  assert.equal(new URL(p.url()).pathname,'/sources')
  assert.deepEqual(await sourceRecords(),before)
  assert.deepEqual(remote.filter(type=>type!=='image'),[])
  assert.deepEqual(errors,[])
  if(observerAudit){
   await hit(coach.getByRole('button',{name:'Pause tour',exact:true}))
   await coach.waitFor({state:'hidden'})
   await settle()
   const paused=await readObservers()
   assert.ok(paused.length>0&&paused.every(row=>row.observeCount===row.disconnectCount),'Pause releases every tour target observer in this page')
   const pausedRecord=await saved()
   assert.equal(JSON.parse(pausedRecord).status,'paused')
   await p.locator(header).evaluate(el=>{
    el.toggleAttribute('inert',true)
    el.toggleAttribute('inert',false)
   })
   await settle()
   assert.deepEqual(await readObservers(),paused,'Paused target observers deliver no more callbacks')
   assert.equal(await saved(),pausedRecord)
   observerProof.paused=paused
  }
  console.log(JSON.stringify({touch,commit,indexSha256,observerProof,eligibleDuplicate:true,noTargetHonest:true,primaryRecoverable:true,noActionOrProgressWrite:true}))
 }finally{await context.close()}
}
