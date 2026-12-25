#!/usr/bin/env node
// Original #264 / B03: actual Provider Movie detail and title variant listing truth.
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
const red = process.env.KINORA_264_VARIANTS_RED === '1'
const formatMode = process.env.KINORA_264_FORMAT ?? ''
assert.ok(!formatMode || (!red && ['baseline','candidate'].includes(formatMode)))
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), red, formatMode, observations: [], failures: [] }


const sourceHashes={
 'src/screens/MovieDetail.tsx':red?'f3a68ac2ca0acb9fab23d3f0b90650a0627106a0fcfdc07ccaefdbdcf5fd4809':process.env.KINORA_264_MOVIE_SHA,
 'src/screens/SeriesDetail.tsx':red?'6a6fb911a86bfabba69e30a1b1dae820f82162dd872cc5d677bdbf10aee7fc3e':process.env.KINORA_264_SERIES_SHA,
 'src/lib/vodAggregation.ts':process.env.KINORA_264_VOD_AGGREGATION_SHA??'5108724a1f5dc02adc02144d5ca3c43b07c4e6d7e82e19b382595ed27a336982',
}
for(const [file,digest] of Object.entries(sourceHashes)){
 assert.match(digest??'',/^[0-9a-f]{64}$/)
 assert.equal(sha(await readFile(path.join(root,file))),digest,file)
}
report.actionSources=sourceHashes
const copy=red?'Available across 3 server sources:':
 (process.env.KINORA_264_VARIANTS_TEXT??'Catalogue versions (3) · Playback not checked')
if(!red){
 assert.match(copy,/\b3\b/)
 assert.match(copy,/not checked|unverified/i)
}
const w=Number(process.env.KINORA_264_WIDTH)
assert([1440,390].includes(w),'Set KINORA_264_WIDTH=1440 or 390')
const titles={movie:'Seafront Ledger',series:'Seafront Archive'}
const A='xt-264-primary', B='xt-264-mirror', X='xt-264-disabled'
const pairs={
 movie:{primary:[A,'26401'],duplicate:[A,'26402'],mirror:[B,'26403'],wrongYear:[B,'26404'],disabled:[X,'26405']},
 series:{primary:[A,'26501'],duplicate:[A,'26502'],mirror:[B,'26503'],wrongYear:[B,'26504'],disabled:[X,'26505']},
}
const secondary={primary:'Primary Catalogue',mirror:'Mirror Catalogue',disabled:'Disabled Catalogue'}
const urls=(kind,pair)=> (kind==='series'?'/series/':'/movies/')+encodeURIComponent('xt:'+pair[0]+':'+pair[1])
const refFor=pair=>'movie:xt:'+pair[0]+':'+pair[1]
const creds={absent:['xt-264-no-login','26411'],unknown:['xt-264-unknown','26412']}
const movieSamples={
 firstPlot:'Authored basic primary catalogue plot.',
 retryTitle:'Exact Primary Detail Receipt',
 retryPlot:'Authored primary detail plot after explicit retry.',
 mirrorTitle:'Exact Mirror Detail Receipt',
 mirrorPlot:'Authored mirror detail plot independently accepted.',
}
function boot({version,titles,pairs,secondary,movieSamples,creds,red}){
 if(location.protocol!=='http:'||location.hostname!=='127.0.0.1')return
 if(!localStorage.getItem('kinora.version.v1')){
  const set=(k,x)=>localStorage.setItem(k,JSON.stringify(x))
  localStorage.setItem('kinora.version.v1',version)
  set('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',contextualGuidance:false,keepHistory:false,refreshSchedule:'manual'})
  set('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
  set('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
 }
 const provider=(id,name,enabled)=>({id,name,addedAt:1,lastSuccess:1,movies:3,series:3,enabled,hasVod:true,hasSeries:true})
 const sources=[
  provider(pairs.movie.primary[0],secondary.primary,true),
  provider(pairs.movie.mirror[0],secondary.mirror,true),
  provider(pairs.movie.disabled[0],secondary.disabled,false),
  provider(creds.absent[0],'Configured without login',true),
  provider(creds.unknown[0],'Configured unverified',true),
 ]
 const catalogue=(kind,sourceId)=>{
  const quality={primary:'4K',duplicate:'720p',mirror:'1080p',wrongYear:'1080p',disabled:'4K'}
  const records=Object.entries(pairs[kind]).filter(([,pair])=>pair[0]===sourceId).map(([role,pair])=>({
   id:pair[1],name:titles[kind]+' ['+quality[role]+']',
   categoryId:'264-drama',categoryName:'Fixture Drama',year:role==='wrongYear'?2021:2024,
   plot:kind==='movie'&&role==='primary'?movieSamples.firstPlot:'Authored basic catalogue '+role+'.',
   extension:'webm',artworkKey:pair[0]+':'+kind+':'+pair[1],
  }))
  if(kind==='movie'&&sourceId===pairs.movie.primary[0]){
   records.push({id:'26406',name:'Authored same-source companion',categoryId:'264-drama',categoryName:'Fixture Drama',year:2025,plot:'Authored related movie.',extension:'webm',artworkKey:sourceId+':movie:26406'})
   records.push({id:'26407',name:'Authored unrelated documentary',categoryId:'264-doc',categoryName:'Fixture Documentary',year:2025,plot:'Authored different category.',extension:'webm',artworkKey:sourceId+':movie:26407'})
  }
  if(kind==='movie'&&(sourceId===creds.absent[0]||sourceId===creds.unknown[0])){
   const absent=sourceId===creds.absent[0]
   records.push({id:absent?creds.absent[1]:creds.unknown[1],name:absent?'Cached Film Needs Login':'Cached Film Unverified',categoryId:'264-credential-exercise',categoryName:'Fixture Credential State',year:2024,plot:'Authored cached film description independent of credential state.',extension:absent?'mp4':'webm',artworkKey:sourceId+':movie:264-test'})
  }
  return records
 }
 const publicationBySource=new Map(sources.map((source,i)=>[source.id,(i+1).toString(16).repeat(32)]))
 const calls=[], seriesCalls=[], held={}
 window.kinora264={calls, seriesCalls, admissions:[], mismatches:[], release:phase=>{held[phase]?.(); delete held[phase]}}
 const hold=phase=>new Promise(resolve=>{held[phase]=resolve})
 const fail=message=>{throw {code:'network',message}}
 const detail=(id,name,plot,director,cast)=>({id,name,plot,director,cast,durationSecs:600,containerExtension:'webm',genre:'Fixture Drama',releaseDate:'2024-09-20'})
 window.isTauri=true
 window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
 window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
 async invoke(cmd,args){
  if(cmd==='app_info')return {name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
  if(cmd==='get_platform_mode')return {mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
  if(cmd==='load_sources')return {sources:[],guides:[],mappings:[],xtreamSources:sources}
  if(cmd==='is_xtream_connected'){
   if(args?.sourceId===creds.absent[0])return false
   if(args?.sourceId===creds.unknown[0])return null
   return sources.some(x=>x.id===args?.sourceId&&x.enabled)
  }
  if(cmd==='load_xtream_catalogue')return publicationBySource.has(args?.sourceId)?{playbackPublication:publicationBySource.get(args.sourceId),movies:catalogue('movie',args.sourceId),series:catalogue('series',args.sourceId)}:null
  if(cmd==='xtream_vod_details'){
   const pair=[args?.sourceId,args?.vodId]
   const is=(value)=>pair.every((v,i)=>value[i]===v)
   calls.push(pair)
   if(is(pairs.movie.primary)){
    const n=calls.filter(p=>p.every((v,i)=>pair[i]===v)).length
    if(n===1){await hold('failA');fail('Authored provider detail refusal')}
    if(n===2){await hold('retryA');return detail(pair[1],movieSamples.retryTitle,movieSamples.retryPlot,'Primary Director','Primary Actor')}
   }else if(is(pairs.movie.mirror)){
    await hold('loadB'); return detail(pair[1],movieSamples.mirrorTitle,movieSamples.mirrorPlot,'Mirror Director','Mirror Actor')
   }
   if(is(creds.absent))fail('Authored missing credential refusal')
   if(is(creds.unknown))return detail(pair[1],'Cached Film Unverified','Only the explicit authored unverified attempt returned details.','Unverified Test Director','Unverified Test Actor')
   window.kinora264.mismatches.push([cmd,...pair])
   fail('Unexpected fixture movie target')
  }
  if(cmd==='xtream_series_details'){
   if(args?.sourceId===pairs.series.primary[0]&&args?.seriesId===pairs.series.primary[1]){
    seriesCalls.push([args.sourceId,args.seriesId])
    const wrong=!red&&seriesCalls.length===1
    return {sourceId:wrong?pairs.series.mirror[0]:args.sourceId,seriesId:args.seriesId,playbackPublication:publicationBySource.get(args.sourceId),detailPublication:'c'.repeat(32),plot:'Authored series title-only record.',genre:'Fixture Drama',cast:null,seasons:[]}
   }
   window.kinora264.mismatches.push([cmd,args?.sourceId,args?.seriesId])
   fail('Unexpected fixture series target')
  }
  if(['get_local_libraries','check_local_media_changes','dvr_get_recordings','dvr_get_rules','get_downloads'].includes(cmd))return []
  if(cmd==='get_local_media_catalogue')return {movies:[],series:[],music:[],totalMediaBytes:0}
  if(['open_xtream_stream','open_stream','open_local_media_stream','start_download'].includes(cmd)){
   window.kinora264.admissions.push(cmd)
   fail('This catalogue fixture has no permitted media admission')
  }
  return null
 }}
}
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),args:binary?.args.filter(arg=>arg!=='--single-process'),headless:true})
const blocked=[], media=[], errors=[]
let stage='boot'
try{
 const touch=w===390
 const context=await browser.newContext({viewport:{width:w,height:touch?844:900},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
 const page=await context.newPage()
 page.setDefaultTimeout(12000)
 page.on('pageerror',e=>errors.push(e.message))
 try{
  await context.route('**/*',r=>{
   const u=new URL(r.request().url()), type=r.request().resourceType()
   if(type==='media'){media.push({local:u.origin===origin.origin}); return r.abort()}
   if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return r.continue()
   blocked.push(type)
   return r.abort()
  })
  await context.addInitScript(boot,{version,titles,pairs,secondary,movieSamples,creds,red})
  const hit=target=>touch?target.tap():target.press('Enter')
  const detail=page.locator('article.detail')
  const list=detail.locator('.detail-variants')
  const primary=detail.getByRole('link',{name:'Play Movie',exact:true})
  const at=ref=>page.waitForURL(u=>u.pathname===ref)
  const assets=()=>page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}))
  const runtime=()=>page.evaluate(()=>({calls:window.kinora264.calls,seriesCalls:window.kinora264.seriesCalls,admissions:window.kinora264.admissions,mismatches:window.kinora264.mismatches}))
  const arm=async(kind,current,alternates)=>{
   await list.getByText(copy,{exact:true}).waitFor()
   assert.equal(await list.getByText('(Active)',{exact:true}).count(),1)
   const raw=await list.locator('a').evaluateAll(aa=>aa.map(a=>a.getAttribute('href')).sort())
   assert.deepEqual(raw,alternates.map(p=>urls(kind,p)).sort())
   assert.ok(!raw.includes(urls(kind,current)))
   const v=await assets(); assert.ok(v.scroll<=v.width+1,JSON.stringify(v))
  }
  const snapshot=kind=>page.screenshot({path:path.join(dir,w+'-264-'+(red?'red':'green')+'-'+kind+'.png'),animations:'disabled'})
  stage='primary held'
  await page.goto(new URL(urls('movie',pairs.movie.primary),origin).href)
  await detail.getByRole('heading',{name:titles.movie+' [4K]',exact:true}).waitFor()
  await detail.locator('[role="status"]').filter({hasText:'Loading additional movie details...'}).waitFor()
  await detail.getByText(movieSamples.firstPlot,{exact:true}).first().waitFor()
  await arm('movie',pairs.movie.primary,[pairs.movie.duplicate,pairs.movie.mirror])
  await page.waitForFunction(()=>window.kinora264.calls.length===1)
  assert.deepEqual((await runtime()).calls,[pairs.movie.primary])
  await snapshot('primary-awaiting')
  stage='primary failed'
  await page.evaluate(()=>window.kinora264.release('failA'))
  await detail.getByRole('heading',{name:'Could not load additional movie details',exact:true}).waitFor()
  await detail.getByText(movieSamples.firstPlot,{exact:true}).first().waitFor()
  assert.equal(await detail.getByText('Primary Actor',{exact:true}).count(),0)
  await snapshot('primary-refused')
  stage='exact retry'
  await hit(detail.getByRole('button',{name:'Try again',exact:true}))
  await page.waitForFunction(()=>window.kinora264.calls.length===2)
  await detail.getByText('Loading additional movie details...',{exact:true}).waitFor()
  await page.evaluate(()=>window.kinora264.release('retryA'))
  await detail.getByRole('heading',{name:movieSamples.retryTitle,exact:true}).waitFor()
  await detail.getByText(movieSamples.retryPlot,{exact:true}).first().waitFor()
  await detail.getByRole('link',{name:'Primary Actor',exact:true}).waitFor()
  await detail.getByRole('link',{name:'Primary Director',exact:true}).waitFor()
  const specs=detail.locator('[aria-labelledby="xt-specs-heading"]')
  await specs.getByRole('heading',{name:'Technical Specifications',exact:true}).waitFor()
  await specs.getByText('WEBM',{exact:true}).waitFor()
  if(formatMode==='baseline')await specs.getByText('Guarded HLS stream via Kinora engine',{exact:true}).waitFor()
  if(formatMode==='candidate'){
   await specs.getByText('Container hint',{exact:true}).waitFor()
   await specs.getByText('Not verified by the catalogue',{exact:true}).waitFor()
   assert.equal(await specs.getByText('Guarded HLS stream via Kinora engine',{exact:true}).count(),0)
  }
  const related=detail.locator('.detail-more')
  await related.getByRole('heading',{name:'More in Fixture Drama',exact:true}).waitFor()
  const relatedRoutes=await related.locator('a.card-poster').evaluateAll(aa=>aa.map(a=>decodeURIComponent(a.getAttribute('href'))).sort())
  assert.deepEqual(relatedRoutes,[pairs.movie.duplicate,[A,'26406']].map(p=>decodeURIComponent(urls('movie',p))).sort())
  assert.equal(decodeURIComponent(await primary.getAttribute('href')),'/watch/'+refFor(pairs.movie.primary))
  assert.equal(await detail.getByRole('heading',{name:'Could not load additional movie details',exact:true}).count(),0)
  stage='trusted alternate'
  const target=urls('movie',pairs.movie.mirror)
  await hit(list.locator('a[href='+JSON.stringify(target)+']'))
  await at(target)
  await detail.getByRole('heading',{name:titles.movie+' [1080p]',exact:true}).waitFor()
  await detail.getByText('Loading additional movie details...',{exact:true}).waitFor()
  assert.equal(await detail.getByRole('link',{name:'Primary Actor',exact:true}).count(),0)
  await page.waitForFunction(()=>window.kinora264.calls.length===3)
  await page.evaluate(()=>window.kinora264.release('loadB'))
  await detail.getByRole('heading',{name:movieSamples.mirrorTitle,exact:true}).waitFor()
  await detail.getByText(movieSamples.mirrorPlot,{exact:true}).first().waitFor()
  await detail.getByRole('link',{name:'Mirror Actor',exact:true}).waitFor()
  await arm('movie',pairs.movie.mirror,[pairs.movie.primary,pairs.movie.duplicate])
  assert.equal(decodeURIComponent(await primary.getAttribute('href')),'/watch/'+refFor(pairs.movie.mirror))
  assert.equal(await detail.getByRole('link',{name:'Primary Actor',exact:true}).count(),0)
  await hit(detail.getByRole('button',{name:'Add to a collection',exact:true}))
  const dialog=page.getByRole('dialog',{name:'Add to a collection',exact:true})
  await dialog.getByPlaceholder('Collection name').fill('B03 exact mirror only')
  await hit(dialog.getByRole('button',{name:'Create',exact:true}))
  await dialog.getByRole('checkbox',{name:/B03 exact mirror only/}).waitFor()
  await hit(dialog.getByRole('button',{name:'Done',exact:true}))
  await dialog.waitFor({state:'hidden'})
  const persisted=await page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.library.v2')??'{}').collections)
  assert.deepEqual(persisted.find(c=>c.name==='B03 exact mirror only').items,[refFor(pairs.movie.mirror)])
  const filmTrace=await runtime()
  assert.deepEqual(filmTrace.calls,[pairs.movie.primary,pairs.movie.primary,pairs.movie.mirror])
  assert.deepEqual(filmTrace.admissions,[])
  assert.deepEqual(filmTrace.mismatches,[])
  assert.equal(await detail.getByRole('button',{name:'Trailer',exact:true}).count(),0)
  await snapshot('exact-mirror')
  stage='series title copy only'
  await page.goto(new URL(urls('series',pairs.series.primary),origin).href)
  await detail.getByRole('heading',{name:titles.series+' [4K]',exact:true}).waitFor()
  await arm('series',pairs.series.primary,[pairs.series.duplicate,pairs.series.mirror])
  if(!red){
   await detail.getByRole('heading',{name:'Could not load episodes',exact:true}).waitFor()
   assert.equal(await detail.locator('a[href^="/watch/"]').count(),0)
   assert.deepEqual((await runtime()).seriesCalls,[pairs.series.primary])
   await snapshot('wrong-series-owner-refused')
   await hit(detail.getByRole('button',{name:'Try again',exact:true}))
  }
  await detail.getByRole('heading',{name:'No episodes listed',exact:true}).waitFor()
  assert.deepEqual((await runtime()).seriesCalls,red?[pairs.series.primary]:[pairs.series.primary,pairs.series.primary])
  assert.equal(await detail.locator('a[href^="/watch/"]').count(),0)
  assert.deepEqual((await runtime()).admissions,[])
  assert.deepEqual((await runtime()).mismatches,[])
  await snapshot('series-catalogue-versions')
  stage='definite missing credentials'
  await page.goto(new URL(urls('movie',creds.absent),origin).href)
  await detail.getByRole('heading',{name:'Cached Film Needs Login',exact:true}).waitFor()
  await detail.getByText('Authored cached film description independent of credential state.',{exact:true}).first().waitFor()
  if(red){
   await detail.getByRole('heading',{name:'Could not load additional movie details',exact:true}).waitFor()
   assert.equal(decodeURIComponent(await primary.getAttribute('href')),'/watch/'+refFor(creds.absent))
   assert.deepEqual((await runtime()).calls,[creds.absent])
  }else{
   await detail.getByText('Credentials are not loaded for this source. Reconnect in Sources to play this movie.',{exact:true}).waitFor()
   assert.equal(await detail.getByRole('link',{name:'Manage Sources',exact:true}).getAttribute('href'),'/sources')
   assert.equal(await detail.locator('a[href^="/watch/"]').count(),0)
   assert.equal(await detail.getByRole('button',{name:'Try again',exact:true}).count(),0)
   assert.deepEqual((await runtime()).calls,[])
  }
  if(formatMode){
   if(formatMode==='baseline'){
    await specs.getByText('MP4',{exact:true}).waitFor()
    await specs.getByText('Guarded HLS stream via Kinora engine',{exact:true}).waitFor()
   }else{
    await specs.getByText('Not confirmed',{exact:true}).waitFor()
    await specs.getByText('Unavailable for this source',{exact:true}).waitFor()
    assert.equal(await specs.getByText('MP4',{exact:true}).count(),0)
   }
  }
  await snapshot('definite-no-login')
  stage='unknown credentials still retryable'
  await page.goto(new URL(urls('movie',creds.unknown),origin).href)
  await detail.getByRole('heading',{name:'Cached Film Unverified',exact:true}).waitFor()
  await detail.getByRole('link',{name:'Unverified Test Actor',exact:true}).waitFor()
  const unknownCopy=detail.getByText('Credential status is unknown. Playback has not been checked.',{exact:true})
  assert.equal(await unknownCopy.count(),red?0:1)
  assert.equal(await detail.getByRole('link',{name:'Manage Sources',exact:true}).count(),0)
  assert.equal(decodeURIComponent(await primary.getAttribute('href')),'/watch/'+refFor(creds.unknown))
  assert.deepEqual((await runtime()).calls,[creds.unknown])
  assert.deepEqual((await runtime()).admissions,[])
  assert.deepEqual((await runtime()).mismatches,[])
  await snapshot('unknown-remains-distinct')
  assert.deepEqual(media,[])
  assert.deepEqual(blocked.filter(type=>type!=='image'),[])
  assert.deepEqual(errors,[])
  report.observations.push({w,scoped:'B03 provider title detail and variant label',copy,records:3,configuredSources:2,filmTrace,persistedExact:true,movieCredentialStates:['definite-missing','unknown-allowed'],mediaAdmission:false})
 }catch(e){report.failures.push({w,stage,error:e.stack,blocked,media,errors})}
 finally{await context.close()}
}finally{
 await browser.close()
 await writeFile(path.join(dir,w+'-264-provider-title-receipt.json'),JSON.stringify(report,null,2)+'\n')
}
console.log(JSON.stringify(report))
assert.deepEqual(report.failures,[])
assert.equal(report.observations.length,1)
