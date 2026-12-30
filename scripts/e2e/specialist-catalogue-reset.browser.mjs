#!/usr/bin/env node
// S02 specialist route matrix: no-match recovery and ownership in isolated sample and authored profiles.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const root = path.resolve(process.env.REPO || '')
const origin = new URL(process.env.KINORA_ORIGIN ?? 'http://invalid.invalid')
const dir = process.env.KINORA_E2E_EVIDENCE_DIR
const expected = process.env.KINORA_E2E_EXPECTED_SHA
const pw = process.env.PW_REQUIRE
assert.ok(origin.hostname === '127.0.0.1' && origin.protocol === 'http:' && origin.pathname === '/' && dir && expected && pw)
const git = (args) => execFileSync('git', args, { cwd: root })
const sha = (body) => createHash('sha256').update(body).digest('hex')
const head = git(['rev-parse','HEAD']).toString().trim()
assert.equal(head, expected)
const delta = sha(git(['diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json','vite.config.*']))
if (process.env.KINORA_REVIEWED_DIFF_SHA) assert.equal(delta, process.env.KINORA_REVIEWED_DIFF_SHA)
else assert.equal(git(['status','--porcelain','--untracked-files=no']).toString(), '')
const index = await readFile(path.join(root, 'dist/index.html'))
const fetched = new Uint8Array(await (await fetch(origin)).arrayBuffer())
assert.equal(sha(fetched), sha(index), 'exact built frontend was not served')
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const red = process.env.KINORA_226_RESET_OLD === '1'
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), red, observations: [], failures: [] }


const exact={
 'src/components/MediaCategoryPage.tsx':red ? 'a1172c2b1dbe6efbbafab0dad54f679c8f5e7e991b918a52484632372388fa1e' : (process.env.KINORA_226_CATALOGUE_SHA ?? '457d7617a0f652d8629e1e159097d2ef43350ce92e531343d67075c29588c095'),
 'src/components/ResourceDetailModal.tsx':'1cecb48ab893566343ed96c0afd2c7305f1206ef7fd52fbbec07e2a7acc1874e',
}
report.sourceChecks={}
for(const [file,want] of Object.entries(exact)){
 const actual=sha(await readFile(path.join(root,file)))
 report.sourceChecks[file]=actual
 assert.equal(actual,want,'Review route-role expectations if this behavior owner changed')
}
const variants=[
 {route:'culture',nav:'Culture & Arts',header:'Art, Culture and Performance',hero:'Art, Culture & Performance',sub:'museums-galleries',publicTitle:'The Metropolitan Museum of Art Open Access API',type:'archive',ownTitle:'Indigo Fixture Museum Index',ownRole:'Public Archive Portal'},
 {route:'nature-science',nav:'Nature & Space',header:'Nature, Science and Space',hero:'Nature, Science & Space',sub:'space-agency-video-archives',publicTitle:'NASA Open Innovation API Portal',type:'dataset',ownTitle:'Cobalt Fixture Observatory Index',ownRole:'Metadata Database'},
 {route:'gaming',nav:'Gaming',header:'Gaming and Interactive Media',hero:'Gaming & Interactive Media',sub:'game-metadata-databases',publicTitle:'Speedrun.com Global Leaderboard API',type:'directory',ownTitle:'Amber Fixture Game Catalogue',ownRole:'External Web Resource'},
]
const owned='fixture_226_owner', guest='fixture_226_guest'
const scope='kinora.personalMediaLibrary.v1', pref='kinora.prefs.v2'
const sentinel='Guest-private illustrative directory'
const widthOnly=Number(process.env.KINORA_226_WIDTH??0)
assert([1440,390].includes(widthOnly),'Run one width per browser process')
const modeOnly=process.env.KINORA_226_PROFILE
assert(['sample','authored'].includes(modeOnly),'Run one profile per browser process')
function seed({version,mode,variants,owned,guest,scope,pref,sentinel}){
 if(location.protocol!=='http:'||location.hostname!=='127.0.0.1')return
 const put=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
 const authored=mode==='authored'
 const id=authored?owned:'default'
 const profile=(id,name,color)=>({id,name,avatarColor:color,avatarIcon:'user',isKids:false,createdAt:1})
 const record=(v,title=v.ownTitle)=>({
  id:'s02-'+v.route+(title===sentinel?'-guest':''),name:title,category:v.route,subcategory:v.sub,provider:'Locally authored fixture',
  description:'A non-playable authored catalogue record for an isolated profile.',
  resourceType:v.type,verificationStatus:'discovered',dateDiscovered:'2025-12-01',lastVerified:'2025-12-01',
  url:'https://s02-offline.fixture.invalid/'+v.route,discoveryUrl:'https://s02-offline.fixture.invalid/'+v.route,
  provides:'Catalogue only',supportedByKinora:false,tags:['personal','catalogue'],
 })
 const library=resources=>({version:1,lastUpdated:1,
  items:Object.fromEntries(resources.map(r=>[r.id,{resourceId:r.id,addedAt:1,isFavourite:false,enabled:true}])),
  customResources:Object.fromEntries(resources.map(r=>[r.id,r])),
 })
 localStorage.setItem('kinora.version.v1',version)
 if(localStorage.getItem('kinora.active_profile.v1')===null)localStorage.setItem('kinora.active_profile.v1',id)
 put('kinora.profiles.v1',authored?[profile(owned,'Authored S02 Owner','#8b3050'),profile(guest,'Authored S02 Guest','#285187')]:[profile('default','Isolated S02 Sample','#a62e45')])
 put(pref+(authored?'.'+owned:''),{demoMode:!authored,viewMode:'desktop',layoutMode:'standard',sidebarCollapsed:false,refreshSchedule:'manual',contextualGuidance:false,soundFeedback:false})
 put('kinora.onboarding.v2'+(authored?'.'+id:''),{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
 put('kinora.whats_new_seen.v2.'+id,{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
 put('kinora.sidebar.sections.v2',{live:true,'movies-series':true,discover:false})
 if(authored){
  put(scope+'.'+owned,library(variants.map(v=>record(v))))
  put(scope+'.'+guest,library([record(variants[0],sentinel)]))
 }
}
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),args:binary?.args,headless:true})
try{
 for(const [w,h] of [[1440,900],[390,844]].filter(([w])=>!widthOnly||widthOnly===w)){
  for(const mode of ['sample','authored'].filter(m=>modeOnly==='both'||modeOnly===m)){
   const authored=mode==='authored'
   const context=await browser.newContext({viewport:{width:w,height:h},hasTouch:w===390,reducedMotion:'reduce',serviceWorkers:'block'})
   const page=await context.newPage()
   page.setDefaultTimeout(12000)
   const errors=[],network=[],popups=[],records=[]
   page.on('pageerror',e=>errors.push(e.message))
   page.on('popup',p=>popups.push(p.url()))
   const hit=target=>w===390?target.tap():target.press('Enter')
   const main=page.locator('#main')
   const heading=(name,l=main)=>l.getByRole('heading',{name,exact:true})
   const button=(name,l=page)=>l.getByRole('button',{name,exact:true})
   const read=()=>page.evaluate(({scope,pref,owned,guest})=>({
    selected:localStorage.getItem('kinora.active_profile.v1'),
    mode:JSON.parse(localStorage.getItem(pref+(localStorage.getItem('kinora.active_profile.v1')==='default'?'':'.'+owned)))?.demoMode,
    privateOwner:localStorage.getItem(scope+'.'+owned),
    privateGuest:localStorage.getItem(scope+'.'+guest),
   }),{scope,pref,owned,guest})
   const cardNames=()=>main.locator('.media-result-section .res-card-name').evaluateAll(nodes=>nodes.map(n=>n.textContent.trim()))
   const take=(route,state)=>page.screenshot({path:path.join(dir,w+'-'+mode+'-'+route+'-'+state+'.png'),animations:'disabled'})
   const noSpill=async()=>{
    const box=await page.evaluate(()=>({w:document.documentElement.clientWidth,sw:document.documentElement.scrollWidth,main:document.querySelectorAll('main#main').length}))
    assert.equal(box.main,1);assert.ok(box.sw<=box.w+1,JSON.stringify(box))
    return box
   }
   try{
    await context.route('**/*',r=>{
     const u=new URL(r.request().url())
     if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return r.continue()
     network.push({host:u.hostname,type:r.request().resourceType()})
     return r.abort()
    })
    await context.addInitScript(seed,{version,mode,variants,owned,guest,scope,pref,sentinel})
    // Anchors the mode with an actual pre-existing sample title, not only a localStorage boolean.
    await page.goto(new URL('/movies/low-orbit',origin).href)
    await heading(authored?'Movie Unavailable in Personal Sources':'Low Orbit').waitFor()
    if(authored)assert.equal(await heading('Low Orbit').count(),0)
    const baseline=await read()
    assert.equal(baseline.selected,authored?owned:'default')
    assert.equal(baseline.mode,!authored)
    if(authored){
     assert.deepEqual(Object.values(JSON.parse(baseline.privateOwner).customResources).map(x=>x.name),variants.map(x=>x.ownTitle))
     assert.deepEqual(Object.values(JSON.parse(baseline.privateGuest).customResources).map(x=>x.name),[sentinel])
    }else{
     assert.equal(baseline.privateOwner,null);assert.equal(baseline.privateGuest,null)
    }
    // Normal Home shell is the first navigation owner; no direct specialist URL bypass.
    await page.goto(new URL('/',origin).href)
    const homeHero=main.locator('[data-tour="home-featured"]')
    await homeHero.waitFor()
    const homeHeading=homeHero.getByRole('heading',{level:1})
    await homeHeading.waitFor()
    const homeTitle=(await homeHeading.innerText()).trim()
    assert.ok(homeTitle,'The completed sample/profile setup must mount a real Home hero')
    const homeTabs=homeHero.getByRole('tablist',{name:'Hero slides',exact:true}).getByRole('tab')
    const homeSlideCount=await homeTabs.count()
    assert.ok(homeSlideCount===0||homeSlideCount>=2,'Home omits carousel controls unless multiple slides exist')
    let homeInteraction='no carousel controls for this profile’s available Home content'
    if(homeSlideCount>1){
     const before=await homeTabs.evaluateAll(tabs=>tabs.findIndex(tab=>tab.getAttribute('aria-selected')==='true'))
     assert.ok(before>=0,'Home hero has one selected slide')
     await hit(button('Next slide',homeHero))
     const expectedSlide=(before+1)%homeSlideCount
     await page.waitForFunction(expected=>{
      const tabs=[...document.querySelectorAll('[data-tour="home-featured"] [role="tablist"][aria-label="Hero slides"] [role="tab"]')]
      return tabs.findIndex(tab=>tab.getAttribute('aria-selected')==='true')===expected
     },expectedSlide)
     homeInteraction=`trusted Next slide selected ${expectedSlide+1}/${homeSlideCount}`
    }
    const homeRoute={path:'/',heading:homeTitle,slideCount:homeSlideCount,interaction:homeInteraction}
    await take('home','hero')
    for(const v of variants){
     const nav=w===390?page.getByRole('dialog',{name:'Navigation menu',exact:true}):page.locator('aside.sidebar')
     if(w===390){await hit(button('Open menu'));await nav.waitFor()}
     const group=button('Discover',nav)
     await group.waitFor()
     if(await group.getAttribute('aria-expanded')!=='true')await hit(group)
     const routeLink=nav.getByRole('link',{name:v.nav,exact:true})
     await routeLink.waitFor()
     assert.equal(await routeLink.getAttribute('href'),'/'+v.route)
     await hit(routeLink)
     await page.waitForURL(new URL('/'+v.route,origin).href)
     if(w===390)await nav.waitFor({state:'hidden'})
     await heading(v.header).waitFor();await heading(v.hero).waitFor()
     const search=main.getByRole('searchbox',{name:'Search media and sources',exact:true})
     await search.waitFor()
     const groupFilter=main.getByRole('radiogroup',{name:'View filter',exact:true})
     const all=groupFilter.getByRole('radio',{name:'All results',exact:true})
     const saved=groupFilter.getByRole('radio',{name:authored?'Saved (1)':'Saved (0)',exact:true})
     await main.getByRole('heading',{name:/^Discovery sources/}).waitFor()
     const initial=await cardNames()
     assert.ok(initial.includes(v.publicTitle))
     assert.equal(initial.includes(v.ownTitle),authored)
     assert.ok(!initial.includes(sentinel))
     for(const other of variants.filter(x=>x.route!==v.route))assert.ok(!initial.includes(other.ownTitle))
     assert.equal(await all.getAttribute('aria-checked'),'true')
     await search.fill('NoMatchS02Q92840')
     await heading('No resources match your filters').waitFor()
     assert.deepEqual(await cardNames(),[])
     assert.equal(await main.getByRole('heading',{name:/^Direct media/}).count(),0)
     const narrow=await noSpill()
     await take(v.route,'no-match')
     const reset=button('Reset all filters',main)
     await hit(reset)
     await main.getByRole('heading',{name:/^Discovery sources/}).waitFor()
     assert.equal(await search.inputValue(),'')
     assert.equal(await all.getAttribute('aria-checked'),'true')
     assert.deepEqual(await cardNames(),initial,'Reset restores the same ordered, route-owned results')
     const resetFocus=await page.evaluate(()=>({tag:document.activeElement?.tagName,aria:document.activeElement?.getAttribute('aria-label'),className:document.activeElement?.className}))
     if(red)assert.equal(resetFocus.tag,'BODY')
     else {
      const stableFilters=main.getByRole('group',{name:'Catalogue filters',exact:true})
      assert.equal(await stableFilters.evaluate(el=>el===document.activeElement),true)
      if(w===1440){
       await page.keyboard.press('Tab')
       assert.equal(await search.evaluate(el=>el===document.activeElement),true)
      }
     }
     await hit(saved)
     if(authored){
      await main.getByRole('heading',{name:/^Saved discovery sources/}).waitFor()
      assert.deepEqual(await cardNames(),[v.ownTitle])
     }else{
      await heading('Nothing saved in this category').waitFor()
      assert.deepEqual(await cardNames(),[])
      await hit(button('Browse all results',main))
      await main.getByRole('heading',{name:/^Discovery sources/}).waitFor()
      assert.deepEqual(await cardNames(),initial)
     }
     const name=authored?v.ownTitle:v.publicTitle
     const inspect=button('Open details for '+name,main)
     await inspect.waitFor()
     await take(v.route,'recovered')
     await hit(inspect)
     assert.ok(!(await page.locator('video,audio').evaluateAll(els=>els.some(el=>!el.paused&&el.readyState>0))))
     const dialog=page.getByRole('dialog',{name,exact:true})
     await dialog.waitFor()
     const role=(await dialog.locator('.res-cap-pill').innerText()).trim()
     const provenance=(await dialog.locator('.res-provenance-pill').innerText()).trim()
     assert.equal(role,authored?v.ownRole:'Metadata Database')
     assert.equal(provenance,authored?'PERSONAL SOURCE':'METADATA ONLY')
     assert.equal(await dialog.getByRole('button',{name:/^(Play Stream|Open Book Reader|Browse OPDS Catalogue)$/i}).count(),0)
     // Inspect confirmation only, never call Verify or Open in Browser.
     const external=dialog.getByRole('button',{name:/^Open Resource Portal/})
     await hit(external)
     const confirmation=page.getByRole('dialog',{name:'Open External Resource?',exact:true})
     await confirmation.waitFor()
     await hit(button('Cancel',confirmation))
     await confirmation.waitFor({state:'hidden'})
     await dialog.waitFor()
     assert.equal(await external.evaluate(el=>el===document.activeElement),true)
     if(w===390)await hit(button('Close',dialog))
     else await page.keyboard.press('Escape')
     await dialog.waitFor({state:'hidden'})
     assert.equal(await inspect.evaluate(el=>el===document.activeElement),true)
     assert.equal(new URL(page.url()).pathname,'/'+v.route)
     await noSpill()
     assert.deepEqual(await read(),baseline,'Read-only browse and dismiss must not alter Owner or Guest data')
     records.push({route:v.route,mode,w,initialCount:initial.length,selectedTitle:name,role,provenance,narrow,restoredAfterReset:true,resetFocus,profileDataUnchanged:true})
    }
    let profileSwitchRoute=null
    if(authored){
     const switchProfile=async(from,to,id)=>{
      await hit(button('Profile: '+from))
      const menu=page.getByRole('menu',{name:'Profile Switcher',exact:true})
      await menu.waitFor()
      await hit(menu.getByRole('menuitem',{name:to,exact:true}))
      await page.waitForFunction(id=>localStorage.getItem('kinora.active_profile.v1')===id,id)
      await button('Profile: '+to).waitFor()
     }
     await switchProfile('Authored S02 Owner','Authored S02 Guest',guest)
     await page.waitForFunction(title=>![...document.querySelectorAll('.media-result-section .res-card-name')].some(n=>n.textContent.trim()===title),variants[2].ownTitle)
     const guestAll=main.getByRole('radiogroup',{name:'View filter',exact:true}).getByRole('radio',{name:'All results',exact:true})
     if(await guestAll.getAttribute('aria-checked')!=='true')await hit(guestAll)
     await guestAll.waitFor({state:'visible'})
     await page.waitForFunction(()=>[...document.querySelectorAll('[role="radiogroup"][aria-label="View filter"] [role="radio"][aria-checked="true"]')].some(r=>r.textContent.trim()==='All results'))
     await main.getByRole('heading',{name:/^Discovery sources/}).waitFor()
     const guestGaming=await cardNames()
     assert.ok(guestGaming.includes(variants[2].publicTitle))
     assert.ok(!guestGaming.includes(variants[2].ownTitle),'The owner-only Gaming entry must not leak into Guest')
     const profileNav=w===390?page.getByRole('dialog',{name:'Navigation menu',exact:true}):page.locator('aside.sidebar')
     if(w===390){await hit(button('Open menu'));await profileNav.waitFor()}
     const discover=button('Discover',profileNav)
     if(await discover.getAttribute('aria-expanded')!=='true')await hit(discover)
     const cultureLink=profileNav.getByRole('link',{name:'Culture & Arts',exact:true})
     await hit(cultureLink)
     await page.waitForURL(new URL('/culture',origin).href)
     if(w===390)await profileNav.waitFor({state:'hidden'})
     await heading('Art, Culture and Performance').waitFor()
     await hit(main.getByRole('radiogroup',{name:'View filter',exact:true}).getByRole('radio',{name:'Saved (1)',exact:true}))
     await main.getByRole('heading',{name:/^Saved discovery sources/}).waitFor()
     assert.deepEqual(await cardNames(),[sentinel],'Guest sees only the Guest-owned Culture entry')
     await switchProfile('Authored S02 Guest','Authored S02 Owner',owned)
     await page.waitForFunction(title=>[...document.querySelectorAll('.media-result-section .res-card-name')].some(n=>n.textContent.trim()===title),variants[0].ownTitle)
     await main.getByRole('heading',{name:/^Saved discovery sources/}).waitFor()
     assert.deepEqual(await cardNames(),[variants[0].ownTitle],'Returning Owner sees only the Owner-owned Culture entry')
     assert.ok(!(await cardNames()).includes(sentinel))
     assert.deepEqual(await read(),baseline,'Profile overlay switching changes active owner only and preserves both authored catalogs')
     profileSwitchRoute={from:owned,to:guest,roundTrip:true,guestCulture:[sentinel],ownerCulture:[variants[0].ownTitle]}
    }
    const watchBefore=await read()
    const watchPath='/watch/s02-missing-reference'
    await page.goto(new URL(watchPath,origin).href)
    await heading('Nothing to play here').waitFor()
    assert.equal(new URL(page.url()).pathname,watchPath)
    assert.match(await main.innerText(),/does not point to anything in the current catalogue/i)
    assert.equal(await page.locator('video,audio').count(),0)
    assert.deepEqual(await read(),watchBefore,'An unresolved Player route must not mutate sample or profile-owned discovery data')
    const watchRoute={path:watchPath,state:'Nothing to play here',mediaElements:0,profileDataUnchanged:true}
    await take('watch','unresolved-reference')
    // Image previews from the static directory may attempt artwork EGRESS: all were aborted before request.
    // Checks/assets never turn into a provider API, media fetch, cross-origin document, or popup.
    assert.deepEqual(network.filter(r=>r.type!=='image'),[])
    assert.deepEqual(popups,[]);assert.equal(context.pages().length,1)
    assert.deepEqual(errors,[])
    report.observations.push({w,mode,home:homeRoute,profileSwitch:profileSwitchRoute,watch:watchRoute,records,blockedArtworkHosts:[...new Set(network.map(x=>x.host))],allowedProviderRequests:0})
   }catch(error){
    await take('matrix','failure').catch(()=>{})
    report.failures.push({w,mode,error:error.stack??String(error),errors,records,network,popups})
   }finally{await context.close()}
  }
 }
}finally{
 await browser.close()
 await writeFile(path.join(dir,'receipt-226-specialist.json'),JSON.stringify(report,null,2)+'\n')
}
console.log(JSON.stringify(report))
assert.equal(report.observations.length,(widthOnly?1:2)*(modeOnly==='both'?2:1))
assert.ok(report.observations.every(row=>row.records.length===variants.length))
assert.deepEqual(report.failures,[])
