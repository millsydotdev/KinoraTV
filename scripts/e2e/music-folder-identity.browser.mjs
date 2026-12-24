#!/usr/bin/env node
// #242: actual Music folder/artist/album identity, trusted playback, no native scanner claims.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'

const origin=new URL(process.env.KINORA_E2E_ORIGIN)
assert.equal(origin.origin,origin.href.slice(0,-1))
assert.equal(origin.hostname,'127.0.0.1')
assert.equal(origin.protocol,'http:')
const ui='http://tauri.localhost'
const out=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(out)
const red=process.env.KINORA_242_RED==='1'
const widthOnly=Number(process.env.KINORA_242_WIDTH||0)
assert.ok([0,1440,390].includes(widthOnly))
const git=(...args)=>execFileSync('git',args)
const sha=x=>createHash('sha256').update(x).digest('hex')
const revision=git('rev-parse','HEAD').toString().trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const delta=sha(git('diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json'))
assert.equal(delta,process.env.KINORA_REVIEWED_DIFF_SHA??sha(''))
const source=sha(await readFile('src/screens/MusicScreen.tsx'))
const artistReturnMode=process.env.KINORA_274_ARTIST_RETURN
assert.ok(!artistReturnMode||['stock','candidate'].includes(artistReturnMode))
if(artistReturnMode){
 assert.match(process.env.KINORA_274_MUSIC_SOURCE_SHA??'',/^[a-f0-9]{64}$/)
 assert.equal(source,process.env.KINORA_274_MUSIC_SOURCE_SHA)
}else assert.equal(source,red?'d10ff27a8758b645628c07a03b2b0c9cfaf85bcb9b44040f19901949421d859c':'b9a92da50c3136a92ed07cc2bdfbdefe0ac0570eed02d1b40175926e4feda508')
const index=sha(await readFile(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const preview=await fetch(origin,{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),index)
const {version}=JSON.parse(await readFile('package.json','utf8'))
const req=createRequire(process.env.PW_REQUIRE)
const {chromium}=req('playwright-core')
const engine=process.env.KINORA_CHROMIUM?null:req('@sparticuz/chromium')
const bin=engine?.default??engine
const browser=await chromium.launch({headless:true,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(),args:bin?.args.filter(a=>a!=='--single-process')})
const artist='Authored Indigo Quartet', album='Cobalt Sessions', title='First Flight'
const north='Owned North Music Folder', south='Owned South Music Folder'
const directory='Authored Music Reference Directory'
const owned=[
 {id:'la_south24201',libraryId:'south242',title,artist,album,trackNumber:1,durationSecs:12,format:'wav',hz:393},
 {id:'la_north24202',libraryId:'north242',title:'Second Light',artist,album,trackNumber:2,durationSecs:14,format:'wav',hz:421},
 {id:'la_north24201',libraryId:'north242',title,artist,album,trackNumber:1,durationSecs:16,format:'wav',hz:263},
]
const src=id=>'http://kstream.localhost/local/'+id+'/stream'
function wave(duration,hz) {
 const n=duration*12000,b=Buffer.alloc(44+n*2)
 b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8)
 b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(12000,24)
 b.writeUInt32LE(24000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34)
 b.write('data',36);b.writeUInt32LE(n*2,40)
 for(let i=0;i<n;i++)b.writeInt16LE(Math.round(1400*Math.sin(i*2*Math.PI*hz/12000)),44+i*2)
 return b
}
const media=new Map(owned.map(track=>[src(track.id),{id:track.id,bytes:wave(track.durationSecs,track.hz)}]))
await mkdir(out,{recursive:true})
const observations=[]
try{
 for(const [width,height] of [[1440,900],[390,844]].filter(([w])=>!widthOnly||w===widthOnly)){
  const context=await browser.newContext({viewport:{width,height},hasTouch:width===390,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   const requests=[],outside=[],errors=[]
   await context.route('**/*',async route=>{
    const request=route.request(), url=request.url(), parsed=new URL(url)
    const asset=media.get(url)
    if(asset){
     const bytes=asset.bytes, range=request.headers().range
     const m=range?.match(/^bytes=(\d+)-(\d*)$/)
     const headers={'Content-Type':'audio/wav','Accept-Ranges':'bytes','Access-Control-Allow-Origin':ui,'Cache-Control':'no-store'}
     if(request.method()==='HEAD')return route.fulfill({status:200,headers:{...headers,'Content-Length':String(bytes.length)}})
     const start=Number(m?.[1]??0),end=Math.min(bytes.length-1,Number(m?.[2]||bytes.length-1))
     if((range&&!m)||end<start)return route.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+bytes.length}})
     if(m)headers['Content-Range']='bytes '+start+'-'+end+'/'+bytes.length
     const body=bytes.subarray(start,end+1)
     requests.push({id:asset.id,start,end,bytes:body.length,hash:sha(body)})
     return route.fulfill({status:m?206:200,headers,body})
    }
    if(parsed.origin===ui)return route.fulfill({response:await route.fetch({url:origin.origin+parsed.pathname+parsed.search})})
    if(parsed.protocol==='data:'||url.startsWith('blob:'+ui+'/'))return route.continue()
    outside.push({origin:parsed.origin,kind:request.resourceType()})
    return route.abort()
   })
   await context.addInitScript(({version,owned,north,south,directory,ui})=>{
    if(location.origin!==ui)return
    const put=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
    if(!localStorage.getItem('kinora.version.v1'))localStorage.setItem('kinora.version.v1',version)
    put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',soundFeedback:false,refreshSchedule:'manual',contextualGuidance:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['music'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,legacyConfigured:false})
    const resource={id:'music-dir242',name:directory,description:'An authored reference, not an audio file.',category:'music',
     subcategory:'music-metadata-apis',provider:'Authored directory',dateDiscovered:'2026-01-01',lastVerified:'Not checked',
     url:'https://music-directory-242.fixture.invalid/',resourceType:'api',verificationStatus:'discovered',provides:'Reference only',
     supportedByKinora:false,tags:['personal','directory']}
    put('kinora.personalMediaLibrary.v1',{version:1,items:{[resource.id]:{resourceId:resource.id,addedAt:1,isFavourite:false,enabled:true}},customResources:{[resource.id]:resource},lastUpdated:1})
    const libraries=[['north242',north],['south242',south]].map(([id,name])=>({id,name,mediaType:'music',folders:['/authored-only/'+id],lastScannedAt:1,autoScan:false,scanIntervalHours:24}))
    const held=new URL(location.href).searchParams.has('play')&&new URL(location.href).searchParams.has('folder')
    const trace=window.music242={pending:null,reads:0,unapproved:[],events:[],release(){ const ready=trace.pending; trace.pending=null; ready(libraries) }}
    document.addEventListener('playing',e=>{if(e.target instanceof HTMLAudioElement)trace.events.push({src:e.target.currentSrc,trusted:e.isTrusted})},true)
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 1},unregisterCallback(){},convertFileSrc:v=>v,
     async invoke(cmd){
      switch(cmd){
       case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
       case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0}
       case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
       case 'get_local_libraries':
        if(held)return new Promise(resolve=>{trace.pending=resolve})
        return libraries
       case 'get_local_media_catalogue':
        trace.reads++
        return{movies:[],series:[],totalMediaBytes:0,music:owned.map(({hz,...track})=>track)}
       case 'check_local_media_changes':case 'get_downloads':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
       case 'plugin:event|listen':return 1
       default:
        if(/(?:open_stream|open_local_media_stream|scan_local_library|fetch_feed_xml|save_local_library|delete_local_library)/.test(cmd)){
         trace.unapproved.push(cmd)
         throw Error('Only authored opaque media handles are served.')
        }
        return null
      }
     }
    }
   },{version,owned,north,south,directory,ui})
   const p=await context.newPage()
   p.setDefaultTimeout(9000)
   p.on('pageerror',error=>errors.push(error.message))
   const action=loc=>width===390?loc.tap():loc.press('Enter')
   const panel=p.getByRole('region',{name:'Local Music',exact:true})
   const bar=p.getByRole('complementary',{name:'Audio Playback Bar',exact:true})
   const button=(name,inPanel=panel)=>inPanel.getByRole('button',{name,exact:true})
   const shot=label=>p.screenshot({path:path.join(out,width+'-242-'+label+'.png'),animations:'disabled'})
   const decoded=async track=>{
    await p.waitForFunction(({url,duration})=>{
     const a=document.querySelector('aside.audio-player-bar audio')
     return a?.currentSrc===url&&!a.paused&&a.currentTime>.35&&Math.abs(a.duration-duration)<.05&&
       a.webkitAudioDecodedByteCount>0&&window.music242.events.some(e=>e.src===url&&e.trusted)
    },{url:src(track.id),duration:track.durationSecs})
    const request=requests.find(entry=>entry.id===track.id)
    assert.ok(request&&request.bytes>44)
    const bytes=media.get(src(track.id)).bytes
    assert.equal(request.hash,sha(bytes.subarray(request.start,request.end+1)))
    return p.evaluate(()=>{const a=document.querySelector('aside.audio-player-bar audio');return{time:a.currentTime,duration:a.duration,decodedBytes:a.webkitAudioDecodedByteCount}})
   }
   await p.goto(ui+'/music?folder=north242&play=la_south24201')
   await p.waitForFunction(()=>window.music242.pending&&window.music242.reads>0)
   // The local panel mounts once the independently held libraries read remains pending.
   await button('Play First Flight').waitFor()
   let wrongTrack=null
   if(red){
    wrongTrack=await decoded(owned[0])
    await p.evaluate(()=>window.music242.release())
    await panel.getByText('From '+north,{exact:false}).first().waitFor()
   }else{
    assert.equal(new URL(p.url()).searchParams.get('play'),'la_south24201')
    assert.equal(await bar.count(),0)
    assert.deepEqual(requests,[])
    await p.evaluate(()=>window.music242.release())
    await panel.getByRole('status').filter({hasText:'This track is not indexed in the selected music folder.'}).waitFor()
    await p.waitForURL(url=>url.searchParams.get('folder')==='north242'&&!url.searchParams.has('play'))
    assert.equal(await bar.count(),0)
    assert.deepEqual(requests,[])
   }
   await shot(red?'old-sibling-plays':'other-folder-denied')
   const before=requests.length
   await p.goto(ui+'/music?folder=north242&play=la_north24201')
   await p.waitForFunction(()=>window.music242.pending&&window.music242.reads>0)
   if(!red){
    await button('Play First Flight').waitFor()
    assert.equal(requests.length,before)
   }
   await p.evaluate(()=>window.music242.release())
   const rightTrack=await decoded(owned[2])

   const beforeBrowse=requests.length
   await p.goto(ui+'/music')
   await button('Artists').waitFor()
   await action(button('Artists'))
   const artistButton=button('Browse artist '+artist)
   const artistFilter=panel.getByRole('searchbox',{name:'Filter local artists',exact:true})
   const searchPart=artist.slice(0,4).toLowerCase()
   await artistFilter.fill(searchPart)
   await artistButton.waitFor()
   await action(artistButton)
   const artistHeading=panel.getByRole('heading',{name:artist,exact:true})
   await artistHeading.waitFor()
   await action(button('Back to artists'))
   const artistReturnRetained=await artistFilter.inputValue()===searchPart
   const artistReturnFocused=await artistButton.evaluate(el=>el===document.activeElement)
   assert.equal(artistReturnRetained,artistReturnMode!=='stock')
   assert.equal(artistReturnFocused,artistReturnMode!=='stock')
   assert.equal(requests.length,beforeBrowse,'Returning to the artist list must not tune audio')
   await action(artistButton)
   await artistHeading.waitFor()
   const northAlbum=button('Browse album '+album+' by '+artist+' from '+north)
   const southAlbum=button('Browse album '+album+' by '+artist+' from '+south)
   await northAlbum.waitFor()
   await southAlbum.waitFor()
   assert.equal(await panel.getByText(directory,{exact:true}).count(),0)
   assert.equal(await bar.count(),0)
   assert.equal(requests.length,beforeBrowse,'artist and album browsing must not tune any audio')
   await action(northAlbum)
   await panel.getByRole('heading',{name:album,exact:true}).waitFor()
   const trackRows=panel.locator('ul.local-music-tracks li strong')
   assert.deepEqual(await trackRows.allTextContents(),['1. '+title,'2. Second Light'])
   await action(button('Play '+title))
   const albumTrack=await decoded(owned[2])
   await shot('owned-north-album-track')
   assert.deepEqual(await p.evaluate(()=>window.music242.unapproved),[])
   assert.deepEqual(errors,[])
   assert.deepEqual(outside.filter(entry=>entry.kind!=='image'),[])
   observations.push({width,wrongTrack,rightTrack,albumTrack,artistReturnRetained,artistReturnFocused,requests,blockedImages:outside.length})
  } finally {await context.close()}
 }
} finally {await browser.close()}
const report={scope:'Actual Music route/artist/album/track browser, authored byte decoder, native catalogue IPC shaped only',revision,delta,source,index,red,observations}
await writeFile(path.join(out,'242-music-owner-proof.json'),JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify(report))
