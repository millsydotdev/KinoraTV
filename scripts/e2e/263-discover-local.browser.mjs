#!/usr/bin/env node
// Original 263/P14: Discover to a real authored local playable title. No provider or installed test.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,readdirSync,mkdirSync,writeFileSync} from 'node:fs'
import {deflateSync} from 'node:zlib'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

const verifyHead='929c946f00fe6a4c5344cf45b15f99033c358b12'
const hashes={
 baseline:{discover:'2ef867a4efdefaf3027d163f481bc3409f092b1c121c0537744c6243e65ff3ae',poster:'c4fb9f4dad917df74695a1b2b260d9f5c6aa3a211bb28f93fe54157de30354a9'},
 candidate:{discover:'3ba236231092835f423f312ae5646c26f59d3883088836842633f537d8e59ea8',poster:'4a2ac732c8a60d6ff00dd5631c2cd8c486289fa705cd40fdaf697c8bad267eef'},
}
const artWidth=120,artHeight=180
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const git=(...args)=>execFileSync('git',args)
const crc32=bytes=>{let crc=-1;for(const n of bytes){crc^=n;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}return (crc^-1)>>>0}
const pngChunk=(tag,bytes)=>{const body=Buffer.concat([Buffer.from(tag),bytes]),sz=Buffer.alloc(4),crc=Buffer.alloc(4);sz.writeUInt32BE(bytes.length);crc.writeUInt32BE(crc32(body));return Buffer.concat([sz,body,crc])}
function posterFixture(){
 const header=Buffer.alloc(13);header.writeUInt32BE(artWidth);header.writeUInt32BE(artHeight,4);header[8]=8;header[9]=2
 const line=1+artWidth*3, data=Buffer.alloc(line*artHeight)
 for(let y=0;y<artHeight;y++)for(let x=0;x<artWidth;x++){
  const at=y*line+1+x*3
  const stripe=x>34&&x<84&&y>=60&&y<120
  const rgb=stripe?[241,151,49]:[28+Math.floor(y/4),74,109+Math.floor(x/4)]
  for(let i=0;i<3;i++)data[at+i]=rgb[i]
 }
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',header),pngChunk('IDAT',deflateSync(data)),pngChunk('IEND',Buffer.alloc(0))])
}
const poster=posterFixture()
const posterUri='data:image/png;base64,'+poster.toString('base64')
const ids={movie:'lm_271film',series:'ls_271series',special:'le_271special',first:'le_271first',later:'le_271later'}
const names={movie:'Survey Light (authored local film)',series:'Field Station (authored local series)',special:'Compass Special',first:'Optical Relay',later:'Paper Bearings'}
if(process.env.KINORA_263_PREFLIGHT==='1'){
 const head=git('rev-parse','HEAD').toString().trim()
 assert.equal(head,verifyHead)
 assert.equal(sha(git('show',head+':src/screens/DiscoverScreen.tsx')),hashes.baseline.discover)
 assert.equal(sha(git('show',head+':src/components/Tiles.tsx')),hashes.baseline.poster)
 assert.deepEqual([poster.readUInt32BE(16),poster.readUInt32BE(20)],[artWidth,artHeight])
 console.log(JSON.stringify({head,authorPoster:{sha:sha(poster),length:poster.length,width:artWidth,height:artHeight},exactOwnedIdentities:ids}))
 process.exit(0)
}
const variant=process.env.KINORA_263_VARIANT??'candidate'
assert.ok(Object.hasOwn(hashes,variant))
const head=git('rev-parse','HEAD').toString().trim()
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
assert.equal(sha(readFileSync('src/screens/DiscoverScreen.tsx')),hashes[variant].discover)
assert.equal(sha(readFileSync('src/components/Tiles.tsx')),hashes[variant].poster)
const diff=sha(git('diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html'))
if(process.env.KINORA_263_REVIEWED_DIFF)assert.equal(diff,process.env.KINORA_263_REVIEWED_DIFF)
else assert.equal(git('status','--porcelain','--untracked-files=no').toString(),'')
const base=new URL(process.env.KINORA_E2E_ORIGIN)
assert.equal(base.hostname,'127.0.0.1');assert.equal(base.protocol,'http:');assert.equal(base.href,base.origin+'/')
const dist=path.resolve(process.env.KINORA_APP_DIST??'dist')
const namesFromDist=readdirSync(path.join(dist,'assets')).filter(x=>/^DiscoverScreen-[A-Za-z0-9_-]+\.js$/.test(x))
assert.equal(namesFromDist.length,1,'Discover lazy module must match exact built asset')
const [chunk]=namesFromDist
const index=sha(readFileSync(path.join(dist,'index.html')))
const chunkSha=sha(readFileSync(path.join(dist,'assets',chunk)))
for(const [url,expected] of [['discover',index],['assets/'+chunk,chunkSha]]){
 const r=await fetch(new URL(url,base),{redirect:'error'})
 assert.equal(r.status,200);assert.equal(sha(Buffer.from(await r.arrayBuffer())),expected)
}
const clips=Object.fromEntries(['ALPHA','BETA'].map(key=>{
 const file=process.env['KINORA_079_CLIP_'+key]
 const expected=process.env['KINORA_271_CLIP_'+key+'_SHA']
 assert.ok(file&&/^[a-f0-9]{64}$/.test(expected??''))
 const bytes=readFileSync(file)
 assert.equal(sha(bytes),expected)
 assert.ok(bytes.length>30000&&bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,codec_type,width,height:format=duration','-of','json',file],{encoding:'utf8'}))
 assert.ok(probe.streams.some(s=>s.codec_type==='video'&&s.width===640&&s.height===360))
 assert.ok(Number(probe.format.duration)>12)
 return [key,{bytes,expected,duration:Number(probe.format.duration)}]
}))
assert.notEqual(clips.ALPHA.expected,clips.BETA.expected)
const tools=path.resolve(process.env.KINORA_BROWSER_TOOLS)
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const packaged=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const out=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
mkdirSync(out,{recursive:true})
const launch=async()=>chromium.launch({headless:true,args:packaged?.args,executablePath:process.env.KINORA_CHROMIUM??await packaged.executablePath()})
const version=JSON.parse(readFileSync('package.json','utf8')).version
const wanted=Number(process.env.KINORA_263_WIDTH??0)
assert.ok([0,1440,390].includes(wanted))
function init({version,profile,ids,names,poster,durations}){
 if(location.protocol!=='http:'||location.hostname!=='127.0.0.1')return
 const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value))
 put('kinora.prefs.v2',{demoMode:profile==='sample',refreshSchedule:'manual',soundFeedback:false,layoutMode:'standard',viewMode:'desktop',contextualGuidance:false})
 put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['films','series'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,legacyConfigured:false})
 put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
 localStorage.setItem('kinora.version.v1',version)
 if(profile==='child'){
  put('kinora.profiles.v1',[{id:'default',name:'Child fixture',avatarColor:'#a14455',avatarIcon:'user',isKids:true,createdAt:1}])
  localStorage.setItem('kinora.active_profile.v1','default')
 }
 const localLib=(id,mediaType)=>({id,mediaType,name:'Discover authored '+mediaType,folders:['/fixture-owned/263/'+id],lastScannedAt:1765000000,autoScan:false,scanIntervalHours:24})
 const filmLib=localLib('fixture-film-folder','movies'),seriesLib=localLib('fixture-series-folder','tv')
 const make=(id,title,season,number,seconds)=>({id,title,seasonNumber:season,episodeNumber:number,durationSecs:seconds,resolution:'640×360',seriesId:ids.series,filePath:'/fixture-owned/263/'+id+'.webm',container:'webm',fileSizeBytes:0,artPath:null})
 const data={music:[],totalMediaBytes:0,
  movies:[{id:ids.movie,libraryId:filmLib.id,title:names.movie,filePath:'/fixture-owned/263/film.webm',year:null,edition:null,resolution:null,container:'webm',fileSizeBytes:0,durationSecs:durations[0],artPath:'/fixture-owned/263/movie-poster.png',backdropPath:null,discoveredAt:1,modifiedAt:1}],
  series:[{id:ids.series,libraryId:seriesLib.id,title:names.series,folderPath:'/fixture-owned/263/series',year:null,artPath:null,backdropPath:null,seasons:[
   {seasonNumber:0,episodes:[make(ids.special,names.special,0,1,null)]},
   {seasonNumber:2,episodes:[make(ids.first,names.first,2,1,durations[0]),make(ids.later,names.later,2,4,durations[1])]},
  ]}],
 }
 window.isTauri=true
 window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
 window.kinora263={reads:0,requests:[],art:[],unexpected:[]}
 const rawFetch=window.fetch
 window.fetch=function(input,opts){
  const raw=typeof input==='string'?input:input?.url??input?.href
  if(raw?.startsWith('kstream://localhost/local/')){
   const match=raw.match(/^kstream:\/\/localhost\/local\/([A-Za-z0-9_]+)\/stream$/)
   if(!match||![ids.movie,ids.later].includes(match[1])){
    window.kinora263.unexpected.push(raw);throw Error('Wrong owned fixture stream')
   }
   window.kinora263.requests.push(match[1])
   return rawFetch.call(window,location.origin+'/__discover263/'+match[1]+'.webm',opts)
  }
  return rawFetch.call(window,input,opts)
 }
 window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:x=>x,
  async invoke(cmd,args){
   switch(cmd){
    case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
    case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
    case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[]}
    case 'get_local_libraries':return profile==='empty'?[]:[filmLib,seriesLib]
    case 'get_local_media_catalogue':
     window.kinora263.reads++
     return profile==='empty'?{movies:[],series:[],music:[],totalMediaBytes:0}:data
    case 'load_local_media_artwork':
     window.kinora263.art.push([args.mediaId,args.variant])
     return args.mediaId===ids.movie&&args.variant==='poster'?{mimeType:'image/png',bytes:poster}:null
    case 'check_local_media_changes':case 'dvr_get_recordings':case 'dvr_get_rules':case 'get_downloads':return[]
    case 'open_stream':case 'open_local_media_stream':
     window.kinora263.unexpected.push(cmd);throw{code:'blocked',message:'Unexpected transport'}
    default:return null
   }
  }
 }
}
const railTitle='From your available catalogue'
const captures=[]
const report={head,diff,variant,index,chunkSha,poster:sha(poster),clips:[clips.ALPHA.expected,clips.BETA.expected],cases:[]}
async function test(width,height,profile){
 const touch=width===390
 const browser=await launch()
 const c=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
 const seen=[], external=[], errors=[]
 try{
  await c.route('**/*',async route=>{
   const raw=route.request().url(),u=new URL(raw)
   if(raw.startsWith('data:')||raw.startsWith('blob:'+base.origin+'/'))return route.continue()
   if(u.origin!==base.origin){external.push(u.origin);return route.abort()}
   if(!u.pathname.startsWith('/__discover263/'))return route.continue()
   const id=u.pathname.match(/^\/__discover263\/([A-Za-z0-9_]+)\.webm$/)?.[1]
   const part=id===ids.movie?clips.ALPHA:id===ids.later?clips.BETA:null
   assert.ok(part,'Only expected exact media can be served')
   seen.push(id)
   const [,first,last]=route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)||[]
   const start=Number(first??0),end=Math.min(Number(last??part.bytes.length-1),part.bytes.length-1)
   const headers={'Cache-Control':'no-store','Accept-Ranges':'bytes'}
   if(start>end)return route.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+part.bytes.length}})
   if(first)headers['Content-Range']='bytes '+start+'-'+end+'/'+part.bytes.length
   return route.fulfill({status:first?206:200,contentType:'video/webm',headers,body:part.bytes.subarray(start,end+1)})
  })
  await c.addInitScript(init,{version,profile,ids,names,poster:[...poster],durations:[clips.ALPHA.duration,clips.BETA.duration]})
  const p=await c.newPage();p.setDefaultTimeout(13000);p.on('pageerror',e=>errors.push(e.message))
  const act=el=>touch?el.tap():el.press('Enter')
  const h1=(name)=>p.getByRole('heading',{name,exact:true,level:1})
  const collection=p.locator('section[data-rail-id="discover-recommended-rail"]').and(p.getByRole('region',{name:railTitle,exact:true}))
  const seriesRef='local-series:'+ids.series, movieRef='local-movie:'+ids.movie
  const seriesUrl='/series/'+encodeURIComponent(seriesRef), movieUrl='/movies/'+encodeURIComponent(movieRef)
  const series=collection.locator('a[href="'+seriesUrl+'"]'), movie=collection.locator('a[href="'+movieUrl+'"]')
  const scope=p.getByRole('tablist',{name:'Discovery categories',exact:true})
  const tab=name=>scope.getByRole('tab',{name,exact:true})
  const selectFormat=async(name,key)=>{
   if(touch)await tab(name).tap();else await tab(name).click()
   await scope.getByRole('tab',{name,exact:true,selected:true}).waitFor()
   await p.waitForURL(u=>u.searchParams.get('type')===key,{waitUntil:'commit'})
  }
  const snap=async label=>{
   const bytes=await p.screenshot({animations:'disabled',scale:'css'})
   const file=width+'-'+profile+'-'+label+'.png';writeFileSync(path.join(out,file),bytes)
   captures.push({file,sha:sha(bytes)})
  }
  const state=()=>p.evaluate(()=>window.kinora263)
  const noOverflow=()=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)
  if(variant==='baseline'){
   await p.goto(new URL('series',base).href)
   const real=p.getByRole('region',{name:'From Your Local Media Library',exact:true})
   await real.locator('a[href="'+seriesUrl+'"]').waitFor()
   await p.goto(new URL('discover?type=series',base).href)
   await h1('Discover').waitFor()
   await p.waitForFunction(()=>window.kinora263?.reads>0)
   await p.getByText(/No matching media in this format yet/).waitFor()
   assert.equal(await collection.count(),0)
   assert.deepEqual(seen,[])
   await snap('lost-local-title')
   return {width,height,profile,red:'Owned title exists in TV Shows but is missing in actual Discover series',blocked:[...new Set(external)]}
  }
  await p.goto(new URL(profile==='empty'||profile==='child'?'discover?type=series':'discover',base).href)
  await h1('Discover').waitFor()
  await p.waitForFunction(()=>window.kinora263?.reads>0)
  if(profile!=='adult'){
   if(profile==='sample'){
    await collection.waitFor()
    assert.ok(await collection.locator('a.card-poster').count()>0)
   }else{
    await p.getByText(/No genre-tagged media in this format yet/).waitFor()
    assert.equal(await collection.count(),0)
   }
   assert.equal(await movie.count(),0);assert.equal(await series.count(),0)
   assert.deepEqual(seen,[])
   assert.deepEqual((await state()).art,[])
   assert.deepEqual(errors,[])
   return {width,height,profile,localCards:0,nativeLibraryRead:(await state()).reads,blocked:[...new Set(external)]}
  }
  await movie.waitFor();await series.waitFor()
  assert.match(await movie.getAttribute('aria-label'),/Local film/)
  assert.match(await series.getAttribute('aria-label'),/Local series/)
  assert.ok(await collection.locator('a.card-poster').count()<=10)
  await movie.scrollIntoViewIfNeeded()
  const image=movie.locator('img.is-loaded')
  await image.waitFor()
  assert.deepEqual(await image.evaluate(x=>[x.naturalWidth,x.naturalHeight,x.currentSrc]),[artWidth,artHeight,posterUri])
  await series.getByRole('img',{name:'Artwork for '+names.series,exact:true}).waitFor()
  assert.equal(await series.locator('img').count(),0)
  const art=(await state()).art
  assert.ok(art.some(([id,v])=>id===ids.movie&&v==='poster'))
  assert.ok(art.some(([id,v])=>id===ids.series&&v==='poster'))
  assert.equal(await noOverflow(),true)
  await snap('distinct-local-tiles')
  await selectFormat('Books','books')
  assert.equal(await collection.count(),0)
  await selectFormat('TV series','series')
  await series.waitFor()
  assert.equal(await movie.count(),0)
  await p.getByText(/No genre-tagged media in this format yet/).waitFor()
  assert.equal(await p.locator('.discover-genre-grid').getByText(names.series,{exact:true}).count(),0)
  await series.scrollIntoViewIfNeeded()
  await snap('series-is-content-not-genre')
  assert.deepEqual(seen,[])
  let chosen,target,ref
  if(touch){
   await act(series);await p.waitForURL(u=>u.pathname===seriesUrl)
   await h1(names.series).waitFor()
   await act(p.getByRole('tab',{name:'Season 2',exact:true}))
   chosen=p.getByRole('link',{name:'Play '+names.later,exact:true})
   ref='local-episode:'+ids.later;target=ids.later
  }else{
   await selectFormat('Movies','movies')
   await movie.waitFor()
   assert.equal(await series.count(),0)
   await act(movie);await p.waitForURL(u=>u.pathname===movieUrl)
   await h1(names.movie).waitFor()
   chosen=p.locator('header.detail-hero .detail-actions a.btn-primary')
   ref=movieRef;target=ids.movie
  }
  assert.equal(await chosen.getAttribute('href'),'/watch/'+encodeURIComponent(ref))
  assert.deepEqual(seen,[],'Opening the local title is not playing')
  await act(chosen)
  await p.waitForURL(u=>decodeURIComponent(u.pathname)==='/watch/'+ref)
  const decoded=await p.waitForFunction(expected=>{
   const v=document.querySelector('.pip-video-element')
   if(!v||window.__kinoraPlayback?.activeStream?.ref!==expected||v.paused||v.videoWidth!==640||v.videoHeight!==360)return false
   const frames=v.getVideoPlaybackQuality().totalVideoFrames
   return v.currentTime>.45&&frames>=4?{time:v.currentTime,frames}:false
  },ref).then(x=>x.jsonValue())
  assert.deepEqual([...new Set(seen)],[target])
  assert.deepEqual([...new Set((await state()).requests)],[target])
  assert.deepEqual((await state()).unexpected,[])
  await snap('real-owned-decoder')
  await p.goBack()
  if(touch)await h1(names.series).waitFor()
  else await h1(names.movie).waitFor()
  await p.goBack()
  await h1('Discover').waitFor()
  const format=touch?'series':'movies'
  await p.waitForURL(u=>u.pathname==='/discover'&&u.searchParams.get('type')===format)
  await (touch?series:movie).waitFor()
  assert.deepEqual(errors,[])
  return {width,height,profile,art,format,ref,decoded,sourceBytes:touch?clips.BETA.expected:clips.ALPHA.expected,blocked:[...new Set(external)]}
 }finally{await browser.close()}
}
try{
 for(const [w,h] of [[1440,900],[390,844]].filter(([w])=>!wanted||wanted===w)){
  report.cases.push(await test(w,h,'adult'))
  if(w===390&&variant==='candidate')for(const profile of ['sample','child','empty'])report.cases.push(await test(w,h,profile))
 }
}finally{
 writeFileSync(path.join(out,'263-discover-replay.json'),JSON.stringify({...report,captures},null,2)+'\n')
}
console.log(JSON.stringify({...report,captures}))
