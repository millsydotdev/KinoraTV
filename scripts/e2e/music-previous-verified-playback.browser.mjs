#!/usr/bin/env node
// #243/S06.2: Previous rejects selection-only Music and preserves the restart threshold.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const preview=new URL(process.env.KINORA_E2E_ORIGIN)
assert.ok(preview.protocol==='http:'&&preview.hostname==='127.0.0.1'&&preview.href===preview.origin+'/')
const ui='http://tauri.localhost'
const out=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(out)
const red=process.env.KINORA_243_PREVIOUS_RED==='1'
const widthOnly=Number(process.env.KINORA_243_WIDTH||0)
assert.ok([0,1440,390].includes(widthOnly))
const git=(...args)=>execFileSync('git',args)
const sha=x=>createHash('sha256').update(x).digest('hex')
const revision=git('rev-parse','HEAD').toString().trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const delta=sha(git('diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json'))
assert.equal(delta,process.env.KINORA_REVIEWED_DIFF_SHA??sha(''))
const guards={
 "src/state/mediaLibrary.ts": [
  "c9088181ffd67d1f708bfe503f91719b79a799204869ed5d513cb0ba572b5f23",
  "10732145f35fa57531393df32f1fff2a01c83590c706d6972dd5e5b958be933a"
 ],
 "src/components/AudioPlayerBar.tsx": [
  "9cbd09a54afdd16825acaab2d4659cdeba83c2e396bf05b12c632b6a4f103860",
  "4e2f5f8c67a65a653035735c71470d62270d1ad908f2c1ff9c2e7459c97f175b"
 ],
 "src/App.tsx": [
  "0e1dd392bcd335cd4937164f71aa706d6eb8d31d7feb55993dca28e306585f14",
  "24efb0804abbbe706222c71ed4ec5c8ff54db611b21c2635c3df3fb3d6653fd2"
 ],
 "src/state/mediaLibrary.test.tsx": [
  "14df734759a5edc04ce523eef501898476524d0aa8ddbe953bb42f3f7ceb03ea",
  "5f93b401801658bbad38f50bb44dd296ccf2a65ee41ed25cfd78e79ad2611297"
 ]
}
const sources={}
for(const [file,expected] of Object.entries(guards)){
 sources[file]=sha(await readFile(file))
 assert.equal(sources[file],expected[red?0:1],file)
}
const index=sha(await readFile(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const response=await fetch(preview,{redirect:'error'})
assert.ok(response.ok)
assert.equal(sha(Buffer.from(await response.arrayBuffer())),index)
const {version}=JSON.parse(await readFile('package.json','utf8'))
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const pkg=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const bundled=pkg?.default??pkg
const b=await chromium.launch({headless:true,args:bundled?.args.filter(a=>a!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await bundled.executablePath()})
const folder='music-previous243', album='Authored Listening History', artist='Authored Session Quartet'
const tracks=[
 {id:'la_previous243A',libraryId:folder,title:'North Passage',artist,album,trackNumber:1,format:'wav',durationSecs:12,hz:173},
 {id:'la_previous243B',libraryId:folder,title:'Closed Passage',artist,album,trackNumber:2,format:'wav',durationSecs:12,hz:null},
 {id:'la_previous243C',libraryId:folder,title:'South Passage',artist,album,trackNumber:3,format:'wav',durationSecs:12,hz:367},
 {id:'la_previous243Q',libraryId:folder,title:'Later Passage',artist,album,trackNumber:4,format:'wav',durationSecs:12,hz:503},
]
const sourceFor=t=>'http://kstream.localhost/local/'+t.id+'/stream'
function wave(t){
 const n=t.durationSecs*12000,q=Buffer.alloc(44+n*2)
 q.write('RIFF');q.writeUInt32LE(q.length-8,4);q.write('WAVEfmt ',8)
 q.writeUInt32LE(16,16);q.writeUInt16LE(1,20);q.writeUInt16LE(1,22)
 q.writeUInt32LE(12000,24);q.writeUInt32LE(24000,28);q.writeUInt16LE(2,32);q.writeUInt16LE(16,34)
 q.write('data',36);q.writeUInt32LE(n*2,40)
 for(let i=0;i<n;i++)q.writeInt16LE(Math.round(1500*Math.sin(i*2*Math.PI*t.hz/12000)),44+i*2)
 return q
}
const byteFixtures=new Map(tracks.filter(t=>t.hz!==null).map(t=>[sourceFor(t),{track:t,bytes:wave(t)}]))
await mkdir(out,{recursive:true})
const observations=[]
try{
 for(const [width,height] of [[1440,900],[390,844]].filter(([w])=>!widthOnly||w===widthOnly)){
  const touch=width===390
  const context=await b.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const requests=[],errors=[],offOrigin=[]
  try{
   await context.route('**/*',async route=>{
    const request=route.request(),url=request.url(),u=new URL(url)
    const asset=byteFixtures.get(url)
    if(url===sourceFor(tracks[1])){
     requests.push({id:tracks[1].id,status:404,method:request.method()})
     return route.fulfill({status:404,headers:{'Cache-Control':'no-store','Access-Control-Allow-Origin':ui}})
    }
    if(asset){
     const {bytes,track}=asset, range=request.headers().range, m=range?.match(/^bytes=(\d+)-(\d*)$/)
     const h={'Content-Type':'audio/wav','Accept-Ranges':'bytes','Cache-Control':'no-store','Access-Control-Allow-Origin':ui}
     if(request.method()==='HEAD')return route.fulfill({status:200,headers:{...h,'Content-Length':String(bytes.length)}})
     const start=Number(m?.[1]??0),end=Math.min(bytes.length-1,Number(m?.[2]||bytes.length-1))
     if((range&&!m)||end<start)return route.fulfill({status:416,headers:{...h,'Content-Range':'bytes */'+bytes.length}})
     if(m)h['Content-Range']='bytes '+start+'-'+end+'/'+bytes.length
     const body=bytes.subarray(start,end+1)
     requests.push({id:track.id,bytes:body.length,start,end,sha:sha(body)})
     return route.fulfill({status:m?206:200,headers:h,body})
    }
    if(u.origin===ui)return route.fulfill({response:await route.fetch({url:preview.origin+u.pathname+u.search})})
    if(u.protocol==='data:'||url.startsWith('blob:'+ui+'/'))return route.continue()
    offOrigin.push(request.resourceType())
    return route.abort()
   })
   await context.addInitScript(({version,tracks,folder,ui})=>{
    if(location.origin!==ui)return
    const seed=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
    if(!localStorage.getItem('kinora.version.v1'))localStorage.setItem('kinora.version.v1',version)
    seed('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',soundFeedback:false,refreshSchedule:'manual',contextualGuidance:false})
    seed('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    seed('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['music'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,legacyConfigured:false})
    const queued=tracks[3]
    seed('kinora.audio_queue.v1',[{id:queued.id,name:queued.title,mediaType:'music',provider:'Local Music',streamUrl:'http://kstream.localhost/local/'+queued.id+'/stream'}])
    const state=window.previous243={events:[],unapproved:[],element:null}
    for(const type of ['error','playing','seeked']){
     document.addEventListener(type,e=>{
      const audio=e.target
      if(!(audio instanceof HTMLAudioElement))return
      if(!state.element)state.element=audio
      state.events.push({type,src:audio.currentSrc||audio.src,time:audio.currentTime,bytes:audio.webkitAudioDecodedByteCount,errorCode:audio.error?.code??null,trusted:e.isTrusted})
     },true)
    }
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 1},unregisterCallback(){},convertFileSrc:v=>v,
     async invoke(cmd){
      switch(cmd){
       case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
       case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0}
       case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
       case 'get_local_libraries':return[{id:folder,name:'Authored Music History Folder',mediaType:'music',folders:['/authored-only/music-243'],lastScannedAt:1,autoScan:false,scanIntervalHours:24}]
       case 'get_local_media_catalogue':return{movies:[],series:[],totalMediaBytes:0,music:tracks.map(({hz,...t})=>t)}
       case 'check_local_media_changes':case 'get_downloads':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
       case 'plugin:event|listen':return 1
       default:
        if(/^(open_stream|open_local_media_stream|scan_local_library|fetch_feed_xml)$/.test(cmd)){
         state.unapproved.push(cmd)
         throw Error('Fixture refuses noncatalogue audio operations.')
        }
        return null
      }
     }
    }
   },{version,tracks,folder,ui})
   const p=await context.newPage()
   p.setDefaultTimeout(11000)
   p.on('pageerror',error=>errors.push(error.message))
   const hit=loc=>touch?loc.tap():loc.press('Enter')
   const panel=p.getByRole('region',{name:'Local Music',exact:true})
   const bar=p.getByRole('complementary',{name:'Audio Playback Bar',exact:true})
   const btn=(name,area=panel)=>area.getByRole('button',{name,exact:true})
   const shot=label=>p.screenshot({path:path.join(out,width+'-243-'+label+'.png'),animations:'disabled'})
   const observe=()=>p.evaluate(()=>window.previous243.events)
   const queue=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('kinora.audio_queue.v1')||'[]').map(t=>t.id))
   const assertExactEvidence=track=>{
    const request=requests.find(e=>e.id===track.id&&e.bytes>44)
    assert.ok(request,track.id+' authored byte range')
    assert.equal(request.sha,sha(byteFixtures.get(sourceFor(track)).bytes.subarray(request.start,request.end+1)))
   }
   const decoder=async(track,cut=0)=>{
    await p.waitForFunction(({url,duration,cut})=>{
     const audio=document.querySelector('aside.audio-player-bar audio')
     return audio?.currentSrc===url&&!audio.paused&&audio.currentTime>.25&&audio.webkitAudioDecodedByteCount>0&&
       Math.abs(audio.duration-duration)<.05&&window.previous243.events.slice(cut).some(e=>e.type==='playing'&&e.src===url&&e.trusted)
    },{url:sourceFor(track),duration:track.durationSecs,cut})
    assertExactEvidence(track)
   }

   await p.goto(ui+'/music')
   const [heard, refused, current, queued] = tracks
   await btn('Play '+heard.title).waitFor()
   await hit(btn('Play '+heard.title))
   await decoder(heard)
   await hit(btn('Play '+refused.title))
   await bar.getByRole('alert').getByRole('button',{name:'Dismiss audio playback error'}).waitFor()
   assert.ok(requests.some(e=>e.id===refused.id&&e.status===404))
   assert.ok((await observe()).some(e=>e.type==='error'&&e.src===sourceFor(refused)&&e.trusted&&e.errorCode>0))
   assert.ok(!(await observe()).some(e=>e.type==='playing'&&e.src===sourceFor(refused)&&e.trusted))
   await hit(btn('Play '+current.title))
   await decoder(current)
   await p.waitForFunction(id=>JSON.parse(localStorage.getItem('kinora.audio_queue.v1')||'[]').map(t=>t.id).join(',')===id,queued.id)

   let controls=bar
   if(touch){
    await hit(btn('Open Now Playing: '+current.title,bar))
    controls=p.getByRole('dialog',{name:'Now Playing',exact:true})
    await controls.getByRole('region',{name:'Track details',exact:true}).getByText(current.title,{exact:true}).waitFor()
    await hit(controls.locator('summary').filter({hasText:/^Listening tools$/}))
   }
   const previous=btn('Previous track or restart',controls)
   const audio=bar.locator('audio')
   await p.waitForFunction(url=>{
    const el=document.querySelector('aside.audio-player-bar audio')
    return el?.currentSrc===url&&el.currentTime>3.2&&el.currentTime<8&&!el.paused
   },sourceFor(current))
   const beforeRestart=(await observe()).length
   const countRefusals=()=>requests.filter(r=>r.id===refused.id&&r.status===404).length
   const refusals=countRefusals()
   await hit(previous)
   await p.waitForFunction(({start,url})=>window.previous243.events.slice(start).some(e=>
    e.type==='seeked'&&e.trusted&&e.src===url&&e.time<.25),{start:beforeRestart,url:sourceFor(current)})
   assert.equal(await audio.evaluate(el=>el.currentSrc),sourceFor(current))
   assert.equal(countRefusals(),refusals)
   const beforePrevious=await audio.evaluate(el=>el.currentTime)
   assert.ok(beforePrevious>=0&&beforePrevious<2.5,'second Previous must be below restart threshold')
   const cut=(await observe()).length
   await hit(previous)
   if(red){
    await p.waitForFunction(({src,cut})=>window.previous243.events.slice(cut).some(e=>
     e.trusted&&e.type==='error'&&e.src===src&&e.errorCode>0),{src:sourceFor(refused),cut})
    assert.ok(countRefusals()>refusals,'baseline retried the unheard track')
    assert.ok(!(await observe()).slice(cut).some(e=>e.type==='playing'&&e.trusted),'red must not play a substitute')
   }else{
    await decoder(heard,cut)
    assert.equal(countRefusals(),refusals,'must not retry the unheard track')
    assert.ok(!(await observe()).slice(cut).some(e=>e.src===sourceFor(refused)))
   }
   await p.waitForFunction(ids=>JSON.parse(localStorage.getItem('kinora.audio_queue.v1')||'[]').map(t=>t.id).join(',')===ids,[current.id,queued.id].join(','))
   assert.deepEqual(await queue(),[current.id,queued.id])
   assert.deepEqual(await p.evaluate(()=>window.previous243.unapproved),[])
   assert.deepEqual(errors,[])
   assert.deepEqual(offOrigin.filter(t=>t!=='image'),[])
   await shot(red?'refused-selection-reopened':'heard-track-replayed')
   observations.push({width,beforePrevious,requests,events:await observe(),queue:await queue(),offOriginImagesDenied:offOrigin.length})
  }finally{await context.close()}
 }
}finally{await b.close()}
const report={scope:'Actual owned Music PCM decoder and Previous after unplayed selection; no native engine claim',revision,delta,sources,index,red,observations}
await writeFile(path.join(out,'243-music-previous-verified-playback.json'),JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify(report))
