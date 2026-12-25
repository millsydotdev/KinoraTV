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
assert.equal(git('status','--porcelain','--untracked-files=no'),'')
const index=await readFile(path.join(root,'dist/index.html'))
assert.equal(sha(Buffer.from(await (await fetch(new URL('/help',origin),{redirect:'error'})).arrayBuffer())),sha(index))
const pins={}
for(const name of ['src/components/GuidedTourHost.tsx','src/components/GuidedTourHost.css','src/components/GuidedTourSpotlight.tsx','src/lib/guidedTourLayout.ts'])pins[name]=sha(await readFile(path.join(root,name)))
const version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version
const report={head,tree:git('rev-parse','HEAD^{tree}'),index:sha(index),pins,physicalKeyboardVerified:false,physicalTvVerified:false,cases:[]}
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
  const hit=visible&&[[(l+r)/2,(t+b)/2],[l+Math.min(5,(r-l)/2),t+Math.min(5,(b-t)/2)],[r-Math.min(5,(r-l)/2),b-Math.min(5,(b-t)/2)]].some(([xx,yy])=>target.contains(document.elementFromPoint(xx,yy)))
  return {rect,expected,visible,hidden,hit,focus:document.activeElement===target}
 })
 const ring=document.querySelector('[data-tour-spotlight] .guided-tour-ring')
 const ringRect=ring?['x','y','width','height'].map(k=>Number(ring.getAttribute(k))):null
 const match=ringRect?targets.findIndex(t=>t.visible&&t.expected.every((n,i)=>Math.abs(n-ringRect[i])<=1)):-1
 const p=box(panel)
 const cue=Boolean(panel.querySelector('.guided-tour-cue')),pointer=getComputedStyle(panel,'::before').content!=='none'
 return {layout:[innerWidth,innerHeight],visual:{...bounds,width:v.width,height:v.height,scale:v.scale},panel:p,bounded:contained(p,bounds),targets,ringRect,match,cue,pointer,missing:panel.dataset.targetMissing==='true',obscured:panel.dataset.targetObscured==='true',scroll:[scrollX,scrollY],placement:panel.dataset.placement,focused:document.activeElement?.outerHTML.slice(0,180)}
}
try {
 for(const cfg of cases){
  const name=cfg.width+'x'+cfg.height+'-'+cfg.textSize+(cfg.tv?'-tv-proxy':'')
  const row={name,config:cfg,observations:[],errors:[],blocked:[]};report.cases.push(row)
  const context=await browser.newContext({viewport:{width:cfg.width,height:cfg.height},hasTouch:cfg.touch,isMobile:cfg.touch,reducedMotion:'reduce',deviceScaleFactor:1,serviceWorkers:'block'})
  try {
   const page=await context.newPage();page.setDefaultTimeout(12000)
   page.on('pageerror',e=>row.errors.push(e.message))
   await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return route.continue();row.blocked.push({origin:u.origin,type:route.request().resourceType()});return route.abort()})
   await page.addInitScript(({version,cfg})=>{
    if(localStorage.length)return
    localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Authored tour fixture',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}]))
    localStorage.setItem('kinora.active_profile.v1','default')
    localStorage.setItem('kinora.version.v1',version)
    localStorage.setItem('kinora.prefs.v2',JSON.stringify({viewMode:cfg.tv?'tv':'desktop',textSize:cfg.textSize,reduceMotion:true}))
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
   },{version,cfg})
   await page.goto(new URL('/help',origin).href)
   await page.getByRole('button',{name:'Guided tour: Appearance and accessibility',exact:true}).click()
   await page.waitForURL('**/settings/appearance')
   const panel=page.locator('.guided-tour-callout')
   await panel.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
   await page.evaluate(()=>document.fonts.ready)
   const initial=await page.evaluate(k=>localStorage.getItem(k),key)
   assert.deepEqual(JSON.parse(initial),{step:0,stepId:'appearance-preset',status:'in_progress'})
   const observe=async(label,expect)=>{
    const until=Date.now()+10000;let g
    do{g=await page.evaluate(getGeometry);if(g&&expect(g))break;await page.waitForTimeout(80)}while(Date.now()<until)
    assert.ok(g&&expect(g),JSON.stringify({label,g}))
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),initial,'No geometry-only action may change progress')
    const image=await page.screenshot({path:path.join(out,name+'-'+label+'.png'),animations:'disabled'})
    row.observations.push({label,...g,pngSha256:sha(image)})
   }
   const anchored=g=>g.bounded&&g.match>=0&&g.cue&&g.targets[g.match].hit&&!g.missing&&!g.obscured
   const detached=g=>g.bounded&&g.match<0&&!g.ringRect&&!g.cue&&!g.pointer&&(g.obscured||g.missing)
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
   // Scroll the actual application without altering target DOM or geometry.
   // A scroll port may be document or an actual nested ancestor; record which.
   const scroll=await page.locator(selector).first().evaluate(e=>{
    const owners=[];for(let p=e.parentElement;p;p=p.parentElement){const s=getComputedStyle(p);if(/auto|scroll|overlay/.test(s.overflowY)&&p.scrollHeight>p.clientHeight+1)owners.push(p)}
    const owner=owners[0]??document.scrollingElement,before=owner.scrollTop
    owner.scrollTo({top:owner.scrollHeight,behavior:'instant'});return {before,after:owner.scrollTop,owner:owner.id||owner.tagName}
   })
   row.scroll=scroll;assert.ok(scroll.after>scroll.before,'Actual product scroll must change')
   await observe('scrolled-away',detached)
   await page.locator(selector).first().evaluate(e=>e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}))
   await observe('scroll-restored',anchored)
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
    await observe('pinch-restored',anchored)
   }
   await panel.getByRole('button',{name:'Pause tour',exact:true}).click()
   await panel.waitFor({state:'hidden'})
   assert.deepEqual(row.errors,[]);assert.deepEqual(row.blocked,[])
  }catch(e){row.failure=String(e);throw e}
  finally{await context.close();await writeFile(path.join(out,'receipt.json'),JSON.stringify(report,null,2))}
 }
 console.log('PASS hosted measured tour geometry, visibility, scroll restoration and real visual-viewport proxy; physical device gates remain')
}finally{await browser.close()}
