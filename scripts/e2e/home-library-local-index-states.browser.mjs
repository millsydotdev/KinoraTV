import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import path from 'node:path'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const revision = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
const baseline = '86b36f661e7524221b679a216c83949665db7cd9'
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA ?? baseline)
const guards = {
  'src/screens/Home.tsx':'fe9595ab4cffc7dd852abe1064aa34391bb9a1fc',
  'src/screens/Home.css':'d7990e8ca39bac054f0a4a7e908e37aad393ad90',
  'src/screens/Library.tsx':'c2f787ecce5adef79f9d0e3b5467263b25d333f8',
  'src/screens/LocalMediaTab.tsx':'f36306e547da263715d9263a280343c0ef58a2d8',
  'src/screens/LocalMediaTab.css':'40fae7865c2fe57e5eccbfff8dca7bd85e35f14d',
  'src/lib/homeFeed.ts':'bfc627017618de0355113d02d638b25361d39679',
  'src/state/localMedia.tsx':'ff3416e1e0e5811084b41f68bb691bdf03309252',
  'src/lib/native.ts':'e69288fcc8c8114d4cd4ec303c08d2424f0fcb28',
}
for (const [file,want] of Object.entries(guards))
  assert.equal(execFileSync('git',['rev-parse',baseline+':'+file],{encoding:'utf8'}).trim(),want,file)
const delta = sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
const mode = process.env.KINORA_097_INDEX_STATES_MODE ?? 'red'
assert.ok(['red','green'].includes(mode))
const red = mode === 'red'
if (red) assert.equal(revision,baseline,'Only run the old-behavior witness on the exact baseline')
if (!red) assert.match(process.env.KINORA_097_REVIEWED_DIFF ?? '',/^[a-f0-9]{64}$/)
assert.equal(delta,red ? sha('') : process.env.KINORA_097_REVIEWED_DIFF)
const index = sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const origin = new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const evidence = process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(evidence)
mkdirSync(evidence,{recursive:true})
const width = Number(process.env.KINORA_097_INDEX_STATES_WIDTH)
assert.ok([1440,390].includes(width))
const touch = width===390, height = touch ? 844 : 900
const require = createRequire(path.join(path.resolve(process.env.KINORA_BROWSER_TOOLS),'package.json'))
const {chromium}=require('playwright-core')
const pkg=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const bin=pkg?.default??pkg
const version=JSON.parse(readFileSync('package.json','utf8')).version
const cases = [
  {id:'lm_Local097Owned',title:'Owned Heather Beacon',withArt:false},
]
const app = await chromium.launch({headless:true,args:bin?.args.filter(x=>x!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
try {
  const context = await app.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  await context.route('**/*',route=>{
    const url=route.request().url()
    return url.startsWith('data:')||url.startsWith('blob:'+origin+'/')||new URL(url).origin===origin ? route.continue():route.abort()
  })
  await context.addInitScript(({version,cases})=>{
    if(location.hostname!=='127.0.0.1')return
    const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',soundFeedback:false,contextualGuidance:false})
    const libraryId='home-owned-097', ownDir='/private-fixture-not-for-ui/owned-home'
    const library={id:libraryId,mediaType:'movies',name:'Owned Home Films',folders:[ownDir],lastScannedAt:1,autoScan:false,scanIntervalHours:24}
    const empty={movies:[],series:[],music:[],totalMediaBytes:0}
    const movies=cases.map((c,i)=>({id:c.id,libraryId,title:c.title,filePath:ownDir+'/'+c.id+'.mp4',year:2013+i,
      edition:null,resolution:'1080p',container:'mp4',fileSizeBytes:4096+i,durationSecs:90,artPath:c.withArt?ownDir+'/'+c.id+'.png':null,
      backdropPath:null,discoveredAt:1,modifiedAt:2,subtitles:[]}))
    const callbacks=new Map(), subscriptions=new Map()
    let sequence=0
    const watcher='kinora:local_media_changed'
    const state=window.own097={
      reads:0, catalogues:[], unwanted:[], settlements:[], events:0,
      subscribed:()=>[...subscriptions.values()].some(s=>s.event===watcher),
      notify(){
        const active=[...subscriptions.entries()].filter(([,s])=>s.event===watcher)
        if(active.length!==1)throw Error('Expected one actual mounted local watcher, found '+active.length)
        const [[id,sub]]=active
        const cb=callbacks.get(sub.handler)
        if(!cb)throw Error('Native event bridge has no app handler')
        state.events++
        cb({id,event:watcher,payload:[{libraryId,itemsIndexed:1,itemsRemoved:0,errors:[],durationMs:1}]})
      },
      catalogue(answer){
        const next=state.catalogues.shift()
        if(!next)throw Error('Missing actual catalogue request')
        state.settlements.push(answer)
        if(answer==='refused')next.reject({message:'/proof-refusal-only/private-ipc-detail',code:'unavailable'})
        else next.resolve(answer==='empty'?empty:{...empty,movies,totalMediaBytes:4096})
      },

    }
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(_event,id){subscriptions.delete(id)}}
    window.__TAURI_INTERNALS__={
      metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
      transformCallback(fn,once){const id=++sequence; callbacks.set(id,once?value=>{callbacks.delete(id);fn?.(value)}:fn);return id},
      unregisterCallback(id){callbacks.delete(id)},convertFileSrc:x=>x,
      async invoke(cmd,args){
        switch(cmd){
          case 'app_info':return {name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
          case 'get_platform_mode':return {mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
          case 'load_sources':return {sources:[],guides:[],mappings:[],xtreamSources:[]}
          case 'get_local_libraries':return [library]
          case 'get_storage_volumes_info':return {volumes:[],totalDiskBytes:0,availableDiskBytes:0}
          case 'get_local_media_catalogue':
            state.reads++
            return await new Promise((resolve,reject)=>state.catalogues.push({resolve,reject}))
          case 'load_local_media_artwork':return null; // no artwork authority or assertions in this operator
          case 'plugin:event|listen':{const id=++sequence;subscriptions.set(id,{event:args.event,handler:args.handler});return id}
          case 'plugin:event|unlisten':subscriptions.delete(args.eventId);return null
          case 'check_local_media_changes': case 'dvr_get_recordings': case 'dvr_get_rules': case 'get_downloads':return []
          case 'open_stream': case 'open_local_media_stream': case 'scan_local_library': case 'save_local_library':
            state.unwanted.push(cmd);throw Error('Read-only Home proof must not start this action')
          default:return null
        }
      }
    }
  },{version,cases})
  const page = await context.newPage(), errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(9000)
  const response=await page.goto(origin+'/library?tab=local',{waitUntil:'domcontentloaded'})
  assert.ok(response?.ok())
  assert.equal(sha(await response.body()),index)
  const openedAt=await page.evaluate(()=>performance.timeOrigin)
  const nav=page.getByRole('navigation',{name:'Primary navigation',exact:true})
  const hit=el=>touch?el.tap():el.press('Enter')
  const heading=page.getByRole('heading',{name:'Local Media Folders',exact:true})
  const localTab=page.getByRole('tab',{name:'Local Media',exact:true})
  const home=page.locator('.home-hero-cinematic')
  const rail=page.locator('section[data-rail-id="trending-popular"]')
  const archive=rail.locator('a.card-poster[href^="/movies/"]').first()
  const indexSection=page.locator('section.indexed-media-section')
  const scope=name=>page.locator('[data-local-index-scope="'+name+'"]')
  const retry=name=>scope(name).getByRole('button',{name:'Refresh local video titles',exact:true})
  const search=indexSection.getByRole('searchbox',{name:'Filter local titles',exact:true})
  const noFolders=page.getByRole('heading',{name:'No Local Folders Connected',exact:true})
  const ownedFolder=page.getByRole('heading',{name:'Owned Home Films',exact:true})
  const href='/watch/'+encodeURIComponent('local-movie:'+cases[0].id)
  const ownedLibrary=indexSection.locator('a[href="'+href+'"]')
  const ownedHome=rail.locator('a[href="'+href+'"]')
  const noMatches=indexSection.getByText(/no (?:local video )?titles match/i)
  const checkedEmpty=indexSection.getByText(/no local video titles (?:are )?indexed/i)
  const ledgers=[]
  let defocus=false

  const settle=()=>page.evaluate(async()=>{
    await document.fonts.ready
    for(let i=0;i<4;i++)await new Promise(requestAnimationFrame)
  })
  const wait=n=>page.waitForFunction(n=>window.own097.catalogues.length===1&&window.own097.reads===n,n)
  const finish=answer=>page.evaluate(answer=>window.own097.catalogue(answer),answer)
  const watch=async n=>{await page.evaluate(()=>window.own097.notify());await wait(n)}
  const checkSameDocument=async()=>assert.equal(await page.evaluate(()=>performance.timeOrigin),openedAt,'Do not reset provider by loading a new document')
  const reads=()=>page.evaluate(()=>window.own097.reads)
  const snap=async (label,route)=>{
    const component=route==='library' ? indexSection : (red ? rail : scope('home'))
    if(await component.count()===1)await component.scrollIntoViewIfNeeded()
    await settle()
    const sample=await page.evaluate(({label,route,href})=>{
      const root=document.querySelector(route==='library'?'.indexed-media-section':'[data-rail-id="trending-popular"]')
      const b=root?.getBoundingClientRect()
      const rect=(child,parent)=>{
        const r=child?.getBoundingClientRect()
        return r?[r.x-(parent?.x??0),r.y-(parent?.y??0),r.width,r.height].map(n=>Math.round(n*100)/100):null
      }
      const owner=document.querySelector('[data-local-index-scope="'+route+'"]')
      const active=document.activeElement
      let scroll=root?.parentElement
      while(scroll&&!(scroll.scrollHeight>scroll.clientHeight&&/auto|scroll/.test(getComputedStyle(scroll).overflowY)))scroll=scroll.parentElement
      const contentTop=b?[Math.round((b.top+(scroll?.scrollTop??window.scrollY)-(scroll?.getBoundingClientRect().top??0))*100)/100]:null
      const basic={label,route,contentTop,documentWidth:document.documentElement.scrollWidth,scope:owner?.getAttribute('data-local-index-state')??null,
        scopeText:owner?.querySelector('[role=status]')?.textContent.trim()??null,
        root:rect(root),ariaDisabled:owner?.querySelector('button')?.getAttribute('aria-disabled')??null,
        actualOwner:active?.innerText?.trim().slice(0,68)??null}
      return route==='library'?{...basic,
        header:rect(document.querySelector('#lib-tab-local')),
        toolbar:rect(root?.querySelector('.indexed-toolbar'),b),
        filter:rect(root?.querySelector('input[type=search]'),b),
        owned:rect(root?.querySelector('.local-movie-card:has(a[href="'+href+'"])'),b),
        ownedPoster:rect(root?.querySelector('.local-movie-card:has(a[href="'+href+'"]) .movie-poster-wrap'),b),
        coldPoster:rect(root?.querySelector('.indexed-video-placeholder .movie-poster-wrap'),b)}
        :{...basic,
          header:rect(root?.querySelector('.content-rail-header'),b),
          cta:rect(root?.querySelector('.content-rail-view-all'),b),
          rail:rect(root?.querySelector('.content-rail-track'),b),
          owned:rect(root?.querySelector('a[href="'+href+'"]'),b)}
    },{label,route,href})
    assert.equal(sample.documentWidth,width)
    ledgers.push(sample)
    await page.screenshot({path:path.join(evidence,width+'-'+mode+'-'+label+'.png'),animations:'disabled'})
    return sample
  }
  const same=(before,after,key)=>{
    const a=before[key],b=after[key]
    assert.ok(a&&b,'Missing actual measurements for '+key)
    assert.ok(a.every((n,i)=>Math.abs(n-b[i])<=2),JSON.stringify({scope:key,before:a,after:b}))
  }
  const phase=async(route,value)=>{
    const owner=scope(route)
    await owner.waitFor()
    await page.waitForFunction(([route,value])=>document.querySelector('[data-local-index-scope="'+route+'"]')
      ?.getAttribute('data-local-index-state')===value,[route,value])
    if(value!=='ready')await owner.getByRole('status').waitFor()
    assert.equal(await page.getByText(/proof-refusal-only/).count(),0,'Raw backend error must not surface')
  }
  const navigate=async(route)=>{
    const destination=route==='home'?'Home':'Media Library'
    if(touch)await page.getByRole('button',{name:'Open menu',exact:true}).tap()
    await hit(nav.getByRole('link',{name:destination,exact:true}))
    await page.waitForURL(url=>url.pathname===(route==='home'?'/':'/library'))
    if(route==='library'){
      await hit(localTab)
      await page.waitForURL(url=>url.pathname==='/library'&&url.searchParams.get('tab')==='local')
      await heading.waitFor()
    }else{
      await home.waitFor()
      await archive.waitFor()
    }
    await checkSameDocument()
  }
  const request=async(route,n)=>{
    const control=retry(route)
    await hit(control)
    await wait(n)
    await phase(route,'checking')
    assert.equal(await control.getAttribute('aria-disabled'),'true')
    if(!touch&&n!==2)assert.equal(await control.evaluate(el=>document.activeElement===el),true)
    // A second trusted keyboard activation is possible during a pending aria-disabled read.
    // Touch devices additionally use the genuine original Tap above, not forced click.
    if(!touch)await page.keyboard.press('Enter')
    await settle()
    assert.equal(await reads(),n)
  }

  await heading.waitFor()
  await wait(1)
  await page.waitForFunction(()=>window.own097.subscribed())
  if(red){
    await noFolders.waitFor()
    assert.equal(await indexSection.count(),0)
    assert.equal(await scope('library').count(),0)
  }else{
    await ownedFolder.waitFor()
    await phase('library','checking')
    await search.waitFor()
    assert.equal(await noFolders.count(),0,'A held index cannot erase the independently admitted configured folder')
    assert.equal(await checkedEmpty.count(),0)
    assert.equal(await noMatches.count(),0)
  }
  const coldHeld=await snap('library-cold-held','library')
  await finish('refused')
  await ownedFolder.waitFor()
  if(red){
    assert.equal(await indexSection.count(),0)
    assert.equal(await retry('library').count(),0)
  }else{
    await phase('library','unavailable')
    assert.match(await scope('library').getByRole('status').textContent(),/could not|unavailable/i)
    assert.equal(await checkedEmpty.count(),0)
  }
  const coldRefused=await snap('library-cold-refusal','library')
  await navigate('home')
  if(red){
    assert.equal(await scope('home').count(),0)
    await snap('home-cold-refusal-silent','home')
    await watch(2)
  }else{
    await phase('home','unavailable')
    const homeRefused=await snap('home-cold-refusal-action','home')
    await request('home',2)
    const homeHeld=await snap('home-retry-held','home')
    for(const k of ['contentTop','header','cta','rail'])same(homeRefused,homeHeld,k)
  }
  await navigate('library')
  assert.equal(await reads(),2)
  if(red)assert.equal(await indexSection.count(),0)
  else await phase('library','checking')
  await finish('populated')
  await ownedLibrary.waitFor({state:'attached'})
  await indexSection.waitFor()
  await search.fill('deliberate-no-hit-097')
  await ownedLibrary.waitFor({state:'detached'})
  if(red){
    assert.equal(await noMatches.count(),0)
    assert.equal(await checkedEmpty.count(),0)
  }else{
    await noMatches.waitFor()
    assert.equal(await checkedEmpty.count(),0)
  }
  await snap('library-filter-no-hit','library')
  await search.fill('')
  await ownedLibrary.waitFor({state:'attached'})
  const warmBefore=await snap('library-warm-ready','library')
  if(!red){
    for(const k of ['toolbar','filter']){
      same(coldHeld,coldRefused,k)
      same(coldRefused,warmBefore,k)
    }
    same(coldHeld,coldRefused,'contentTop')
    same(coldRefused,warmBefore,'contentTop')
    assert.ok(coldHeld.coldPoster && warmBefore.ownedPoster,'Real held and accepted poster dimensions must be measurable')
    for(const axis of [2,3])assert.ok(Math.abs(coldHeld.coldPoster[axis]-warmBefore.ownedPoster[axis])<=2,'Leading poster dimensions should be reserved')
  }

  await watch(3)
  await ownedLibrary.waitFor({state:'attached'})
  if(!red)await phase('library','checking')
  if(!touch){await search.focus();defocus=true}
  const warmHeld=await snap('library-warm-held','library')
  await finish('refused')
  if(!red){
    await phase('library','unavailable')
    assert.match(await scope('library').getByRole('status').textContent(),/last checked|previously checked/i)
  }
  await ownedLibrary.waitFor({state:'attached'})
  if(defocus)assert.ok(await search.evaluate(el=>document.activeElement===el),'Refusal must not steal focus')
  const warmRefused=await snap('library-warm-refused','library')
  for(const state of [warmHeld,warmRefused])
    for(const k of ['contentTop','toolbar','filter','owned'])same(warmBefore,state,k)

  if(red)await watch(4)
  else await request('library',4)
  await finish('empty')
  await ownedLibrary.waitFor({state:'detached'})
  if(red){
    await indexSection.waitFor({state:'detached'})
  }else{
    await phase('library','ready')
    await checkedEmpty.waitFor()
    assert.equal(await noMatches.count(),0)
    if(!touch)assert.equal(await retry('library').evaluate(el=>document.activeElement===el),true,'Keep same Retry/Refresh control through checked empty')
  }
  await snap('library-checked-empty','library')
  await navigate('home')
  if(!red)await phase('home','ready')
  assert.equal(await ownedHome.count(),0)
  await archive.waitFor()
  await snap('home-checked-empty-keeps-public','home')
  const led=await page.evaluate(()=>({reads:window.own097.reads,events:window.own097.events,settlements:window.own097.settlements,unwanted:window.own097.unwanted}))
  assert.deepEqual(led,{reads:4,events:red?3:1,settlements:['refused','populated','refused','empty'],unwanted:[]})
  assert.deepEqual(errors,[])
  const receipt={revision,delta,index,width,height,mode,led,ledgers,
    scope:'One production SPA document for shared Home/Library checked local video index. No provider, artwork, physical filesystem or playback proof.'}
  writeFileSync(path.join(evidence,'index-states-'+width+'-'+mode+'.json'),JSON.stringify(receipt,null,2)+'\n')
  console.log(JSON.stringify(receipt))
}finally{await app.close()}
