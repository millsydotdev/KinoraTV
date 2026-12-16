import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'
const origin = new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const sha=x=>createHash('sha256').update(x).digest('hex')
const anchors=['src/screens/SeriesDetail.tsx','src/screens/SeriesDetailLoading.test.tsx','src/lib/mediaServer/jellyfin.ts','src/lib/mediaServer/manager.ts','src/data/refs.ts']
const sources=Object.fromEntries(anchors.map(p=>[p,execFileSync('git',['rev-parse',head+':'+p],{encoding:'utf8'}).trim()]))
const diff=sha(execFileSync('git',['diff','--binary','HEAD','--',...anchors]))
const red=process.env.KINORA_097_SEASON_OLD==='1'
const runtimeMode=process.env.KINORA_097_EPISODE_RUNTIME??''
assert.ok(['','red','green'].includes(runtimeMode))
assert.ok(!(runtimeMode&&red),'The old season-selection race and the episode-runtime comparison use separate baselines.')
if(red)assert.equal(sources[anchors[0]],'caa1ba4ed842bb63a693f95a412d6d03fc0ba3fe')
const served=await fetch(origin+'/')
assert.ok(served.ok)
const index=sha(Buffer.from(await served.arrayBuffer()))
assert.equal(index,sha(await readFile(path.resolve(process.env.KINORA_097_DIST_INDEX??'dist/index.html'))))
const req=createRequire(process.env.PW_REQUIRE)
const {chromium}=req('playwright-core')
const bundled=process.env.KINORA_CHROMIUM?null:req('@sparticuz/chromium')
const chrome=bundled?.default??bundled
const executablePath=process.env.KINORA_CHROMIUM??await chrome.executablePath()
const out=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
const widths=[1440,390].filter(w=>!process.env.KINORA_097_WIDTH||w===Number(process.env.KINORA_097_WIDTH))
assert.ok(widths.length)
await mkdir(out,{recursive:true})
const result={head,index,sources,diff,red,...(runtimeMode?{runtimeMode}:{}),records:[],failures:[]}
const prefix='/__kinora097'
const owner='owned-097-server', series='owned-097-series', title='Field Relay (authored server catalogue)'
const seasonId=n=>'s-owned-'+n
const episodeId=n=>'ep-owned-'+n
const seasons=[1,2,3].map(n=>({Id:seasonId(n),IndexNumber:n,Name:'Season '+n,ChildCount:n===3?0:1}))
const episodes={1:{Id:episodeId(1),Name:'First relay',ParentIndexNumber:1,IndexNumber:1,Overview:'Authored A',RunTimeTicks:6000000000,UserData:{}},
 2:{Id:episodeId(2),Name:'Second relay',ParentIndexNumber:2,IndexNumber:1,Overview:'Authored B',RunTimeTicks:6400000000,UserData:{}}}
const runtimeEpisodes=[
 {...episodes[1],Name:'Known ten-minute relay'},
 {Id:'ep-runtime-missing',Name:'Relay without a runtime',ParentIndexNumber:1,IndexNumber:2,Overview:'No length from server',UserData:{}},
 {Id:'ep-runtime-zero',Name:'Relay reporting zero',ParentIndexNumber:1,IndexNumber:3,RunTimeTicks:0,UserData:{}},
 {Id:'ep-runtime-negative',Name:'Relay reporting a negative length',ParentIndexNumber:1,IndexNumber:4,RunTimeTicks:-600000000,UserData:{}},
 {Id:'ep-runtime-malformed',Name:'Relay with a malformed length',ParentIndexNumber:1,IndexNumber:5,RunTimeTicks:'invalid',UserData:{}},
]
const location='/series/'+encodeURIComponent('ms:'+owner+':'+series)
const target=n=>'/watch/episode:ms:'+owner+':'+series+'/'+episodeId(n)
const settle=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise}}
try{
 for(const width of widths){
  const browser=await chromium.launch({executablePath,args:chrome?.args,headless:true})
  const touch=width===390
  const ctx=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
  const page=await ctx.newPage()
  const faults=[],routeFaults=[],foreign=[],requests=[],phases=[]
  const seasonsHeld=settle(),releaseSeasons=settle(), bHeld=settle(),releaseB=settle()
  const hit=l=>touch?l.tap():l.click()
  const save=name=>page.screenshot({path:path.join(out,width+'-'+name+'.png'),animations:'disabled'})
  page.setDefaultTimeout(11000)
  page.on('pageerror',error=>faults.push(error.message))
  let b=0, seenSeasons=0
  try{
   await ctx.addInitScript(({origin,prefix,owner,series,title})=>{
    const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value))
    const version='0.6.2'
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',keepHistory:false,soundFeedback:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['series'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    put('kinora.media_servers.v1',[{id:owner,serverType:'jellyfin',name:'Owned Seasons HTTP',url:origin+prefix,authToken:'',userId:'local-synthetic',lastConnected:new Date().toISOString(),libraries:[{id:'owned-shows',name:'Owned shows',kind:'series',enabled:true}]}])
    put('kinora.media_server_items.v1',{[owner]:[{id:series,serverId:owner,serverType:'jellyfin',libraryId:'owned-shows',kind:'series',title,year:2026,overview:'Private deterministic series metadata. No provider.'}]})
   },{origin,prefix,owner,series,title})
   await ctx.route('**/*',async route=>{
    const u=new URL(route.request().url()), method=route.request().method()
    if(u.protocol==='data:'||u.href.startsWith('blob:'+origin+'/'))return route.continue()
    if(u.origin!==origin){foreign.push(u.origin);return route.abort()}
    if(!u.pathname.startsWith(prefix+'/'))return route.continue()
    const p=u.pathname.slice(prefix.length), selected=u.searchParams.get('seasonId')
    if(method==='GET'&&p==='/Shows/'+series+'/Seasons'){
     requests.push('season-index')
     if(++seenSeasons===1){seasonsHeld.resolve();await releaseSeasons.promise}
     const rows=runtimeMode?seasons.map(row=>row.Id===seasonId(1)?{...row,ChildCount:runtimeEpisodes.length}:row):seasons
     return route.fulfill({json:{Items:rows},headers:{'cache-control':'no-store'}})
    }
    if(method==='GET'&&p==='/Shows/'+series+'/Episodes'&&[1,2,3].some(n=>selected===seasonId(n))){
     requests.push('episodes:'+selected)
     if(selected===seasonId(2)&&++b===1){
      bHeld.resolve()
      await releaseB.promise
      return route.fulfill({status:503,json:{message:'Owned season temporarily unavailable'},headers:{'cache-control':'no-store'}})
     }
     const n=[1,2,3].find(n=>selected===seasonId(n))
     const rows=runtimeMode&&n===1?runtimeEpisodes:n===3?[]:[episodes[n]]
     return route.fulfill({json:{Items:rows},headers:{'cache-control':'no-store'}})
    }
    if(method==='GET'&&/^\/Items\/(?:ep-owned-[12]|ep-runtime-(?:missing|zero|negative|malformed))\/Images\/Primary$/.test(p))return route.fulfill({status:404})
    routeFaults.push({method,p});return route.abort()
   })
   await page.goto(origin+location,{waitUntil:'domcontentloaded'})
   await page.getByRole('heading',{name:title,exact:true}).waitFor()
   const primary=page.locator('.detail-hero .detail-actions').getByRole('link',{name:/^Play S\d+ E\d+$/})
   const tab=n=>page.getByRole('tab',{name:'Season '+n,exact:true})
   const href=async()=>await primary.count()===0?null:decodeURIComponent(await primary.getAttribute('href'))
   const skeleton=page.locator('.episodes-skeleton[aria-busy="true"]')
   const timed=async (v,label)=>{
    let timer
    try{await Promise.race([v.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('No observed HTTP request: '+label)),8000)})])}finally{clearTimeout(timer)}
   }
   const observe=async label=>{
    const geom=await page.evaluate(()=>{
     const header=document.querySelector('.detail-hero'), list=document.querySelector('.episodes-section')
     return {heroHeight:header?.getBoundingClientRect().height,listY:list?.getBoundingClientRect().top,scrollWidth:document.documentElement.scrollWidth,width:innerWidth}
    })
    const phase={label,href:await href(),selected:await tab(2).getAttribute('aria-selected',{timeout:450}).catch(()=>null),busyRows:await skeleton.locator('.episode-card-skeleton').count(),requests:[...requests],geom}
    phases.push(phase)
    return phase
   }
   await timed(seasonsHeld,'seasons held')
   await skeleton.waitFor()
   const load=await observe('held-season-index')
   assert.ok(load.busyRows>=3)
   assert.equal(load.href,null)
   await save('held-season-index')
   releaseSeasons.resolve()

   if(runtimeMode){
    const expects=runtimeMode==='red' ? [['10 min'],['45 min'],['45 min'],['1 min'],['45 min']] : [['10 min'],[],[],[],[]]
    const rows=[]
    for(const [i,episode] of runtimeEpisodes.entries()){
     const card=page.locator('.episodes-grid .episode-card').filter({has:page.getByRole('heading',{name:episode.Name,exact:true})})
     await card.waitFor()
     const metadata=(await card.locator('.episode-meta-text').allTextContents()).map(value=>value.trim())
     assert.deepEqual(metadata,expects[i],episode.Id)
     const play=card.getByRole('link',{name:'Play '+episode.Name,exact:true})
     assert.equal(decodeURIComponent(await play.getAttribute('href')),'/watch/episode:ms:'+owner+':'+series+'/'+episode.Id)
     rows.push({id:episode.Id,metadata,route:decodeURIComponent(await play.getAttribute('href'))})
    }
    assert.equal(await tab(1).getAttribute('aria-selected'),'true')
    assert.equal(await href(),target(1),'Owner of the first selected season Play action did not change')
    assert.equal(await skeleton.count(),0)
    assert.deepEqual(requests,['season-index','episodes:'+seasonId(1)])
    assert.equal(page.url(),origin+location)
    assert.deepEqual(routeFaults,[],'No outside HTTP or playback transport')
    assert.deepEqual(faults,[])
    const layout=await observe('runtime-same-selected-season')
    assert.equal(layout.geom.scrollWidth,layout.geom.width)
    await save('runtime-same-season-'+runtimeMode)
    result.records.push({width,phases,requests,rows,blockedForeignOrigins:[...new Set(foreign)]})
    continue
   }

   await page.getByRole('heading',{name:'First relay',exact:true}).waitFor()
   assert.equal(await href(),target(1))
   assert.equal(await tab(1).getAttribute('aria-selected'),'true')
   await hit(tab(2))
   await timed(bHeld,'B held')
   await skeleton.waitFor()
   const held=await observe('B-selected-HTTP-held')
   assert.equal(held.selected,'true')
   assert.equal(held.href,red?target(1):null)
   assert.ok(held.busyRows>=3)
   await save('B-held')
   releaseB.resolve()

   await page.getByRole('heading',{name:'Unable to load episodes',exact:true}).waitFor()
   const fail=await observe('B-refused-503')
   assert.equal(fail.href,red?target(1):null)
   assert.equal(fail.selected,red?null:'true')
   await save('B-refused')
   await hit(page.getByRole('button',{name:'Try again',exact:true}))

   if(red){
    await page.getByRole('heading',{name:'First relay',exact:true}).waitFor()
    assert.equal(await tab(1).getAttribute('aria-selected'),'true')
    assert.equal(await href(),target(1))
    assert.ok(requests.filter(path=>path==='season-index').length>=2,'Old incorrect retry must actually reload seasons')
   }else{
    await page.getByRole('heading',{name:'Second relay',exact:true}).waitFor()
    assert.equal(await tab(2).getAttribute('aria-selected'),'true')
    assert.equal(await href(),target(2))
    assert.deepEqual(requests,['season-index','episodes:'+seasonId(1),'episodes:'+seasonId(2),'episodes:'+seasonId(2)])
    await observe('B-exact-retry-success')
    await save('B-retry')
    await hit(tab(3))
    await page.getByRole('heading',{name:'No episodes found',exact:true}).waitFor()
    assert.equal(await tab(3).getAttribute('aria-selected'),'true')
    assert.equal(await href(),null)
    assert.equal(await skeleton.count(),0)
    assert.equal(requests.at(-1),'episodes:'+seasonId(3))
    await observe('C-confirmed-empty')
    await save('C-confirmed-empty')
   }
   assert.equal(page.url(),origin+location)
   assert.deepEqual(routeFaults,[],'Never launch a media stream, revisit credentials, or talk to outside servers')
   assert.deepEqual(faults,[])
   result.records.push({width,phases,requests,blockedForeignOrigins:[...new Set(foreign)]})
  }catch(error){
   await save('failed').catch(()=>{})
   result.failures.push({width,error:error.stack,phases,requests,routeFaults,faults})
  }finally{releaseSeasons.resolve();releaseB.resolve();await browser.close()}
 }
}finally{
 const receipt=runtimeMode?'097-episode-runtime-'+runtimeMode+'.json':'097-selected-season-http.json'
 await writeFile(path.join(out,receipt),JSON.stringify(result,null,2)+'\n')
}
assert.deepEqual(result.failures,[])
