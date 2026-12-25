#!/usr/bin/env node
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
const root=path.resolve(process.env.REPO||'.'),origin=new URL(process.env.KINORA_ORIGIN),out=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(out&&origin.protocol==='http:'&&origin.hostname==='127.0.0.1'&&origin.pathname==='/')
const sha=b=>createHash('sha256').update(b).digest('hex')
const git=(...a)=>execFileSync('git',a,{cwd:root}).toString().trim()
const head=git('rev-parse','HEAD');assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const changedSource=git('diff','--name-only','HEAD','--','src').split('\n').filter(Boolean).sort()
if(changedSource.length)assert.deepEqual(changedSource,['src/screens/Setup.css'])
const pins={'src/screens/Setup.tsx':'0cc3b721a823d8a07ba77ec44d0d9c1e34646cd66db5ffc9f78f669a7f0e9836','src/screens/Setup.css':'108e8cdcd65c895fd062013790aff2c79e8e981c1ca2d36c8d335f812665b81d','src/state/store.tsx':'c986edb143890955868dfb15d0af2c90860aea39139fba44d08092dc26e8ca9d','src/App.tsx':'7bca540a79d0507a18b9913ce6c7eeb8639018b3887d557e083eb7d473cae196','src/lib/material.ts':'4ff8807192b6d4c4daba2348168e8a91a132314481948545de50c5ba729d6cc6','src/lib/geometry.ts':'2ca8089d13c56797ffcc0837a48d94219189901b38a472754945fcda99e950e5','src/lib/appearanceLooks.ts':'1ed1309e40632c6ab7b983e970e68e2dd0e7a6e5b81093377ede63dde718b3c4','src/state/profiles.tsx':'ee800f8df18aaa5e9077870f635d80b948ab1dd9f225c84ba86cc4d5c6b5e167','src/state/profileRegistry.ts':'6358ff9ffd12547004f1b7ef8b9957c483cb4a2013e25371d1b10d18e174bf58'}
for(const [file,hash] of Object.entries(pins))assert.equal(sha(await readFile(path.join(root,file))),hash,file)
const index=await readFile(path.join(root,'dist/index.html'))
const served=await fetch(new URL('/setup',origin),{redirect:'error'});assert.equal(served.status,200)
assert.equal(sha(Buffer.from(await served.arrayBuffer())),sha(index))
const req=createRequire(process.env.PW_REQUIRE),{chromium}=req('playwright-core')
const browser=await chromium.launch({headless:true,executablePath:process.env.KINORA_CHROMIUM})
await mkdir(out,{recursive:true})
const report={head,tree:git('rev-parse','HEAD^{tree}'),changedSource,index:sha(index),pins,fixture:'authored valid legacy profile records; no native bridge',observations:[],failures:[]}
const widths=process.env.KINORA_162_WIDTH?[Number(process.env.KINORA_162_WIDTH)]:[1440,390]
assert.ok(widths.every(w=>[1440,390].includes(w)))
const fixtureA={theme:'dark',themeMode:'dark',accent:'red',customAccent:'#f20d24',appearanceVersion:1,keepHistory:false,appearance:{accentDistribution:'balanced',accentIntensity:1,secondaryAccent:'#ff253b',environmentTint:null}}
const fixtureB={theme:'light',themeMode:'light',accent:'violet',customAccent:'#7c4ddb',appearanceVersion:2,keepHistory:true,appearance:{roleOverrides:{focus:0.75,unknown:1},secondaryAccentMode:'custom',secondaryAccent:'#3366cc'},material:{preset:'spatial',values:{opacity:0.2,tier:'lightweight'},surfaces:{sidebar:{opacity:0.4},unknown:{blur:30},header:{blur:'invalid'}}},geometry:{preset:'soft',intensity:100,version:1,overrides:{structural:31,unknown:22,control:'invalid'}}}
const legacyRegistry=[{id:'default',name:'Authored Legacy A',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1},{id:'legacy-fixture-b',name:'Authored Legacy B',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}]
try{
 for(const width of widths){
  const height=width===390?844:900,touch=width===390,forcedColors=touch?'active':'none'
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,forcedColors,reducedMotion:'reduce',serviceWorkers:'block'})
  const blocked=[],errors=[],events=[],shots=[]
  await ctx.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return r.continue();blocked.push({origin:u.origin,path:u.pathname});return r.abort()})
  await ctx.addInitScript(({fixtureA,fixtureB,legacyRegistry,origin})=>{
   if(location.origin!==origin)return
   window.a162Document=crypto.randomUUID()
   if(!sessionStorage.getItem('a162.legacy-fixture-installed')){
    if(localStorage.length!==0)throw Error('Expected blank isolated legacy input origin')
    sessionStorage.setItem('a162.legacy-fixture-installed','1')
    localStorage.setItem('kinora.profiles.v1',JSON.stringify(legacyRegistry))
    localStorage.setItem('kinora.active_profile.v1','default')
    const setup={version:2,status:'in_progress',step:'appearance',path:'advanced',interests:[],completedSteps:[],pendingOperations:[],unresolvedRequirements:[],startedAt:1,updatedAt:1,completedAt:null,legacyConfigured:false}
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify(setup));localStorage.setItem('kinora.onboarding.v2.legacy-fixture-b',JSON.stringify(setup))
    localStorage.setItem('kinora.prefs.v2',JSON.stringify(fixtureA));localStorage.setItem('kinora.prefs.v2.legacy-fixture-b',JSON.stringify(fixtureB))
   }
   // Only one explicit owner preference write refusal. Do not change real stored bytes.
   window.a162WriteGate={key:null,attempts:[]}
   const set=Storage.prototype.setItem
   Storage.prototype.setItem=function(k,v){
    if(this===localStorage&&['kinora.prefs.v2','kinora.prefs.v2.legacy-fixture-b'].includes(k)){
     window.a162WriteGate.attempts.push({key:k,accepted:k!==window.a162WriteGate.key})
     if(k===window.a162WriteGate.key)throw new DOMException('Authored A12 legacy preference write refusal','QuotaExceededError')
    }
    return set.call(this,k,v)
   }
  },{fixtureA,fixtureB,legacyRegistry,origin:origin.origin})
  const p=await ctx.newPage();p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message))
  const heading=name=>p.getByRole('heading',{name,exact:true,level:1}),b=name=>p.getByRole('button',{name,exact:true})
  const read=()=>p.evaluate(()=>{const root=document.documentElement,s=root.style;return{
   a:localStorage.getItem('kinora.prefs.v2'),b:localStorage.getItem('kinora.prefs.v2.legacy-fixture-b'),
   setupA:localStorage.getItem('kinora.onboarding.v2'),setupB:localStorage.getItem('kinora.onboarding.v2.legacy-fixture-b'),
   owner:localStorage.getItem('kinora.active_profile.v1'),registry:localStorage.getItem('kinora.profiles.v1'),
   theme:root.dataset.theme,tier:root.dataset.materialTier,geometry:root.dataset.geometryPreset,
   style:root.dataset.materialStyle,fallback:root.dataset.materialAccessibilityFallback,motion:root.dataset.motion,
   accent:s.getPropertyValue('--accent').trim(),requested:s.getPropertyValue('--material-tier'),effective:s.getPropertyValue('--material-tier-effective-global'),filter:s.getPropertyValue('--material-filter-effective-global'),
   forced:matchMedia('(forced-colors: active)').matches,doc:window.a162Document,attempts:window.a162WriteGate.attempts
  }})
  const originalA=JSON.stringify(fixtureA),originalB=JSON.stringify(fixtureB),registry=JSON.stringify(legacyRegistry)
  const bytes=async(a,b)=>{const r=await read();assert.equal(r.a,a);assert.equal(r.b,b);assert.equal(r.registry,registry);return r}
  const hit=async(l,label)=>{await l.scrollIntoViewIfNeeded();const r=await l.evaluate(n=>{const r=n.getBoundingClientRect(),t=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,hit:!!t&&n.contains(t)}});assert.ok(r.hit&&r.x>=-1&&r.right<=width+1&&r.y>=-1&&r.bottom<=height+1,JSON.stringify(r));if(touch)await l.tap();else if(await l.getAttribute('role')==='option')await l.click();else await l.press('Enter');events.push({label,rect:r})}
  const snap=async label=>{await p.evaluate(()=>document.fonts.ready);const g=await p.evaluate(()=>({w:innerWidth,docWidth:document.documentElement.scrollWidth,scrollX}));assert.ok(g.docWidth<=width+1&&Math.abs(g.scrollX)<=1,JSON.stringify(g));const png=await p.screenshot({animations:'disabled'}),file=width+'-'+label+'.png';await writeFile(path.join(out,file),png);shots.push({label,file,sha256:sha(png),geometry:g})}
  const selectClassic=p.getByRole('button',{name:/^Kinora Classic/}),accentGreen=p.getByRole('radio',{name:'Accent green',exact:true}),keep=b('Keep current look & Continue')
  const refusal=p.getByRole('alert').filter({hasText:'Kinora could not save your appearance settings.'})
  try{
   await p.goto(new URL('/setup',origin).href);await heading('Make Kinora yours').waitFor()
   await p.waitForFunction(()=>document.documentElement.dataset.theme==='dark')
   const before=await bytes(originalA,originalB);assert.equal(before.owner,'default');assert.deepEqual(before.attempts,[]);assert.equal(before.motion,'reduce')
   await snap('legacy-a-read-only')
   // Real preview and revert: preserve both exact pre-migration bytes.
   await hit(selectClassic,'preview-classic');await p.waitForFunction(()=>document.documentElement.dataset.materialStyle==='solid')
   assert.equal(await selectClassic.getAttribute('aria-pressed'),'true');await hit(accentGreen,'preview-green')
   assert.equal(await accentGreen.getAttribute('aria-checked'),'true')
   const preview=await bytes(originalA,originalB);assert.equal(preview.accent,'#22c55e');assert.deepEqual(preview.attempts,[]);await snap('legacy-a-unsaved-classic-green')
   // Actual accessibility event while draft owns preview. If saved appearance
   // replaces these tokens, report concrete bug; do not loosen acceptance.
   await p.emulateMedia({forcedColors:forcedColors==='active'?'none':'active'})
   await p.waitForFunction(active=>matchMedia('(forced-colors: active)').matches===active,forcedColors!=='active');await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal((await read()).style,'solid');assert.equal((await read()).tier,'solid');assert.equal((await read()).accent,'#22c55e')
   assert.equal(await selectClassic.getAttribute('aria-pressed'),'true');assert.equal(await accentGreen.getAttribute('aria-checked'),'true');assert.deepEqual((await bytes(originalA,originalB)).attempts,[])
   await snap('legacy-a-preview-system-change')
   await p.emulateMedia({forcedColors});await p.waitForFunction(active=>matchMedia('(forced-colors: active)').matches===active,forcedColors==='active');await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await hit(b('Revert preview'),'discard-draft');await keep.waitFor();await bytes(originalA,originalB)
   // Refused migration must stay on appearance step, preserve both bytes,
   // and allow real retry. This is storage write fault-injection, not a simulated app state.
   await p.evaluate(()=>{window.a162WriteGate.key='kinora.prefs.v2'})
   await hit(keep,'a-refused-apply');await refusal.waitFor();await heading('Make Kinora yours').waitFor()
   const refused=await bytes(originalA,originalB);assert.equal(refused.setupA,before.setupA);assert.equal(refused.setupB,before.setupB);assert.deepEqual(refused.attempts,[{key:'kinora.prefs.v2',accepted:false}])
   if(forcedColors==='active'){
    await keep.scrollIntoViewIfNeeded()
    const style=await keep.evaluate(n=>{const s=getComputedStyle(n);return{color:s.color,background:s.backgroundColor,border:s.borderTopColor,adjust:s.forcedColorAdjust,label:n.textContent}})
    assert.equal(style.adjust,'none');assert.notEqual(style.color,style.background);assert.notEqual(style.background,'rgba(0, 0, 0, 0)');assert.match(style.label,/Keep current look/)
    events.push({label:'forced-colors-visible-retry-token-pair',style})
    // Exercise real hardware-keyboard navigation in the touch viewport, too.
    // One tab step away then a bounded tab search ensures focus-visible.
    await p.keyboard.press('Tab')
    for(let i=0;i<40;i++){
     if(await keep.evaluate(n=>n===document.activeElement))break
     await p.keyboard.press('Shift+Tab')
    }
    const focus=await keep.evaluate(n=>{const s=getComputedStyle(n);return{focused:n===document.activeElement,visible:n.matches(':focus-visible'),width:s.outlineWidth,style:s.outlineStyle,color:s.outlineColor}})
    assert.ok(focus.focused&&focus.visible&&focus.style==='solid'&&parseFloat(focus.width)>=2,JSON.stringify(focus))
    events.push({label:'forced-colors-retry-keyboard-focus',focus})
    await snap('legacy-a-refused-keyboard-focus')
   }
   await snap('legacy-a-refused')
   await p.evaluate(()=>{window.a162WriteGate.key=null})
   await hit(keep,'a-accepted-apply');await heading('Profiles and household').waitFor()
   const aAccepted=await read(),a=JSON.parse(aAccepted.a)
   assert.equal(a.appearanceVersion,3);assert.equal(a.appearance.secondaryAccentMode,'inherited');assert.equal(a.appearance.secondaryAccent,null);assert.equal(a.keepHistory,false)
   assert.equal(aAccepted.b,originalB);assert.equal(aAccepted.setupB,before.setupB);assert.equal(aAccepted.owner,'default');assert.equal(aAccepted.registry,registry)
   assert.deepEqual(aAccepted.attempts,[{key:'kinora.prefs.v2',accepted:false},{key:'kinora.prefs.v2',accepted:true}])
   await snap('legacy-a-migrated')
   // Real command palette profile switch; no owner fixture write after initial install.
   await p.keyboard.press('Control+k')
   await p.getByRole('combobox').fill('Switch Profile: Authored Legacy B')
   await hit(p.getByRole('option',{name:/^Switch Profile: Authored Legacy B/}),'switch-to-b')
   await heading('Make Kinora yours').waitFor()
   await p.waitForFunction(()=>document.documentElement.dataset.theme==='light'&&document.documentElement.dataset.geometryPreset==='soft')
   const switched=await bytes(aAccepted.a,originalB);assert.equal(switched.owner,'legacy-fixture-b');assert.equal(switched.setupA,aAccepted.setupA);assert.equal(switched.forced,forcedColors==='active');assert.equal(switched.requested,'lightweight')
   if(forcedColors==='active'){assert.equal(switched.tier,'solid');assert.equal(switched.fallback,'active');assert.equal(switched.filter,'none')}
   else assert.equal(switched.tier,'lightweight')
   await snap('legacy-b-read-only')
   // Retain all prior B checks; unknown geometry filtered and authored structural override retained.
   await hit(keep,'b-accepted-apply');await heading('Profiles and household').waitFor()
   const bAccepted=await read(),legacyB=JSON.parse(bAccepted.b)
   assert.equal(legacyB.appearanceVersion,3);assert.deepEqual(legacyB.appearance.roleOverrides,{focus:0.75});assert.equal(legacyB.appearance.secondaryAccent,'#3366cc')
   assert.equal(legacyB.material.values.opacity,0.35);assert.equal(legacyB.material.values.tier,'lightweight');assert.deepEqual(legacyB.material.surfaces,{sidebar:{opacity:0.4}})
   assert.deepEqual(legacyB.geometry.overrides,{structural:31});assert.equal(legacyB.geometry.preset,'soft');assert.equal(legacyB.keepHistory,true)
   assert.equal(bAccepted.a,aAccepted.a);assert.equal(bAccepted.setupA,aAccepted.setupA);assert.equal(bAccepted.registry,registry);assert.deepEqual(bAccepted.attempts,[{key:'kinora.prefs.v2',accepted:false},{key:'kinora.prefs.v2',accepted:true},{key:'kinora.prefs.v2.legacy-fixture-b',accepted:true}])
   await snap('legacy-b-migrated')
   // Browser engine forced colors toggled both ways after committed preference.
   await p.emulateMedia({forcedColors:'active'})
   await p.waitForFunction(()=>document.documentElement.dataset.materialTier==='solid'&&document.documentElement.dataset.materialAccessibilityFallback==='active')
   const forced=await bytes(aAccepted.a,bAccepted.b);assert.equal(forced.requested,'lightweight');assert.equal(forced.effective,'solid');assert.equal(forced.filter,'none');await snap('b-forced-colors')
   await p.emulateMedia({forcedColors:'none'})
   await p.waitForFunction(()=>document.documentElement.dataset.materialTier==='lightweight'&&document.documentElement.dataset.materialAccessibilityFallback==='inactive')
   const recovered=await bytes(aAccepted.a,bAccepted.b);assert.equal(recovered.requested,'lightweight');assert.equal(recovered.effective,'lightweight');assert.equal(recovered.filter,'none');assert.deepEqual(recovered.attempts,bAccepted.attempts);await snap('b-recovered-requested-tier')
   await p.emulateMedia({forcedColors})
   await p.reload();await heading('Profiles and household').waitFor()
   await p.waitForFunction(()=>document.documentElement.dataset.theme==='light'&&document.documentElement.dataset.geometryPreset==='soft')
   const cold=await bytes(aAccepted.a,bAccepted.b);assert.notEqual(cold.doc,bAccepted.doc);assert.equal(cold.owner,'legacy-fixture-b');assert.equal(cold.setupA,bAccepted.setupA);assert.equal(cold.setupB,bAccepted.setupB);assert.deepEqual(cold.attempts,[]);assert.equal(cold.requested,'lightweight');assert.equal(cold.tier,forcedColors==='active'?'solid':'lightweight')
   await snap('b-cold-roundtrip')
   assert.deepEqual(errors,[]);assert.deepEqual(blocked,[])
   report.observations.push({width,height,forcedColors,events,shots,before,preview,refused,aAccepted,switched,bAccepted,forced,recovered,cold})
  }catch(e){try{await snap('failure')}catch{}report.failures.push({width,error:String(e),events,shots,errors,blocked,terminal:await read().catch(()=>null)});throw e}
  finally{await ctx.close()}
 }
}finally{await browser.close();await writeFile(path.join(out,'a162-current.json'),JSON.stringify(report,null,2))}
assert.equal(report.observations.length,widths.length);assert.deepEqual(report.failures,[])
