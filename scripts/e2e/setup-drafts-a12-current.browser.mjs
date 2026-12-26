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
// These exact pre-existing public catalogue image URLs may be attempted by Home; abort them all.
const presentationImages=new Set(['https://archive.org/services/img/LInferno1911', 'https://archive.org/services/img/LeVoyageDansLaLune1902', 'https://archive.org/services/img/Nosferatu1922', 'https://archive.org/services/img/TheGreatTrainRobbery1903', 'https://upload.wikimedia.org/wikipedia/commons/1/1b/Bunny-bow.png', 'https://upload.wikimedia.org/wikipedia/commons/7/70/Tears_of_Steel_poster.jpg', 'https://upload.wikimedia.org/wikipedia/commons/8/8f/Sintel_poster.jpg', 'https://upload.wikimedia.org/wikipedia/commons/c/c5/Big_buck_bunny_poster_big.jpg', 'https://upload.wikimedia.org/wikipedia/commons/e/e8/Elephants_Dream_s5_both.jpg'])
const git=(...a)=>execFileSync('git',a,{cwd:root}).toString().trim()
const head=git('rev-parse','HEAD');assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const srcDelta=git('diff','--binary','HEAD','--','src');if(process.env.KINORA_119_SOURCE_DIFF_SHA)assert.equal(sha(srcDelta),process.env.KINORA_119_SOURCE_DIFF_SHA);else assert.equal(srcDelta,'')
const pins={'src/screens/Setup.tsx':'497892d63208e72b98ae51415df934fe77edcb4ced1ed8881d0493fbb90e627d','src/state/store.tsx':'c986edb143890955868dfb15d0af2c90860aea39139fba44d08092dc26e8ca9d','src/lib/onboardingWorkflow.ts':'d6d27226e12210f62eaf361a80640fc6ec35d03e4ed46f3b7d245d56a71086e0','src/lib/onboarding.ts':'01f178e7b802a5e5e152bf973e95d0f35540abe9633984b3b387ab4a602143e3'}
for(const [file,hash] of Object.entries(pins))assert.equal(sha(await readFile(path.join(root,file))),hash,file)
const index=await readFile(path.join(root,'dist/index.html'))
assert.equal(sha(Buffer.from(await(await fetch(origin,{redirect:'error'})).arrayBuffer())),sha(index))
const version=JSON.parse(await readFile(path.join(root,'package.json'))).version
const req=createRequire(process.env.PW_REQUIRE),{chromium}=req('playwright-core')
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true})
const widths=process.env.KINORA_119_WIDTH?[Number(process.env.KINORA_119_WIDTH)]:[1440,390];assert.ok(widths.every(w=>[1440,390].includes(w)))
const modes=process.env.KINORA_119_MODE?[process.env.KINORA_119_MODE]:['native-shaped','browser'];assert.ok(modes.every(x=>['native-shaped','browser'].includes(x)))
await mkdir(out,{recursive:true})
const report={head,tree:git('rev-parse','HEAD^{tree}'),index:sha(index),pins,observations:[],failures:[]}
const authored={playlist:origin.origin+'/authored-119/channels.m3u',guide:origin.origin+'/authored-119/guide.xml',stream:origin.origin+'/authored-119/never-open.webm',draftList:origin.origin+'/draft-119/unsubmitted.m3u',draftGuide:origin.origin+'/draft-119/unsubmitted.xml',draftIndex:origin.origin+'/draft-119/unsubmitted.json'}
try{
for(const width of widths)for(const mode of modes){
 const height=width===390?844:900,touch=width===390,fixture=mode==='native-shaped'
 const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 // Strict network: no actual synthetic source requests or unauthorized remote requests.
 const blocked=[],errors=[],shots=[],events=[]
 await ctx.route('**/*',route=>{const u=new URL(route.request().url());if((u.origin===origin.origin&&!/^\/(authored|draft)-119\//.test(u.pathname))||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return route.continue();blocked.push({origin:u.origin,pathname:u.pathname,type:route.request().resourceType(),search:u.search});return route.abort()})
 await ctx.addInitScript(({fixture,authored,origin,version})=>{
  if(location.origin!==origin)return
  window.a12Document=crypto.randomUUID()
  if(!fixture)return
  // Deliberately only the native boundary, no profile/onboarding/prefs seeds.
  const stateKey='a12.fixture.native.state',traceKey='a12.fixture.native.trace',guideKey='a12.fixture.native.guidecache'
  const read=()=>JSON.parse(sessionStorage.getItem(stateKey)??'{"sources":[],"guides":[],"mappings":[],"xtreamSources":[]}')
  const summary={publication:'a'.repeat(32),channels:1,programmes:1,first:Date.now()-3600000,last:Date.now()+3600000,fetchedAt:Date.now(),skipped:0,duplicates:0,warnings:[]}
  const channel={key:'tvg:a12-station',tvgId:'a12-station',name:'Authored A12 Channel',group:'Authored A12',logo:null,language:null,country:null,chno:null,streamUrl:authored.stream,streamDisplay:authored.stream}
  window.isTauri=true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},transformCallback:()=>0,convertFileSrc:v=>v,
    async invoke(command,args){
      const trace=JSON.parse(sessionStorage.getItem(traceKey)||'[]')
      trace.push({command,url:args?.url??null,id:args?.id??null,operationId:args?.operationId??null})
      sessionStorage.setItem(traceKey,JSON.stringify(trace))
      switch(command){
       case 'load_sources':case 'read_saved_sources_receipt':return {...read(),notice:null}
       case 'save_sources':
        if(!Array.isArray(args?.saved?.sources)||!Array.isArray(args?.saved?.guides)||!Array.isArray(args?.saved?.mappings))throw Error('Invalid fixture source payload')
        if(args.saved.sources.some(s=>s.url!==authored.playlist)||args.saved.guides.some(g=>g.url!==authored.guide))throw Error('Unsubmitted address attempted to save')
        {const previous=read(),added=args.saved.guides.filter(row=>!previous.guides.some(old=>old.id===row.id))
         if(added.length){const cache=JSON.parse(sessionStorage.getItem(guideKey)||'null')
          if(added.length!==1||!args.checked||args.guidePreview?.id!==added[0].id||args.guidePreview?.publication!==cache?.summary?.publication||cache?.id!==added[0].id)throw Error('Missing exact fixture guide publication proof')}}
        sessionStorage.setItem(stateKey,JSON.stringify(args.saved));return
       case 'fetch_playlist':
        if(args?.url!==authored.playlist)throw Error('Unexpected playlist URL')
        return {channels:[channel],skipped:0,duplicates:0,warnings:[],host:'127.0.0.1'}
       case 'fetch_guide':
        if(args?.url!==authored.guide)throw Error('Unexpected guide URL')
        {const row=read().guides.find(row=>row.id===args.id)
         if(row ? args.savedOwnerAddedAt!==row.addedAt : args.savedOwnerAddedAt!==undefined)throw Error('Unexpected fixture guide owner')}
        sessionStorage.setItem(guideKey,JSON.stringify({id:args.id,summary}));return summary
       case 'load_guide':{const cache=JSON.parse(sessionStorage.getItem(guideKey)||'null');return cache?.id===args?.id?cache.summary:null}
       case 'get_downloads':case 'get_local_libraries':case 'dvr_get_recordings':case 'dvr_get_rules':return []
       case 'app_info':return {name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
       default:
        if(/^(fetch_|open_|play_|save_sources|connect_)/.test(command))throw Error('Unexpected fixture mutation or transport: '+command)
        return null
      }
    }}
 },{fixture,authored,origin:origin.origin,version})
 const p=await ctx.newPage();p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message))
 const b=(name,parent=p)=>parent.getByRole('button',{name,exact:true})
 const h=name=>p.getByRole('heading',{name,level:1,exact:true})
 const state=()=>p.evaluate(()=>({setup:JSON.parse(localStorage.getItem('kinora.onboarding.v2')||'null'),doc:window.a12Document,fixture:JSON.parse(sessionStorage.getItem('a12.fixture.native.state')||'{"sources":[],"guides":[],"mappings":[],"xtreamSources":[]}'),trace:JSON.parse(sessionStorage.getItem('a12.fixture.native.trace')||'[]'),persistent:Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith('kinora.')).map(k=>[k,localStorage.getItem(k)]))}))
 const check=async(step,status='in_progress')=>{await p.waitForFunction(({step,status})=>{const s=JSON.parse(localStorage.getItem('kinora.onboarding.v2')||'null');return s?.step===step&&s?.status===status},{step,status});return (await state()).setup}
 const snap=async label=>{await p.evaluate(()=>document.fonts.ready);const g=await p.evaluate(()=>({w:innerWidth,doc:document.documentElement.scrollWidth,scrollX}));assert.ok(g.doc<=width+1&&Math.abs(g.scrollX)<=1,JSON.stringify(g));const png=await p.screenshot({animations:'disabled'}),file=width+'-'+mode+'-'+label+'.png';await writeFile(path.join(out,file),png);shots.push({label,file,sha256:sha(png),geometry:g})}
 const hit=async(l,label)=>{await l.scrollIntoViewIfNeeded();const r=await l.evaluate(n=>{const r=n.getBoundingClientRect(),t=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,hit:!!t&&n.contains(t)}});assert.ok(r.hit&&r.x>=-1&&r.right<=width+1&&r.y>=-1&&r.bottom<=height+1,JSON.stringify(r));events.push({label,rect:r});if(touch)await l.tap();else await l.press('Enter')}
 const channels=h('Add your channel source'),guide=h('Electronic Programme Guide (EPG)'),art=h('Logos & Artwork Privacy'),podcast=h('Podcasts'),welcome=h('Welcome to Kinora')
 const list=()=>p.getByRole('textbox',{name:'M3U / M3U8 Playlist URL',exact:true}),name=()=>p.getByRole('textbox',{name:'Name (optional)',exact:true}),guid=()=>p.getByRole('textbox',{name:'Add Custom XMLTV Guide URL',exact:true})
 const indexField=()=>p.getByRole('textbox',{name:'Or browse a Source Index (GitHub repo, Markdown list, or JSON manifest)',exact:true})
 const toolbar=()=>p.locator('header.setup-head')
 const mark=()=>p.locator('.setup-studio').count()
 const assertUnsent=async()=>{const s=await state();const bytes=JSON.stringify([s.fixture,s.persistent,s.trace]);for(const key of ['draftList','draftGuide','draftIndex'])assert.ok(!bytes.includes(authored[key]),key+' must never be durably stored or admitted');assert.ok(!bytes.includes('Unsubmitted A12 Name'));return s}
 const pauseCoach=async()=>{const coach=p.locator('.guided-tour-callout');if(await coach.isVisible()){await hit(b('Pause tour',coach),'pause-coach');await coach.waitFor({state:'hidden'})}}
 const resumeHome=async(label,step)=>{const home=p.locator('.setup-checklist--home');await home.waitFor();await hit(home.getByRole('button',{name:new RegExp('^'+label+':')}),'home-resume-'+step);await p.waitForURL(u=>u.pathname==='/setup');await check(step);await pauseCoach()}
 const openSetupFromSettings=async(expected)=>{
  // Same document only: actual shell settings navigation and actual category control.
  const menu=p.getByRole('button',{name:'Open menu',exact:true})
  if(await menu.isVisible()){await hit(menu,'open-navigation');await p.getByRole('dialog',{name:'Navigation menu',exact:true}).waitFor()}
  const side=p.locator('aside.sidebar:visible').getByRole('link',{name:'Settings',exact:true})
  await hit(side,'settings-route');await p.waitForURL(u=>u.pathname==='/settings')
  const select=p.getByRole('combobox',{name:'Settings category',exact:true})
  if(touch){await select.waitFor();await select.selectOption('data')}
  else await hit(b('Advanced',p.getByRole('navigation',{name:'Settings sub navigation',exact:true})),'advanced-settings')
  await p.waitForURL(u=>u.pathname==='/settings/data')
  await hit(p.getByRole('link',{name:expected,exact:true}),'actual-'+expected);await p.waitForURL(u=>u.pathname==='/setup')
 }
 try{
  await p.goto(new URL('/setup',origin).href)
  await p.waitForFunction(()=>{const a=JSON.parse(localStorage.getItem('kinora.profiles.v1')||'[]');return localStorage.getItem('kinora.active_profile.v1')==='default'&&a.length===1&&a[0].id==='default'&&a[0].name==='Primary User'&&!a[0].isKids&&Number.isFinite(a[0].createdAt)})
  await welcome.waitFor()
  const doc=(await state()).doc
  await snap('fresh-welcome')
  // Easy only Podcasts, then explicit Back and interest swap.
  await hit(p.locator('[data-interest="Podcasts"]'),'pick-podcasts')
  await hit(b('Easy Setup'),'easy-podcasts');await podcast.waitFor()
  let saved=await check('podcasts');assert.equal(saved.path,'easy');assert.deepEqual(saved.interests,['podcasts'])
  assert.equal(await p.locator('.setup-checklist--header').getByRole('button',{name:/^Live TV sources:/}).count(),0)
  assert.equal(await p.locator('.setup-checklist--header').getByRole('button',{name:/^Devices and controls:/}).count(),0)
  await snap('podcasts-only')
  await hit(b('Back'),'podcast-back');await welcome.waitFor()
  await hit(p.locator('[data-interest="Podcasts"]'),'unpick-podcasts')
  await hit(p.locator('[data-interest="Live TV"]'),'pick-tv')
  await hit(b('Easy Setup'),'easy-tv');await channels.waitFor();saved=await check('channels')
  assert.deepEqual(saved.interests,['tv']);assert.equal(await p.locator('.setup-checklist--header').getByRole('button',{name:/^Podcasts:/}).count(),0)
  if(!fixture){
   await p.getByText('This needs the desktop app',{exact:true}).waitFor()
   assert.equal(await list().count(),0);assert.equal(await b('Add Playlist').count(),0)
   await snap('browser-native-required')
   await hit(b('Skip this step'),'browser-skip-channels');await guide.waitFor();await check('guide')
   await guid().fill(authored.draftGuide)
   await hit(b('Add XMLTV Guide'),'browser-refuses-guide')
   await p.getByRole('alert').filter({hasText:'Importing XMLTV guides needs the Kinora desktop app. This browser preview cannot fetch or read XMLTV guides.'}).waitFor()
   assert.equal(await guid().inputValue(),authored.draftGuide);assert.equal((await state()).fixture.guides.length,0)
   await snap('browser-refused-guide')
   await hit(b('Save and leave',toolbar()),'browser-pause');await p.waitForURL(u=>u.pathname==='/');await check('guide','paused')
   await resumeHome('TV guide','guide');await guide.waitFor();assert.equal(await guid().inputValue(),authored.draftGuide);assert.equal((await state()).doc,doc)
   await p.reload();await guide.waitFor();assert.equal(await guid().inputValue(),'');assert.notEqual((await state()).doc,doc);await check('guide')
   await assertUnsent();await snap('browser-cold-no-address')
  }else{
   await list().fill(authored.draftList);await name().fill('Unsubmitted A12 Name');await indexField().fill(authored.draftIndex)
   await snap('separate-playlist-draft')
   await hit(b('Skip this step'),'skip-unsubmitted-playlist');await guide.waitFor();saved=await check('guide')
   assert.ok(saved.unresolvedRequirements.includes('channels')&&!saved.completedSteps.includes('channels'))
   await guid().fill(authored.draftGuide)
   await snap('separate-guide-draft')
   await hit(b('Back'),'guide-back-channels');await channels.waitFor();await check('channels')
   assert.equal(await list().inputValue(),authored.draftList);assert.equal(await name().inputValue(),'Unsubmitted A12 Name');assert.equal(await indexField().inputValue(),authored.draftIndex)
   await hit(b('Skip this step'),'repeat-skip-channels');await guide.waitFor();assert.equal(await guid().inputValue(),authored.draftGuide)
   await assertUnsent()
   await hit(b('Save and leave',toolbar()),'save-leave');await p.waitForURL(u=>u.pathname==='/');await check('guide','paused')
   await snap('paused-home')
   await resumeHome('TV guide','guide');await guide.waitFor()
   assert.equal((await state()).doc,doc);assert.equal(await guid().inputValue(),authored.draftGuide)
   await hit(b('Back'),'resumed-back');await channels.waitFor();assert.equal(await list().inputValue(),authored.draftList);assert.equal(await name().inputValue(),'Unsubmitted A12 Name');assert.equal(await indexField().inputValue(),authored.draftIndex)
   await hit(b('Skip this step'),'resumed-forward');await guide.waitFor();assert.equal(await guid().inputValue(),authored.draftGuide)
   await snap('same-document-resume')
   // Cold input memory reset, exact checkpoint remains. No draft requests.
   await p.reload();await guide.waitFor();assert.notEqual((await state()).doc,doc);await check('guide')
   assert.equal(await guid().inputValue(),'')
   await hit(b('Back'),'cold-back');await channels.waitFor();assert.equal(await list().inputValue(),'');assert.equal(await name().inputValue(),'');assert.equal(await indexField().inputValue(),'')
   await snap('cold-drafts-cleared')
   // Cancel clears fresh same-document values; use actual Settings entry to restart, not goto.
   const secondDoc=(await state()).doc
   await list().fill(authored.draftList);await name().fill('Unsubmitted A12 Name');await indexField().fill(authored.draftIndex)
   await hit(b('Skip this step'),'cancel-arm-guide');await guide.waitFor();await guid().fill(authored.draftGuide)
   await hit(b('Cancel setup',toolbar()),'cancel');await p.waitForURL(u=>u.pathname==='/');await check('guide','cancelled')
   await assertUnsent();await snap('cancelled-home')
   await openSetupFromSettings('Open setup');await welcome.waitFor();assert.equal((await state()).doc,secondDoc)
   await hit(p.locator('[data-interest="Live TV"]'),'pick-tv-again');await hit(b('Advanced Setup'),'advanced-tv');await p.getByRole('heading',{name:'Spatial Configuration Studio',exact:true,level:2}).waitFor()
   assert.equal(await p.locator('.setup-checklist--studio').getByRole('button',{name:/^Devices and controls:/}).count(),1)
   assert.equal(await p.locator('.setup-checklist--studio').getByRole('button',{name:/^Profiles and household:/}).count(),1)
   await hit(b('Continue setup',p.locator('.setup-studio')),'advanced-continue');await channels.waitFor()
   assert.equal(await list().inputValue(),'');assert.equal(await name().inputValue(),'');assert.equal(await indexField().inputValue(),'')
   await hit(b('Skip this step'),'cancel-check-guide');await guide.waitFor();assert.equal(await guid().inputValue(),'')
   // Explicit authored adds: actual UI and checkpoint; transport/durability fixture only.
   await hit(b('Back'),'go-to-add-playlist');await channels.waitFor()
   await list().fill(authored.playlist);await name().fill('Authored A12 Playlist')
   await hit(b('Add Playlist'),'explicit-add-playlist')
   await p.getByText('Added Sources (1)',{exact:true}).waitFor()
   assert.equal(await list().inputValue(),'');assert.equal(await name().inputValue(),'')
   let f=(await state()).fixture;assert.equal(f.sources.length,1);assert.equal(f.sources[0].url,authored.playlist);assert.equal(f.sources[0].name,'Playlist - Authored A12 Playlist') // exact uniqueImportName(desired, 'Playlist', taken) contract
   await snap('explicit-playlist-receipt')
   await hit(b('Continue'),'continue-saved-playlist');await guide.waitFor();saved=await check('guide');assert.ok(saved.completedSteps.includes('channels'));assert.ok(!saved.unresolvedRequirements.includes('channels'))
   await guid().fill(authored.guide);await hit(b('Add XMLTV Guide'),'explicit-add-guide');await art.waitFor();saved=await check('artwork');assert.ok(saved.completedSteps.includes('guide'))
   await p.waitForFunction(()=>JSON.parse(sessionStorage.getItem('a12.fixture.native.state')||'{}').guides?.length===1)
   f=(await state()).fixture;assert.equal(f.guides.length,1);assert.equal(f.guides[0].url,authored.guide);assert.deepEqual(f.guides[0].playlists,[f.sources[0].id]);assert.deepEqual(f.mappings,[])
   const fBefore=structuredClone(f),trace=(await state()).trace
   assert.equal(trace.filter(x=>x.command==='fetch_playlist').length,1);assert.equal(trace.filter(x=>x.command==='fetch_guide').length,1)
   assert.ok(trace.some(x=>x.command==='fetch_playlist'&&x.operationId));assert.ok(trace.some(x=>x.command==='fetch_guide'&&x.operationId))
   await hit(b('Back'),'saved-guide-back');await guide.waitFor();assert.equal(await guid().inputValue(),'');await p.getByText('Saved TV guides (1)',{exact:true}).waitFor();await snap('explicit-guide-receipt')
   await assertUnsent();assert.deepEqual((await state()).fixture,fBefore)
  }
  assert.deepEqual(errors,[]);assert.deepEqual(blocked.filter(x=>x.type!=='image'||x.search!==''||!presentationImages.has(x.origin+x.pathname)),[],'No unexpected provider, source, draft or other external request even attempted')
  // Separate new disposable context needed for explicit defer. See run instructions below.
  const s=await state();report.observations.push({width,height,mode,documentLifecycle:'actual first and reload',events,shots,blockedPresentationOnly:blocked,setup:s.setup,fixture:s.fixture,trace:s.trace})
 }catch(error){try{await snap('failure')}catch{}report.failures.push({width,mode,error:String(error),events,shots,errors,blocked,terminal:await state().catch(()=>null)});throw error}
 finally{await ctx.close()}
}
}finally{await browser.close();await writeFile(path.join(out,'a12-current.json'),JSON.stringify(report,null,2))}
assert.equal(report.observations.length,widths.length*modes.length);assert.deepEqual(report.failures,[])
