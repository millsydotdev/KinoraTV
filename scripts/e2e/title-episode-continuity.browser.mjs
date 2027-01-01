#!/usr/bin/env node
// D06 product browser acceptance. Only a loopback production preview and two pre-existing authored WebM fixtures.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync} from 'node:fs'
import path from 'node:path'
import { installBrowserFullscreenIpc, assertBrowserFullscreenReceipt } from './fixtures/browser-fullscreen-ipc.mjs'
import {pathToFileURL} from 'node:url'
const base=new URL(process.env.KINORA_E2E_ORIGIN??'http://127.0.0.1:4191').origin
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
const tools=path.resolve(process.env.KINORA_BROWSER_TOOLS??'../.kinora-browser-tools/node_modules')
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bundled=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const sha=(x)=>createHash('sha256').update(x).digest('hex')
const out=process.env.KINORA_E2E_EVIDENCE_DIR
if(out)mkdirSync(out,{recursive:true})
const state=JSON.parse(readFileSync('package.json','utf8'))
const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
const indexSha=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const served=await fetch(base+'/movies',{redirect:'error'})
assert.equal(served.status,200)
assert.equal(sha(Buffer.from(await served.arrayBuffer())),indexSha,'This preview must serve the exact recorded compiled dist')
const diffSha=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
if(process.env.KINORA_E2E_EXPECTED_SHA)assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const surface=process.env.KINORA_271_SURFACE??'both'
const c16Mode=process.env.KINORA_231_STILL
if(c16Mode){
 assert(['red','green'].includes(c16Mode)&&surface==='curated')
 assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
 assert.match(process.env.KINORA_231_PRODUCT_DELTA??'',/^[0-9a-f]{64}$/)
 assert.equal(diffSha,process.env.KINORA_231_PRODUCT_DELTA)
}
assert(['b03-local-extras','b03-trailer-role','both','curated','local','home','home-empty','collection-manual','saved-lists','c17-combined','s071-dock','vod-profile-resume','d11-video-modes','b03-owned-results','b03-server-browse','b03-hero-actions','home-local-resume'].includes(surface))
const localExtras=surface==='b03-local-extras'
const heroProof=surface==='b03-hero-actions'
const heroRed=process.env.KINORA_264_HERO_BASELINE==='1'
const heroHandle='kstream://localhost/264b0000000000000000000000000001'
const heroMovie='/__kinora271/authored-hero-movie.webm'
const heroPreview='/__kinora271/authored-hero-preview.webm'
const extrasRed=process.env.KINORA_264_EXTRAS_BASELINE==='1'
const trailerRoles=surface==='b03-trailer-role'
const trailerRolesRed=process.env.KINORA_264_TRAILER_ROLE_BASELINE==='1'
const resumeHome=surface==='home-local-resume'
const resumeRemovalProof=Boolean(process.env.KINORA_263_RESUME_REMOVAL)
const pairedResumeProof=Boolean(process.env.KINORA_098_PAIRED_RESUME)
const home=surface.startsWith('home')&&!resumeHome
const resumeRed=process.env.KINORA_263_HOME_RESUME_RED==='1'
if(resumeHome){
 assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
 assert.match(process.env.KINORA_263_HOME_RESUME_DELTA??'',/^[0-9a-f]{64}$/)
 assert.equal(diffSha,process.env.KINORA_263_HOME_RESUME_DELTA)
 if(resumeRed)assert.equal(diffSha,sha(''),'RED must keep tracked product unchanged')
}
const ownedResults=surface==='b03-owned-results'
const serverBrowse=surface==='b03-server-browse'
const serverBrowseRed=process.env.KINORA_264_SERVER_BROWSE_BASELINE==='1'
const ownedResultsRed=process.env.KINORA_264_OWNED_RESULTS_BASELINE==='1'
const savedLists=surface==='saved-lists'
const trailerProof=process.env.KINORA_264_TRAILER==='1'
if(trailerProof){
 assert(['curated','c17-combined'].includes(surface))
 assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
 assert.equal(diffSha,process.env.KINORA_264_PRODUCT_DELTA??sha(''))
}

if(savedLists&&process.env.KINORA_272_LIBRARY_SHA){
 const expected=process.env.KINORA_272_LIBRARY_SHA
 assert.match(expected,/^[0-9a-f]{64}$/)
 assert.equal(sha(readFileSync('src/screens/Library.tsx')),expected,'Exact Library product for the saved-list replay')
}
const clips=(surface==='curated'||trailerRoles?[]:['ALPHA','BETA']).map(key=>{
 const location=process.env['KINORA_079_CLIP_'+key]
 const expected=process.env['KINORA_271_CLIP_'+key+'_SHA']
 assert(location&&/^[0-9a-f]{64}$/.test(expected??''),'Supply exact already authored #079 fixture and independently known digest.')
 const data=readFileSync(location)
 assert.equal(sha(data),expected)
 assert.ok(data.length>30000&&data.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,codec_type,width,height:format=duration','-of','json',location],{encoding:'utf8'}))
 assert(probe.streams.some(s=>s.codec_type==='video'&&s.width===640&&s.height===360))
 assert(Number(probe.format.duration)>12)
 return {data,hash:expected,duration:Number(probe.format.duration)}
})
if(clips.length)assert.notEqual(clips[0].hash,clips[1].hash)
const ids={movie:'lm_271film',series:'ls_271series',special:'le_271special',first:'le_271first',later:'le_271later',missing:'le_271unknown'}
const names={movie:'Survey Light (authored local film)',series:'Field Station (authored local series)',special:'Compass Special',first:'Optical Relay',later:'Paper Bearings'}
const launch=async()=>chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await bundled.executablePath(),args:bundled?.args.filter(arg=>arg!=='--single-process'),headless:true})
const cases=Number(process.env.KINORA_271_WIDTH??0)
if(heroProof){
 assert([1440,390].includes(cases))
 assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
 assert.match(process.env.KINORA_264_HERO_DELTA??'',/^[0-9a-f]{64}$/)
 assert.equal(diffSha,process.env.KINORA_264_HERO_DELTA,'Exact B03 Hero product diff')
}
if(trailerRoles){
 assert([1440,390].includes(cases))
 assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
 assert.match(process.env.KINORA_264_TRAILER_ROLE_DELTA??'',/^[0-9a-f]{64}$/)
 assert.equal(diffSha,process.env.KINORA_264_TRAILER_ROLE_DELTA)
}
if(trailerProof)assert([1440,390].includes(cases),'Use one viewport per trailer honesty replay')
if(localExtras){
 assert([1440,390].includes(cases),'Use one viewport per exact B03 bonus or trailer role replay.')
 assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
 assert.match(process.env.KINORA_264_EXTRAS_DELTA??'',/^[0-9a-f]{64}$/)
 assert.equal(diffSha,process.env.KINORA_264_EXTRAS_DELTA)
}
if(serverBrowse){
 assert([1440,390].includes(cases),'Run each exact catalogue width separately.')
 assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
 assert.match(process.env.KINORA_264_SERVER_BROWSE_DELTA??'',/^[0-9a-f]{64}$/)
 assert.equal(diffSha,process.env.KINORA_264_SERVER_BROWSE_DELTA,'Exact server browse product diff')
}
if(ownedResults){
 assert([1440,390].includes(cases),'Use one viewport per exact B03 results replay.')
 assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
 assert.match(process.env.KINORA_264_OWNED_RESULTS_DELTA??'',/^[0-9a-f]{64}$/)
 assert.equal(diffSha,process.env.KINORA_264_OWNED_RESULTS_DELTA,'Exact owned-results product diff')
}
assert((surface==='s071-dock'?[1440,844]:[0,1440,390]).includes(cases),'Run one width per process for S07.1')
const audioPath='/__kinora271/authored-audio.wav'
const audioHandle='http://kstream.localhost/02480248024802480248024802480248'
const wav=Buffer.alloc(44+16000*35)
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28)
wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
for(let i=44;i<wav.length;i+=2)wav.writeInt16LE(Math.round(800*Math.sin((i-44)*.12)),i)
if(surface==='vod-profile-resume'){
 assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
 assert.equal(diffSha,process.env.KINORA_253_PRODUCT_DELTA??sha(''))
 assert.ok([1440,390].includes(cases),'Use one viewport per video owner replay.')
}
if(surface==='s071-dock'){
 assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
 assert.equal(diffSha,process.env.KINORA_248_PRODUCT_DELTA??sha(''))
}
const result={head,indexSha,diffSha,clips:clips.map(c=>c.hash),records:[],failures:[]}
function seed({version,demo,ids,names,durations,emptyCatalogue,manualCollection,savedLists,providerProof,ownedResults,serverBrowse,audioDock,audioPath,audioHandle,vodOwner,localExtras,heroProof,heroHandle,heroMovie,heroPreview,c16Mode,resumeHome,resumeRemovalProof,pairedResumeProof}){
 if(location.protocol!=='http:'||location.hostname!=='127.0.0.1')return
 const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value))
 put('kinora.prefs.v2',{demoMode:demo,refreshSchedule:'manual',soundFeedback:false,layoutMode:'standard'})
 put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['films','series'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
 put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
 localStorage.setItem('kinora.version.v1',version)
 // No progress/history/watch/selection seeds. One authored positive cast record exercises
 // existing display hierarchy; negative title intentionally has no metadata record.
 if(heroProof&&!demo){
  const r={id:'custom-res-b03-authored-trailer',name:'Authored North Pier Archive',description:'Owned promotional clip for this archive.',
   resourceType:'archive',category:'movies',subcategory:'film-archives',provider:'Authored one-title archive',
   url:'https://b03-author.fixture.invalid/archive',dateDiscovered:'2025-01-01',lastVerified:'2025-01-01',
   verificationStatus:'discovered',provides:'Archive listing with a separate preview',supportedByKinora:false,
   trailerUrl:location.origin+heroPreview,tags:['archive','personal']}
  put('kinora.personalMediaLibrary.v1',{version:1,lastUpdated:1,
   items:{[r.id]:{resourceId:r.id,addedAt:1,enabled:true,isFavourite:false}},customResources:{[r.id]:r}})
 }
 if(demo){
  put('kinora.metadata_cache.v1',{
   'movie:glasshouse':{id:'fixture-271-cast',tmdbId:0,title:'Glasshouse',cast:['Authored Cast Entry'],director:'Authored Director Entry',genres:[]},
   ...(c16Mode?{'series:ninth-ward':{id:'fixture-c16-exact-series',tmdbId:0,title:'The Ninth Ward',seasons:[],backdropUrl:'/art/ninth-ward.jpg'}}:{}),
  })
  return
 }
 const library={id:'lib-271',name:'D06 authored fixture folder',lastScannedAt:1765000000,folders:['/fixture-owned/d06'],mediaType:resumeHome||resumeRemovalProof||pairedResumeProof?'tv':'mixed',autoScan:false,scanIntervalHours:24}
 const makeEp=(id,title,seasonNumber,episodeNumber,durationSecs,resolution)=>({id,title,seasonNumber,episodeNumber,durationSecs,resolution,seriesId:ids.series,filePath:'/fixture-owned/d06/'+id+'.webm',container:'webm',fileSizeBytes:0,artPath:null})
 const catalogue={music:[],totalMediaBytes:0,
  movies:[{id:ids.movie,libraryId:library.id,title:names.movie,filePath:'/fixture-owned/d06/film.webm',year:null,edition:null,resolution:null,container:'webm',fileSizeBytes:0,durationSecs:null,artPath:null,backdropPath:null,discoveredAt:1,modifiedAt:1}],
  series:[{id:ids.series,libraryId:library.id,title:names.series,folderPath:'/fixture-owned/d06/title',year:null,artPath:null,backdropPath:null,seasons:[
   {seasonNumber:0,episodes:[makeEp(ids.special,names.special,0,1,null,null)]},
   {seasonNumber:2,episodes:[makeEp(ids.first,names.first,2,1,durations[0],'640×360'),makeEp(ids.later,names.later,2,4,durations[1],'640×360')]},
   {seasonNumber:5,episodes:[]},
  ]}],
 }
 if(resumeHome||resumeRemovalProof||pairedResumeProof)catalogue.movies[0].libraryId='lib-271-films'
 if(localExtras){
  library.mediaType='movies'
  catalogue.series[0].libraryId='lib-271-tv'
  const clip=(id,libraryId,file)=>({...catalogue.movies[0],id,libraryId,title:'Authored Bonus Field Roll',
   filePath:'/fixture-owned/d06/'+file,durationSecs:durations[1]})
  const testCase=sessionStorage.getItem('b03-index')
  catalogue.movies.push(
   clip('lm_b03bonus_north',testCase==='north-missing'?'b03-bonus-cross':'b03-bonus-north','North-field-roll.webm'),
   clip('lm_b03bonus_south','b03-bonus-south','South-field-roll.webm'),
  )
  if(testCase==='north-collision')catalogue.movies.push(clip('lm_b03bonus_north','b03-bonus-south','Other-file-same-id.webm'))
  if(testCase==='parent-collision')catalogue.movies.push({...catalogue.movies[0],libraryId:'b03-bonus-south',filePath:'/fixture-owned/d06/Other-parent-same-id.webm'})
 }
 if(savedLists&&sessionStorage.getItem('fixture-d07-saved')===null){
  put('kinora.profiles.v1',[
   {id:'default',name:'Fixture Owner',avatarColor:'#e50d24',avatarIcon:'user',isKids:false,createdAt:1},
   {id:'guest_272',name:'Fixture Guest',avatarColor:'#2457a4',avatarIcon:'star',isKids:false,createdAt:2},
  ])
  localStorage.setItem('kinora.active_profile.v1','default')
  const first='local-episode:'+ids.first,later='local-episode:'+ids.later,film='local-movie:'+ids.movie
  const absent='local-episode:'+ids.missing
  const library={favourites:[],watchlist:[],progress:{},watched:[],history:[],collections:[],reminders:[],recentSearches:[]}
  put('kinora.library.v2',{...library,watchlist:[first,later,film,absent],favourites:[film,later,absent,first],
   collections:[{id:'owner-guard-272',name:'Unaffected collection',createdAt:1,items:[later]}]})
  put('kinora.library.v2.guest_272',{...library,watchlist:[later],favourites:[later,first]})
  sessionStorage.setItem('fixture-d07-saved','1')
 }
 if(vodOwner){
  if(sessionStorage.getItem('fixture-vod-owner-253')===null){
   const profiles=[
    {id:'default',name:'Resume Owner',avatarColor:'#e50d24',avatarIcon:'user',isKids:false,createdAt:1},
    {id:'guest_253',name:'Resume Guest',avatarColor:'#2457a4',avatarIcon:'star',isKids:false,createdAt:2},
   ]
   put('kinora.profiles.v1',profiles)
   localStorage.setItem('kinora.active_profile.v1','default')
   const blank={favourites:[],watchlist:[],progress:{},watched:[],history:[],collections:[],reminders:[],recentSearches:[]}
   put('kinora.library.v2',blank)
   put('kinora.library.v2.guest_253',blank)
   put('kinora.prefs.v2.guest_253',{demoMode:false,refreshSchedule:'manual',soundFeedback:false,layoutMode:'standard'})
   put('kinora.onboarding.v2.guest_253',{version:2,status:'completed',path:'easy',step:'done',interests:['films','series'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
   put('kinora.whats_new_seen.v2.guest_253',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
   sessionStorage.setItem('fixture-vod-owner-253','1')
  }
  window.vod253Seeks=[]
  document.addEventListener('seeked',event=>{
   const video=event.target
   if(event.isTrusted&&video instanceof HTMLVideoElement&&video.matches('.pip-video-element'))
   window.vod253Seeks.push({at:video.currentTime,frames:video.getVideoPlaybackQuality().totalVideoFrames})
  },true)
 }
 if(manualCollection&&!localStorage.getItem('kinora.library.v2'))put('kinora.library.v2',{
  collections:[{id:'d07-owned',name:'Owned field recordings',description:'Preserve this collection',createdAt:1765000000,items:[
    'local-episode:'+ids.later,'local-episode:d07-missing-episode','local-movie:d07-missing-movie',
  ]},{id:'d07-empty',name:'An empty field collection',createdAt:1765000000,items:[]}],
 })
 if(manualCollection&&sessionStorage.getItem('fixture-d07-index')===null)sessionStorage.setItem('fixture-d07-index','held')
 if(manualCollection&&sessionStorage.getItem('fixture-d07-index')==='held'){
  window.kinoraD07Wait=new Promise(resolve=>window.kinoraD07Release=resolve)
 }
 if(audioDock){
  const show='owned-248-podcast'
  const time='2026-12-15T00:00:00Z'
  put('kinora.podcast.subscriptions.v1',[{
   id:show,title:'Owned S07.1 series',author:'Local Fixture',feedUrl:location.origin+'/owned-248.xml',
   subscribedAt:time,lastRefreshedAt:time,episodesCount:8,
  }])
  put('kinora.podcast.episodes.v1',{[show]:Array.from({length:8},(_,i)=>({
   id:'s071-episode-'+i,guid:'s071-episode-'+i,podcastId:show,title:'Audio layout episode '+(i+1),
   description:'Authored local PCM for the layout and playback handoff.',publishedDate:time,
   audioUrl:location.origin+audioPath,mimeType:'audio/wav',duration:'0:35',durationMs:35000,
  }))})
 }
 if((ownedResults||serverBrowse)&&!localStorage.getItem('kinora.media_servers.v1')){
  // Authored and configured independently; two instances deliberately share bare movie and series IDs.
  const serverIds=['b03-jelly-one','b03-jelly-two']
  const serverOwners=serverBrowse?['Authored Shared Server','Authored Shared Server']:['Authored North Server','Authored South Server']
  const libraryIds=['b03-films','b03-shows','b03-disabled']
  const ownerUrl=id=>location.origin+'/__kinora-b03/'+id
  const servers=serverIds.map((id,i)=>({id,name:serverOwners[i],serverType:'jellyfin',url:ownerUrl(id),
   userId:'authored-user-'+i,authToken:'',libraries:[
    {id:libraryIds[0],kind:'movies',name:'Own authored films',enabled:true},
    {id:libraryIds[1],kind:'series',name:'Own authored shows',enabled:true},
    {id:libraryIds[2],kind:'movies',name:'Hidden old film cache',enabled:false},
   ]}))
  const row=(serverId,id,kind,title,libraryId,overview)=>({serverId,id,kind,title,libraryId,overview,year:2024,
   serverType:'jellyfin',streamUrl:ownerUrl(serverId)+'/browse-do-not-play/'+kind+'/'+id})
  const cache=Object.fromEntries(serverIds.map((id,i)=>[id,[
   row(id,ids.movie,'movie','Authored Harbour Film',libraryIds[0],'Owned movie synopsis '+i),
   row(id,ids.series,'series','Authored Harbour Series',libraryIds[1],'Owned series synopsis '+i),
   row(id,'b03-disabled-film','movie','Authored Disabled Film',libraryIds[2],'Must stay in storage and off catalogue'),
  ]]))
  cache[serverIds[0]].push(row(serverIds[1],'b03-foreign-film','movie','Authored Foreign Film',libraryIds[0],'Wrong cache owner'))
  cache['b03-removed']=[row('b03-removed','b03-orphan-series','series','Authored Orphan Series',libraryIds[1],'No configured owner')]
  if(serverBrowse){
   const emptyId='b03-empty'
   servers.push({id:emptyId,name:'Authored Empty Server',serverType:'jellyfin',url:ownerUrl(emptyId),authToken:'',libraries:[]})
   for(const [kind,libraryId] of [['movie',libraryIds[0]],['series',libraryIds[1]]]){
    for(let i=1;i<=25;i++){
     cache[serverIds[0]].push(row(serverIds[0],'b03-more-'+kind+'-'+i,kind,'Indexed '+kind+' '+String(i).padStart(2,'0'),libraryId,'An independently indexed authored item'))
    }
   }
  }
  put('kinora.media_servers.v1',servers)
  put('kinora.media_server_items.v1',cache)
 }
 const providerId='xt-c17-maker',otherProviderId='xt-c17-other'
 const primaryPublication='4'.repeat(32),peerPublication='5'.repeat(32),detailPublication='6'.repeat(32)
 const source=(id,name,series)=>({id,name,addedAt:1765000000,lastSuccess:1765000000,movies:ownedResults?1:0,series,enabled:true})
 const providerSources=providerProof?[source(providerId,'Authored Relay Source',3),source(otherProviderId,'Other Relay Source',1)]:[]
 const title=(id,name,categoryId)=>({id,name,categoryId,year:2024,plot:'Source-supplied series overview.',extension:'webm',artworkKey:'authored:c17:series:'+id})
 const providerList=sourceId=>({playbackPublication:sourceId===providerId?primaryPublication:peerPublication,movies:ownedResults?[title(
  sourceId===providerId?'100':'101',sourceId===providerId?'Authored Relay Feature':'Other Provider Feature','c17-drama',
 )]:[],series:sourceId===providerId?[
  title('100',ownedResults?'Authored Relay Series':'Provider Field Radio','c17-drama'),title('200','Same Source Drama','c17-drama'),title('300','Different Category','c17-news'),
 ]:sourceId===otherProviderId?[title('100','Other Source Drama','c17-drama')]:[]})
 const episode=(id,number,title,plot,runtimeSeconds,releaseDate)=>({id,number,title,plot,runtimeSeconds,releaseDate,extension:'webm',artworkKey:'authored:c17:episode:'+id})
 const seriesDetails={sourceId:providerId,seriesId:'100',playbackPublication:primaryPublication,detailPublication,plot:'An authored series description for the exact configured source.',genre:'Drama, Mystery',cast:'Ada Relay, Bea Field',seasons:[
  {number:1,episodes:[episode('first',1,'First Relay','Season one, not the requested episode.',1200,'2024-07-01')]},
  {number:2,episodes:[episode('exact',4,'Last Relay','The exact second-season episode description.',1440,'2024-08-09')]},
 ]}
 window.isTauri=true
 window.kinora271={reads:0,streams:[],unexpected:[],providerLoads:[],providerCatalogueLoads:[]}
 if(resumeHome){
  window.kinora263Seeks=[]
  document.addEventListener('seeked',e=>{
   if(e.isTrusted&&e.target instanceof HTMLVideoElement)window.kinora263Seeks.push(e.target.currentTime)
  },true)
 }
 let activeAudioSession=null
 let nextAudioSession=24800
 if(audioDock)window.kinora271.audioSessions=[]
 window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
 let heroSession=null
 const original=window.fetch
 window.fetch=function(input,init){
  const raw=typeof input==='string'?input:input?.url??input?.href
  if(heroProof&&raw===heroHandle&&heroSession!==null)return original.call(window,location.origin+heroMovie,init)
  const prefix='kstream://localhost/local/'
  if(raw?.startsWith(prefix)){
   const m=raw.slice(prefix.length).match(/^([A-Za-z0-9_]+)\/stream$/)
   if(!m||![ids.movie,ids.special,ids.first,ids.later,...(localExtras?['lm_b03bonus_north','lm_b03bonus_south']:[])].includes(m[1])){
    window.kinora271.unexpected.push(raw)
    throw Error('Unexpected local media fixture identity')
   }
   window.kinora271.streams.push(m[1])
   return original.call(window,location.origin+'/__kinora271/'+m[1]+'.webm',init)
  }
  return original.call(window,input,init)
 }
 window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
  async invoke(cmd, args){
      if (window.kinoraD11WindowInvoke && (cmd === 'plugin:window|is_fullscreen' || cmd === 'plugin:window|set_fullscreen')) {
        return window.kinoraD11WindowInvoke(cmd, args)
      }
   if (cmd === 'update_remote_media') {
     const state = window.__kinoraProfileMediaFixture ??= { owner: null, generation: 0, media: [] }
     const update = args?.update
     if (update?.action === 'bind') {
       if (update.owner !== undefined && update.owner !== null && typeof update.owner !== 'string') return null
       const owner = typeof update.owner === 'string'
         && update.owner.length > 0
         && new TextEncoder().encode(update.owner).length <= 256
         ? update.owner : null
       if (owner === null || state.owner !== owner) state.media = []
       state.owner = null
       if (!Number.isSafeInteger(state.generation + 1)) return null
       state.generation += 1
       state.owner = owner
       return owner === null ? 0 : state.generation
     }
     if (update?.action === 'replace' && state.owner !== null
       && Number.isSafeInteger(update.generation) && update.generation === state.generation
       && Array.isArray(update.media)) {
       state.media = update.media.slice(0, 10_000)
       return state.generation
     }
     return null
   }
   switch(cmd){
    case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
    case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
    case 'set_platform_mode': return {mode:args.mode,serverUrl:args.serverUrl??null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
    case 'client_server_sse_connect': return true
    case 'client_server_sse_disconnect': return null
    case 'client_server_request': {
     const watchProgress=JSON.parse(sessionStorage.getItem('kinora-098-paired-progress')??'null')
     if(!watchProgress || args.serverUrl!=='https://paired-resume.fixture.invalid:5198' || args.fingerprint!=='A'.repeat(64)) throw Error('Unexpected paired-resume fixture')
     const audit=JSON.parse(sessionStorage.getItem('kinora-098-pair-audit')??'{"pairCount":0,"libraryReads":0,"progressRequests":[]}')
     let response, status=200
     if(args.path==='/pair'&&args.method==='POST'&&JSON.parse(args.body).pin==='120098'){
      audit.pairCount++; response={ok:true,token:'authored-disposable-098-token'}
     } else if(args.path==='/api/info' && args.method==='GET') response={name:'Authored paired fixture',version}
     else if(args.authToken==='authored-disposable-098-token'){
      if(args.path==='/api/library'&&args.method==='GET'){audit.libraryReads++;response={favourites:[],watchlist:[],watchProgress}}
      else if(['/api/channels','/api/sources','/api/epg','/api/media'].includes(args.path)&&args.method==='GET') response=[]
      else if(args.path==='/api/sync/progress'&&args.method==='POST'){audit.progressRequests.push(JSON.parse(args.body));status=503;response={ok:false}}
     }
     if(!response)throw Error('Unexpected paired-resume fixture action')
     sessionStorage.setItem('kinora-098-pair-audit',JSON.stringify(audit))
     return {ok:status===200,status,body:JSON.stringify(response)}
    }
    case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:providerSources}
    case 'is_xtream_connected':return providerProof&&providerSources.some(item=>item.id===args?.sourceId)
    case 'load_xtream_catalogue':
     if(!providerProof)return null
     window.kinora271.providerCatalogueLoads.push(args?.sourceId)
     return providerList(args?.sourceId)
    case 'xtream_series_details':
     if(providerProof&&args?.sourceId===providerId&&args?.seriesId==='100'){
      window.kinora271.providerLoads.push({sourceId:args.sourceId,seriesId:args.seriesId});return seriesDetails
     }
     window.kinora271.unexpected.push({cmd,args});throw{code:'blocked',message:'Unexpected authored provider fixture identity'}
    case 'get_local_libraries':
     if(localExtras&&sessionStorage.getItem('b03-index')==='folders-unavailable')throw{code:'storage',message:'Authored folder-read refusal'}
     return localExtras?[library,{...library,id:'lib-271-tv',name:'Authored local series',mediaType:'tv'},{...library,id:'b03-bonus-north',name:'Authored North clips'},{...library,id:'b03-bonus-south',name:'Authored South clips'},{...library,id:'b03-bonus-cross',name:'Authored another copy'}]:resumeHome||resumeRemovalProof||pairedResumeProof?[library,{...library,id:'lib-271-films',name:'Authored films',mediaType:'movies'}]:[library]
    case 'get_local_media_catalogue':window.kinora271.reads++;
     if(resumeHome){
      const mode=()=>sessionStorage.getItem('fixture-home-263-index')
      if(mode()==='held')await new Promise(resolve=>window.kinora263Release=resolve)
      window.kinora263IndexReceipt=mode()??'ready'
      if(mode()==='refused')throw{code:'storage',message:'Authored catalogue refusal fixture'}
      if(mode()==='missing')return {...catalogue,series:catalogue.series.map(s=>({...s,
       seasons:s.seasons.map(season=>({...season,episodes:season.episodes.filter(e=>e.id!==ids.later)})),
      }))}
     }
     if(manualCollection)await window.kinoraD07Wait
     return emptyCatalogue||manualCollection&&sessionStorage.getItem('fixture-d07-index')==='absent'?{movies:[],series:[],music:[],totalMediaBytes:0}:catalogue
    case 'load_media_server_tokens':
     return serverBrowse ? {'b03-jelly-one':'authored-local-fixture-one','b03-jelly-two':'authored-local-fixture-two'} : null
    case 'media_server_request':
     if(serverBrowse){
      const url=new URL(args.url)
      const path='/__kinora-b03/b03-jelly-two/Shows/'+ids.series+'/Seasons'
      if(args.method==='GET'&&url.origin===location.origin&&url.pathname===path&&url.searchParams.get('userId')==='authored-user-1'&&args.headers?.['X-MediaBrowser-Token']==='authored-local-fixture-two'){
       window.kinora271.serverBrowseReads??=[]
       window.kinora271.serverBrowseReads.push(url.pathname)
       return {ok:true,status:200,body:JSON.stringify({Items:[]})}
      }
      window.kinora271.unexpected.push('unexpected catalogue bridge request')
      throw{code:'blocked',message:'Unexpected owned catalogue route'}
     }
     return null
    case 'check_local_media_changes':case 'dvr_get_recordings':case 'dvr_get_rules':case 'get_downloads':return[]
    case 'open_xtream_stream':
     if(heroProof&&heroSession===null&&args?.sourceId==='xt-c17-maker'&&args?.streamType==='movie'&&String(args?.itemId)==='100'&&args?.extension==='webm'&&args?.publication===primaryPublication){
      heroSession=26431
      window.kinora271.heroOpens=[{sourceId:args.sourceId,type:args.streamType,id:String(args.itemId),format:args.extension,publication:args.publication}]
      return {url:heroHandle,session:heroSession,format:'direct'}
     }
     if(heroProof){window.kinora271.unexpected.push(cmd);throw{code:'blocked',message:'Unexpected Featured playback admission'}}
     return null
    case 'open_stream':
     if(audioDock&&args?.url===location.origin+audioPath&&activeAudioSession===null){
      activeAudioSession=++nextAudioSession
      window.kinora271.audioSessions.push({kind:'open',session:activeAudioSession})
      return {url:audioHandle,session:activeAudioSession,format:'direct'}
     }
     window.kinora271.unexpected.push(cmd);throw{code:'blocked',message:'Unexpected audio fixture admission'}
    case 'close_stream':
     if(heroProof&&args?.session===heroSession){heroSession=null;return null}
     if(!audioDock)return null
     if(activeAudioSession!==null&&args?.session===activeAudioSession){
      window.kinora271.audioSessions.push({kind:'close',session:activeAudioSession})
      activeAudioSession=null
      return null
     }
     window.kinora271.unexpected.push(cmd);throw{code:'blocked',message:'Unexpected audio fixture session release'}
    case 'open_local_media_stream':
     window.kinora271.unexpected.push(cmd);throw{code:'blocked',message:'Unexpected local fixture admission'}
    default:return null
   }
  }
 }
}
async function run(w,h,demo){
 const browser=await launch()
 try{
 const touch=w===390||surface==='s071-dock'&&w===844
 const rotateDock=surface==='s071-dock'&&w===844
 const viewport=rotateDock?{width:390,height:844}:{width:w,height:h}
 const context=await browser.newContext({viewport,hasTouch:touch,acceptDownloads:surface==='collection-manual',reducedMotion:'reduce',serviceWorkers:'block'})
 const errors=[], served=[], trailerRequests=[], heroTransfers=[]
 let c16Response='held', c16Corrupt=0, releaseC16, markC16Requested
 const c16BlockedMedia=[]
 const c16Gate=new Promise(resolve=>releaseC16=()=>{c16Response='failed';resolve()})
 const c16Requested=new Promise(resolve=>markC16Requested=resolve)
 try{
  await context.route('**/*',async r=>{
   const raw=r.request().url(),u=new URL(raw)
   if(c16Mode&&r.request().resourceType()==='media'){
    c16BlockedMedia.push(u.pathname)
    return r.abort()
   }
   if(c16Mode&&u.origin===base&&u.pathname==='/art/ninth-ward-2.jpg'&&c16Response!=='normal'){
    markC16Requested()
    if(c16Response==='held')await c16Gate
    c16Corrupt++
    return r.fulfill({status:200,contentType:'image/jpeg',headers:{'Cache-Control':'no-store'},body:'intentionally corrupt episode still bytes'})
   }
   if(c16Mode&&u.origin===base&&u.pathname==='/art/ninth-ward.jpg'&&c16Response==='all-invalid'){
    return r.fulfill({status:404,contentType:'text/plain',headers:{'Cache-Control':'no-store'},body:'authored unavailable series backdrop'})
   }
   if(raw.startsWith('data:')||raw.startsWith('blob:'+base+'/'))return r.continue()
   if(surface==='s071-dock'&&raw===audioHandle){
    const [,first,last]=r.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)||[]
    const lo=Number(first??0),hi=Math.min(last ? Number(last) : wav.length-1,wav.length-1)
    const headers={'Cache-Control':'no-store','Accept-Ranges':'bytes','Access-Control-Allow-Origin':base}
    if(lo>hi)return r.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+wav.length}})
    if(first)headers['Content-Range']='bytes '+lo+'-'+hi+'/'+wav.length
    return r.fulfill({status:first?206:200,contentType:'audio/wav',headers,body:wav.subarray(lo,hi+1)})
   }
   if(u.origin!==base){
    if((trailerProof||trailerRoles||localExtras||heroProof)&&r.request().resourceType()==='media')trailerRequests.push(u.pathname)
    return r.abort()
   }
   if(surface==='s071-dock'&&u.pathname===audioPath)return r.abort()
   if(heroProof&&(u.pathname===heroMovie||u.pathname===heroPreview)){
    assert.equal(r.request().method(),'GET')
    heroTransfers.push(u.pathname)
    return r.fulfill({status:200,contentType:'video/webm',headers:{'Cache-Control':'no-store'},body:clips[u.pathname===heroMovie?0:1].data})
   }
   if(!u.pathname.startsWith('/__kinora271/'))return r.continue()
   const m=u.pathname.match(/^\/__kinora271\/([A-Za-z0-9_]+)\.webm$/)
   const id=m?.[1]
   const clip=id===ids.movie||id===ids.first||localExtras&&id==='lm_b03bonus_south'?clips[0]:id===ids.special||id===ids.later||localExtras&&id==='lm_b03bonus_north'?clips[1]:null
   assert(clip,'Only explicitly authored local asset identities are served')
   served.push(id)
   const [,first,last]=r.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)||[]
   const lo=Number(first??0),hi=Math.min(Number(last??clip.data.length-1),clip.data.length-1)
   const headers={'Cache-Control':'no-store','Accept-Ranges':'bytes'}
   if(lo>hi)return r.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+clip.data.length}})
   if(first)headers['Content-Range']='bytes '+lo+'-'+hi+'/'+clip.data.length
   return r.fulfill({status:first?206:200,contentType:'video/webm',headers,body:clip.data.subarray(lo,hi+1)})
  })
  if(surface==='d11-video-modes') await context.addInitScript(installBrowserFullscreenIpc)
  await context.addInitScript(seed,{version:state.version,demo,ids,names,durations:clips.map(c=>c.duration),emptyCatalogue:surface==='home-empty',manualCollection:surface==='collection-manual',savedLists,providerProof:surface==='c17-combined'||ownedResults||serverBrowse||heroProof,ownedResults:ownedResults||serverBrowse||heroProof,serverBrowse,audioDock:surface==='s071-dock',audioPath,audioHandle,vodOwner:surface==='vod-profile-resume'||localExtras,localExtras,heroProof,heroHandle,heroMovie,heroPreview,c16Mode,resumeHome,resumeRemovalProof,pairedResumeProof})
  const page=await context.newPage()
  page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message))
  const act=loc=>touch?loc.tap():loc.press('Enter')
  const btn=(name,within=page)=>within.getByRole('button',{name,exact:true})
  const tab=(name,within=page)=>within.getByRole('tab',{name,exact:true})
  const heading=(title,within=page)=>within.getByRole('heading',{name:title,exact:true})
  const view=()=>page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}))
  const widthCheck=async()=>{const v=await view();assert(v.scroll<=v.width+1,JSON.stringify(v));return v}
  const screenshot=async kind=>{if(out)await page.screenshot({path:path.join(out,'D06-'+w+'-'+kind+'.png'),animations:'disabled'})}
  const assets=names=>page.waitForFunction(names=>names.every(name=>[...document.images].some(img=>img.alt===name&&img.complete&&img.naturalWidth>0)),names)
  const href=(node)=>node.getAttribute('href')
  const sameWatch=async(ref)=>page.waitForURL(u=>decodeURIComponent(u.pathname)==='/watch/'+ref)
  const exactPlay=async(loc,ref)=>assert.equal(decodeURIComponent(await href(loc)),'/watch/'+ref)
  const moveVideo=async(id,target=0)=>{
   const ref=(id===ids.movie?'local-movie:':'local-episode:')+id
   await sameWatch(ref)
   const frame=await page.waitForFunction(({ref,target})=>{
    const video=document.querySelector('.pip-video-element')
    const current=window.__kinoraPlayback
    if(!video||current?.activeStream?.ref!==ref||video.videoWidth!==640||video.videoHeight!==360||
      video.paused||video.currentTime<=target||video.getVideoPlaybackQuality().totalVideoFrames<4)return
    return {time:video.currentTime,frames:video.getVideoPlaybackQuality().totalVideoFrames}
   },{ref,target})
   return frame.jsonValue()
  }

  if(c16Mode) {
   assert.equal(demo,true)
   await page.goto(base+'/series/ninth-ward?season=2',{waitUntil:'domcontentloaded'})
   await heading('The Ninth Ward').waitFor()
   const group=page.locator('.episode-item')
   const target=group.filter({has:heading('Return Fare')})
   const sibling=group.filter({has:heading('Signal Failure')})
   const alias=group.filter({has:heading('Overtime')})
   const card=within=>within.locator('.episode-still')
   const tag=within=>within.locator('.episode-fallback-tag')
   const related=page.locator('.detail-more a[href="/series/fathom"]')
   const decoded=async(scope,p)=>{
    await scope.scrollIntoViewIfNeeded()
    const img=scope.locator('img').first()
    const handle=await img.elementHandle()
    const info=await page.waitForFunction(({el,p})=>{
      const actual=el.currentSrc||el.src
      return el.complete&&el.naturalWidth>100&&el.naturalHeight>100&&new URL(actual).pathname===p
        ? {width:el.naturalWidth,height:el.naturalHeight,src:new URL(actual).pathname}:false
    },{el:handle,p})
    return info.jsonValue()
   }
   await target.waitFor()
   await card(target).scrollIntoViewIfNeeded()
   await card(target).locator('.episode-card-art img').waitFor({state:'attached'})
   await c16Requested
   await decoded(card(sibling),'/art/ninth-ward-3.jpg')
   assert.equal(await tag(target).count(),0,'A held exact candidate is not a failure')
   assert.equal(await tag(sibling).count(),0,'A distinct loaded sibling is not the fallback')
   const rating=page.getByRole('img',{name:'Source rating: 15',exact:true})
   await rating.waitFor()
   assert.equal((await rating.innerText()).trim(),'15')
   assert.equal(await page.locator('[aria-label*="BBFC" i],[aria-label*="MPA" i],img[src*="/ratings/"]').count(),0)
   const loadedRelated=await decoded(related,'/art/fathom.jpg')
   await widthCheck()
   releaseC16()
   if(c16Mode==='red'){
    await card(target).locator('.art-fallback').waitFor()
    assert.equal(await tag(target).count(),0,'Old generic placeholder has no Still unavailable state')
    assert.equal(await card(target).locator('img').count(),0)
   }else{
    await tag(target).waitFor()
    assert.equal(await tag(target).innerText(),'Still unavailable')
    assert.equal(await tag(target).getAttribute('title'),'Deliberate series artwork fallback')
    assert.equal(await card(target).getAttribute('aria-describedby'),await tag(target).getAttribute('id'))
    await decoded(card(target),'/art/ninth-ward.jpg')
    await tag(alias).waitFor()
    await decoded(card(alias),'/art/ninth-ward.jpg')
    assert.equal(await tag(sibling).count(),0)
   }
   await screenshot('231-held-then-failed')
   const opener=btn('View details for Return Fare')
   await act(opener)
   const panel=page.getByRole('dialog',{name:'S02 E01: Return Fare',exact:true})
   await panel.getByText('Episode-specific still unavailable (series backdrop shown)',{exact:true}).waitFor()
   await decoded(panel.locator('.episode-detail-hero-media'),'/art/ninth-ward.jpg')
   if(touch)await btn('Close episode details',panel).tap()
   else await page.keyboard.press('Escape')
   await panel.waitFor({state:'hidden'})
   if(!touch) assert.equal(await opener.evaluate(el=>document.activeElement===el),true)

   if(c16Mode==='green'){
    c16Response='all-invalid'
    await page.reload({waitUntil:'domcontentloaded'})
    await card(target).scrollIntoViewIfNeeded()
    await card(target).locator('.art-fallback').waitFor()
    await tag(target).waitFor()
    assert.equal(await tag(target).getAttribute('title'),null,'Do not claim a backdrop that also failed')
    assert.equal(await card(target).locator('img').count(),0)
    assert.equal(await tag(sibling).count(),0)
   }
   c16Response='normal'
   await page.reload({waitUntil:'domcontentloaded'})
   await card(target).scrollIntoViewIfNeeded()
   const recovered=await decoded(card(target),'/art/ninth-ward-2.jpg')
   assert.equal(await tag(target).count(),0,'Recovered exact still must not retain the old fallback label')
   assert.notDeepEqual(recovered.src,loadedRelated.src)
   assert.equal(await tag(sibling).count(),0)
   await widthCheck()
   await screenshot('231-recovered-exact-still')
   assert.equal(c16BlockedMedia.length,0)
   assert.ok(c16Corrupt>0,'Must exercise an actual corrupt image response')
   assert.deepEqual(errors,[])
   return {w,scope:'C16 actual episode fallback and neutral rating control',mode:c16Mode,actualCorruptResponse:c16Corrupt>0,
    recovered,loadedRelated,qualifiedRating:'Source rating: 15 (not an official classification)',externalMedia:false}
  }

  if(serverBrowse){
   const evidence=[]
   const snapshot=()=>page.evaluate(()=>['kinora.media_servers.v1','kinora.media_server_items.v1'].map(k=>localStorage.getItem(k)))
   for(const [route,kind,title] of [['/movies','movie','Personal server movies'],['/series','series','Personal server TV shows']]){
    const browse=owner=>route+'?mediaServer='+encodeURIComponent(owner)
    const detail=(owner,id)=>route+'/'+encodeURIComponent('ms:'+owner+':'+id)
    const first=detail('b03-jelly-one',ids[kind]),second=detail('b03-jelly-two',ids[kind])
    const late=detail('b03-jelly-one','b03-more-'+kind+'-25')
    const rail=page.getByRole('region',{name:'Personal Media Servers (3)',exact:true})
    const group=page.getByRole('region',{name:'From Your Personal Media Servers',exact:true})
    const select=page.getByRole('combobox',{name:'Personal media server',exact:true})
    const layout=page.getByRole('combobox',{name:'Results layout',exact:true})
    const card=to=>group.locator('a.card-poster[href="'+to+'"]')
    const links=()=>group.locator('.grid-posters a.card-poster').evaluateAll(nodes=>nodes.map(a=>a.getAttribute('href')))
    await page.goto(base+route)
    await rail.waitFor()
    assert.equal(await rail.locator('.streaming-rail-track > a[href]').count(),24)
    assert.equal(await rail.locator('a[href="'+late+'"]').count(),0)
    const initial=await snapshot()
    assert.equal(JSON.parse(initial[0]).length,3)
    assert.equal(JSON.parse(initial[1])['b03-jelly-one'].filter(item=>item.id==='b03-more-'+kind+'-25').length,1)
    await act(btn('See All',rail))
    if(serverBrowseRed){
     await page.waitForURL(u=>u.pathname==='/sources')
     assert.equal(await group.count(),0)
     assert.deepEqual(await snapshot(),initial)
     evidence.push({kind,rail24:true,lateItemStored:true,oldDestination:'/sources'})
     continue
    }
    await page.waitForURL(u=>u.pathname===route&&u.searchParams.get('mediaServer')==='')
    await heading(title).waitFor()
    if(!touch)await page.waitForFunction(title=>document.activeElement?.matches('.page-title')&&document.activeElement.textContent===title,title)
    await card(late).waitFor()
    const all=await links()
    assert.equal(all.length,27)
    assert.ok(all.includes(first)&&all.includes(second)&&all.includes(late))
    assert.equal(await page.getByRole('region',{name:'From Your Local Media Library',exact:true}).count(),0)
    assert.equal(await group.locator('a[href*="xt%3A"],a[href*="local-"],a[href*="b03-disabled"],a[href*="b03-foreign"],a[href*="b03-removed"]').count(),0)
    assert.equal(await select.getByRole('option',{name:'Authored Shared Server (1) · JELLYFIN',exact:true}).getAttribute('value'),'b03-jelly-one')
    assert.equal(await select.getByRole('option',{name:'Authored Shared Server (2) · JELLYFIN',exact:true}).getAttribute('value'),'b03-jelly-two')
    assert.match(await card(first).getAttribute('aria-label'),/Authored Shared Server \(1\)/)
    assert.match(await card(second).getAttribute('aria-label'),/Authored Shared Server \(2\)/)

    await select.selectOption('b03-jelly-one')
    await page.waitForURL(u=>u.searchParams.get('mediaServer')==='b03-jelly-one')
    await page.getByText(/^26 indexed titles from Authored Shared Server/).waitFor()
    assert.equal((await links()).length,26)
    assert.equal(await card(second).count(),0)
    assert.ok((await links()).includes(late))
    await select.selectOption('b03-jelly-two')
    await card(second).waitFor()
    assert.deepEqual(await links(),[second])
    await layout.selectOption('list')
    await page.waitForURL(u=>u.searchParams.get('mediaServer')==='b03-jelly-two'&&u.searchParams.get('layout')==='list')
    await widthCheck();await screenshot('b03-server-'+kind+'-exact-list')
    await page.reload()
    await card(second).waitFor()
    assert.equal(await layout.inputValue(),'list')
    assert.deepEqual(await links(),[second])
    await act(card(second))
    await page.waitForURL(u=>decodeURIComponent(u.pathname)===decodeURIComponent(second))
    await page.getByText('Owned '+kind+' synopsis 1',{exact:true}).waitFor()
    assert.equal(await page.getByText('Owned '+kind+' synopsis 0',{exact:true}).count(),0)
    if(kind==='series'){
     await heading('No seasons found').waitFor()
     const reads=await page.evaluate(()=>window.kinora271.serverBrowseReads)
     assert.deepEqual([...new Set(reads)],['/__kinora-b03/b03-jelly-two/Shows/'+ids.series+'/Seasons'])
    }
    assert.deepEqual(await page.evaluate(()=>window.kinora271.unexpected),[])
    await page.goBack()
    await page.waitForURL(u=>u.pathname===route&&u.searchParams.get('mediaServer')==='b03-jelly-two'&&u.searchParams.get('layout')==='list')
    await card(second).waitFor()
    assert.deepEqual(await links(),[second])
    await select.selectOption('b03-empty')
    await page.getByText(/No indexed .* are visible for Authored Empty Server/).waitFor()
    assert.equal(await group.count(),0)
    assert.equal(await page.getByRole('link',{name:'Manage sources',exact:true}).getAttribute('href'),'/sources')

    await page.goto(base+browse('b03-removed'))
    await page.getByText(/This personal server is no longer configured/).waitFor()
    assert.equal(await select.inputValue(),'b03-removed')
    assert.equal(await group.count(),0,'Stale owner URI must not fall back to another server')
    await act(page.getByRole('link',{name:kind==='movie'?'Back to Movies':'Back to TV Shows',exact:true}))
    await page.waitForURL(u=>u.pathname===route&&!u.searchParams.has('mediaServer'))
    await rail.waitFor()
    assert.deepEqual(await snapshot(),initial)
    evidence.push({kind,originalRail:24,allIndexed:27,firstScope:26,secondScope:1,baseOwnerHrefs:[first,second],
     late,detailBackAndReloadExact:true,retiredOwnerNotReplaced:true,sourceBytesUnchanged:true})
   }
   assert.deepEqual(served,[])
   assert.deepEqual(errors,[])
   return {w,scope:'B03 real personal server rail See All and exact owner catalogue',red:serverBrowseRed,evidence,nativeVerified:false}
  }
  if(ownedResults){
   const evidence=[]
   const snapshot=()=>page.evaluate(()=>['kinora.media_servers.v1','kinora.media_server_items.v1'].map(key=>localStorage.getItem(key)))
   const route=(family,id)=>'/'+family+'/'+encodeURIComponent(id)
   const cases=[
    {family:'movies', kind:'movie', localRef:'local-movie:', nav:'Movies browsing sections',
     railHref:'/watch/'+encodeURIComponent('local-movie:'+ids.movie), provider:'Authored Relay Feature',
     exactLocal:'Survey Light', absent:'No movies match your criteria'},
    {family:'series', kind:'series', localRef:'local-series:', nav:'TV Shows navigation',
     railHref:route('series','local-series:'+ids.series), provider:'Authored Relay Series',
     exactLocal:'Field Station', absent:'No TV shows match your criteria'},
   ]
   for(const c of cases){
    const browse='/'+c.family
    const localPath=route(c.family,c.localRef+ids[c.kind])
    const firstServer=route(c.family,'ms:b03-jelly-one:'+ids[c.kind])
    const secondServer=route(c.family,'ms:b03-jelly-two:'+ids[c.kind])
    const provider=page.locator('.grid-posters a.card-poster').filter({hasText:c.provider})
    const localGroup=page.getByRole('region',{name:'From Your Local Media Library',exact:true})
    const serverGroup=page.getByRole('region',{name:'From Your Personal Media Servers',exact:true})
    const links=group=>group.locator('.grid-posters a.card-poster')
    const hrefs=group=>links(group).evaluateAll(nodes=>nodes.map(a=>a.getAttribute('href')))
    const card=(group,to)=>group.locator('a.card-poster[href="'+to+'"]')
    const search=page.locator('.provider-search input[type="search"]')
    const layout=page.getByRole('combobox',{name:'Results layout',exact:true})
    await page.goto(base+browse)
    await page.locator('.streaming-rail-track a[href="'+c.railHref+'"]').first().waitFor()
    await page.locator('.streaming-rail-track a[href="'+firstServer+'"]').first().waitFor()
    await page.locator('.streaming-rail-track a[href="'+secondServer+'"]').first().waitFor()
    const initial=await snapshot()
    assert(initial.every(raw=>typeof raw==='string'&&raw.length>20))
    assert.equal(Object.keys(JSON.parse(initial[1])).length,3,'Two configured and one retired cache bucket')
    await act(btn('A-Z',page.getByRole('navigation',{name:c.nav,exact:true})))
    await provider.waitFor()
    if(!ownedResultsRed){
     await card(localGroup,localPath).waitFor()
     await card(serverGroup,firstServer).waitFor()
     await card(serverGroup,secondServer).waitFor()
    }
    await search.fill(' AUTHORed ')
    await provider.waitFor()
    if(ownedResultsRed){
     assert.equal(await page.locator('.grid-posters a[href="'+localPath+'"]').count(),0)
     assert.equal(await page.locator('.grid-posters a[href="'+firstServer+'"]').count(),0)
     assert.equal(await page.locator('.grid-posters a[href="'+secondServer+'"]').count(),0)
     assert.deepEqual(await snapshot(),initial)
     evidence.push({family:c.family,observed:'same exact owned titles visible on rails, missing in A-Z/search'})
     continue
    }
    await card(localGroup,localPath).waitFor()
    await card(serverGroup,firstServer).waitFor()
    const gridOrder=[await hrefs(localGroup),await hrefs(serverGroup)]
    assert.deepEqual(gridOrder,[[localPath],[firstServer,secondServer]])
    assert.equal(await card(serverGroup,firstServer).getAttribute('aria-label').then(s=>s.includes('Authored North Server')),true)
    assert.equal(await card(serverGroup,secondServer).getAttribute('aria-label').then(s=>s.includes('Authored South Server')),true)
    assert.equal(await page.getByRole('link',{name:/Authored (Disabled Film|Foreign Film|Orphan Series)/}).count(),0)
    assert.equal(await page.locator('.personal-video-results a[href^="/watch/"]').count(),0)
    await layout.selectOption('list')
    await page.waitForURL(u=>u.searchParams.get('layout')==='list')
    for(const group of [localGroup,serverGroup]){
     const list=group.locator('.grid-posters[data-results-layout="list"]')
     await list.waitFor()
     for(const entry of await links(group).all()){
      const g=await entry.evaluate(el=>{
       const row=el.getBoundingClientRect(),grid=el.parentElement.getBoundingClientRect()
       const detail=el.querySelector('.card-caption')
       const tiny=el.querySelector('.card-media :is(.fallback-title,.xtream-fallback-title)')
       return {row:[row.width,row.height],grid:grid.width,mediaRight:el.querySelector('.card-media').getBoundingClientRect().right,
        captionLeft:detail.getBoundingClientRect().left, captionBorder:getComputedStyle(detail).borderTopWidth, materialOwner:el.getAttribute('data-material-surface'),
        hasDuplicateTitle:!!tiny&&tiny.getClientRects().length>0}
      })
      assert.ok(g.row[1]>=44&&g.row[0]>=g.grid-1&&g.mediaRight<=g.captionLeft+1,JSON.stringify(g))
      assert.equal(g.captionBorder,'0px','compact row owns a single border rather than a nested caption box')
      assert.equal(g.materialOwner,'mediaCard','Appearance follows the whole row rather than a nested panel')
      assert.equal(g.hasDuplicateTitle,false,'the small thumbnail must not duplicate a truncated caption')
     }
    }
    assert.deepEqual([await hrefs(localGroup),await hrefs(serverGroup)],gridOrder)
    const rhythm=await page.locator('.browse-results-body').evaluate(node=>Number.parseFloat(getComputedStyle(node).rowGap))
    assert.ok(rhythm>=20&&rhythm<=32,'consistent results rhythm without oversized default section gaps')
    await widthCheck();await screenshot('b03-'+c.family+'-owned-list')
    await layout.selectOption('grid')
    await page.waitForURL(u=>!u.searchParams.has('layout'))
    assert.deepEqual([await hrefs(localGroup),await hrefs(serverGroup)],gridOrder)
    await widthCheck();await screenshot('b03-'+c.family+'-owned-grid')

    const providerSelect=page.getByRole('combobox',{name:'Provider',exact:true})
    await providerSelect.selectOption('xt-c17-maker')
    await page.waitForURL(u=>u.searchParams.get('provider')==='xt-c17-maker')
    await Promise.all([localGroup.waitFor({state:'detached'}),serverGroup.waitFor({state:'detached'})])
    assert.equal(await localGroup.count(),0,'A named Xtream scope must not include device titles')
    assert.equal(await serverGroup.count(),0,'A named Xtream scope must not include other personal sources')
    await provider.waitFor()
    await providerSelect.selectOption('All')
    await card(localGroup,localPath).waitFor()
    assert.deepEqual(await snapshot(),initial)

    // Go through the honest film/series Detail route without starting any media.
    if(c.kind==='movie'){
     await act(card(serverGroup,secondServer))
     await page.waitForURL(u=>decodeURIComponent(u.pathname)===decodeURIComponent(secondServer))
     await heading('Authored Harbour Film').waitFor()
     assert.match(await page.locator('.detail-hero .kicker').textContent(),/Authored South Server/)
     await page.getByText('Owned movie synopsis 1',{exact:true}).waitFor()
     assert.equal(await page.getByText('Owned movie synopsis 0',{exact:true}).count(),0)
     assert.deepEqual(await snapshot(),initial)
    }
    // Exact local-only and actual no-match checks are through the routed A-Z search textbox.
    await page.goto(base+browse)
    await page.locator('.streaming-rail-track a[href="'+c.railHref+'"]').first().waitFor()
    await act(btn('A-Z',page.getByRole('navigation',{name:c.nav,exact:true})))
    await search.fill(c.exactLocal)
    await card(localGroup,localPath).waitFor()
    assert.equal(await page.getByText(c.absent,{exact:true}).count(),0,'Owned-only matches must suppress the global false no-results state')
    assert.equal(await serverGroup.count(),0,'Exact local title search must exclude the other sources')
    await search.fill('no-such-authored-video-264')
    await page.getByText(c.absent,{exact:true}).waitFor()
    await search.fill(c.exactLocal)
    await act(card(localGroup,localPath))
    await page.waitForURL(u=>decodeURIComponent(u.pathname)===decodeURIComponent(localPath))
    await heading(names[c.kind]).waitFor()
    assert.deepEqual(await snapshot(),initial)
    evidence.push({family:c.family,rawExactHrefOrder:gridOrder,matchedProvider:c.provider,sourceBytesUnchanged:true,
     localOnlySearch:true,actualEmptySearch:true,serverDetailOpened:c.kind==='movie'})
   }
   assert.deepEqual(served,[],'Catalogue browsing must not start authored local video')
   assert.equal(await page.evaluate(()=>window.kinora271.unexpected.length),0)
   assert.deepEqual(errors,[])
   return {w,scope:'B03 independently owned personal catalogue Grid/List',red:ownedResultsRed,evidence,externalProviders:false,nativeVerified:false}
  }
  if(localExtras){
   const key='kinora.local_title_extras.v1.default'
   const guest='kinora.local_title_extras.v1.guest_253'
   const filmRef='local-movie:'+ids.movie, showRef='local-series:'+ids.series
   const episodeRef='local-episode:'+ids.special
   const filmPath='/movies/'+encodeURIComponent(filmRef)
   const seriesPath='/series/'+encodeURIComponent(showRef)
   const filmOwner=JSON.stringify(['lib-271',filmRef]), seriesOwner=JSON.stringify(['lib-271-tv',showRef])
   const north={id:'lm_b03bonus_north',libraryId:'b03-bonus-north',title:'Authored Bonus Field Roll'}
   const south={id:'lm_b03bonus_south',libraryId:'b03-bonus-south',title:north.title}
   const watch=ref=>'/watch/'+encodeURIComponent(ref)
   const playbackRef=clip=>'local-movie:'+clip.id
   const details=page.locator('details.local-title-extras')
   const main=page.locator('header.detail-hero .detail-actions a.btn-primary')
   const read=k=>page.evaluate(k=>localStorage.getItem(k),k)
   const readProgress=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.library.v2')??'{}').progress??{})
   const switchTo=async(from,to)=>{
    await act(btn('Profile: '+from))
    await act(page.getByRole('menuitem',{name:to,exact:true}))
    await btn('Profile: '+to).waitFor()
   }
   const open=async()=>{await details.waitFor();if(!await details.evaluate(d=>d.open))await act(details.locator('summary'))}
   const activate=async(path,title)=>{await page.goto(base+path);await heading(title).waitFor();if(!extrasRed)await open()}
   const bonus=()=>details.getByRole('link',{name:'Play extra: '+north.title,exact:true})
   const add=async (clip, optionCount=3)=>{
    const manage=btn('Manage local extras',details)
    if(await manage.getAttribute('aria-expanded')!=='true')await act(manage)
    await details.getByRole('searchbox',{name:'Find local bonus video',exact:true}).fill('Authored Bonus')
    const select=details.getByRole('combobox',{name:'Local bonus video',exact:true})
    assert.equal(await select.getByRole('option').count(),optionCount,'Same title, independent indexed files')
    await select.selectOption(JSON.stringify([clip.libraryId,clip.id]))
    if(clip===north && await read(key)===null){
     await page.evaluate(key=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){
      if(k===key){Storage.prototype.setItem=original;throw new DOMException('Authored quota-rejection fixture','QuotaExceededError')}
      return original.call(this,k,v)
     }},key)
     await act(btn('Link bonus video',details))
     await details.getByRole('alert').getByText('Could not save extras. Your current links have not changed.',{exact:true}).waitFor()
     assert.equal(await read(key),null); assert.equal(await bonus().count(),0)
    }
    await act(btn('Link bonus video',details))
    await details.getByRole('status').getByText('Bonus video linked to this title.',{exact:true}).waitFor()
    await details.locator('a[href="'+watch(playbackRef(clip))+'"]').waitFor()
   }
   await activate(filmPath,names.movie)
   const before=await readProgress()
   await exactPlay(main,filmRef)
   if(extrasRed){
    assert.equal(await details.count(),0)
    await activate(seriesPath,names.series)
    assert.equal(await details.count(),0)
    await exactPlay(main,episodeRef)
    assert.deepEqual(served,[])
    assert.deepEqual(errors,[])
    return {w,scope:'B03 old exact local film/seasons routes have no owner bonus association',red:true}
   }
   await details.getByText('No bonus videos linked for this profile.',{exact:true}).waitFor()
   assert.ok((await details.locator('summary').boundingBox()).height>=44)
   await add(north)
   assert.deepEqual(JSON.parse(await read(key)),{[filmOwner]:[north]})
   await add(south,2)
   for (const [clip,label] of [[north,'Authored North clips'],[south,'Authored South clips']]) {
    const chosen=details.getByRole('link',{name:new RegExp('^Play extra: '+clip.title+' · '+label)})
    assert.equal(await chosen.count(),1)
    assert.equal(await chosen.getAttribute('href'),watch(playbackRef(clip)))
   }
   await act(details.getByRole('button',{name:/^Unlink Authored Bonus Field Roll · Authored South clips/}))
   assert.deepEqual(JSON.parse(await read(key)),{[filmOwner]:[north]})
   await activate(seriesPath,names.series)
   await tab('Specials').waitFor()
   await exactPlay(main,episodeRef)
   await details.getByText('No bonus videos linked for this profile.',{exact:true}).waitFor()
   await add(south)
   const linked=await read(key)
   assert.deepEqual(JSON.parse(linked),{[filmOwner]:[north],[seriesOwner]:[south]})
   assert.deepEqual(await readProgress(),before,'Linking a bonus must not write feature or episode progress')
   await switchTo('Resume Owner','Resume Guest')
   await open()
   await details.getByText('No bonus videos linked for this profile.',{exact:true}).waitFor()
   assert.equal(await bonus().count(),0)
   assert.equal(await read(guest),null)
   assert.equal(await read(key),linked)
   await switchTo('Resume Guest','Resume Owner')
   await open()
   assert.equal(await bonus().getAttribute('href'),watch(playbackRef(south)))
   await activate(filmPath,names.movie)
   for(const [state,text] of [
    ['north-collision',north.title+': Conflicting local video identity'],
    ['parent-collision','Extras are unavailable because this title cannot be confirmed in one local library.'],
    ['folders-unavailable','Local library unavailable. Saved links are retained.'],
   ]){
    await page.evaluate(state=>sessionStorage.setItem('b03-index',state),state)
    await page.reload()
    await open()
    await details.getByText(text,{exact:true}).waitFor()
    assert.equal(await bonus().count(),0)
    if(state!=='north-collision')assert.equal(await btn('Manage local extras',details).count(),0)
    assert.equal(await read(key),linked)
   }
   await page.evaluate(()=>sessionStorage.setItem('b03-index','north-missing'))
   await page.reload()
   await open()
   await details.getByText(north.title+': Not in current local library',{exact:true}).waitFor()
   assert.equal(await bonus().count(),0,'Same bare ID from a different indexed library is not eligible')
   assert.equal(await read(key),linked)
   await page.evaluate(()=>sessionStorage.removeItem('b03-index'))
   await page.reload()
   await open()
   assert.equal(await bonus().getAttribute('href'),watch(playbackRef(north)))
   await act(btn('Manage local extras',details))
   await act(btn('Unlink '+north.title,details))
   await details.getByRole('status').getByText('Bonus video unlinked. The file has not changed.',{exact:true}).waitFor()
   assert.deepEqual(JSON.parse(await read(key)),{[seriesOwner]:[south]})
   await add(north)
   const playing=w===1440?north:south
   if(w!==1440)await activate(seriesPath,names.series)
   assert.equal(await bonus().getAttribute('href'),watch(playbackRef(playing)))
   await widthCheck();await screenshot('b03-owned-extra-before')
   assert.deepEqual(served,[])
   await act(bonus())
   await sameWatch(playbackRef(playing))
   const decoded=await page.waitForFunction(ref=>{
    const video=document.querySelector('.pip-video-element')
    if(!video||window.__kinoraPlayback?.activeStream?.ref!==ref||video.paused||video.videoWidth!==640||video.videoHeight!==360||
      video.currentTime<=.3||video.getVideoPlaybackQuality().totalVideoFrames<4)return
    return {time:video.currentTime,frames:video.getVideoPlaybackQuality().totalVideoFrames}
   },playbackRef(playing)).then(handle=>handle.jsonValue())
   assert.deepEqual([...new Set(served)],[playing.id])
   const after=await readProgress()
   assert.deepEqual(after[filmRef],before[filmRef]); assert.deepEqual(after[episodeRef],before[episodeRef])
   assert.deepEqual(await page.evaluate(()=>window.kinora271.unexpected),[])
   assert.deepEqual(trailerRequests,[])
   assert.deepEqual(errors,[])
   return {w,scope:'B03 owned bonus and exact non-ambiguous current local owner; real clip decoded',decoded,clipId:playing.id,collisionBlocked:true,unavailableFoldersRetained:true}
  }
  if(heroProof){
   const h=(isTV=false)=>page.getByRole('region',{name:isTV?'Featured TV Show':'Featured Movie',exact:true})
   const trailer=region=>region.getByRole('button',{name:/^Watch trailer for /})
   const watch=region=>region.getByRole('link',{name:'Watch Now',exact:true})
   const details=region=>region.getByRole('link',{name:'View details',exact:true})
   const openFeatured=async (route,region,title)=>{
    await page.goto(base+route)
    await region.waitFor()
    if(!demo)await region.getByRole('heading',{name:/Authored Relay|Other Provider Feature|Other Source Drama|Different Category|Same Source Drama/}).first().waitFor()
    const selected=region.getByRole('heading',{name:title,exact:true})
    if(!await selected.count()){
     const slides=region.getByRole('tab',{name:/^Go to slide /})
     for(const button of await slides.all()){
      if(await selected.count())break
      await act(button)
     }
    }
    await selected.waitFor()
   }
   if(demo){
    for(const [route,title] of [['/movies','Low Orbit'],['/series','The Ninth Ward']]){
     const region=h(route==='/series')
     await openFeatured(route,region,title)
     assert.equal(await watch(region).count(),0)
     assert.equal(await details(region).count(),1)
     assert.equal(await trailer(region).count(),heroRed?1:0)
     if(heroRed){
      await act(trailer(region))
      const modal=page.getByRole('dialog',{name:'Official Trailer: '+title,exact:true})
      await modal.getByRole('heading',{name:'Trailer Preview Unavailable',exact:true}).waitFor()
      assert.equal(await modal.getByRole('link',{name:'Watch Full Feature',exact:true}).count(),1)
      await act(modal.getByRole('button',{name:'Close trailer',exact:true}))
     }
     await widthCheck();await screenshot('b03-featured-demo-'+route.slice(1))
     await act(details(region))
     await page.waitForURL(u=>u.pathname.startsWith(route+'/'))
     await heading(title).waitFor()
    }
    assert.deepEqual(heroTransfers,[])
    assert.deepEqual(trailerRequests,[])
    assert.deepEqual(errors,[])
    return {w,scope:'B03 actual demo heroes without source; old false trailer and feature fallback',red:heroRed}
   }
   const seriesPath='/series/'+encodeURIComponent('xt:xt-c17-maker:100')
   await openFeatured('/series',h(true),'Authored Relay Series')
   assert.equal(await trailer(h(true)).count(),heroRed?1:0)
   const seriesAction=heroRed?watch(h(true)):details(h(true))
   assert.equal(await seriesAction.getAttribute('href'),seriesPath)
   assert.equal(await (heroRed?h(true).getByRole('link',{name:'Details',exact:true}):watch(h(true))).count(),heroRed?1:0)
   await widthCheck();await screenshot('b03-provider-series-hero')
   await act(seriesAction)
   await page.waitForURL(u=>decodeURIComponent(u.pathname)===decodeURIComponent(seriesPath))
   await heading('Authored Relay Series').waitFor()
   assert.deepEqual(heroTransfers,[],'Browse series must not be mistaken for an episode launch')
   assert.equal(await page.evaluate(()=>window.kinora271.heroOpens?.length??0),0)

   await page.goto(base+'/movies/custom-res-b03-authored-trailer')
   await heading('Authored North Pier Archive').waitFor()
   const teaser=page.getByRole('button',{name:'View Source Preview',exact:true})
   await act(teaser)
   const dialog=page.getByRole('dialog',{name:'Source preview: Authored North Pier Archive',exact:true})
   await dialog.waitFor()
   const preview=await page.waitForFunction(path=>{
    const v=document.querySelector('.trailer-html5-video')
    if(!v||v.paused||v.videoWidth!==640||v.videoHeight!==360||v.currentTime<.25||
      new URL(v.currentSrc).pathname!==path||v.getVideoPlaybackQuality().totalVideoFrames<4)return
    return {time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames}
   },heroPreview).then(handle=>handle.jsonValue())
   assert.equal(await dialog.getByRole('link',{name:'Watch Full Feature',exact:true}).count(),0)
   await act(dialog.getByRole('button',{name:'Close preview',exact:true}))
   await dialog.waitFor({state:'hidden'})
   assert.deepEqual([...new Set(heroTransfers)],[heroPreview])

   await openFeatured('/movies',h(),'Authored Relay Feature')
   assert.equal(await trailer(h()).count(),heroRed?1:0)
   const ref='movie:xt:xt-c17-maker:100'
   const direct=watch(h())
   await exactPlay(direct,ref)
   await widthCheck();await screenshot('b03-provider-film-hero')
   await act(direct)
   await sameWatch(ref)
   const film=await page.waitForFunction(ref=>{
    const v=document.querySelector('.pip-video-element')
    if(!v||v.paused||v.currentTime<.25||v.videoWidth!==640||v.videoHeight!==360||
      window.__kinoraPlayback?.activeStream?.ref!==ref||v.getVideoPlaybackQuality().totalVideoFrames<4)return
    return {time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames}
   },ref).then(handle=>handle.jsonValue())
   assert.deepEqual(await page.evaluate(()=>window.kinora271.heroOpens),[{sourceId:'xt-c17-maker',type:'movie',id:'100',format:'webm',publication:'4'.repeat(32)}])
   assert.deepEqual(await page.evaluate(()=>window.kinora271.unexpected),[])
   assert.deepEqual([...new Set(heroTransfers)],[heroPreview,heroMovie])
   assert.deepEqual(trailerRequests,[])
   assert.deepEqual(errors,[])
   return {w,scope:'B03 actual provider Series Details + correct Film Watch and independently declared, decoded Source Preview',red:heroRed,
    film,preview,seriesActivatedAs:heroRed?'incorrect Watch Now':'View details'}
  }
  if(trailerRoles){
   const records=[]
   for(const [id,title] of [['big-buck-bunny','Big Buck Bunny'],['elephants-dream','Elephants Dream'],['sintel','Sintel'],['tears-of-steel','Tears of Steel']]){
    await page.goto(base+'/movies/'+id)
    await heading(title).waitFor()
    await heading('Story & Synopsis').waitFor()
    assert.equal(await btn('Trailer',page.locator('.detail-editorial-tools')).count(),trailerRolesRed?1:0)
    await act(tab('Trailers'))
    await heading('Trailer Preview').waitFor()
    if(trailerRolesRed)await btn('Play Trailer').waitFor()
    else await page.getByText('No trailer is available for this title.',{exact:true}).waitFor()
    assert.equal(await btn('Play Trailer').count(),trailerRolesRed?1:0)
    assert.equal(await page.locator('.local-title-extras,a[href^="/watch/"]').count(),0,'No promotions to Extras or full movie')
    await widthCheck();await screenshot('b03-trailer-role-'+id)
    records.push(id)
   }
   assert.deepEqual(trailerRequests,[])
   assert.deepEqual(served,[])
   assert.deepEqual(errors,[])
   return {w,scope:'B03 exact canonical role removed without opening the unverified sample',red:trailerRolesRed,records}
  }
  if(surface==='d11-video-modes'){
   assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
   const phases=[]
   const dock=page.getByRole('complementary',{name:'Picture-in-picture player',exact:true})
   for(const [kind,id,detail] of [
    ['film',ids.movie,'/movies/'+encodeURIComponent('local-movie:'+ids.movie)],
    ['episode',ids.first,'/series/'+encodeURIComponent('local-series:'+ids.series)+'/episode/'+ids.first],
   ]){
    const ref=(kind==='film'?'local-movie:':'local-episode:')+id
    await page.goto(base+detail)
    const play=page.locator('header.detail-hero .detail-actions a.btn-primary')
    await exactPlay(play,ref)
    await act(play)
    await moveVideo(id,.3)
    const video=await dock.locator('video').elementHandle()
    const info=()=>video.evaluate(v=>({
     mode:v.closest('.pip-dock-container')?.className, src:v.currentSrc, time:v.currentTime,
     frames:v.getVideoPlaybackQuality().totalVideoFrames, full:document.fullscreenElement!==null,
     paused:v.paused, exact:document.querySelector('.pip-video-element')===v,
    }))
    let start=await info()
    const advance=async(label,mode,{full=false}={})=>{
     const before=await info()
     assert.match(before.mode,new RegExp('is-'+mode+'( |$)'),label)
     assert.equal(before.full,full,label)
     assert.ok(before.exact&&!before.paused&&before.src===start.src,label)
     await page.waitForFunction(({video,before})=>video.isConnected&&!video.paused&&video.currentSrc===before.src&&
      video.currentTime>before.time+.16&&video.getVideoPlaybackQuality().totalVideoFrames>before.frames,{video,before})
     phases.push({kind,label,...await info()})
    }
    await advance('normal routed Player','fullscreen')
    const stage=page.locator('.player')
    const reveal=async()=>{
     if(!await stage.evaluate(el=>el.classList.contains('controls-hidden')))return
     const {width,height}=page.viewportSize()
     if(touch)await stage.tap({position:{x:width/2,y:height/2}})
     else{await page.mouse.move(width/2,height/2);await page.mouse.move(width/2+1,height/2)}
    }
    await reveal()
    const fullControl=stage.getByRole('button',{name:'Full screen',exact:true})
    assert.equal(await page.evaluate(()=>document.fullscreenEnabled),true,'Browser supports real fullscreen for this fixture')
    // A real click/tap is required to provide the browser's activation.
    if(touch)await fullControl.tap()
    else await fullControl.click()
    await page.waitForFunction(()=>document.fullscreenElement===document.documentElement && document.querySelector('.player')?.classList.contains('is-fullscreen'))
    await advance('browser fullscreen, same decoder','fullscreen',{full:true})
    await page.waitForFunction(()=>document.querySelector('.player')?.classList.contains('controls-hidden'))
    await reveal()
    await page.waitForFunction(()=>!document.querySelector('.player')?.classList.contains('controls-hidden'))
    const exit=stage.getByRole('button',{name:'Exit full screen',exact:true})
    if(touch)await exit.tap()
    else await exit.click()
    await page.waitForFunction(()=>document.fullscreenElement===null && !document.querySelector('.player')?.classList.contains('is-fullscreen') && window.kinoraD11WindowTrace.filter(entry=>entry.event==='fullscreenchange').length===2)
    const fullscreenReceipt=assertBrowserFullscreenReceipt(assert,await page.evaluate(()=>window.kinoraD11WindowTrace))
    await advance('input restored and left fullscreen','fullscreen')
    phases.at(-1).fullscreenReceipt=fullscreenReceipt
    await reveal()
    await act(stage.getByRole('button',{name:'Close player',exact:true}))
    await page.waitForURL(u=>decodeURIComponent(u.pathname)===decodeURIComponent(detail))
    await advance('routed detail with persistent dock','docked')

    const showDock=async()=>{
     if(touch){
      if(!await dock.evaluate(el=>el.classList.contains('is-controls-open')))await dock.tap({position:{x:10,y:10}})
     }else await dock.hover()
     await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('.pip-dock-overlay')).opacity)>.95)
    }
    await showDock()
    const size=await dock.getAttribute('data-size')
    await act(dock.getByRole('button',{name:size==='compact'?'Use standard player size':'Use compact player size',exact:true}))
    assert.notEqual(await dock.getAttribute('data-size'),size)
    const corner=await dock.getAttribute('data-corner')
    await act(dock.getByRole('button',{name:'Move player corner',exact:true}))
    assert.notEqual(await dock.getAttribute('data-corner'),corner)
    if(touch&&!await dock.evaluate(el=>el.classList.contains('is-controls-open')))await showDock()
    const minimize=dock.getByRole('button',{name:'Minimize player',exact:true})
    await minimize.focus()
    await minimize.press('Enter')
    const restore=dock.getByRole('button',{name:'Expand player',exact:true})
    await restore.waitFor()
    assert.equal(await restore.evaluate(el=>el===document.activeElement),true)
    await advance('minimized dock with continued playback','minimized')
    await act(dock.getByRole('button',{name:'Pause',exact:true}))
    await page.waitForFunction(v=>v.paused,video)
    assert.equal((await info()).src,start.src)
    await act(dock.getByRole('button',{name:'Play',exact:true}))
    await page.waitForFunction(v=>!v.paused,video)
    await restore.press('Enter')
    await minimize.waitFor()
    assert.equal(await minimize.evaluate(el=>el===document.activeElement),true)
    await advance('restored dock focus and same media','docked')
    const expand=dock.getByRole('button',{name:'Expand to full player',exact:true})
    await act(expand)
    await sameWatch(ref)
    await advance('returned to exact routed Player','fullscreen')
    if(process.env.KINORA_D11_COMPLETION==='1'){
     await reveal()
     const seek=stage.getByRole('slider',{name:'Resume point',exact:true})
     await seek.waitFor()
     const nearEnd=await seek.evaluate(el=>String(Math.max(0,Math.floor(Number(el.max))-2)))
     // The actual app slider owns the seek. The browser, not the fixture,
     // dispatches ended and the real video advances up to completion.
     await seek.fill(nearEnd)
     await page.waitForFunction(v=>v.ended&&v.paused,video)
     await stage.getByText('Playback finished',{exact:true}).waitFor()
     const replay=stage.getByRole('button',{name:'Replay',exact:true})
     await act(replay)
     await page.waitForFunction(v=>!v.paused&&!v.ended&&v.currentTime<3,video)
     await advance('authentic end and replay on original source','fullscreen')
     if(kind==='episode'){
      const next=stage.getByRole('link',{name:/^Next episode, S2E4$/})
      await next.waitFor()
      await exactPlay(next,'local-episode:'+ids.later)
      await act(next)
      const nextMedia=await moveVideo(ids.later,.3)
      assert.ok(nextMedia.frames>4 && served.includes(ids.later),'exact selected next episode decoded')
      assert.notEqual((await info()).src,start.src,'explicit next changes media rather than replaying the old episode')
      phases.push({kind,label:'exact next episode decoded',...nextMedia})
     }
    }
    await reveal()
    await act(stage.getByRole('button',{name:'Close player',exact:true}))
    await page.waitForURL(u=>decodeURIComponent(u.pathname)===decodeURIComponent(detail))
    await showDock()
    await act(dock.getByRole('button',{name:'Close player',exact:true}))
    await dock.waitFor({state:'hidden'})
    assert.equal(await video.evaluate(v=>v.isConnected),false,'explicit Close releases the presentation and decoder')
   }
   assert.deepEqual(errors,[])
   const unexpected=await page.evaluate(()=>window.kinora271.unexpected)
   assert.deepEqual(unexpected,[])
   return {w,scope:'D11 real film and episode normal/fullscreen/dock/minimized/return',phases}
  }
  if(surface==='vod-profile-resume'){
   const ref='local-episode:'+ids.later
   const detail='/series/'+encodeURIComponent('local-series:'+ids.series)+'/episode/'+ids.later
   const main=()=>page.locator('header.detail-hero .detail-actions a.btn-primary')
   const dock=page.getByRole('complementary',{name:'Picture-in-picture player',exact:true})
   const ownerKey='kinora.library.v2',guestKey=ownerKey+'.guest_253'
   const progress=key=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)??'{}').progress,key)
   const switchTo=async(from,to)=>{
    await act(btn('Profile: '+from))
    await act(page.getByRole('menuitem',{name:to,exact:true}))
    await btn('Profile: '+to).waitFor()
   }
   await page.goto(base+detail)
   await heading(names.series).waitFor()
   await exactPlay(main(),ref)
   await act(main())
   const initial=await moveVideo(ids.later,5.2)
   await page.waitForFunction(({ref,key})=>JSON.parse(localStorage.getItem(key)??'{}').progress?.[ref]?.pos>=5,{ref,key:ownerKey})
   await page.goBack()
   await dock.waitFor()
   await page.waitForFunction(()=>document.querySelector('.pip-video-element')?.paused===false)
   const checkpoint=(await progress(ownerKey))[ref]
   assert(checkpoint.pos>=5&&checkpoint.dur>12)
   await switchTo('Resume Owner','Resume Guest')
   await dock.waitFor({state:'hidden'})
   const retired=await page.evaluate(()=>({
    stream:window.__kinoraPlayback?.activeStream??null,
    playing:[...document.querySelectorAll('video.pip-video-element')].some(v=>!v.paused&&v.readyState>=2),
   }))
   assert.deepEqual(retired,{stream:null,playing:false})
   assert.deepEqual(await progress(guestKey),{})
   assert.deepEqual((await progress(ownerKey))[ref],checkpoint)
   await exactPlay(main(),ref)
   assert.doesNotMatch(await main().innerText(),/Resume/)
   await act(main())
   const guestStart=await moveVideo(ids.later,.2)
   assert(guestStart.time<2,'Guest shared-title request must start from its own zero checkpoint')
   await page.goBack()
   await dock.waitFor()
   await switchTo('Resume Guest','Resume Owner')
   await dock.waitFor({state:'hidden'})
   assert.deepEqual((await progress(ownerKey))[ref],checkpoint)
   await page.reload({waitUntil:'domcontentloaded'})
   await heading(names.series).waitFor()
   await exactPlay(main(),ref)
   assert.match(await main().innerText(),/Resume/)
   await act(main())
   const actual=await moveVideo(ids.later,checkpoint.pos)
   const coldSeeks=await page.evaluate(()=>window.vod253Seeks)
   assert.ok(coldSeeks.some(event=>Math.abs(event.at-checkpoint.pos)<1),JSON.stringify({actual,coldSeeks,checkpoint}))
   assert.ok(actual.time<checkpoint.pos+2,JSON.stringify({actual,checkpoint}))
   assert(served.includes(ids.later)&&!served.includes(ids.first))
   assert.deepEqual(errors,[])
   await screenshot('253-owner-cold-resume')
   return {w,ref,scope:'decoded on-demand profile ownership and real cold seek',initial,checkpoint,retired,guestStart,actual,coldSeeks}
  }
  if(surface==='s071-dock'){
   const seriesPage='/series/'+encodeURIComponent('local-series:'+ids.series)+'/episode/'+ids.later
   await page.goto(base+seriesPage)
   await heading(names.series).waitFor()
   const primary=page.locator('header.detail-hero .detail-actions a.btn-primary')
   await exactPlay(primary,'local-episode:'+ids.later)
   await act(primary)
   const decoded=await moveVideo(ids.later,0.2)
   await page.evaluate(()=>{window.s071Video=document.querySelector('.pip-video-element')})
   await page.goBack()
   await heading(names.series).waitFor()
   const dock=page.getByRole('complementary',{name:'Picture-in-picture player',exact:true})
   await dock.waitFor()
   if(process.env.KINORA_225_NOTIFICATION_EDGE==='1'){
    // Use the existing authored video, real dock and actual shell actions.
    const opener=page.getByRole('button',{name:/^Notifications and reminders,/i}).filter({visible:true})
    const notice=page.getByRole('dialog',{name:'Notification Center',exact:true})
    const close=notice.getByRole('button',{name:'Close notification center',exact:true})
    const measure=()=>page.evaluate(()=>{
     const toBox=node=>{
      if(!node)return null
      const r=node.getBoundingClientRect()
      return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right}
     }
     const n=document.querySelector('.ds-notif-drawer')
     const v=document.querySelector('.pip-dock-container video')
     const main=document.getElementById('main')
     return {width:innerWidth,pageWidth:document.documentElement.scrollWidth,scroll:main.scrollTop,href:location.pathname+location.search,
      inset:parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-right-drawer-width'))||0,
      placement:n?getComputedStyle(n.parentElement).alignItems:null,notice:toBox(n),main:toBox(main),
      dock:toBox(document.querySelector('.pip-dock-container')),sameVideo:v===window.s071Video,time:v?.currentTime,paused:v?.paused}
    })
    const stableCanvas=(before,after)=>{
     assert.equal(before.href,after.href)
     assert.equal(before.scroll,after.scroll)
     assert.equal(after.pageWidth,after.width)
     for(const axis of ['x','width','y','height'])assert.ok(Math.abs(before.main[axis]-after.main[axis])<1,axis+' shifted')
    }
    if(rotateDock)await page.waitForFunction(()=>innerWidth===390)
    await opener.waitFor()
    await opener.scrollIntoViewIfNeeded()
    const before=await measure()
    assert.ok(before.sameVideo&&!before.paused&&before.inset===0)
    await act(opener)
    await notice.waitFor()
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Close notification center')
    const settled=async(bottom)=>{
     const check=await page.waitForFunction(({bottom,prior})=>{
      const state=document.querySelector('.ds-notif-drawer')
      const v=document.querySelector('.pip-dock-container video')
      const dock=document.querySelector('.pip-dock-container')
      const reservation=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-right-drawer-width'))||0
      if(!state||!dock||v!==window.s071Video||v.paused||v.currentTime<=prior+.1)return false
      if(bottom)return reservation===0
      const actual=Math.ceil(state.offsetWidth+parseFloat(getComputedStyle(state.parentElement).paddingRight))
      return reservation===actual&&dock.getBoundingClientRect().right<=state.getBoundingClientRect().left+1
     },{bottom,prior:before.time})
     assert.ok(await check.jsonValue())
     return measure()
    }
    const opened=await settled(rotateDock)
    assert.equal(opened.placement,rotateDock?'flex-end':'flex-start')
    stableCanvas(before,opened)
    assert.ok(opened.dock.x>=0&&opened.dock.right<=opened.width)
    if(rotateDock)for(const axis of ['x','width','y','height'])assert.ok(Math.abs(opened.dock[axis]-before.dock[axis])<1,axis+' moved under bottom sheet')
    await screenshot('S01-notification-context-open')
    if(touch)await close.tap()
    else await page.keyboard.press('Escape')
    await notice.waitFor({state:'hidden'})
    await page.waitForFunction(prior=>{
     const v=document.querySelector('.pip-dock-container video')
     const reservation=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-right-drawer-width'))||0
     return reservation===0&&v===window.s071Video&&!v.paused&&v.currentTime>prior+.1
    },opened.time)
    assert.equal(await opener.evaluate(el=>el===document.activeElement),true)
    const restored=await measure()
    stableCanvas(before,restored)
    for(const axis of ['x','width','y','height'])assert.ok(Math.abs(restored.dock[axis]-before.dock[axis])<1,axis+' not restored')
    await screenshot('S01-notification-context-restored')
    assert.deepEqual(errors,[])
    return {w:opened.width,h:rotateDock?844:h,scope:'S01 contextual notification reservation with playing local video',before,opened,restored,focusRestored:true}
   }
   const drawer=page.getByRole('dialog',{name:'Navigation menu',exact:true})
   const nav=rotateDock?drawer:page.locator('aside.sidebar')
   const diagnostic=async(name,target)=>{
     await target.scrollIntoViewIfNeeded()
     console.log(JSON.stringify({scope:'S07.1 navigation',name,...await target.evaluate(el=>{
       const r=el.getBoundingClientRect(),v=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
       return {width:innerWidth,height:innerHeight,targetLabel:el.getAttribute('aria-label')||el.textContent?.trim(),hit:el.contains(v),hitTag:v?.tagName,hitLabel:v?.getAttribute('aria-label'),dock:!!v?.closest('.pip-dock-container'),enabled:!el.disabled}
     })}))
   }
   if(rotateDock){
     const openMenu=page.getByRole('button',{name:'Open menu',exact:true})
     await diagnostic('portrait app-menu opener',openMenu)
     await act(openMenu)
     await drawer.waitFor()
     await page.waitForFunction(()=>history.state?.kinoraMobileDrawer===true)
   }
   const group=nav.getByRole('button',{name:'Audio',exact:true})
   await diagnostic('Audio group',group)
   if(await group.getAttribute('aria-expanded')!=='true')await act(group)
   await page.waitForFunction(()=>[...document.querySelectorAll('aside.sidebar button[aria-controls]')].some(button=>
     button.getAttribute('aria-label')==='Audio' && button.getAttribute('aria-expanded')==='true' &&
     document.getElementById(button.getAttribute('aria-controls'))))
   const owner=await group.getAttribute('aria-controls')
   assert.match(owner,/^sidebar-(children|flyout)-audio$/)
   const podcast=page.locator('#'+owner).getByRole('link',{name:'Podcasts',exact:true})
   assert.equal(await podcast.getAttribute('href'),'/podcasts')
   await diagnostic('exact Podcast route button',podcast)
   await act(podcast)
   await page.waitForURL(base+'/podcasts')
   if(rotateDock){
     await drawer.waitFor({state:'hidden'})
     const portraitClock=await page.evaluate(()=>{
      const v=window.s071Video
      if(v!==document.querySelector('.pip-dock-container video')||v.paused)throw Error('Portrait drawer replaced the original video')
      return v.currentTime
     })
     await page.setViewportSize({width:w,height:h})
     await page.waitForFunction(({width,height,time})=>{
      const v=document.querySelector('.pip-dock-container video')
      return innerWidth===width&&innerHeight===height&&matchMedia('(pointer: coarse)').matches&&
        v===window.s071Video&&!v.paused&&v.readyState>=2&&v.currentTime>time
     },{width:w,height:h,time:portraitClock})
   }
   const audioTitle='Audio layout episode 8'
   const play=btn('Play '+audioTitle)
   const queue=btn('Queue '+audioTitle)
   await play.waitFor()
   await play.scrollIntoViewIfNeeded()
   await page.waitForFunction(prior=>{
    const v=document.querySelector('.pip-dock-container video')
    return v===window.s071Video&&!v.paused&&v.currentTime>prior
   },decoded.time)
   if(!touch){
    await queue.focus()
    await page.keyboard.press('Shift+Tab')
    assert.equal(await play.evaluate(el=>el===document.activeElement),true,'reverse Tab must hit Play, not the dock or page shell')
   }
   const bounds=await play.evaluate(el=>{
    const d=document.querySelector('.pip-dock-container').getBoundingClientRect()
    const n=document.querySelector('#main'), p=el.getBoundingClientRect()
    const control=document.elementFromPoint(p.left+p.width/2,p.top+p.height/2)
    return {playHit:el.contains(control), blockedByDock:!!control?.closest('.pip-dock-container'), dockTop:d.top, mainBottom:n.getBoundingClientRect().bottom, scrollY:getComputedStyle(n).overflowY}
   })
   await screenshot('S071-video-docked')
   const measureOnly=process.env.KINORA_248_DOCK_MEASURE_ONLY==='1'
   if(measureOnly)return {w,h,scope:'playback dock geometry only',bounds,rotatedAfterPortraitDrawer:rotateDock,sameDecodedVideo:true}
   assert.ok(bounds.playHit,JSON.stringify(bounds))
   if(touch)assert.ok(bounds.mainBottom<=bounds.dockTop-7,JSON.stringify(bounds))
   await act(play)
   await page.waitForFunction(handle=>{
    const a=document.querySelector('aside.audio-player-bar audio')
    return a&&!a.paused&&a.readyState>=2&&a.currentTime>.25&&a.currentSrc===handle
      &&a.webkitAudioDecodedByteCount>0&&(!window.s071Video.isConnected||window.s071Video.paused)
   },audioHandle)
   await dock.waitFor({state:'hidden'})
   const info=page.locator('.audio-player-info')
   const measured=await page.waitForFunction(()=>{
    const b=document.querySelector('.audio-player-bar')
    if(!b)return
    const height=Math.ceil(b.getBoundingClientRect().height+(parseFloat(getComputedStyle(b).bottom)||0))
    const reserved=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--audio-bar-height'))
    if(height>0&&reserved===height)return {height,reserved}
   }).then(v=>v.jsonValue())
   await act(info)
   const now=page.getByRole('dialog',{name:touch?'Now Playing':'Now Playing: '+audioTitle,exact:true})
   await now.waitFor()
   await now.getByRole('button',{name:touch?'Minimize Now Playing':'Close now playing overlay',exact:true}).waitFor()
   await screenshot('S071-expanded-audio')
   if(touch)await act(now.getByRole('button',{name:'Minimize Now Playing',exact:true}))
   else await page.keyboard.press('Escape')
   await now.waitFor({state:'hidden'})
   assert.equal(await info.evaluate(el=>el===document.activeElement),true)
   if(touch){
    await act(btn('More audio controls'))
    await act(page.getByRole('menuitem',{name:'Stop playback',exact:true}))
   }else await act(btn('Stop playback'))
   await page.locator('.audio-player-bar audio').waitFor({state:'detached'})
   await page.waitForFunction(()=>window.kinora271.audioSessions.some(entry=>entry.kind==='close'))
   const lifecycle=await page.evaluate(()=>window.kinora271)
   assert.deepEqual(lifecycle.audioSessions,[{kind:'open',session:24801},{kind:'close',session:24801}])
   assert.deepEqual(lifecycle.unexpected,[])
   assert.deepEqual(errors,[])
   return {w,h,scope:'S07.1 real video-to-audio handoff with measured compact and expanded layouts',bounds,measured,rotatedAfterPortraitDrawer:rotateDock,restoredFocus:true,videoRetired:true,ownedAudioClosed:true,nativeDevice:false}
  }
  if(savedLists){
   const red=process.env.KINORA_272_SAVED_BASELINE==='1'
   const section=page.locator('#lib-panel')
   const type=section.getByRole('group',{name:'Type',exact:true})
   const exactType=name=>type.getByRole('button',{name,exact:true})
   const tile=title=>section.locator('.item-cell').filter({has:page.getByRole('button',{name:'Options for '+title,exact:true})})
   const link=title=>tile(title).locator('.card-wide-primary')
   const menu=name=>page.getByRole('menuitem',{name,exact:true})
   const openOptions=()=>act(btn('Options for '+names.later,section))
   const seriesPath='/series/'+encodeURIComponent('local-series:'+ids.series)
   const firstRef='local-episode:'+ids.first,laterRef='local-episode:'+ids.later
   const filmRef='local-movie:'+ids.movie,missingRef='local-episode:'+ids.missing
   const key='kinora.library.v2'
   const state=()=>page.evaluate(key=>({
    owner:JSON.parse(localStorage.getItem(key)),guest:localStorage.getItem(key+'.guest_272'),
    profile:localStorage.getItem('kinora.active_profile.v1'),
   }),key)
   const selected=page.locator('.episode-item[aria-current="true"]')
   const records=[]
   const scopes=[['watchlist','Watchlist'],['favourites','Favourites']]
   let expected
   await page.goto(base+'/library')
   await heading('Library').waitFor()
   for(const [id,name] of scopes){
    await tab(name).waitFor()
    await act(tab(name))
    await page.waitForURL(u=>u.pathname==='/library'&&u.searchParams.get('tab')===id)
    await link(names.later).waitFor()
    assert.equal(await tab(name).getAttribute('aria-selected'),'true')
    assert.equal(await section.locator('.item-grid .item-cell').count(),3)
    await heading('1 saved item unavailable',section).waitFor()
    assert.equal(await section.getByRole('link',{name:'Manage local folders',exact:true}).getAttribute('href'),'/library?tab=local')
    assert.equal(await href(link(names.movie)),'/movies/'+encodeURIComponent(filmRef))
    const before=await state()
    if(!expected){
     assert.equal(before.profile,'default')
     assert.deepEqual(before.owner.watchlist,[firstRef,laterRef,filmRef,missingRef])
     assert.deepEqual(before.owner.favourites,[filmRef,laterRef,missingRef,firstRef])
     const guest=JSON.parse(before.guest)
     assert.deepEqual(guest.watchlist,[laterRef])
     assert.deepEqual(guest.favourites,[laterRef,firstRef])
     expected=before
    }else assert.deepEqual(before,expected)
    if(red){
     assert.equal(await href(link(names.first)),seriesPath)
     assert.equal(await href(link(names.later)),seriesPath)
     await exactType('TV Shows 0').waitFor()
     await openOptions()
     await menu('Add to '+name).waitFor()
     assert.equal(await menu('Remove from '+name).count(),0)
     await page.keyboard.press('Escape')
     await menu('Add to '+name).waitFor({state:'hidden'})
     await act(exactType('TV Shows 0'))
     await heading('No tv shows here',section).waitFor()
     assert.equal(await section.locator('.item-grid .item-cell').count(),0)
     records.push({name,red:true,collapsedToSeries:true,tvShowsCount:0,menuOfferedAdd:true})
     continue
    }

    const e1=seriesPath+'/episode/'+ids.first,e4=seriesPath+'/episode/'+ids.later
    const assertExactCards=async()=>{
     assert.equal(await href(link(names.first)),e1)
     assert.equal(await href(link(names.later)),e4)
    }
    await assertExactCards()
    await act(exactType('TV Shows 2'))
    assert.equal(await exactType('TV Shows 2').getAttribute('aria-pressed'),'true')
    assert.equal(await section.locator('.item-grid .item-cell').count(),2)
    assert.equal(await link(names.movie).count(),0)
    await assertExactCards()
    await widthCheck();await screenshot('saved-272-'+id+'-filtered')
    await act(link(names.later))
    await page.waitForURL(u=>decodeURIComponent(u.pathname)===decodeURIComponent(e4))
    await heading(names.later,selected).waitFor()
    assert.equal(await tab('Season 2').getAttribute('aria-selected'),'true')
    assert.equal(await selected.filter({has:heading(names.first)}).count(),0)
    const play=page.locator('header.detail-hero .detail-actions a.btn-primary')
    assert.equal(decodeURIComponent(await href(play)),'/watch/'+laterRef)
    await page.goBack()
    await page.waitForURL(u=>u.pathname==='/library'&&u.searchParams.get('tab')===id)
    await link(names.later).waitFor()
    await assertExactCards()
    assert.deepEqual(await state(),expected,'Opening or returning from details must not write either list')
    await openOptions()
    const remove=menu('Remove from '+name)
    await remove.waitFor()
    assert.equal(await menu('Add to '+name).count(),0)
    const opposite=id==='watchlist'?'Remove from Favourites':'Add to Watchlist'
    await menu(opposite).waitFor()
    await widthCheck()
    await act(remove)
    await link(names.later).waitFor({state:'hidden'})
    expected={...expected,owner:{...expected.owner,[id]:expected.owner[id].filter(ref=>ref!==laterRef)}}
    await page.waitForFunction(({id,key,ref})=>!JSON.parse(localStorage.getItem(key))[id].includes(ref),{id,key,ref:laterRef})
    assert.deepEqual(await state(),expected,'Only the selected owner list and exact episode may change')
    await page.reload()
    await link(names.first).waitFor()
    assert.equal(await href(link(names.first)),e1)
    assert.equal(await link(names.later).count(),0)
    await exactType('TV Shows 1').waitFor()
    await heading('1 saved item unavailable',section).waitFor()
    assert.deepEqual(await state(),expected,'Reload retains the missing episode, sibling episode, film, opposite list, collection and Guest')
    records.push({name,tvShowsFiltered:2,exactEpisode:e4,removed:laterRef,retained:expected.owner[id],guestUnchanged:true})
   }
   const bridge=await page.evaluate(()=>window.kinora271)
   assert.ok(bridge.reads>0)
   assert.deepEqual(bridge.streams,[])
   assert.deepEqual(bridge.unexpected,[])
   assert.deepEqual(served,[])
   assert.deepEqual(errors,[])
   assert.deepEqual(await state(),expected)
   return {w,scope:'D07 exact saved local occurrences and owner-isolated mutation',red,records,mediaStarted:false}
  }
  if(surface==='collection-manual'){
   const red=process.env.KINORA_272_BASELINE==='1'
   const route='/library?tab=collections&c=d07-owned'
   const title=heading('Owned field recordings')
   const getRows=()=>page.locator('.collection-head + * a[href]').evaluateAll(nodes=>nodes.map(x=>x.getAttribute('href')))
   const owned=page.locator('a[href="/series/'+encodeURIComponent('local-series:'+ids.series)+'/episode/'+ids.later+'"]')
   const saved=()=>page.evaluate(()=>localStorage.getItem('kinora.library.v2'))
   const controls=()=>page.locator('.collection-head').getByRole('button',{name:'Export collection',exact:true})
   await page.goto(base+route);await title.waitFor()
   const original=await saved()
   if(red){
    await page.locator('.collection-head').getByText(/^3 titles/).waitFor()
    assert((await getRows()).some(href=>href.includes('d07-missing-movie')))
    assert.equal(await controls().isEnabled(),true)
    return {w,red:true,reason:'missing local IDs presented as current titles while index still pending'}
   }
   await page.getByRole('status').getByText('Checking 3 saved local titles…',{exact:true}).waitFor()
   assert.equal(await owned.count(),0)
   assert.equal(await controls().isDisabled(),true)
   await screenshot('manual-cold')
   await page.evaluate(()=>{sessionStorage.setItem('fixture-d07-index','ready');window.kinoraD07Release()})
   await owned.waitFor()
   await page.locator('.collection-head').getByText(/^1 title available · 2 unavailable/).waitFor()
   const download=page.waitForEvent('download')
   await act(controls())
   const file=await download
   const content=JSON.parse(readFileSync(await file.path(),'utf8'))
   assert.deepEqual(content.items,[{title:names.later,kind:'episode'}])
   assert.equal(content.unavailableItemCount,2)
   await screenshot('manual-exact-collection')
   await act(owned)
   await page.waitForURL(u=>decodeURIComponent(u.pathname)==='/series/local-series:'+ids.series+'/episode/'+ids.later)
   await heading(names.later).last().waitFor()
   await page.goBack();await title.waitFor()
   await page.evaluate(()=>sessionStorage.setItem('fixture-d07-index','absent'))
   await page.reload();await heading('Saved titles are unavailable').waitFor()
   assert.equal(await owned.count(),0)
   const localFolders=page.getByRole('link',{name:'Manage local folders',exact:true})
   assert.equal(await localFolders.getAttribute('href'),'/library?tab=local')
   await act(localFolders)
   await tab('Local Media').and(page.getByRole('tab',{selected:true})).waitFor()
   await page.goBack();await heading('Saved titles are unavailable').waitFor()
   assert.equal(await saved(),original)
   await page.evaluate(()=>sessionStorage.setItem('fixture-d07-index','ready'))
   await page.reload();await owned.waitFor()
   await page.goto(base+'/library?tab=collections&c=d07-empty')
   await heading('This collection is empty').waitFor()
   assert.equal(await page.evaluate(()=>window.kinora271.unexpected.length),0)
   assert.equal(await saved(),original)
   assert.deepEqual(errors,[])
   return {w,status:'cold/mixed/absent/restored/empty',item:content.items[0],unavailable:content.unavailableItemCount,storagePreserved:true,noAdmission:true}
  }
  if(home){
   const empty=surface==='home-empty'
   const railLink=page.locator('a[href="/watch/'+encodeURIComponent('local-movie:'+ids.movie)+'"]').filter({hasText:names.movie}).first()
   const tv=page.getByRole('region',{name:'Connect Live Television',exact:true})
   const contextState=()=>page.evaluate(()=>({
    demo:JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').demoMode,
    sources:localStorage.getItem('kinora.sources.v1'),
    mediaOperations:window.kinora271?.streams,
    blocked:window.kinora271?.unexpected,
   }))
   await page.goto(base+'/')
   await tv.waitFor()
   await page.waitForFunction(()=>window.kinora271?.reads>0)
   if(empty)assert.equal(await railLink.count(),0)
   else {
    await railLink.waitFor()
    await exactPlay(railLink,'local-movie:'+ids.movie)
   }
   assert.equal(await tv.getByRole('heading',{name:'Connect a Live TV source',exact:true}).count(),1,'Live TV guidance must not describe the entire catalogue as empty')
   assert.doesNotMatch(await tv.innerText(),/Nothing to watch yet|no channels or films of its own/i)
   await widthCheck()
   const before=await contextState()
   assert.equal(before.demo,false)
   const add=tv.getByRole('link',{name:'Add your own source',exact:true})
   assert.equal(await href(add),'/sources/add')
   if(out)await tv.screenshot({path:path.join(out,'home-tv-setup-'+w+(empty?'-empty':'-owned')+'.png')})
   await act(add)
   await page.waitForURL('**/sources/add')
   await page.goBack()
   await tv.waitFor()
   if(!empty)await railLink.waitFor()
   assert.deepEqual(await contextState(),before)
   assert.deepEqual(served,[])
   assert.deepEqual(errors,[])
   return {w,scope:'Live TV setup assistance on actual Home',empty,exactOwnedFilm:!empty,sourceDestination:true,noAutomaticAdmission:true}
  }
  if(demo){
   if(trailerProof){
    const hero=page.locator('header.detail-hero')
    for(const [id,title] of [['harbour-lights','Harbour Lights'],['low-orbit','Low Orbit']]){
     await page.goto(base+'/movies/'+id)
     await heading(title,hero).waitFor()
     await hero.getByText('No playable source connected',{exact:true}).waitFor()
     if(process.env.KINORA_264_BASELINE==='1'){
      await act(tab('Trailers'))
      const misleading=await btn('Play Trailer').count()
      assert.ok(misleading>0,'Baseline advertises a playable Trailer')
      assert.equal(await page.getByText('No trailer is available for this title.',{exact:true}).count(),0)
      await widthCheck()
      continue
     }
     assert.equal(await btn('Trailer',hero).count(),0,'No unrelated full-length film disguised as a title preview')
     await act(tab('Trailers'))
     await page.getByText('No trailer is available for this title.',{exact:true}).waitFor()
     assert.equal(await btn('Play Trailer').count()+await page.getByRole('link',{name:'Watch Full Feature',exact:true}).count(),0)
     assert.equal(await page.getByRole('dialog',{name:/Trailer/}).count(),0)
     await widthCheck()
     await screenshot('264-not-available-'+id)
    }
    if(process.env.KINORA_264_BASELINE==='1'){
     assert.deepEqual(trailerRequests,[])
     return {w,scope:'B03 curated baseline',misleadingPreviewOffered:true,noExternalMediaRequest:true}
    }
    await page.goto(base+'/series/ninth-ward')
    await heading('The Ninth Ward',hero).waitFor()
    assert.equal(await btn('Trailer',hero).count(),0)
    await act(btn('Browse episodes',hero))
    const firstSeason=page.getByRole('tab',{name:'Season 1',exact:true})
    if(await firstSeason.getAttribute('aria-selected')!=='true')await act(firstSeason)
    await page.getByRole('tab',{name:'Season 1',exact:true,selected:true}).waitFor()
    await btn('View details for Under the Line').waitFor()
    await act(btn('View details for Under the Line'))
    const details=page.getByRole('dialog',{name:'S01 E01: Under the Line',exact:true})
    await details.waitFor()
    assert.equal(await details.locator('a[href^="/watch/"]').count(),0)
    await widthCheck()
    assert.deepEqual(trailerRequests,[])
    assert.deepEqual(served,[])
    assert.deepEqual(errors,[])
    return {w,scope:'B03 unconnected curated titles',noFalseTrailerOrFilm:true,noExternalMediaRequest:true,episodeDetailsStillReachable:true}
   }
   await page.goto(base+'/movies')
   const nav=page.getByRole('navigation',{name:'Movies browsing sections'})
   await btn('All Movies',nav).waitFor()
   assert.equal(await btn('All Movies',nav).getAttribute('aria-pressed'),'true')
   await page.locator('.streaming-card-title').first().waitFor()
   await act(btn('A-Z',nav))
   const grid=page.locator('.grid-posters a.card-poster')
   await grid.first().waitFor()
   const order=()=>grid.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href')))
   const checkList=async(label)=>{
    const layout=page.getByRole('combobox',{name:'Results layout',exact:true})
    const before=await order()
    await layout.selectOption('list')
    await page.waitForURL(u=>u.searchParams.get('layout')==='list')
    const list=page.locator('.grid-posters[data-results-layout="list"]').first()
    await list.waitFor()
    assert.deepEqual(await order(),before,'Switching layout must preserve exact displayed item identities and order.')
    const geometry=await list.evaluate(el=>{
     const row=el.querySelector('a.card-poster')
     const media=row?.querySelector('.card-media')?.getBoundingClientRect()
     const caption=row?.querySelector('.card-caption')?.getBoundingClientRect()
     return {width:el.getBoundingClientRect().width,rowWidth:row?.getBoundingClientRect().width,
      mediaRight:media?.right,captionLeft:caption?.left,horizontalOverflow:document.documentElement.scrollWidth-innerWidth}
    })
    assert.ok(geometry.rowWidth>=geometry.width-1&&geometry.mediaRight<=geometry.captionLeft+1&&geometry.horizontalOverflow<=0)
    await screenshot(label+'-list')
    await layout.selectOption('grid')
    await page.waitForURL(u=>!u.searchParams.has('layout'))
    await page.locator('.grid-posters[data-results-layout="grid"]').first().waitFor()
    assert.deepEqual(await order(),before)
   }
   await checkList('movies')

   await page.getByRole('combobox',{name:'Sort',exact:true}).selectOption('oldest')
   await page.waitForURL(u=>u.searchParams.get('sort')==='oldest')
   const older=await order()
   await page.getByRole('combobox',{name:'Sort',exact:true}).selectOption('newest')
   await page.waitForURL(u=>u.searchParams.get('sort')==='newest')
   await page.waitForFunction(older=>JSON.stringify([...document.querySelectorAll('.grid-posters a.card-poster')].map(a=>a.getAttribute('href')))!==JSON.stringify(older),older)
   assert.notDeepEqual(await order(),older)
   await page.getByPlaceholder('Search movies...', {exact:true}).fill('Low Orbit')
   const movieGrid=page.locator('.grid-posters a.card-poster[href="/movies/low-orbit"]')
   await movieGrid.waitFor()
   assert.equal(await grid.count(),1)
   await act(movieGrid)
   await page.waitForURL(u=>u.pathname==='/movies/low-orbit')
   await heading('Low Orbit').waitFor()
   await heading('Story & Synopsis').waitFor()
   await page.getByText(/A maintenance engineer is the last person aboard/).first().waitFor()
   await page.waitForFunction(()=>[...document.querySelectorAll('.detail-backdrop img,.detail-hero-poster-wrap img')].some(i=>i.complete&&i.naturalWidth>0&&new URL(i.currentSrc||i.src).pathname==='/art/low-orbit.jpg'))
   assert.equal(await page.locator('.detail-hero a[href^="/watch/"]').count(),0,'sample film must not advertise a real stream')
   await page.getByText('No playable source connected',{exact:true}).waitFor()
   await act(tab('Cast & Crew'))
   await heading('Cast & Crew').waitFor()
   await page.getByText('Cast and crew credits are not available for this title yet.',{exact:true}).waitFor()
   await widthCheck();await screenshot('movie-details')
   await page.goto(base+'/movies/glasshouse')
   await heading('Glasshouse').waitFor()
   await act(tab('Cast & Crew'))
   const cast=page.getByRole('link',{name:/Authored Cast Entry/})
   const director=page.getByRole('link',{name:/Authored Director Entry/})
   await cast.waitFor();await director.waitFor()
   assert.equal(new URL(await cast.getAttribute('href'),base).searchParams.get('q'),'Authored Cast Entry')
   await page.goto(base+'/movies/low-orbit')
   await heading('Low Orbit').waitFor()
   await act(tab('Cast & Crew'))
   await page.getByText('Cast and crew credits are not available for this title yet.',{exact:true}).waitFor()
   assert.equal(await cast.count(),0)

   await page.goto(base+'/series')
   const seriesNav=page.getByRole('navigation',{name:'TV Shows navigation'})
   await btn('Browse',seriesNav).waitFor()
   assert.equal(await btn('Browse',seriesNav).getAttribute('aria-pressed'),'true')
   await page.locator('.streaming-card-title').first().waitFor()
   await act(btn('A-Z',seriesNav))
   await grid.first().waitFor()
   await checkList('series')
   await page.getByPlaceholder('Search TV shows...',{exact:true}).fill('The Ninth Ward')
   const card=page.locator('.grid-posters a.card-poster[href="/series/ninth-ward"]')
   await card.waitFor()
   assert.equal(await grid.count(),1)
   await act(card)
   await heading('The Ninth Ward').waitFor()
   const season2=tab('Season 2',page.getByRole('tablist',{name:'Seasons'}))
   await act(season2);await page.waitForURL(u=>u.searchParams.get('season')==='2')
   const first=btn('View details for Return Fare')
   const buttonId=await first.evaluate(el=>{window.kinora271Opener=el;return el.getAttribute('aria-label')})
   assert.equal(buttonId,'View details for Return Fare')
   await act(first)
   const dialogA=page.getByRole('dialog',{name:'S02 E01: Return Fare',exact:true})
   const close=btn('Close episode details',dialogA)
   await close.waitFor()
   if(w===1440)await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Close episode details')
   const art=async(dialog,title)=>{
    const img=dialog.getByRole('img',{name:title,exact:true})
    await img.waitFor()
    await page.waitForFunction(title=>[...document.querySelectorAll('[role="dialog"] img')].some(i=>i.alt===title&&i.complete&&i.naturalWidth>0),title)
    return img.evaluate(i=>i.currentSrc||i.src)
   }
   const a=await art(dialogA,'Return Fare')
   assert.match(new URL(a).pathname,/\/art\/ninth-ward-2\.jpg$/)
   await dialogA.getByText(/Six months on, a familiar face asks/).waitFor()
   if(w===1440)await page.keyboard.press('ArrowRight')
   else await page.getByRole('button',{name:/Next Episode.*Signal Failure/}).tap()
   const dialogB=page.getByRole('dialog',{name:'S02 E02: Signal Failure',exact:true})
   await dialogB.waitFor()
   const b=await art(dialogB,'Signal Failure')
   assert.match(new URL(b).pathname,/\/art\/ninth-ward-3\.jpg$/)
   assert.notEqual(a,b)
   assert.equal(await dialogA.count(),0)
   await widthCheck();await screenshot('episode-drawer')
   if(w===390){
    await page.setViewportSize({width:844,height:390})
    await dialogB.waitFor()
    await widthCheck()
    await page.setViewportSize({width:w,height:h})
    await dialogB.waitFor()
    await widthCheck()
   }
   if(w===1440)await page.keyboard.press('Escape')
   else await btn('Close episode details',dialogB).tap()
   await dialogB.waitFor({state:'hidden'})
   if(w===1440)await page.waitForFunction(()=>document.activeElement===window.kinora271Opener)
   assert.equal(await season2.getAttribute('aria-selected'),'true')
   await page.goBack()
   await page.waitForURL(u=>u.pathname==='/series')
   await card.waitFor()
   assert.equal(await page.getByPlaceholder('Search TV shows...',{exact:true}).inputValue(),'The Ninth Ward')
   if(w===1440)await card.evaluate(el=>new Promise((resolve,reject)=>{
    const start=performance.now()
    const f=()=>{if(document.activeElement===el)resolve(true);else if(performance.now()-start>1500)reject(Error('Exact Series browser card did not regain keyboard focus'));else requestAnimationFrame(f)}
    f()
   }))
   const away=base+'/series/ninth-ward/episode/s3e2'
   await page.goto(away)
   await page.getByRole('dialog',{name:'S03 E02: Crosswalk',exact:true}).waitFor()
   assert.deepEqual(errors,[])
   return {w,kind:'real curated browse and detail surfaces (source calls blocked)',poster:'/art/low-orbit.jpg',stills:[new URL(a).pathname,new URL(b).pathname],resize:w===390,exactBackFocus:w===1440}
  }

  const seriesRef='local-series:'+ids.series
  if(process.env.KINORA_271_LINEAGE){
   const wanted='/series/'+encodeURIComponent('local-series:'+ids.series)
   await page.goto(base+'/series')
   const owned=page.locator('a.streaming-card-poster').filter({hasText:names.series})
   await owned.waitFor()
   const href=await owned.getAttribute('href')
   await act(owned)
   if(process.env.KINORA_271_LINEAGE==='old'){
    assert.equal(href,'/library?tab=local')
    await page.waitForURL(u=>u.pathname==='/library'&&u.searchParams.get('tab')==='local')
    return {w,scope:'owned-rail old',href,landed:new URL(page.url()).pathname}
   }
   assert.equal(href,wanted)
   await page.waitForURL(u=>decodeURIComponent(u.pathname)==='/series/local-series:'+ids.series)
   await heading(names.series).waitFor()
   const backdropFallback=page.locator('.detail-backdrop .art-fallback')
   await backdropFallback.waitFor({state:'attached'})
   assert.equal(await backdropFallback.isVisible(),process.env.KINORA_271_LINEAGE==='art-old')
   assert.equal(await page.locator('.detail-hero-poster-wrap .fallback-title').textContent(),names.series+' poster')
   await screenshot('owned-series-fallback')
   if(process.env.KINORA_271_LINEAGE==='art-old')return {w,scope:'owned-rail visible duplicate artwork fallback',href}
   await act(tab('Season 2'))
   const card=page.locator('.episode-item').filter({has:heading(names.later)})
   await card.waitFor()
   const play=card.getByRole('link',{name:'Play '+names.later,exact:true})
   await exactPlay(play,'local-episode:'+ids.later)
   await act(play)
   const episode=await moveVideo(ids.later,0.45)
   assert.deepEqual([...new Set(served)],[ids.later])
   await page.goBack()
   await card.waitFor()
   assert.equal(await tab('Season 2').getAttribute('aria-selected'),'true')
   await page.goBack()
   await page.waitForURL(u=>u.pathname==='/series')
   await owned.waitFor()
   assert.deepEqual(errors,[])
   return {w,scope:'owned-rail playback lineage',href,selected:names.later,episode}
  }

  let provider=null
  if(surface==='c17-combined'){
   const sourceId='xt-c17-maker',providerSeries='100',title='Provider Field Radio'
   const seriesUrl='/series/'+encodeURIComponent(`xt:${sourceId}:${providerSeries}`)
   const wanted=`episode:xt:${sourceId}:${providerSeries}/exact`
   const collectionRef=`series:xt:${sourceId}:${providerSeries}`
   const hero=page.locator('header.detail-hero')
   const heroPlay=hero.locator('a.btn-primary[href^="/watch/"]')
   const drawer=page.getByRole('dialog',{name:'S02 E04: Last Relay',exact:true})
   await page.goto(base+seriesUrl+'?season=2&episode=exact')
   const titleNode=hero.locator('h1')
   await titleNode.waitFor()
   assert.equal(await titleNode.textContent(),title)
   await hero.getByText(/Authored Relay Source/).waitFor()
   await hero.locator('.detail-hero-content > .meta').getByText('2024',{exact:true}).waitFor()
   await hero.getByText('Provider catalogue',{exact:true}).waitFor()
   await hero.getByText('An authored series description for the exact configured source.',{exact:true}).waitFor()
   await hero.getByText('Drama · Mystery',{exact:true}).waitFor()
   await drawer.waitFor()
   await drawer.getByText('The exact second-season episode description.',{exact:true}).waitFor()
   await drawer.getByText('2024-08-09',{exact:true}).waitFor()
   await drawer.getByText('24 min',{exact:true}).waitFor()
   await drawer.getByText('Ada Relay',{exact:true}).waitFor()
   const primary=drawer.getByRole('link',{name:'Play S02 E04: Last Relay',exact:true})
   await exactPlay(primary,wanted)
   assert.equal(await drawer.locator('a.btn-primary[href^="/watch/"]').count(),1)
   const red=process.env.KINORA_232_PROVIDER_BASELINE==='1'
   await exactPlay(heroPlay,red?wanted.replace('/exact','/first'):wanted)
   if(trailerProof){
    if(process.env.KINORA_264_BASELINE==='1'){
     assert.equal(await btn('Trailer',hero).count(),1,'Baseline advertises unbound Trailer')
     assert.deepEqual(trailerRequests,[])
     return {w,scope:'B03 connected Xtream-shaped baseline',unboundTrailerOffered:true,knownEpisode:wanted}
    }
    assert.equal(await btn('Trailer',hero).count(),0,'A provider with no preview locator must not offer Trailer')
    await act(btn('Close episode details',drawer))
    await drawer.waitFor({state:'hidden'})
    assert.equal(await page.getByRole('dialog',{name:/Trailer/}).count(),0)
    await widthCheck()
    await screenshot('264-provider-no-trailer')
    assert.deepEqual(await page.evaluate(()=>window.kinora271.unexpected),[])
    assert.deepEqual(trailerRequests,[])
    assert.deepEqual(served,[])
    assert.deepEqual(errors,[])
    return {w,scope:'B03 connected Xtream-shaped title',knownEpisode:wanted,noUnboundTrailer:true,noMediaAdmission:true,nativeOrExternalProvider:false}
   }
   await widthCheck();await screenshot('C17-exact-provider-drawer')
   await act(btn('Close episode details',drawer))
   await drawer.waitFor({state:'hidden'})
   assert.equal(await tab('Season 2').getAttribute('aria-selected'),'true')
   const related=page.locator('.detail-more')
   await heading('More In This Category',related).waitFor()
   assert.deepEqual(await related.locator('a.card-poster').evaluateAll(links=>links.map(a=>a.getAttribute('href'))),['/series/xt:xt-c17-maker:200'])
   await act(btn('Add to a collection'))
   const collections=page.getByRole('dialog',{name:'Add to a collection',exact:true})
   await collections.getByPlaceholder('Collection name').fill('C17 authored collection')
   await act(btn('Create',collections))
   await collections.getByRole('checkbox',{name:/C17 authored collection/}).waitFor()
   await act(btn('Done',collections));await collections.waitFor({state:'hidden'})
   const readCollections=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.library.v2')??'{}').collections)
   assert.deepEqual((await readCollections()).find(c=>c.name==='C17 authored collection')?.items,[collectionRef])
   await page.goto(base+seriesUrl+'?season=2&episode=unlisted')
   await page.getByText('The requested episode is not available in this series.',{exact:true}).waitFor()
   assert.equal(await heroPlay.count(),red?1:0)
   assert.deepEqual((await readCollections()).find(c=>c.name==='C17 authored collection')?.items,[collectionRef])
   const providerLoads=await page.evaluate(()=>window.kinora271.providerLoads)
   assert.ok(providerLoads.length>=1)
   assert.ok(providerLoads.every(request=>request.sourceId===sourceId&&request.seriesId===providerSeries))
   assert.deepEqual(await page.evaluate(()=>window.kinora271.unexpected),[])
   assert.deepEqual(served,[])
   provider={knownEpisode:wanted,relatedExact:true,collectionRef,unknownPrimaryCount:await heroPlay.count(),red,liveProviderContact:false}
   if(red)return {w,provider}
  }
  const movieRef='local-movie:'+ids.movie
  const seriesPath='/series/'+encodeURIComponent(seriesRef)
  const primary=()=>page.locator('header.detail-hero .detail-actions a.btn-primary')
  const selection=()=>page.locator('.episode-item[aria-current="true"]')
  let film=null
  if(!provider){
  await page.goto(base+'/movies/'+encodeURIComponent(movieRef))
  await heading(names.movie).waitFor()
  await heading('Local File Details').waitFor()
  await page.getByText('Unknown',{exact:true}).waitFor()
  await page.getByText('Local Media Library',{exact:true}).waitFor()
  assert.equal(await page.locator('header.detail-hero .detail-backdrop img').count(),0)
  await exactPlay(primary(),movieRef)
  await widthCheck();await screenshot('incomplete-local-movie')
  await act(primary())
  film=await moveVideo(ids.movie,0.45)
  assert(served.includes(ids.movie))
  await page.goBack()
  await heading(names.movie).waitFor()
  }
  await page.goto(base+seriesPath+'/episode/'+ids.later)
  await heading(names.series).waitFor()
  await selection().getByRole('heading',{name:names.later,exact:true}).waitFor()
  await exactPlay(primary(),'local-episode:'+ids.later)
  assert.equal(await tab('Season 2').getAttribute('aria-selected'),'true')
  assert.equal(await selection().count(),1)
  assert.equal(await page.getByText('S02 E04',{exact:true}).count()>0,true)
  assert.equal(await page.getByText('S02 E02',{exact:true}).count(),0)
  await widthCheck();await screenshot('exact-local-numbered-episode')

  // Real natural decoder progress, not fake progress/time seek or a preseeded file record.
  await act(primary())
  const episode=await moveVideo(ids.later,5.2)
  const checkpoint=await page.waitForFunction(ref=>{
   const data=JSON.parse(localStorage.getItem('kinora.library.v2')??'{}').progress
   return data?.[ref]?.pos>=5&&data[ref].dur>12?data[ref]:null
  },'local-episode:'+ids.later).then(value=>value.jsonValue())
  assert(served.includes(ids.later))
  assert.equal(served.includes(ids.first),false)
  if(pairedResumeProof||resumeRemovalProof){
   await act(page.getByRole('button',{name:'Pause',exact:true}).first())
   await page.waitForFunction(()=>{const v=document.querySelector('.pip-video-element');return v?.paused&&!v.ended&&v.currentTime/v.duration<.98})
  }
  await page.goBack()
  await selection().getByRole('heading',{name:names.later,exact:true}).waitFor()
  await exactPlay(primary(),'local-episode:'+ids.later)
  assert.match(await primary().innerText(),/Resume/)
  assert.equal(await selection().getByRole('progressbar').count(),1)
  assert.equal(await page.locator('.episode-item').filter({has:heading(names.first)}).getByRole('progressbar').count(),0)

  if(resumeHome){
   const ref='local-episode:'+ids.later
   const saved=()=>page.evaluate(ref=>JSON.parse(localStorage.getItem('kinora.library.v2')??'{}')?.progress?.[ref],ref)
   const savedBefore=await saved()
   assert.ok(savedBefore?.pos>=checkpoint.pos)
   const originatingPath=new URL(page.url()).pathname
   assert.equal(decodeURIComponent(originatingPath),'/series/local-series:'+ids.series+'/episode/'+ids.later)
   const warmDocument=await page.evaluate(()=>performance.timeOrigin)
   await page.evaluate(()=>sessionStorage.setItem('fixture-home-263-index','held'))
   // A cold start at "/" intentionally restores the last non-player route. Instead
   // reload this exact detail and use real in-app Home navigation with the same held read.
   await page.reload({waitUntil:'domcontentloaded'})
   await page.waitForURL(url=>url.pathname===originatingPath)
   await page.waitForFunction(()=>typeof window.kinora263Release==='function'&&
    window.kinora271.reads===1&&window.kinora263IndexReceipt===undefined)
   const coldDocument=await page.evaluate(()=>performance.timeOrigin)
   assert.notEqual(coldDocument,warmDocument)
   const main=page.getByRole('main')
   await heading('TV show not found',main).waitFor()
   assert.equal(await main.locator('a.btn-primary[href^="/watch/"]').count(),0)
   const nav=page.getByRole('navigation',{name:'Primary navigation',exact:true})
   if(touch)await act(btn('Open menu'))
   await act(nav.getByRole('link',{name:'Home',exact:true}))
   await page.waitForURL(url=>url.pathname==='/')
   await page.locator('.home-hero-cinematic').waitFor()
   assert.equal(await page.evaluate(()=>performance.timeOrigin),coldDocument)
   assert.deepEqual(await page.evaluate(()=>({
    reads:window.kinora271.reads,waiting:typeof window.kinora263Release==='function',
    settled:window.kinora263IndexReceipt!==undefined,
   })),{reads:1,waiting:true,settled:false})
   const rail=page.locator('[data-rail-id="continue-watching"]')
   const tile=rail.locator('a.card-wide-primary[href="/watch/'+encodeURIComponent(ref)+'"]')
   const sibling=rail.locator('a[href="/watch/'+encodeURIComponent('local-episode:'+ids.first)+'"]')
   const expectGate=async state=>{
    if(resumeRed){
     await tile.waitFor()
     assert.match(await tile.getAttribute('aria-label'),/^Local Episode,/)
    }else{
     await tile.waitFor({state:'hidden'})
     assert.equal(await tile.count(),0)
    }
    assert.equal(await sibling.count(),0)
    assert.deepEqual(await saved(),savedBefore)
    assert.deepEqual(await page.evaluate(()=>window.kinora271.streams),[],'Merely compiling the rail cannot open a stream')
    await screenshot('263-local-resume-'+state)
   }
   await expectGate('cold-held')
   await page.evaluate(()=>{
    sessionStorage.setItem('fixture-home-263-index','missing')
    window.kinora263Release()
   })
   await page.waitForFunction(()=>window.kinora263IndexReceipt==='missing')
   const status=page.locator('[data-local-index-scope="home"][data-local-index-state="ready"]')
   await status.waitFor()
   await expectGate('checked-missing')
   await page.evaluate(()=>sessionStorage.setItem('fixture-home-263-index','refused'))
   const retry=()=>page.locator('[data-local-index-scope="home"]').getByRole('button',{name:'Refresh local video titles',exact:true})
   await act(retry())
   await page.locator('[data-local-index-scope="home"][data-local-index-state="unavailable"]').waitFor()
   assert.equal(await page.getByText(/authored catalogue refusal fixture/i).count(),0)
   await expectGate('read-refused')
   // Stock red witnesses the three false playable states, without
   // requiring unordered stock metadata to recover during this run.
   if(resumeRed)return {w,scope:'Home local resume authority',resumeRed,ref,checkpoint:savedBefore,
    phantomStates:['cold-held','checked-missing','read-refused'],streamAdmissions:0}
   await page.evaluate(()=>sessionStorage.setItem('fixture-home-263-index','ready'))
   await act(retry())
   await status.waitFor()
   await tile.waitFor()
   await page.waitForFunction(({name,href})=>
    document.querySelector('[data-rail-id="continue-watching"] a[href="'+href+'"]')?.getAttribute('aria-label')?.startsWith(name+','),
    {name:names.later,href:'/watch/'+encodeURIComponent(ref)})
   assert.deepEqual(await saved(),savedBefore)
   await screenshot('263-local-resume-restored')
   await act(tile)
   const resumed=await moveVideo(ids.later,savedBefore.pos+.2)
   const seeks=await page.evaluate(()=>window.kinora263Seeks)
   assert.ok(seeks.some(n=>Math.abs(n-savedBefore.pos)<.08),'The actual video must seek to the saved checkpoint, not play forward from 0')
   assert.deepEqual(await page.evaluate(()=>[...new Set(window.kinora271.streams)]),[ids.later])
   assert.equal(served.includes(ids.first),false)
   assert.deepEqual(errors,[])
   return {w,scope:'Home local resume authority',resumeRed,ref,checkpoint:savedBefore,seeks,resumed}
  }

  if(process.env.KINORA_082_REMOVE_PROGRESS==='1'){
   // The watchlist and favourites context labels have their own retained D07 replay.
   // Here the saved resume comes from the same positively decoded episode above.
   assert.equal(surface,'local')
   const ref='local-episode:'+ids.later
   const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.library.v2')??'{}'))
   if(w===390&&!await page.locator('.sidebar.is-open').count())
    await page.getByRole('button',{name:'Open menu',exact:true}).tap()
   await act(page.locator('.sidebar a[href="/"]').first())
   await page.waitForURL(url=>url.pathname==='/')
   const rail=page.locator('[data-rail-id="continue-watching"]')
   const options=rail.getByRole('button',{name:'Options for '+names.later,exact:true})
   const before=await saved()
   assert.ok(before.progress[ref]?.pos>=checkpoint.pos && before.progress[ref].pos/before.progress[ref].dur<.98,JSON.stringify({ref,checkpoint,p:before.progress[ref],watched:before.watched}))
   await options.waitFor()
   const remove=page.getByRole('menuitem',{name:'Remove from Continue Watching',exact:true})
   if(process.env.KINORA_098_PAIRED_RESUME){
    assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
    assert.equal(diffSha,process.env.KINORA_098_PAIRED_PRODUCT_DELTA)
    const arm=process.env.KINORA_098_PAIRED_RESUME
    assert.ok(['red','green'].includes(arm))
    const sibling='local-episode:'+ids.first
    const paired=async()=>{
     await page.goto(base+'/settings/data')
     await act(page.getByRole('button',{name:'client',exact:true}))
     await page.getByPlaceholder('https://192.168.1.50:5198',{exact:true}).fill('https://paired-resume.fixture.invalid:5198')
     await page.getByPlaceholder('PIN',{exact:true}).fill('120098')
     await page.getByLabel('Server TLS SHA-256 fingerprint',{exact:true}).fill('A'.repeat(64))
     await act(page.getByRole('button',{name:'Connect',exact:true}))
     await page.getByText(/Connected to https:\/\/paired-resume\.fixture\.invalid:5198/).waitFor()
     if(touch&&!await page.locator('.sidebar.is-open').count()) await page.getByRole('button',{name:'Open menu',exact:true}).tap()
     await act(page.locator('.sidebar a[href="/"]').first())
     await page.waitForURL(url=>url.pathname==='/')
     await options.waitFor()
     await rail.getByRole('button',{name:'Options for '+names.first,exact:true}).waitFor()
    }
    const audit=()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('kinora-098-pair-audit')??'{}'))
    await page.evaluate(({ref,sibling,title,siblingTitle,prior})=>{
     sessionStorage.setItem('kinora-098-paired-progress',JSON.stringify([
      {itemRef:ref,title,position:prior.pos,duration:prior.dur,updatedAt:prior.at},
      {itemRef:sibling,title:siblingTitle,position:15,duration:120,updatedAt:prior.at}
     ]))
     sessionStorage.removeItem('kinora-098-pair-audit')
    },{ref,sibling,title:names.later,siblingTitle:names.first,prior:before.progress[ref]})
    await paired()
    const priorAudit=await audit()
    assert.equal(priorAudit.pairCount,1)
    assert.equal(priorAudit.libraryReads,1)
    const dismiss=rail.getByRole('button',{name:'Remove '+names.later+' from Continue Watching',exact:true})
    if(touch){await act(options);await act(remove)} else await act(dismiss)
    const success=page.getByText(/Removed.*Jump Back In/)
    const notice=page.getByText('This resume point is managed by the paired server. It was not removed on this device.',{exact:true})
    const undo=page.locator('.ds-toast-stack').getByRole('button',{name:'Undo',exact:true})
    if(arm==='red'){
     await success.waitFor()
     await undo.waitFor()
     await page.waitForFunction(()=>JSON.parse(sessionStorage.getItem('kinora-098-pair-audit')??'{}').progressRequests?.length===1)
     assert.deepEqual((await audit()).progressRequests,[{itemRef:ref,remove:true}])
     return {w,scope:'mounted paired Home refusal red, authored native-shaped bridge',pairVerified:true,legacyWriteSent:true,falseSuccessAndUndo:true}
    }
    await notice.waitFor()
    assert.equal(await success.count(),0)
    assert.equal(await undo.count(),0)
    await options.waitFor()
    await rail.getByRole('button',{name:'Options for '+names.first,exact:true}).waitFor()
    assert.deepEqual(await audit(),priorAudit)
    assert.deepEqual(await saved(),before)
    // Pairing credentials are intentionally memory-only. Reload first, then re-pair
    // via the actual UI and read the same controlled authoritative server snapshot.
    await page.reload()
    assert.deepEqual(await saved(),before)
    await paired()
    assert.deepEqual(await saved(),before)
    const afterAudit=await audit()
    assert.equal(afterAudit.pairCount,2)
    assert.equal(afterAudit.libraryReads,2)
    assert.deepEqual(afterAudit.progressRequests,[])
    assert.deepEqual(errors,[])
    return {w,scope:'mounted paired Home refusal green, authored native-shaped bridge',pairVerified:true,retainedExactTargetAndSiblingAcrossReload:true,noUndo:true,noProgressWrites:true}
   }
   const resumeRemoval=process.env.KINORA_263_RESUME_REMOVAL
   const resumeRemovalDelta=sha(execFileSync('git',['diff','--binary','HEAD','--','src/components/Tiles.tsx','src/screens/Home.tsx','src/state/store.tsx']))
   if(resumeRemoval){
    assert(['red','green'].includes(resumeRemoval))
    assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
    assert.equal(resumeRemovalDelta,process.env.KINORA_263_RESUME_REMOVAL_DELTA)
    if(resumeRemoval==='red')assert.equal(resumeRemovalDelta,sha(''))
    const dismiss=rail.getByRole('button',{name:'Remove '+names.later+' from Continue Watching',exact:true})
    await page.evaluate(()=>{
     const original=Storage.prototype.setItem
     window.resumeRefusals=0
     Storage.prototype.setItem=function(k,v){
      if(k==='kinora.library.v2'&&window.refuseResumeWrite){window.resumeRefusals++;throw new DOMException('Authored refusal','QuotaExceededError')}
      return original.call(this,k,v)
     }
     window.refuseResumeWrite=true
    })
    if(touch){ await act(options); await act(remove) }
    else await act(dismiss)
    await page.waitForFunction(()=>window.resumeRefusals>0)
    assert.deepEqual(await saved(),before)
    const success=page.getByText(/Removed.*(?:Jump Back In|Continue Watching)/)
    const failure=page.getByText('Could not remove this resume point. Check storage and try again.',{exact:true})
    if(resumeRemoval==='red'){
     await success.waitFor()
     await options.waitFor({state:'hidden'})
     return {w,scope:'Home resume removal',falseSuccess:true,durableUnchanged:true,ref}
    }
    await failure.first().waitFor()
    await options.waitFor()
    assert.equal(await success.count(),0)
    if(!touch){
     const refusals=await page.evaluate(()=>window.resumeRefusals)
     await act(options)
     await act(remove)
     await page.waitForFunction(count=>window.resumeRefusals>count,refusals)
     await options.waitFor()
     assert.deepEqual(await saved(),before)
     assert.equal(await success.count(),0)
    }
    await page.evaluate(()=>{window.refuseResumeWrite=false})
   }
   await act(options)
   await remove.waitFor()
   assert.equal(await page.getByRole('menuitem',{name:/^Delete (?:Media|Episode|File)$/i}).count(),0)
   await screenshot('082-continue-watching-remove-label')
   await act(remove)
   await options.waitFor({state:'hidden'})
   await page.waitForFunction(ref=>!JSON.parse(localStorage.getItem('kinora.library.v2')??'{}')?.progress?.[ref],ref)
   const {progress:afterProgress,...afterOther}=await saved()
   const {[ref]:previous,...unaffectedProgress}=before.progress
   const beforeOther=Object.fromEntries(Object.entries(before).filter(([key])=>key!=='progress'))
   assert.deepEqual(afterProgress,unaffectedProgress)
   assert.deepEqual(afterOther,beforeOther)
   const undo=page.locator('.ds-toast-stack').getByRole('button',{name:'Undo',exact:true})
   await act(undo)
   await page.waitForFunction(({ref,previous})=>JSON.stringify(JSON.parse(localStorage.getItem('kinora.library.v2')??'{}').progress?.[ref])===JSON.stringify(previous),{ref,previous})
   await options.waitFor()
   await page.goto(base+seriesPath+'/episode/'+ids.later)
   await selection().getByRole('heading',{name:names.later,exact:true}).waitFor()
   await exactPlay(primary(),ref)
   assert.match(await primary().innerText(),/Resume/)
   assert.deepEqual(errors,[])
   return {w,scope:'real Continue Watching context label, exact owner progress removal and Undo without deleting media',ref,checkpoint,previous,episode}
  }

  await act(tab('Specials'));await page.waitForURL(u=>u.searchParams.get('season')==='0'&&!u.pathname.includes('/episode/'))
  await heading(names.special).waitFor()
  await exactPlay(primary(),'local-episode:'+ids.special)
  assert.equal(await page.locator('.episode-card-meta').getByText(/\d+ min/).count(),0,'missing duration must never invent 45 minutes')
  await act(tab('Season 5'));await page.getByText('No indexed episodes in this season.',{exact:true}).waitFor()
  assert.equal(await primary().count(),0)
  await page.reload();await page.getByText('No indexed episodes in this season.',{exact:true}).waitFor()
  assert.equal(await tab('Season 5').getAttribute('aria-selected'),'true')
  await page.goto(base+seriesPath+'/episode/'+ids.missing)
  await page.getByRole('status').getByText('This episode is not in the current local library. Choose another episode below.',{exact:true}).waitFor()
  assert.equal(await primary().count(),0,'unknown exact episode URL must not silently play a sibling')
  assert.equal(await selection().count(),0)
  assert.equal(await page.evaluate(()=>window.kinora271.reads>0&&window.kinora271.unexpected.length===0),true)
  assert.deepEqual(errors,[])
  return {w,kind:'local authored decode, exact episode, truthful unknown/empty/specials and actual progress',film,episode,checkpoint,served:[...new Set(served)],...(provider?{provider}:{})}
 }catch(err){
  const page=context.pages()[0]
  if(page){
    console.error(JSON.stringify(await page.evaluate(()=>({path:location.pathname+location.search,focus:document.activeElement?.outerHTML?.slice(0,180), headings:[...document.querySelectorAll('h1,h2')].map(e=>e.textContent).slice(0,15), fixture:window.kinora271, labels:[...document.querySelectorAll('button[aria-label]')].map(e=>e.getAttribute('aria-label')).filter(l=>l?.includes('detail')).slice(0,12),images:[...document.querySelectorAll('.detail-hero img,[role=dialog] img')].map(i=>[i.alt,i.currentSrc,i.naturalWidth]).slice(0,12)})).catch(()=>null)))
    if(out)await page.screenshot({path:path.join(out,'failed.png'),animations:'disabled'}).catch(()=>{})
  }
  throw err
 }finally{if(c16Mode&&c16Response==='held')releaseC16();await context.close()}
 }finally{await browser.close()}
}
 for(const [w,h] of (surface==='s071-dock'?[[1440,900],[844,390]]:[[1440,900],[390,844]]).filter(([w])=>cases===0||cases===w)){
  for(const demo of [true,false].filter(d=>surface==='both'||heroProof||(surface==='curated')===d)){
   try{
    const record=await run(w,h,demo)
    result.records.push(record)
    console.log(JSON.stringify(record))
   }catch(e){
    result.failures.push({w,demo,message:e.stack??e.message})
    console.error(w,demo,e)
   }
  }
 }
 console.log(JSON.stringify(result))
 assert.equal(result.failures.length,0,'Real paired browser journeys did not all pass.')
