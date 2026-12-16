#!/usr/bin/env node
// #243/S06.2: Repeat All with one Music item, ordinary Off, and unchanged two-item rotation.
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
const red=process.env.KINORA_243_RED==='1'
const widthOnly=Number(process.env.KINORA_243_WIDTH||0)
assert.ok([0,1440,390].includes(widthOnly))
const git=(...args)=>execFileSync('git',args)
const sha=x=>createHash('sha256').update(x).digest('hex')
const revision=git('rev-parse','HEAD').toString().trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const delta=sha(git('diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json'))
assert.equal(delta,process.env.KINORA_REVIEWED_DIFF_SHA??sha(''))
const source=sha(await readFile('src/components/AudioPlayerBar.tsx'))
assert.equal(source,red?'7d05e3ef440634f0462b7f1f38292c1a7d74ffa6f8e26a4248f80db761554a2d':'9cbd09a54afdd16825acaab2d4659cdeba83c2e396bf05b12c632b6a4f103860')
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
const folder='music-repeat243', album='Authored Limited Pressing', artist='Authored Source Ensemble'
const tracks=[
 {id:'la_repeat243A',libraryId:folder,title:'North Passage',artist,album,trackNumber:1,format:'wav',durationSecs:7,hz:251},
 {id:'la_repeat243B',libraryId:folder,title:'South Passage',artist,album,trackNumber:2,format:'wav',durationSecs:8,hz:373},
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
const byteFixtures=new Map(tracks.map(t=>[sourceFor(t),{track:t,bytes:wave(t)}]))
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
    const state=window.repeat243={events:[],unapproved:[],element:null}
    for(const type of ['ended','playing','seeked']){
     document.addEventListener(type,e=>{
      const audio=e.target
      if(!(audio instanceof HTMLAudioElement))return
      if(!state.element)state.element=audio
      state.events.push({type,src:audio.currentSrc,time:audio.currentTime,bytes:audio.webkitAudioDecodedByteCount,originalElement:audio===state.element,trusted:e.isTrusted})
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
       case 'get_local_libraries':return[{id:folder,name:'Authored Two Song Folder',mediaType:'music',folders:['/authored-only/music-243'],lastScannedAt:1,autoScan:false,scanIntervalHours:24}]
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
   const observe=()=>p.evaluate(()=>window.repeat243.events)
   const queue=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('kinora.audio_queue.v1')||'[]').map(t=>t.id))
   const assertExactEvidence=track=>{
    const request=requests.find(e=>e.id===track.id&&e.bytes>44)
    assert.ok(request,track.id+' authored byte range')
    assert.equal(request.sha,sha(byteFixtures.get(sourceFor(track)).bytes.subarray(request.start,request.end+1)))
   }
   const decoder=async(track,afterEnds=0)=>{
    await p.waitForFunction(({url,duration,afterEnds})=>{
     const audio=document.querySelector('aside.audio-player-bar audio'), events=window.repeat243.events
     const ends=events.filter(e=>e.trusted&&e.type==='ended'&&e.src===url)
     const ownerStart=events.lastIndexOf(ends[afterEnds-1])
     return audio?.currentSrc===url&&!audio.paused&&audio.currentTime>.35&&audio.webkitAudioDecodedByteCount>0&&
       Math.abs(audio.duration-duration)<.05&&ends.length>=afterEnds&&events.slice(ownerStart+1).some(e=>e.type==='playing'&&e.src===url&&e.trusted)
    },{url:sourceFor(track),duration:track.durationSecs,afterEnds})
    assertExactEvidence(track)
   }
   const repeat=async(track,modes)=>{
    if(!touch){
     for(const mode of modes)await hit(btn('Repeat mode: '+mode,bar))
     return
    }
    await hit(btn('Open Now Playing: '+track.title,bar))
    const modal=p.getByRole('dialog',{name:'Now Playing',exact:true})
    await modal.waitFor()
    await modal.getByRole('region',{name:'Track details',exact:true}).getByText(track.title,{exact:true}).waitFor()
    await hit(modal.locator('summary').filter({hasText:/^Listening tools$/}))
    for(const mode of modes)await hit(btn('Repeat: '+mode,modal))
    await hit(btn('Minimize Now Playing',modal))
    await modal.waitFor({state:'hidden'})
   }
   const ended=async(track,count)=>{
    await p.waitForFunction(({src,count})=>{
     const a=document.querySelector('aside.audio-player-bar audio')
     return a?.currentSrc===src&&a.ended&&a.paused&&window.repeat243.events.filter(e=>e.trusted&&e.type==='ended'&&e.src===src).length===count
    },{src:sourceFor(track),count},{timeout:15000})
   }

   await p.goto(ui+'/music')
   await btn('Play '+tracks[0].title).waitFor()
   await hit(btn('Play '+tracks[0].title))
   await decoder(tracks[0])
   assert.deepEqual(await queue(),[])
   await repeat(tracks[0],['off'])
   let lone
   if(red){
    await ended(tracks[0],1)
    const raw=await observe()
    assert.equal(raw.filter(e=>e.trusted&&e.type==='playing'&&e.src===sourceFor(tracks[0])).length,1)
    await shot('old-all-ended')
    lone={didRepeat:false,events:raw}
   }else{
    await decoder(tracks[0],1)
    const repeated=await observe()
    const firstEnd=repeated.findIndex(e=>e.trusted&&e.type==='ended'&&e.src===sourceFor(tracks[0]))
    assert.ok(repeated.slice(firstEnd+1).some(e=>e.type==='playing'&&e.trusted&&e.originalElement&&e.src===sourceFor(tracks[0])&&e.time<1))
    assert.ok(repeated.slice(firstEnd+1).some(e=>e.type==='seeked'&&e.trusted&&e.originalElement&&e.src===sourceFor(tracks[0])&&e.time<1))
    assert.deepEqual(await queue(),[])
    assert.ok(requests.every(log=>log.id===tracks[0].id))
    await shot('owned-single-repeat-all')
    await repeat(tracks[0],['all','one'])
    await ended(tracks[0],2)
    lone={didRepeat:true,thenOffEnded:true,events:await observe()}
   }
   assert.deepEqual(await p.evaluate(()=>window.repeat243.unapproved),[])

   await p.goto(ui+'/music')
   await btn('Albums').waitFor()
   await hit(btn('Albums'))
   await hit(btn('Browse album '+album+' by '+artist))
   await hit(btn('Play album'))
   await decoder(tracks[0])
   assert.deepEqual(await queue(),[tracks[1].id])
   await repeat(tracks[0],['off'])
   await decoder(tracks[1])
   assert.deepEqual(await queue(),[tracks[0].id])
   await decoder(tracks[0],1)
   assert.deepEqual(await queue(),[tracks[1].id])
   const all=await observe()
   const ownerStarts=all.filter(e=>e.type==='playing'&&e.trusted).map(e=>e.src).filter((src,i,list)=>i===0||src!==list[i-1])
   assert.deepEqual(ownerStarts.slice(0,3),[tracks[0],tracks[1],tracks[0]].map(sourceFor))
   await shot('two-item-cycle-preserved')
   assert.deepEqual(await p.evaluate(()=>window.repeat243.unapproved),[])
   assert.deepEqual(errors,[])
   assert.deepEqual(offOrigin.filter(t=>t!=='image'),[])
   observations.push({width,lone,twoItemStarts:ownerStarts,requests,offOriginImagesDenied:offOrigin.length})
  }finally{await context.close()}
 }
}finally{await b.close()}
const report={scope:'Actual owned Music PCM decoder with authored native-shaped catalogue; no native engine claim',revision,delta,source,index,red,observations}
await writeFile(path.join(out,'243-one-item-repeat-all.json'),JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify(report))
