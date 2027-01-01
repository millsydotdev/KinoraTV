#!/usr/bin/env node
// S02 scoped browser production route/state replay. All media is authored locally.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {profileSnapshotUnchanged,profileStateSha256} from './education-language-profile-binding.mjs'
const root=fileURLToPath(new URL('../../',import.meta.url))
const stamp=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
assert.equal(stamp,process.env.KINORA_E2E_EXPECTED_SHA)
const routeCensus=JSON.parse(execFileSync(process.execPath,[path.join(root,'scripts/p01-route-census.mjs')],{cwd:root,encoding:'utf8'}))
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const index=await readFile(path.resolve(root,process.env.KINORA_226_DIST_INDEX??'dist/index.html'))
assert.deepEqual(Buffer.from(await (await fetch(origin+'/education')).arrayBuffer()),index)
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const output=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(output)
await mkdir(output,{recursive:true})
const fixtureDir=process.env.KINORA_226_HLS_DIR
assert.ok(fixtureDir,'Point to the authored HLS directory used by the C19 browser fixture')
const fixture=new Map()
for(const name of await readdir(fixtureDir)){
 if(/^A-[\w-]+\.(?:m3u8|mp4|m4s)$/.test(name))fixture.set(name,await readFile(path.join(fixtureDir,name)))
}
assert.ok(fixture.has('A-master.m3u8')&&fixture.has('A-video.m3u8')&&fixture.has('A-video-00.m4s'))
const req=createRequire(path.resolve(root,process.env.KINORA_BROWSER_PACKAGE??'../browser-tools/package.json'))
const {chromium}=req('playwright-core'), packed=process.env.KINORA_CHROMIUM?null:req('@sparticuz/chromium')
const binary=packed?.default??packed
const browser=await chromium.launch({headless:true,chromiumSandbox:Boolean(process.env.KINORA_CHROMIUM),args:binary?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath()})
const streamPath='/__kinora_226_authored_lesson__/'
const file=origin+streamPath+'A-master.m3u8'
const opaque="d".repeat(32),streamOwner='http://kstream.localhost',streamHandle=streamOwner+'/'+opaque
const providerTitle='Forvo Pronunciation Dictionary API'
const stateKey='kinora.personalMediaLibrary.v1'
const headline='Authored microscope lesson'
const disabledTitle='Disabled forest lesson'
const omittedTitle='Unrelated language directory'
const reports=[], failures=[]
const scenes=[
 {width:1440,height:900,style:'spatial',profile:'owner'},
 {width:390,height:844,style:'classic',profile:'owner'},
 {width:1440,height:900,style:'classic',profile:'empty'},
 {width:390,height:844,style:'spatial',profile:'child'},
]
const only=process.env.KINORA_226_EDUCATION_SCENE
assert.ok(!only||scenes.some(sc=>only===String(sc.width)+'-'+sc.profile))
const version=JSON.parse(await readFile(path.join(root,'package.json'))).version
try{
 for(const scene of scenes.filter(sc=>!only||only===String(sc.width)+'-'+sc.profile)){
  const {width,height,style,profile}=scene, touch=width===390
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage(), captures=[],network=[],foreign=[],faults=[],popups=[]
  const key=profile==='child'?'curated-child':'default'
  const profileSnapshot=()=>page.evaluate(({key,stateKey})=>({
   activeProfileId:localStorage.getItem('kinora.active_profile.v1'),
   profiles:localStorage.getItem('kinora.profiles.v1'),
   defaultState:localStorage.getItem(stateKey),
   childState:localStorage.getItem(stateKey+'.curated-child'),
   defaultPreferences:localStorage.getItem('kinora.prefs.v2'),
   childPreferences:localStorage.getItem('kinora.prefs.v2.curated-child'),
   defaultOnboarding:localStorage.getItem('kinora.onboarding.v2'),
   childOnboarding:localStorage.getItem('kinora.onboarding.v2.curated-child'),
  }),{key,stateKey})
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>faults.push(e.message))
  page.on('popup',p=>popups.push(p.url()))
  const hit=el=>touch?el.tap():el.press('Enter')
  const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
  const main=page.locator('#main')
  const shot=async state=>{
   const filename=width+'-'+style+'-'+profile+'-'+state+'.png'
   const bytes=await page.screenshot({path:path.join(output,filename),animations:'disabled'})
   captures.push({state,filename,sha256:hash(bytes),profileId:key,profileStateSha256:profileStateSha256(await profileSnapshot())})
  }
  const noSpill=async()=>{
   await page.evaluate(()=>document.fonts.ready)
   const bounds=await page.evaluate(()=>({count:document.querySelectorAll('main#main').length,viewport:document.documentElement.clientWidth,content:document.documentElement.scrollWidth}))
   assert.equal(bounds.count,1)
   assert.ok(bounds.content<=bounds.viewport+1,JSON.stringify(bounds))
  }
  const go=async(name,to)=>{
   const nav=touch?page.getByRole('dialog',{name:'Navigation menu',exact:true}):page.locator('aside.sidebar')
   if(touch){await hit(button('Open menu'));await nav.waitFor()}
   const group=button('Discover',nav)
   if(await group.getAttribute('aria-expanded')!=='true')await hit(group)
   const link=nav.getByRole('link',{name,exact:true})
   assert.equal(await link.getAttribute('href'),to)
   await hit(link)
   await page.waitForURL(u=>u.origin===origin&&u.pathname===to)
   if(touch)await nav.waitFor({state:'hidden'})
  }
  try{
   await ctx.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin===streamOwner){
     const name=url.href===streamHandle?'A-master.m3u8':url.pathname.slice(1)
     const bytes=fixture.get(name)
     network.push({name,valid:Boolean(bytes)})
     return route.fulfill(bytes?{status:200,body:bytes,headers:{'Access-Control-Allow-Origin':origin,'Cache-Control':'no-store'},contentType:name.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp4'}:{status:404})
    }
    if(url.origin===origin&&url.pathname.startsWith(streamPath))throw new Error('The lesson must use the owned stream admission, not a direct web fetch.')
    if(url.origin===origin||url.protocol==='data:'||url.protocol==='blob:')return route.continue()
    if(route.request().resourceType()!=='image')foreign.push(route.request().resourceType())
    return route.abort()
   })
   await ctx.addInitScript(({origin,style,profile,key,stateKey,file,streamHandle,headline,disabledTitle,omittedTitle,version})=>{
    if(location.origin!==origin)return
    if(profile==='owner'){
     window.isTauri=true
     window.kinora226Admissions=[]
     window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
     window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:value=>value,
      async invoke(command,args={}){
       if(command==='load_sources')return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
       if(command==='app_info')return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
       if(command==='get_platform_mode')return{mode:'desktop',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
       if(command==='get_local_libraries'||command==='get_downloads')return []
       if(command==='open_stream'){
        if(args.url!==file)throw new Error('Unexpected fixture admission')
        window.kinora226Admissions.push(args.url)
        return{url:streamHandle,session:226,format:'hls'}
       }
       return null
      }}
    }
    if(localStorage.getItem('kinora.226-education-seed'))return
    const set=(key,value)=>localStorage.setItem(key,JSON.stringify(value))
    localStorage.setItem('kinora.226-education-seed','1')
    localStorage.setItem('kinora.version.v1',version)
    const personas=[{id:'default',name:'Fixture Adult',isKids:false,avatarIcon:'user',avatarColor:'#235c76',createdAt:1},{id:'curated-child',name:'Fixture Child',isKids:true,avatarIcon:'user',avatarColor:'#574576',createdAt:2}]
    set('kinora.profiles.v1',personas)
    localStorage.setItem('kinora.active_profile.v1',key)
    const modePrefs={demoMode:profile==='empty',keepHistory:false,sidebarCollapsed:false,refreshSchedule:'manual',contextualGuidance:false,soundFeedback:false,viewMode:'desktop',layoutMode:'standard',...(style==='classic'?{material:{preset:'matte',values:{tier:'solid'}}}:{})}
    set('kinora.prefs.v2'+(key==='default'?'':'.'+key),modePrefs)
    for(const p of personas){
     set('kinora.onboarding.v2'+(p.id==='default'?'':'.'+p.id),{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
     set('kinora.whats_new_seen.v2.'+p.id,{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    }
    set('kinora.sidebar.sections.v2',{discover:false})
    const lesson=(id,name)=>({id,name,category:'education',subcategory:'Laboratory topics',resourceType:'stream',playbackType:'hls',url:file,playbackUrl:file,provider:'Locally authored verification media',description:'A fixture lesson from a saved source, not a featured public course.',provides:'One lesson video',verificationStatus:'discovered',dateDiscovered:'2026-12-01',lastVerified:'2026-12-01',supportedByKinora:true,tags:['kinora-education-hls-lesson']})
    const owned=lesson('s02-lesson-enabled',headline), disabled=lesson('s02-lesson-disabled',disabledTitle)
    const directory={id:'s02-language-directory',name:omittedTitle,category:'language',subcategory:'language-metadata-catalogues',resourceType:'api',url:'https://language.fixture.invalid/',provider:'Local fixture owner',description:'Metadata only.',provides:'A directory, no playback',verificationStatus:'discovered',dateDiscovered:'2026-12-01',supportedByKinora:false,tags:['catalogue']}
    const seed=resources=>({version:1,lastUpdated:1,items:Object.fromEntries(resources.map(r=>[r.id,{resourceId:r.id,addedAt:1,isFavourite:false,enabled:r.id!==disabled.id,customResource:r}])),customResources:Object.fromEntries(resources.map(r=>[r.id,r]))})
    set(stateKey,seed(profile==='empty'?[]:[owned,disabled,directory]))
    set(stateKey+'.curated-child',seed([owned,disabled]))
   },{origin,style,profile,key,stateKey,file,streamHandle,headline,disabledTitle,omittedTitle,version})
   await page.goto(origin+'/')
   await page.waitForFunction(mode=>document.documentElement.dataset.materialStyle===mode,style==='classic'?'solid':'optical')
   const before=await profileSnapshot()
   assert.equal(before.activeProfileId,key,'the synthetic active profile must match this scene')
   await go('Education','/education')
   const lessons=main.getByRole('region',{name:'My lessons',exact:true})
   await lessons.waitFor()
   await noSpill()
   assert.equal(await lessons.getByText(disabledTitle,{exact:true}).count(),0)
   assert.equal(await lessons.getByText(omittedTitle,{exact:true}).count(),0)
   const watch=lessons.getByRole('link',{name:'Watch '+headline,exact:true})
   const add=lessons.getByRole('link',{name:'Add lesson',exact:true})
   if(profile==='owner'){
    await lessons.getByRole('heading',{name:'Laboratory topics',exact:true}).waitFor()
    assert.equal(await watch.count(),1)
    assert.equal(await add.getAttribute('href'),'/sources/add?kind=custom&lesson=1')
    assert.deepEqual(network,[])
    await shot('owned-fold')
    await hit(watch)
    await page.waitForURL(u=>decodeURIComponent(u.pathname)==='/watch/education-lesson:s02-lesson-enabled')
    await page.waitForFunction(()=>{
     const video=document.querySelector('video')
     return video&&video.readyState>=2&&video.currentTime>.18&&!video.paused
    })
    const first=await page.locator('video').evaluate(v=>v.currentTime)
    await page.waitForFunction(t=>(document.querySelector('video')?.currentTime??0)>t+.15,first)
    assert.ok(network.some(e=>e.name==='A-master.m3u8')&&network.some(e=>e.name.endsWith('.m4s')))
    assert.ok(network.every(e=>e.valid))
    assert.deepEqual(await page.evaluate(()=>window.kinora226Admissions),[file])
    await shot('decoded-owned-playback')
    await page.goBack()
    await lessons.waitFor()
    await watch.waitFor()
   }else if(profile==='empty'){
    await lessons.getByText(/^No lesson videos yet/).waitFor()
    assert.equal(await watch.count(),0)
    assert.equal(await add.getAttribute('href'),'/sources/add?kind=custom&lesson=1')
    assert.deepEqual(network,[])
    await shot('empty-lesson-library')
   }else{
    await lessons.getByText('User-added lesson videos are not available on this profile.',{exact:true}).waitFor()
    assert.equal(await watch.count(),0)
    assert.equal(await add.count(),0)
    assert.deepEqual(network,[])
    await shot('child-restricted-lessons')
   }
   let language=false
   if(profile!=='child'){
    await go('Languages','/language')
    await main.getByRole('heading',{name:'Language & International Media',exact:true}).waitFor()
    await noSpill()
    const inspect=button('Open details for '+providerTitle,main)
    await hit(inspect)
    const details=page.getByRole('dialog',{name:providerTitle,exact:true})
    await details.waitFor()
    assert.match((await details.locator('.res-cap-pill').innerText()).trim(),/Metadata Database/)
    assert.equal(await details.getByRole('button',{name:/^(Play Stream|Open Book Reader|Browse OPDS Catalogue)$/i}).count(),0)
    const portal=details.getByRole('button',{name:/^Open Resource Portal/})
    const beforePortal=network.length
    await hit(portal)
    const confirm=page.getByRole('dialog',{name:'Open External Resource?',exact:true})
    await confirm.waitFor()
    await shot('language-portal-confirm-not-opened')
    await hit(button('Cancel',confirm))
    await confirm.waitFor({state:'hidden'})
    assert.equal(await portal.evaluate(node=>document.activeElement===node),true)
    if(touch)await hit(button('Close',details))
    else await page.keyboard.press('Escape')
    await details.waitFor({state:'hidden'})
    assert.equal(network.length,beforePortal,'A directory route may not request an authored playback fixture')
    language=true
   }
   const after=await profileSnapshot()
   assert.equal(profileSnapshotUnchanged(before,after),true,'both default and child profile buckets must remain unchanged throughout this scene')
   assert.deepEqual(popups,[])
   assert.deepEqual(foreign,[])
   assert.deepEqual(faults,[])
   const stateSha=profileStateSha256(before)
   assert.ok(captures.every(capture=>capture.profileId===key&&capture.profileStateSha256===stateSha),'every screenshot must bind to the unchanged synthetic active-profile state')
   reports.push({...scene,language,captures,lessonNetwork:network,nativeBridgeFixture:profile==='owner',profileDataUnchanged:true,profileBinding:{syntheticFixture:true,activeProfileId:key,stateSha256:stateSha,unchangedDuringScene:true}})
  } catch(error){
   await shot('failure').catch(()=>{})
   failures.push({...scene,route:page.url(),error:error.stack??String(error),foreign,faults,network,captures})
  } finally {await ctx.close()}
 }
} finally {
 await browser.close()
  const result={stamp,staticRouteEntryCount:routeCensus.routeDeclarationCount,indexSha256:hash(index),authoredManifestSha256:hash(fixture.get('A-master.m3u8')),reports,failures}
 await writeFile(path.join(output,'226-education-language.json'),JSON.stringify(result,null,2)+'\n')
 console.log(JSON.stringify(result))
}
assert.deepEqual(failures,[])
assert.equal(reports.length,only?1:scenes.length)
