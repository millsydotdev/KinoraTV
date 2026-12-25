#!/usr/bin/env node
// Original #264: authored provider Movie through actual decoder and cold resume.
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
const red = false
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), red, observations: [], failures: [] }


import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
const movieImage=process.env.KINORA_264_DECODE_MOVIE_IMAGE??'candidate'
assert(['candidate','v503'].includes(movieImage),'Pick the exact reviewed MovieDetail image')
const guard={
 'src/screens/MovieDetail.tsx':movieImage==='candidate'?'7679456eaa416acc9a1c9735501317e8e93d52d7803da27147c31e02c97927dd':'f3a68ac2ca0acb9fab23d3f0b90650a0627106a0fcfdc07ccaefdbdcf5fd4809',
 'src/screens/Player.tsx':'73287b9f2d4f7928810465c3f183b4b75b663fb4d2bf8e33b55bdaad3b75d695',
 'src/lib/playback.ts':'2fe6c9055282d48486434a58a09e4ef98426fb1bca2fa48f8ef5819cc98bb987',
 'src/lib/native.ts':'297021f7e1a491d4943b7a45fd818d49e7a3f1cd9b846006acbc4c13a0708717',
 'src/state/playbackContext.tsx':'aa7eabf200875249e8aad19ae99134924db5c8759b1b93c293f2a16f7c830673',
 'src/data/refs.ts':'43659480b8d04888ae0132d07cc468b197228f46f7466a65ea6498a11e355dd9',
}
for(const [name,digest] of Object.entries(guard))assert.equal(sha(await readFile(path.join(root,name))),digest,name)
report.actionSources=guard
const clipPath=process.env.KINORA_079_CLIP_ALPHA
assert.ok(clipPath,'Supply the existing #079-derived alpha-loop.webm used in signed #271')
const clip=await readFile(clipPath)
const clipSha='e0f70a6b8fb783a1bdd15f6cd8563c08f5f3aa9ea8613c2be2d8df9bae86f7d0'
assert.equal(sha(clip),clipSha)
assert.equal(clip.length,1378004)
assert.deepEqual(clip.subarray(0,4),Buffer.from([0x1a,0x45,0xdf,0xa3]))
const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,codec_type,width,height:format=duration','-of','json',clipPath],{encoding:'utf8'}))
assert.deepEqual(probe.streams.map(({codec_name,codec_type,width,height})=>({codec_name,codec_type,width,height})),[{codec_name:'vp9',codec_type:'video',width:640,height:360}])
assert.equal(Number(probe.format.duration),15.998)
report.fixture={sha256:clipSha,bytes:clip.length,dim:[640,360],duration:15.998}
const w=Number(process.env.KINORA_264_WIDTH)
assert([1440,390].includes(w))
assert.match(expected,/^[0-9a-f]{40}$/)
const own='xt-264-decode-owner', sibling='xt-264-decode-sibling', id='26431'
const handle='kstream://localhost/264a0000000000000000000000000001'
assert.match(handle,/^kstream:\/\/localhost\/[0-9a-f]{32}$/)
const asset='/__kinora264/authored-alpha-loop.webm'
const storage='kinora.library.v2', ownRef='movie:xt:'+own+':'+id, siblingRef='movie:xt:'+sibling+':'+id
const detail='/movies/'+encodeURIComponent('xt:'+own+':'+id)
const title='Report from the North Pier'
function installedBoundary({version,own,sibling,id,handle,asset,title,phase}){
 if(location.protocol!=='http:'||location.hostname!=='127.0.0.1')return
 if(!localStorage.getItem('kinora.version.v1')){
  const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
  localStorage.setItem('kinora.version.v1',version)
  put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',contextualGuidance:false,soundFeedback:false,keepHistory:false,refreshSchedule:'manual'})
  put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
 }
 const make=(id,label)=>({id,name:label,addedAt:1,lastSuccess:1,movies:1,series:0,hasVod:true,enabled:true})
 const sources=[make(own,'Authored decode owner'),make(sibling,'Authored sibling with same raw ID')]
 const publication=phase==='first'?'1'.repeat(32):'2'.repeat(32), siblingPublication='3'.repeat(32)
 const trace={opens:[],closes:[],seeked:[],fetches:[],unexpected:[],metadata:[],trustedInputs:[]}
 window.kinora264Decode=trace
 window.addEventListener('seeked',e=>{
  if(e.isTrusted&&e.target instanceof HTMLVideoElement&&e.target.classList.contains('pip-video-element')){
   trace.seeked.push({time:e.target.currentTime,ready:e.target.readyState})
  }
 },true)
 window.addEventListener('pointerdown',e=>{if(e.isTrusted)trace.trustedInputs.push(e.pointerType)},true)
 window.addEventListener('keydown',e=>{if(e.isTrusted&&e.key==='Enter')trace.trustedInputs.push('Enter')},true)
 const expectedSession=phase==='first'?26401:26402
 let ownActive=false
 window.isTauri=true
 window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
 window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
 async invoke(cmd,args){
  if(cmd==='app_info')return {name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
  if(cmd==='get_platform_mode')return {mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
  if(cmd==='load_sources')return {sources:[],guides:[],mappings:[],xtreamSources:sources}
  if(cmd==='is_xtream_connected')return sources.some(source=>source.id===args?.sourceId)
  if(cmd==='load_xtream_catalogue'){
   const source=args?.sourceId
   return {playbackPublication:source===own?publication:siblingPublication,movies:source===own||source===sibling?[{id,name:title,year:2024,categoryId:'264-owned',categoryName:'Fixture Films',
    plot:source===own?'Authored owner film synopsis.':'Authored sibling synopsis; must stay separate.',
    artworkKey:source+':movie:'+id,extension:'webm'}]:[],series:[]}
  }
  if(cmd==='xtream_vod_details'&&args?.sourceId===own&&String(args?.vodId)===id){
   trace.metadata.push([args.sourceId,args.vodId])
   return {id,name:title,plot:'Authored owner film synopsis.',durationSecs:16,containerExtension:'webm'}
  }
  if(cmd==='open_xtream_stream'){
   const read={sourceId:args?.sourceId,streamType:args?.streamType,itemId:args?.itemId,extension:args?.extension,publication:args?.publication}
   trace.opens.push(read)
   if(!ownActive&&trace.opens.length===1&&read.sourceId===own&&read.streamType==='movie'&&read.itemId===id&&read.extension==='webm'&&read.publication===publication){
    ownActive=true
    return {url:handle,session:expectedSession,format:'direct'}
   }
  }
  if(cmd==='close_stream'){
   trace.closes.push(args?.session)
   if(args?.session===expectedSession||args?.session==null){ownActive=false;return null}
  }
  if(['open_xtream_stream','open_stream','open_local_media_stream','xtream_vod_details','close_stream','open_client_server_stream'].includes(cmd)){
   trace.unexpected.push(cmd)
   throw {code:'blocked',message:'Unexpected authored decoder ownership action'}
  }
  if(['get_local_libraries','get_downloads','check_local_media_changes','dvr_get_recordings','dvr_get_rules'].includes(cmd))return []
  if(cmd==='get_local_media_catalogue')return {movies:[],series:[],music:[],totalMediaBytes:0}
  return null
 }}
 const fetchOriginal=window.fetch
 window.fetch=function(input,init){
  const raw=typeof input==='string'?input:input?.url??input?.href
  if(raw===handle&&ownActive){
   trace.fetches.push('owned handle')
   return fetchOriginal.call(this,location.origin+asset,init)
  }
  if(raw?.startsWith('kstream://')){
   trace.unexpected.push('unexpected guarded handle')
   throw Error('Fixture refused an unexpected media handle')
  }
  return fetchOriginal.call(this,input,init)
 }
}
const profile=await mkdtemp(path.join(os.tmpdir(),'kinora-264-authored-only-'))
const progressEntry=({key,ref})=>JSON.parse(localStorage.getItem(key)??'{}').progress?.[ref]??null
const args=binary?.args?.filter(arg=>!['--single-process','--incognito','--in-process-gpu'].includes(arg)&&!arg.startsWith('--user-data-dir='))
async function withFreshProcess(phase,run){
 const ctx=await chromium.launchPersistentContext(profile,{
  executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),args,headless:true,
  viewport:{width:w,height:w===390?844:900},hasTouch:w===390,reducedMotion:'reduce',serviceWorkers:'block',
 })
 const page=ctx.pages()[0]??await ctx.newPage(), blocked=[], errors=[], transfers=[]
 try{
  await ctx.route('**/*',route=>{
   const u=new URL(route.request().url())
   if(u.origin===origin.origin&&u.pathname===asset&&route.request().method()==='GET'){
    transfers.push({method:'GET',bytes:clip.length})
    return route.fulfill({status:200,contentType:'video/webm',headers:{'Cache-Control':'no-store'},body:clip})
   }
   if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return route.continue()
   blocked.push(route.request().resourceType())
   return route.abort()
  })
  await ctx.addInitScript(installedBoundary,{version,own,sibling,id,handle,asset,title,phase})
  page.setDefaultTimeout(12000)
  page.on('pageerror',e=>errors.push(e.message))
  const observations=await run(page)
  const trace=await page.evaluate(()=>window.kinora264Decode)
  assert.deepEqual(trace.opens,[{sourceId:own,streamType:'movie',itemId:id,extension:'webm',publication:(phase==='first'?'1':'2').repeat(32)}])
  assert.deepEqual(trace.fetches,['owned handle'])
  assert.deepEqual(transfers,[{method:'GET',bytes:clip.length}])
  assert.deepEqual(trace.unexpected,[])
  assert.ok(trace.metadata.every(([source,item])=>source===own&&item===id))
  assert.ok(trace.trustedInputs.includes(w===390?'touch':'Enter'))
  assert.deepEqual(blocked.filter(x=>x!=='image'),[])
  assert.deepEqual(errors,[])
  return {...observations,trace,transfers}
 }catch(e){
  report.failures.push({w,phase,message:e.stack,blocked,errors,transfers,trace:await page.evaluate(()=>window.kinora264Decode??null).catch(()=>null)})
  throw e
 }finally{await ctx.close()}
}
const exactPlay=async (page, expectedLabel)=>{
 const pageDetail=page.locator('article.detail')
 await pageDetail.getByRole('heading',{name:title,exact:true}).waitFor()
 await pageDetail.getByText('Authored owner film synopsis.',{exact:true}).first().waitFor()
 assert.equal(await pageDetail.getByText('Authored sibling synopsis; must stay separate.',{exact:true}).count(),0)
 const action=pageDetail.locator('.title-actions-primary a.btn-primary')
 assert.equal(decodeURIComponent(await action.getAttribute('href')),'/watch/'+ownRef)
 const label=(await action.innerText()).trim()
 assert.equal(label,expectedLabel)
 if(w===390)await action.tap()
 else await action.press('Enter')
 await page.waitForURL(u=>decodeURIComponent(u.pathname)==='/watch/'+ownRef)
 return label
}
const advancing=async(page,min,max)=>{
 const found=await page.waitForFunction(({ref,min,max})=>{
  const v=document.querySelector('video.pip-video-element')
  if(!v||v.paused||v.ended||v.readyState<2||v.videoWidth!==640||v.videoHeight!==360||v.currentTime<=min||v.currentTime>=max||
      window.__kinoraPlayback?.activeStream?.ref!==ref||v.getVideoPlaybackQuality().totalVideoFrames<4)return false
  return {time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames,width:v.videoWidth,height:v.videoHeight}
 },{ref:ownRef,min,max})
 return found.jsonValue()
}
try{
 const first=await withFreshProcess('first',async page=>{
  await page.goto(new URL(detail,origin).href)
  assert.equal(await page.evaluate(progressEntry,{key:storage,ref:ownRef}),null)
  assert.equal(await page.evaluate(progressEntry,{key:storage,ref:siblingRef}),null)
  const displayedAction=await exactPlay(page,'Play Movie')
  const start=await advancing(page,.2,2.5)
  await page.screenshot({path:path.join(dir,w+'-264-provider-initial-decoder.png'),animations:'disabled'})
  await page.waitForFunction(({key,ref})=>JSON.parse(localStorage.getItem(key)??'{}').progress?.[ref]?.pos===5,{key:storage,ref:ownRef})
  const saved=await page.evaluate(progressEntry,{key:storage,ref:ownRef})
  assert.ok(saved.pos===5&&saved.dur>=15&&Number.isFinite(saved.at))
  assert.equal(await page.evaluate(progressEntry,{key:storage,ref:siblingRef}),null)
  return {displayedAction,start,saved}
 })
 // The first Chromium process is now closed. The same disposable profile, not an injected progress seed, owns persistence.
 const cold=await withFreshProcess('cold',async page=>{
  await page.goto(new URL(detail,origin).href)
  await page.locator('article.detail').getByRole('heading',{name:title,exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>window.__kinoraPlayback?.activeStream?.ref??null),null)
  assert.deepEqual(await page.evaluate(progressEntry,{key:storage,ref:ownRef}),first.saved)
  assert.equal(await page.evaluate(progressEntry,{key:storage,ref:siblingRef}),null)
  const displayedAction=await exactPlay(page,'Resume Movie')
  await page.waitForFunction(pos=>window.kinora264Decode.seeked.some(s=>Math.abs(s.time-pos)<.75),first.saved.pos)
  const resumed=await advancing(page,first.saved.pos+.12,first.saved.pos+2.5)
  const seeked=await page.evaluate(()=>window.kinora264Decode.seeked)
  assert.ok(seeked.some(s=>Math.abs(s.time-first.saved.pos)<.75))
  assert.equal(await page.evaluate(progressEntry,{key:storage,ref:siblingRef}),null)
  await page.screenshot({path:path.join(dir,w+'-264-provider-cold-resume.png'),animations:'disabled'})
  return {displayedAction,resumed,seeked}
 })
 report.observations.push({w,first,cold,privateProfileUsed:true,externalProvider:false,nativeTransportVerified:false})
}finally{
 await rm(profile,{recursive:true,force:true})
 await writeFile(path.join(dir,w+'-264-provider-decode-resume.json'),JSON.stringify(report,null,2)+'\n')
}
console.log(JSON.stringify(report))
assert.deepEqual(report.failures,[])
assert.equal(report.observations.length,1)
