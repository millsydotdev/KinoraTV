#!/usr/bin/env node
// Hosted Chromium acceptance for #179. Authored disposable profile only;
// CSS concealment is an explicitly adversarial geometry fixture; CDP pinch
// is a real visual viewport change, not an installed soft keyboard or TV.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'

const root=path.resolve(process.env.REPO??'.'), origin=new URL(process.env.KINORA_ORIGIN), out=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(out&&origin.origin==='http://127.0.0.1:'+origin.port&&origin.pathname==='/'&&!origin.search&&!origin.hash)
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
const sha=b=>createHash('sha256').update(b).digest('hex')
const head=git('rev-parse','HEAD')
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const testOnlyEdits=new Set(['scripts/e2e/tour-measured-179.browser.mjs','scripts/e2e/guide-catch-up.browser.mjs'])
const worktree=git('status','--porcelain','--untracked-files=no').split('\n').filter(Boolean)
assert.ok(worktree.every(line=>testOnlyEdits.has(line.slice(3))),JSON.stringify(worktree))
const index=await readFile(path.join(root,'dist/index.html'))
assert.equal(sha(Buffer.from(await (await fetch(new URL('/help',origin),{redirect:'error'})).arrayBuffer())),sha(index))
const pins={}
for(const name of ['src/components/GuidedTourHost.tsx','src/components/GuidedTourHost.css','src/components/GuidedTourSpotlight.tsx','src/lib/guidedTourLayout.ts','src/components/OfflineBanner.css','src/components/PersistentPlayerDock.css','src/screens/Settings.css','src/screens/Setup.css'])pins[name]=sha(await readFile(path.join(root,name)))
const version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version
// Authored non-musical PCM silence: actual browser audio decoding, no
// media provider, protected content, stream simulation or external requests.
const wav=Buffer.alloc(44+16000*120)
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28)
wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
const audioPath='/tour-179-authored-local.wav'
const insets={top:24,right:19,bottom:32,left:17}
const report={fixture:{sha256:sha(wav),bytes:wav.length,duration:120,media:'authored PCM silence',requestedBrowserInsets:insets},safeAreaScope:'Chromium CDP CSS environment emulation, measured independently; not physical device',playbackScope:'Actual local browser decoder and persistent app dock; not native/backend playback',head,tree:git('rev-parse','HEAD^{tree}'),index:sha(index),pins,scriptPins:{'scripts/e2e/tour-measured-179.browser.mjs':sha(await readFile(new URL(import.meta.url))),'scripts/e2e/guide-catch-up.browser.mjs':sha(await readFile(path.join(root,'scripts/e2e/guide-catch-up.browser.mjs')))},physicalKeyboardVerified:false,physicalTvVerified:false,cases:[]}
const {chromium}=createRequire(process.env.PW_REQUIRE)('playwright-core')
await mkdir(out,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true,chromiumSandbox:true})
const cases=[{width:1440,height:900,textSize:'standard',touch:false},{width:390,height:844,textSize:'large',touch:true},{width:740,height:390,textSize:'standard',touch:true},{width:1920,height:1080,textSize:'large',touch:false,tv:true}]
const key='kinora.guided_tour.v2.default.appearance'
const selector='[data-tour="appearance-product-preset"]'
const getGeometry=()=>{
 const panel=document.querySelector('.guided-tour-callout')
 if(!panel)return null
 const v=visualViewport
 const bounds={left:v.offsetLeft,top:v.offsetTop,right:v.offsetLeft+v.width,bottom:v.offsetTop+v.height}
 const box=e=>{const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}
 const contained=(b,r)=>b.left>=r.left-1&&b.top>=r.top-1&&b.right<=r.right+1&&b.bottom<=r.bottom+1
 const targets=[...document.querySelectorAll('[data-tour="appearance-product-preset"]')].map(target=>{
  const rect=box(target),style=getComputedStyle(target)
  let l=Math.max(bounds.left,rect.left),t=Math.max(bounds.top,rect.top),r=Math.min(bounds.right,rect.right),b=Math.min(bounds.bottom,rect.bottom)
  const clips=new Set(['auto','scroll','hidden','clip','overlay'])
  for(let parent=target.parentElement;parent&&parent!==document.body&&parent!==document.documentElement;parent=parent.parentElement){
   const s=getComputedStyle(parent),p=parent.getBoundingClientRect(),x=p.left+parent.clientLeft,y=p.top+parent.clientTop
   if(clips.has(s.overflowX||s.overflow)){l=Math.max(l,x);r=Math.min(r,x+parent.clientWidth)}
   if(clips.has(s.overflowY||s.overflow)){t=Math.max(t,y);b=Math.min(b,y+parent.clientHeight)}
  }
  const hidden=style.visibility==='hidden'||style.visibility==='collapse'||style.display==='none'||!target.getClientRects().length
  const visible=!hidden&&r>l&&b>t
  const clipped=rect.left!==l||rect.top!==t||rect.right!==r||rect.bottom!==b
  const pad=clipped?0:10,x=Math.max(bounds.left,l-pad),y=Math.max(bounds.top,t-pad)
  const expected=[x,y,Math.min(bounds.right,r+pad)-x,Math.min(bounds.bottom,b+pad)-y]
  const hits=visible?[[(l+r)/2,(t+b)/2],[l+Math.min(5,(r-l)/2),t+Math.min(5,(b-t)/2)],[r-Math.min(5,(r-l)/2),b-Math.min(5,(b-t)/2)]].map(([xx,yy])=>document.elementFromPoint(xx,yy)):[]
  const hit=hits.some(e=>target.contains(e))
  const selfBlocked=hits.some(e=>panel.contains(e))
  const centerHit=visible&&target.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2))
  return {rect,expected,visible,hidden,hit,centerHit,selfBlocked,preset:target.classList.contains('is-classic')?'classic':target.classList.contains('is-spatial')?'spatial':null,focus:document.activeElement===target}
 })
 const ring=document.querySelector('[data-tour-spotlight] .guided-tour-ring')
 const ringRect=ring?['x','y','width','height'].map(k=>Number(ring.getAttribute(k))):null
 const match=ringRect?targets.findIndex(t=>t.visible&&t.expected.every((n,i)=>Math.abs(n-ringRect[i])<=1)):-1
 const p=box(panel)
 const dock=document.querySelector('aside.audio-player-bar')
 const a=dock?.querySelector('audio')
 const probe=document.querySelector('#tour-ci-safe-area-probe')
 const css=probe?getComputedStyle(probe):null
 const measured=css?Object.fromEntries(['top','right','bottom','left'].map(edge=>[edge,parseFloat(css.getPropertyValue('padding-'+edge))])):null
 const pause=dock?[...dock.querySelectorAll('button[aria-label="Pause audio"]')].map(button=>{
   const r=box(button),hit=r.width>0&&r.height>0&&button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
   return {rect:r,hit}
 }):[]
 const protectedGroup=document.querySelector('[data-tour-protect="appearance-presets"]')
 const overlap=(x,y)=>Math.max(0,Math.min(x.right,y.right)-Math.max(x.left,y.left))*Math.max(0,Math.min(x.bottom,y.bottom)-Math.max(x.top,y.top))
 const playback=dock&&a?{dock:box(dock),sameDecoder:a===window.__tourCiDecoder,paused:a.paused,ready:a.readyState,duration:a.duration,time:a.currentTime,src:a.currentSrc,pause,intersection:overlap(p,box(dock))}:null
 const protection=protectedGroup?{rect:box(protectedGroup),intersection:overlap(p,box(protectedGroup))}:null
 const cue=Boolean(panel.querySelector('.guided-tour-cue')),pointer=getComputedStyle(panel,'::before').content!=='none'
 return {measured,playback,protection,layout:[innerWidth,innerHeight],visual:{...bounds,width:v.width,height:v.height,scale:v.scale},panel:p,bounded:contained(p,bounds),targets,ringRect,match,cue,pointer,missing:panel.dataset.targetMissing==='true',obscured:panel.dataset.targetObscured==='true',scroll:[scrollX,scrollY],placement:panel.dataset.placement,focused:document.activeElement?.outerHTML.slice(0,180)}
}
try {
 for(const cfg of cases){
  const name=cfg.width+'x'+cfg.height+'-'+cfg.textSize+(cfg.tv?'-tv-proxy':'')
  const row={name,config:cfg,observations:[],errors:[],blocked:[]};report.cases.push(row)
  const context=await browser.newContext({viewport:{width:cfg.width,height:cfg.height},hasTouch:cfg.touch,isMobile:cfg.touch,reducedMotion:'reduce',deviceScaleFactor:1,serviceWorkers:'block'})
  try {
   const page=await context.newPage();page.setDefaultTimeout(12000)
   page.on('pageerror',e=>row.errors.push(e.message))
   row.audioRequests=[]
   await context.route('**/*',route=>{const u=new URL(route.request().url());
    if(u.origin===origin.origin&&u.pathname===audioPath&&!u.search){
     const range=route.request().headers().range
     const match=range?.match(/^bytes=(\d+)-(\d*)$/)
     if(range&&!match)return route.fulfill({status:416,headers:{'content-range':'bytes */'+wav.length}})
     const lo=match?Number(match[1]):0,hi=match&&match[2]?Math.min(Number(match[2]),wav.length-1):wav.length-1
     if(lo>hi||lo>=wav.length)return route.fulfill({status:416,headers:{'content-range':'bytes */'+wav.length}})
     const body=wav.subarray(lo,hi+1)
     row.audioRequests.push({lo,hi,sha256:sha(body)})
     return route.fulfill({status:match?206:200,body,contentType:'audio/wav',headers:{'accept-ranges':'bytes',...(match?{'content-range':'bytes '+lo+'-'+hi+'/'+wav.length}:{})}})
    }
    if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return route.continue();row.blocked.push({origin:u.origin,type:route.request().resourceType()});return route.abort()})
   await page.addInitScript(({version,cfg,origin,audioPath})=>{
    if(localStorage.length)return
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Authored tour fixture',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    localStorage.setItem('kinora.version.v1',version)
    localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:cfg.tv?'tv':'desktop',textSize:cfg.textSize,reduceMotion:true}))
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
    const date=new Date().toISOString()
    localStorage.setItem('kinora.podcast.subscriptions.v1',JSON.stringify([{id:'tour-179-own-show',title:'Owned tour test show',author:'Fixture author',feedUrl:origin+'/tour-179-no-fetch.xml',subscribedAt:date,lastRefreshedAt:date,episodesCount:1}]))
    localStorage.setItem('kinora.podcast.episodes.v1',JSON.stringify({'tour-179-own-show':[{id:'tour-179-own-episode',guid:'tour-179-own-episode',podcastId:'tour-179-own-show',title:'Owned tour test episode',description:'Disposable authored decoder fixture',publishedDate:date,duration:'2:00',durationMs:120000,audioUrl:origin+audioPath,mimeType:'audio/wav'}]}))
   },{version,cfg,origin:origin.origin,audioPath})
   await page.goto(new URL('/help',origin).href)
   await page.getByRole('button',{name:'Guided tour: Appearance and accessibility',exact:true}).click()
   await page.waitForURL('**/settings/appearance')
   const panel=page.locator('.guided-tour-callout')
   await panel.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
   await page.evaluate(()=>document.fonts.ready)
   const initial=await page.evaluate(k=>localStorage.getItem(k),key)
   assert.deepEqual(JSON.parse(initial),{step:0,stepId:'appearance-preset',status:'in_progress'})
   const observe=async(label,expect,expectedProgress=initial)=>{
    const until=Date.now()+10000;let g
    do{g=await page.evaluate(getGeometry);if(g&&expect(g))break;await page.waitForTimeout(80)}while(Date.now()<until)
    assert.ok(g&&expect(g),JSON.stringify({label,g}))
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),expectedProgress,'No geometry-only action may change progress')
    const image=await page.screenshot({path:path.join(out,name+'-'+label+'.png'),animations:'disabled'})
    const after=await page.evaluate(getGeometry)
    assert.ok(after&&expect(after),JSON.stringify({label,after,stage:'after screenshot'}))
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),expectedProgress,'Capture must not change tour progress')
    row.observations.push({label,...g,afterCapture:after,pngSha256:sha(image)})
   }
   const anchored=g=>g.bounded&&g.match>=0&&g.cue&&g.targets[g.match].hit&&!g.missing&&!g.obscured
   const detached=g=>g.bounded&&g.match<0&&!g.ringRect&&!g.cue&&!g.pointer&&(g.obscured||g.missing)
   // The exact failed 390×844 large-text pre-playback receipt had both
   // cards visible but Classic entirely covered by the anchored callout.
   // A real clear lane exists; checking only the selected ring is insufficient.
   const restoredProtected=g=>anchored(g)&&(!(cfg.width===390&&cfg.height===844&&cfg.textSize==='large')||
     (g.protection?.intersection===0&&g.targets.length===2&&g.targets.every(t=>t.visible&&t.centerHit&&!t.selfBlocked)))
   const pauseGeometry=async()=>panel.getByRole('button',{name:'Pause tour',exact:true}).evaluate(button=>{
     const owner=button.closest('.guided-tour-callout'),body=button.closest('.guided-tour-callout-body'),v=visualViewport
     const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}
     const b=rect(button),p=rect(owner),s=body?getComputedStyle(body):null
     const visual={left:v.offsetLeft,top:v.offsetTop,right:v.offsetLeft+v.width,bottom:v.offsetTop+v.height,scale:v.scale}
     const clipped={...visual},clips=[]
     for(let e=button.parentElement;e&&e!==document.documentElement&&e!==document.body;e=e.parentElement){
       const r=rect(e),css=getComputedStyle(e),x=r.left+e.clientLeft,y=r.top+e.clientTop
       const overflowX=/^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowX||css.overflow)
       const overflowY=/^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowY||css.overflow)
       if(overflowX){clipped.left=Math.max(clipped.left,x);clipped.right=Math.min(clipped.right,x+e.clientWidth)}
       if(overflowY){clipped.top=Math.max(clipped.top,y);clipped.bottom=Math.min(clipped.bottom,y+e.clientHeight)}
       if(overflowX||overflowY)clips.push({name:e.className,rect:r,scrollTop:e.scrollTop,clientHeight:e.clientHeight,scrollHeight:e.scrollHeight,overflowX,overflowY})
     }
     const hit=document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2)
     const fullyVisible=b.width>0&&b.height>0&&b.left>=clipped.left-1&&b.top>=clipped.top-1&&b.right<=clipped.right+1&&b.bottom<=clipped.bottom+1
     return {button:b,panel:p,body:body&&rect(body),bodyScroll:body&&{scrollTop:body.scrollTop,clientHeight:body.clientHeight,scrollHeight:body.scrollHeight,overflowY:s.overflowY},
       visual,clips,fullyVisible,hit:!!hit&&button.contains(hit),actualHit:hit?.outerHTML.slice(0,180)??null,placement:owner.dataset.placement}
   })
   const pauseActually=async(label,expectedProgress)=>{
     const pause=panel.getByRole('button',{name:'Pause tour',exact:true})
     assert.equal(await pause.count(),1)
     const receipt={before:await pauseGeometry()};(row.pauseControls??={})[label]=receipt
     try{
       // Scroll only through this actual control's normal browser scroll
       // path, then require a complete painted button and native hit. The
       // trusted click/tap below is still the sole progress-changing action.
       await pause.scrollIntoViewIfNeeded()
       await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
       receipt.afterScroll=await pauseGeometry()
       if(label==='before-playback-pause'&&cfg.width===390&&cfg.height===844&&cfg.textSize==='large'){
         receipt.afterScrollProtected=await page.evaluate(getGeometry)
         assert.ok(restoredProtected(receipt.afterScrollProtected),JSON.stringify({label,receipt}))
       }
       assert.ok(receipt.afterScroll.fullyVisible&&receipt.afterScroll.hit,JSON.stringify({label,receipt}))
       assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),expectedProgress)
       await pause[cfg.touch?'tap':'click']()
       await panel.waitFor({state:'hidden'})
       const paused=JSON.parse(await page.evaluate(k=>localStorage.getItem(k),key))
       assert.deepEqual(paused,{...JSON.parse(expectedProgress),status:'paused'});receipt.paused=paused
     }catch(error){
       receipt.failure=String(error)
       try{receipt.atFailure=await pauseGeometry();const png=await page.screenshot({path:path.join(out,name+'-'+label+'-failure.png'),animations:'disabled'});receipt.failurePngSha256=sha(png)}catch{}
       throw error
     }
   }
   await observe('initial',g=>anchored(g)&&g.targets[g.match].focus)
   // Actual CSS class change, without replacing or editing the rendered target
   // geometry. This fixture only hides the genuine controls for the test.
   const pre=await page.locator(selector).evaluateAll(nodes=>nodes.map(e=>({x:e.getBoundingClientRect().x,y:e.getBoundingClientRect().y,w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height})))
   const css=await page.addStyleTag({content:'html.tour-ci-conceal [data-tour="appearance-product-preset"] { visibility:hidden !important; }'})
   await page.evaluate(()=>document.documentElement.classList.add('tour-ci-conceal'))
   await observe('css-concealed',g=>detached(g)&&g.targets.every(t=>t.hidden))
   const during=await page.locator(selector).evaluateAll(nodes=>nodes.map(e=>({x:e.getBoundingClientRect().x,y:e.getBoundingClientRect().y,w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height})))
   assert.deepEqual(during,pre)
   await page.evaluate(()=>document.documentElement.classList.remove('tour-ci-conceal'))
   await observe('css-restored',g=>anchored(g)&&g.targets[g.match].focus)
   await css.evaluate(e=>e.remove())
   // A real browser top-layer dialog can obstruct an unchanged product
   // target. Authored dialog only: the app target, tour and browser hit
   // testing are unmodified. No geometry-only action advances the tour.
   const beforeCover=await page.locator(selector).evaluateAll(nodes=>nodes.map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}))
   await page.evaluate(()=>{
    const d=document.createElement('dialog');d.id='tour-ci-cover'
    Object.assign(d.style,{position:'fixed',inset:'0',margin:'0',width:'100vw',height:'100vh',maxWidth:'none',maxHeight:'none',boxSizing:'border-box'})
    const b=document.createElement('button');b.textContent='Authored covering dialog control';d.append(b)
    document.body.append(d);d.showModal();b.focus()
   })
   await observe('covered-by-native-dialog',g=>detached(g)&&g.targets.every(t=>!t.hit)&&g.focused.includes('Authored covering dialog control'))
   const duringCover=await page.locator(selector).evaluateAll(nodes=>nodes.map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}))
   assert.deepEqual(duringCover,beforeCover,'Covering must not move the product target')
   await page.evaluate(()=>{const d=document.querySelector('#tour-ci-cover');d.close();d.remove()})
   await observe('cover-retired',anchored)
   // A cover may retire by CSS motion alone (no target or cover DOM
   // mutations after animation admission). The actual animation event
   // must cause the previously detached tour to measure again.
   await page.evaluate(()=>{
    const css=document.createElement('style');css.id='tour-ci-motion-style'
    css.textContent='@keyframes tourCiRetire { from { transform:translateX(0) } to { transform:translateX(110vw) } } #tour-ci-motion.retiring { animation:tourCiRetire 900ms 120ms both }'
    const cover=document.createElement('div');cover.id='tour-ci-motion'
    Object.assign(cover.style,{position:'fixed',inset:'0',zIndex:'10000',background:'var(--surface-2)'})
    document.head.append(css);document.body.append(cover)
   })
   await observe('motion-cover',g=>detached(g)&&g.targets.every(t=>!t.hit))
   await page.evaluate(()=>{
    const cover=document.querySelector('#tour-ci-motion')
    cover.addEventListener('animationend',event=>{window.__tourCiAnimationEnded={name:event.animationName,trusted:event.isTrusted}},{once:true})
    cover.classList.add('retiring')
   })
   await page.waitForFunction(()=>window.__tourCiAnimationEnded?.name==='tourCiRetire'&&window.__tourCiAnimationEnded.trusted)
   await observe('motion-retired-no-dom-removal',anchored)
   assert.equal(await page.locator('#tour-ci-motion').count(),1)
   row.motionRetirement=await page.evaluate(()=>window.__tourCiAnimationEnded)
   await page.evaluate(()=>{document.querySelector('#tour-ci-motion').remove();document.querySelector('#tour-ci-motion-style').remove()})
   // Scroll the actual application without altering target DOM or geometry.
   // A scroll port may be document or an actual nested ancestor; record which.
   const scroll=await page.locator(selector).first().evaluate(e=>{
    const owners=[];for(let p=e.parentElement;p;p=p.parentElement){const s=getComputedStyle(p);if(/auto|scroll|overlay/.test(s.overflowY)&&p.scrollHeight>p.clientHeight+1)owners.push(p)}
    const owner=owners[0]??document.scrollingElement,before=owner.scrollTop
    owner.scrollTo({top:owner.scrollHeight,behavior:'instant'});return {before,after:owner.scrollTop,owner:owner.id||owner.tagName}
   })
   row.scroll=scroll;assert.ok(scroll.after>scroll.before,'Actual product scroll must change')
   await observe('scrolled-away',detached)
   // Deliberately leave the underlying action outside its actual scrollport.
   // A still-active authored aria-modal must remain authoritative even when
   // a higher nonmodal menu is present and a genuine resize fires.
   const modalScroll=()=>page.locator(selector).first().evaluate(e=>{
    const owners=[];for(let p=e.parentElement;p;p=p.parentElement){const s=getComputedStyle(p);if(/auto|scroll|overlay/.test(s.overflowY)&&p.scrollHeight>p.clientHeight+1)owners.push(p.scrollTop)}
    return {owners,document:document.scrollingElement.scrollTop}
   })
   await page.evaluate(()=>{
    const modal=document.createElement('section');modal.id='tour-ci-aria-modal';modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true')
    Object.assign(modal.style,{position:'fixed',top:'4px',left:'4px',zIndex:'10000',background:'var(--surface-2)'})
    const b=document.createElement('button');b.textContent='Authored modal focus';modal.append(b)
    const menu=document.createElement('section');menu.id='tour-ci-higher-menu';menu.setAttribute('role','menu')
    Object.assign(menu.style,{position:'fixed',top:'4px',right:'4px',zIndex:'20000',background:'var(--surface-2)'})
    menu.textContent='Authored nonmodal sibling';document.body.append(modal,menu)
   })
   await page.getByRole('button',{name:'Authored modal focus',exact:true}).click()
   const beforeResize=await modalScroll()
   await page.setViewportSize({width:cfg.width,height:cfg.height-20})
   await observe('aria-modal-higher-menu-resize',g=>detached(g)&&g.targets.every(t=>!t.visible)&&g.focused.includes('Authored modal focus'))
   const afterResize=await modalScroll()
   assert.deepEqual(afterResize,beforeResize,'Tour must not scroll behind a still-active modal')
   row.ariaModalResize={beforeResize,afterResize}
   await page.setViewportSize({width:cfg.width,height:cfg.height})
   await page.evaluate(()=>{document.querySelector('#tour-ci-higher-menu').remove();document.querySelector('#tour-ci-aria-modal').remove()})
   await page.locator(selector).first().evaluate(e=>e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}))
   await observe('scroll-restored',restoredProtected)
   if(cfg.touch){
    const client=await context.newCDPSession(page)
    const layout=await page.evaluate(()=>[innerWidth,innerHeight])
    try{
     await client.send('Emulation.setPageScaleFactor',{pageScaleFactor:2})
     await page.waitForFunction(()=>visualViewport.scale>1.5)
     await observe('real-pinch',g=>g.visual.scale>1.5&&JSON.stringify(g.layout)===JSON.stringify(layout)&&(anchored(g)||detached(g)))
    }finally{await client.send('Emulation.setPageScaleFactor',{pageScaleFactor:1});await client.detach()}
    await page.waitForFunction(()=>visualViewport.scale===1)
    await page.locator(selector).first().evaluate(e=>e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}))
    await observe('pinch-restored',restoredProtected)
   }
   await pauseActually('before-playback-pause',initial)
   // Separate resumed journey; no existing visibility/cover/scroll/pinch
   // scenario is replaced. Begin playback via the actual owning app UI.
   await page.goto(new URL('/podcasts',origin).href)
   await page.getByRole('button',{name:'Play Owned tour test episode',exact:true})[cfg.touch?'tap':'click']()
   await page.waitForFunction(src=>{
    const a=document.querySelector('aside.audio-player-bar audio')
    if(!a||a.currentSrc!==src||a.paused||a.readyState<2||a.duration!==120||a.currentTime<0.3)return false
    window.__tourCiDecoder=a;return true
   },origin.origin+audioPath)
   assert.ok(row.audioRequests.length>0,'actual browser must request authored PCM bytes')
   const samePlayback=async()=>{
    const time=await page.evaluate(()=>window.__tourCiDecoder.currentTime)
    await page.waitForFunction(({time,src})=>{
      const a=document.querySelector('aside.audio-player-bar audio')
      return a===window.__tourCiDecoder&&a.currentSrc===src&&!a.paused&&a.currentTime>time+0.15
    },{time,src:origin.origin+audioPath})
   }
   if(cfg.touch){
    // The actual app may be offline on a loopback-only runner. Keep the
    // connectivity notice visible and prove its real layout does not cover
    // the menu before performing the same ordinary touch navigation.
    await page.evaluate(()=>{document.querySelector('#main[data-podcast-dock-scroll]')?.scrollTo({top:0,left:0,behavior:'instant'});window.scrollTo({top:0,left:0,behavior:'instant'})})
    const menu=page.getByRole('button',{name:'Open menu',exact:true})
    const measure=()=>menu.evaluate(el=>{
      const rect=node=>{const b=node.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height}}
      const banner=document.querySelector('.shell > .offline-banner'),box=rect(el),notice=banner?rect(banner):null
      const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)
      const dismiss=banner?.querySelector('button')
      return {online:navigator.onLine,menu:box,hit:el.contains(hit),notice,noticeRole:banner?.getAttribute('role')??null,
        noticeText:banner?.querySelector('.offline-banner-content span')?.textContent??null,
        noticePosition:banner?getComputedStyle(banner).position:null,dismiss:dismiss?rect(dismiss):null,
        viewport:{width:innerWidth,height:innerHeight},scrollWidth:document.documentElement.scrollWidth}
    })
    const receipt=await measure()
    const admitted=r=>{assert.ok(r.hit&&r.menu.width>=44&&r.menu.height>=44&&r.menu.top>=-1&&r.menu.bottom<=r.viewport.height+1&&r.menu.left>=-1&&r.menu.right<=r.viewport.width+1,JSON.stringify(r));
      if(!r.online)assert.ok(r.notice&&r.noticeRole==='alert'&&r.noticeText?.includes('currently offline'),JSON.stringify(r));
      if(r.notice)assert.ok(r.noticePosition==='relative'&&r.notice.top>=-1&&r.notice.width>0&&r.notice.height>0&&r.notice.left>=-1&&r.notice.right<=r.viewport.width+1&&r.notice.bottom<=r.menu.top+1&&r.dismiss?.width>=44&&r.dismiss?.height>=44,JSON.stringify(r))}
    admitted(receipt)
    const capture=await page.screenshot({path:path.join(out,name+'-playback-navigation-offline-layout.png'),animations:'disabled'})
    const after=await measure();admitted(after)
    assert.equal(after.online,receipt.online,'capture must not alter connectivity')
    row.playbackNavigation={before:receipt,after,pngSha256:sha(capture)}
    await menu.tap()
   }
   await page.getByRole('navigation',{name:'Primary navigation'}).getByRole('link',{name:'Help & Learning',exact:true})[cfg.touch?'tap':'click']()
   await page.waitForURL('**/help')
   await samePlayback()
   // Emulate genuine CSS environment variables via Chromium, never assign
   // app custom properties or change callout geometry. The independent
   // probe uses env() directly and must measure every nonzero inset.
   const safeClient=await context.newCDPSession(page)
   try {
    await safeClient.send('Emulation.setSafeAreaInsetsOverride',{insets})
    await page.evaluate(()=>{
      const e=document.createElement('div');e.id='tour-ci-safe-area-probe'
      Object.assign(e.style,{position:'fixed',width:'0',height:'0',pointerEvents:'none',visibility:'hidden',paddingTop:'env(safe-area-inset-top)',paddingRight:'env(safe-area-inset-right)',paddingBottom:'env(safe-area-inset-bottom)',paddingLeft:'env(safe-area-inset-left)'})
      document.body.append(e)
    })
    const measured=await page.locator('#tour-ci-safe-area-probe').evaluate(e=>Object.fromEntries(['top','right','bottom','left'].map(edge=>[edge,parseFloat(getComputedStyle(e).getPropertyValue('padding-'+edge))])))
    assert.deepEqual(measured,insets,'actual CSS environment must report all nonzero requested insets')
    await page.getByRole('button',{name:'Resume Appearance and accessibility tour',exact:true})[cfg.touch?'tap':'click']()
    await page.waitForURL('**/settings/appearance')
    await panel.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
    await page.evaluate(()=>document.fonts.ready)
    const resumed=await page.evaluate(k=>localStorage.getItem(k),key)
    assert.deepEqual(JSON.parse(resumed),{step:0,stepId:'appearance-preset',status:'in_progress'})
    const safePlayback=g=>{
      const d=g.playback,v=g.visual,p=g.panel,edge=cfg.tv?28:12
      return d?.sameDecoder&&!d.paused&&d.ready>=2&&d.duration===120&&d.src===origin.origin+audioPath&&
        d.dock.width>0&&d.dock.height>0&&d.intersection===0&&d.pause.some(b=>b.hit)&&
        JSON.stringify(g.measured)===JSON.stringify(insets)&&
        p.left>=v.left+edge+insets.left-1&&p.top>=v.top+edge+insets.top-1&&
        p.right<=v.right-edge-insets.right+1&&p.bottom<=v.bottom-edge-insets.bottom+1&&
        (d.dock.top>=v.bottom-edge-insets.bottom||p.bottom<=d.dock.top-12+1)&&
        (anchored(g)||(detached(g)&&g.targets.every(t=>!t.selfBlocked)))&&Boolean(g.protection)&&
        g.targets.every(t=>!t.selfBlocked||t.hit)
    }
    await samePlayback()
    await observe('resumed-playing-nonzero-safe-area',safePlayback,resumed)
    await samePlayback()
    // Independently visit both real protected presets. Use actual scrolling
    // of the app's scroll container, never adjust product bounds or force a
    // click. Center admission requires a normal pointer/touch hit.
    const presets=page.locator('[data-tour-protect="appearance-presets"] [data-tour="appearance-product-preset"]')
    assert.equal(await presets.count(),2)
    const currentPreferences=await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
    const beforeLook=await page.evaluate(()=>({
      style:document.documentElement.dataset.materialStyle,
      active:[...document.querySelectorAll('[data-tour-protect="appearance-presets"] [aria-pressed="true"]')].map(e=>e.classList.contains('is-classic')?'classic':'spatial')
    }))
    assert.ok(beforeLook.active.length<=1,'coordinated presets must not both claim selection')
    const opposite=beforeLook.active[0]==='classic'?'spatial':'classic'
    const hit=async locator=>locator[cfg.touch?'tap':'click']()
    // Require the proposed short landscape layout to fit both native cards
    // below/above the guidance and above the live dock. Demand no group
    // intersection in this actual failed viewport, not just center hits.
    const protectedLayout=g=>safePlayback(g)&&(!(cfg.width===740&&cfg.height===390)||g.protection.intersection===0)
    const visitPreset=async(kind,label)=>{
      // Scope by real semantic class rather than arbitrary card order.
      const exact=page.locator('[data-tour-protect="appearance-presets"] [data-tour="appearance-product-preset"].is-'+kind)
      assert.equal(await exact.count(),1)
      await exact.evaluate(e=>e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}))
      await observe(label,g=>protectedLayout(g)&&g.targets.some(t=>t.preset===kind&&t.centerHit&&!t.selfBlocked),resumed)
      await samePlayback()
      return exact
    }
    await visitPreset('classic','protected-classic-hit')
    await visitPreset('spatial','protected-spatial-hit')
    const preview=await visitPreset(opposite,'protected-preview-opposite-hit')
    await hit(preview)
    await page.waitForFunction(kind=>document.querySelector('[data-tour-protect="appearance-presets"] .is-'+kind)?.getAttribute('aria-pressed')==='true'&&
      (kind!=='classic'||document.documentElement.dataset.materialStyle==='solid'),opposite)
    assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2')),currentPreferences,'preview must not persist')
    await observe('protected-preview-changed',protectedLayout,resumed)
    await samePlayback()
    const discard=page.locator('.appearance-draft-bar').getByRole('button',{name:'Discard preview',exact:true})
    await discard.evaluate(e=>e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}))
    await page.waitForFunction(()=>{
      const e=[...document.querySelectorAll('.appearance-draft-bar button')].find(e=>e.textContent.trim()==='Discard preview')
      if(!e||e.disabled)return false
      const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    })
    await hit(discard)
    await page.waitForFunction(expected=>document.documentElement.dataset.materialStyle===expected.style&&
      JSON.stringify([...document.querySelectorAll('[data-tour-protect="appearance-presets"] [aria-pressed="true"]')].map(e=>e.classList.contains('is-classic')?'classic':'spatial'))===JSON.stringify(expected.active),beforeLook)
    assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2')),currentPreferences,'discard must restore rather than persist')
    await visitPreset(beforeLook.active[0]??opposite,'protected-discard-restored')
    row.protectedPreview={before:beforeLook,opposite,restored:true,preferencesUnchanged:true}
    // Prove the real control remains actionable while the tour is present.
    // Choose the currently painted and hit-tested variant, never force click.
    const controls=page.locator('aside.audio-player-bar').getByRole('button',{name:'Pause audio',exact:true})
    const hits=await controls.evaluateAll(nodes=>nodes.map(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}))
    assert.ok(hits.includes(true))
    await controls.nth(hits.indexOf(true))[cfg.touch?'tap':'click']()
    await page.waitForFunction(()=>{const a=document.querySelector('aside.audio-player-bar audio');return a===window.__tourCiDecoder&&a.paused})
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),resumed)
    row.playbackPausedByRealControl=true
    await pauseActually('after-playback-pause',resumed)
   } finally {
    await safeClient.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:0,right:0,bottom:0,left:0}})
    await safeClient.detach()
   }
   assert.deepEqual(row.errors,[]);assert.deepEqual(row.blocked,[])
  }catch(e){row.failure=String(e);throw e}
  finally{await context.close();await writeFile(path.join(out,'receipt.json'),JSON.stringify(report,null,2))}
 }
// A keyboard-like inset is an authored geometry fixture, not a mobile
// keyboard claim. Mount the real Live TV tour with a reduced visual viewport
// and an inert bottom obstruction, then prove the measured callout stays in
// the usable viewport without changing tour progress or stealing input focus.
{
 const cfg={width:390,height:844,textSize:'standard',touch:true}
 const row={name:'390x844-keyboard-like-visual-viewport',config:cfg,observations:[],errors:[],blocked:[],fixture:'authored VisualViewport height reduction and inert bottom obstruction; no keyboard API'}
 report.cases.push(row)
 const context=await browser.newContext({viewport:{width:cfg.width,height:cfg.height},hasTouch:true,isMobile:true,reducedMotion:'reduce',deviceScaleFactor:1,serviceWorkers:'block'})
 try{
  const page=await context.newPage();page.setDefaultTimeout(12000)
  page.on('pageerror',e=>row.errors.push(e.message))
  await page.route('**/*',route=>{const u=new URL(route.request().url());
   if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return route.continue()
   row.blocked.push({origin:u.origin,type:route.request().resourceType()});return route.abort()})
  await page.addInitScript(({version})=>{
   localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Authored tour fixture',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}]))
   localStorage.setItem('kinora.active_profile.v1','default')
   localStorage.setItem('kinora.version.v1',version)
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:'desktop',textSize:'standard',reduceMotion:true}))
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
   const actual=window.visualViewport
   const fixture=new EventTarget()
   for(const [name,get] of Object.entries({width:()=>actual.width,height:()=>Math.max(300,actual.height-260),offsetLeft:()=>actual.offsetLeft,offsetTop:()=>actual.offsetTop,scale:()=>actual.scale}))
    Object.defineProperty(fixture,name,{configurable:true,get})
   Object.defineProperty(window,'visualViewport',{configurable:true,value:fixture})
   window.__tour179VisualViewportFixture=fixture
  },{version})
  await page.goto(new URL('/help',origin).href)
  await page.getByRole('button',{name:'Guided tour: Live TV',exact:true}).click()
  await page.waitForURL('**/live')
  const panel=page.locator('.guided-tour-callout')
  await panel.getByRole('heading',{name:'Find a channel',exact:true}).waitFor()
  const filter=page.locator('[data-tour="live-filter"]')
  await filter.waitFor({state:'visible'})
  // Touch tours deliberately do not auto-focus text inputs, which can open
  // the device keyboard. Focus this real control through a user-like tap
  // before measuring the authored viewport obstruction.
  await filter.evaluate(element=>element.addEventListener('pointerup',event=>{
   element.dataset.tour179PointerTrusted=String(event.isTrusted)
   element.dataset.tour179PointerType=event.pointerType
  },{once:true}))
  await filter.tap()
  assert.equal(await filter.getAttribute('data-tour179-pointer-trusted'),'true')
  assert.equal(await filter.getAttribute('data-tour179-pointer-type'),'touch')
  await page.waitForFunction(()=>document.activeElement?.matches('[data-tour="live-filter"]'))
  await page.evaluate(()=>{
   const obstruction=document.createElement('div')
   obstruction.id='tour-179-keyboard-like-obstruction'
   Object.assign(obstruction.style,{position:'fixed',left:'0',right:'0',bottom:'0',height:'260px',zIndex:'2147483000',pointerEvents:'none',background:'rgba(0,0,0,.35)'})
   document.body.append(obstruction)
  })
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const progressKey='kinora.guided_tour.v2.default.live-tv'
  const progress=await page.evaluate(key=>localStorage.getItem(key),progressKey)
  assert.deepEqual(JSON.parse(progress),{step:0,stepId:'find-channel',status:'in_progress'})
  const measured=await page.evaluate(()=>{
   const box=e=>{const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}
   const callout=document.querySelector('.guided-tour-callout'),target=document.querySelector('[data-tour="live-filter"]'),obstruction=document.querySelector('#tour-179-keyboard-like-obstruction'),v=visualViewport
   const c=box(callout),o=box(obstruction),bounds={left:v.offsetLeft,top:v.offsetTop,right:v.offsetLeft+v.width,bottom:v.offsetTop+v.height}
   const overlap=Math.max(0,Math.min(c.right,o.right)-Math.max(c.left,o.left))*Math.max(0,Math.min(c.bottom,o.bottom)-Math.max(c.top,o.top))
   return {callout:c,target:box(target),obstruction:o,bounds,overlap,focused:document.activeElement===target,progress:localStorage.getItem('kinora.guided_tour.v2.default.live-tv'),layout:[innerWidth,innerHeight],visualHeight:v.height}
  })
  assert.equal(measured.visualHeight,584)
  assert.ok(measured.callout.left>=measured.bounds.left-1&&measured.callout.top>=measured.bounds.top-1&&measured.callout.right<=measured.bounds.right+1&&measured.callout.bottom<=measured.bounds.bottom+1,JSON.stringify(measured))
  assert.equal(measured.overlap,0,'tour callout must not occupy the keyboard-like obstruction')
  assert.equal(measured.focused,true)
  assert.equal(measured.progress,progress,'viewport-only geometry must preserve exact tour progress')
  const image=await page.screenshot({path:path.join(out,row.name+'.png'),animations:'disabled'})
  row.observations.push({...measured,pngSha256:sha(image)})
  assert.deepEqual(row.errors,[])
  assert.deepEqual(row.blocked,[])
 }catch(error){row.failure=String(error);throw error}
 finally{await context.close();await writeFile(path.join(out,'receipt.json'),JSON.stringify(report,null,2))}
}
 console.log('PASS hosted measured tour geometry, visibility, scroll restoration and real visual-viewport proxy; physical device gates remain')
}finally{await browser.close()}
