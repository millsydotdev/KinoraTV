#!/usr/bin/env node
// S07.3: actual HLS manifest rejection and cancellation into the same bar’s direct decoder.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'

const base=new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=data=>createHash('sha256').update(data).digest('hex')
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const productDelta=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
assert.equal(productDelta,process.env.KINORA_250_PRODUCT_DELTA??sha(''))
const compiled=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const preview=await fetch(base+'/',{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),compiled)
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const packed=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const engine=packed?.default??packed
const width=Number(process.env.KINORA_250_WIDTH)
assert.ok([1440,390].includes(width),'Use one viewport per browser process.')
const touch=width===390
const out=process.env.KINORA_E2E_EVIDENCE_DIR
if(out)mkdirSync(out,{recursive:true})
const version=JSON.parse(readFileSync('package.json','utf8')).version
const station={id:'authored-engine-250',name:'Engine recovery radio',address:base+'/__owned-audio-250.wav'}
const stream=(hex)=>'http://kstream.localhost/'+hex.repeat(8)
const bad=stream('0250'),pendingHls=stream('2501'),good=stream('2500')
const directAddress=base+'/__owned-direct-250.wav'
const duration=12
const wav=Buffer.alloc(44+24000*duration)
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(12000,24);wav.writeUInt32LE(24000,28)
wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
for(let i=44;i<wav.length;i+=2)wav.writeInt16LE(Math.round(1300*Math.sin((i-44)*Math.PI*349/12000)),i)
const invalid='# Not an HLS manifesto. The genuine HLS parser must refuse.'
const browser=await chromium.launch({headless:true,args:engine?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath()})
try{
 const context=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 const responses=[],unexpectedNetwork=[]
 let markManifest,releaseManifest
 const manifestSeen=new Promise(resolve=>{markManifest=resolve})
 const manifestRelease=new Promise(resolve=>{releaseManifest=resolve})
 const cancelled=[]
 try{
 await context.route('**/*',async route=>{
  const url=route.request().url()
  if(url===bad)return route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':base},contentType:'application/vnd.apple.mpegurl',body:invalid})
  if(url===pendingHls){
   markManifest()
   await manifestRelease
   try { await route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':base},contentType:'application/vnd.apple.mpegurl',body:'#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nretired.aac\n#EXT-X-ENDLIST\n'}) }
   catch { cancelled.push('held-manifest-disconnected') }
   return
  }
  if(url===good){
   const bytes=wav
   const [,start,end]=route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)||[]
   const lo=Number(start??0),hi=Math.min(end?Number(end):bytes.length-1,bytes.length-1)
   const headers={'Access-Control-Allow-Origin':base,'Accept-Ranges':'bytes','Cache-Control':'no-store'}
   responses.push({url,lo,size:hi-lo+1})
   if(lo>hi)return route.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+bytes.length}})
   if(start)headers['Content-Range']=`bytes ${lo}-${hi}/${bytes.length}`
   return route.fulfill({status:start?206:200,contentType:'audio/wav',headers,body:bytes.subarray(lo,hi+1)})
  }
  if(url===station.address||url.includes('kstream.localhost')){unexpectedNetwork.push(url);return route.abort()}
  if(url.startsWith('data:')||url.startsWith('blob:'+base+'/')||new URL(url).origin===base)return route.continue()
  return route.abort()
 })
 await context.addInitScript(({version,station,bad,pendingHls,good,directAddress})=>{
  if(location.hostname!=='127.0.0.1')return
  const write=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
  const owner={id:'default',name:'Audio QA',avatarColor:'#335775',avatarIcon:'user',isKids:false,createdAt:1}
  localStorage.setItem('kinora.version.v1',version)
  write('kinora.profiles.v1',[owner])
  if(!localStorage.getItem('kinora.active_profile.v1'))localStorage.setItem('kinora.active_profile.v1','default')
  write('kinora.prefs.v2',{demoMode:false,soundFeedback:false,contextualGuidance:false})
  write('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['radio'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
  write('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  const source={id:station.id,name:station.name,resourceType:'stream',category:'radio',
   subcategory:'music-radio-stations',country:'Scotland',region:'Central Belt',language:'English',provider:'Owned stream fixture',
   description:'Only authored bytes',url:station.address,playbackType:'audio',playbackUrl:station.address,
   verificationStatus:'discovered',dateDiscovered:'2026-12-01',lastVerified:'Not checked',provides:'Authored audio',supportedByKinora:true,tags:['Jazz','personal']}
  write('kinora.personalMediaLibrary.v1',{version:1,customResources:{[station.id]:source},lastUpdated:1,items:{[station.id]:{
   resourceId:station.id,addedAt:1,enabled:true,isFavourite:false,customResource:source,
  }}})
  const trace={opens:[],closed:[],events:[],unexpected:[]}
  window.audio250=trace
  for(const name of ['waiting','stalled','playing','pause','error','ended'])document.addEventListener(name,event=>{
   const a=event.target
   if(a instanceof HTMLAudioElement)trace.events.push({name,trusted:event.isTrusted,url:a.currentSrc,code:a.error?.code??null,time:a.currentTime})
  },true)
  window.isTauri=true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
  const active=new Set()
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
   async invoke(cmd,args={}){
    const deny=()=>{trace.unexpected.push(cmd);throw {code:'blocked',message:'Unowned fixture operation.'}}
    switch(cmd){
     case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
     case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
     case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
     case 'get_local_libraries':case 'get_downloads':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
     case 'open_stream':{
      const attempt=trace.opens.length+1, session=25000+attempt
      if(attempt>3 || args.url!==(attempt===3?directAddress:station.address))return deny()
      trace.opens.push({attempt,session})
      active.add(session)
      return {url:attempt===1?bad:attempt===2?pendingHls:good,session,format:attempt<=2?'hls':'direct'}
     }
     case 'close_stream':
      if(!active.has(args.session))return deny()
      active.delete(args.session);trace.closed.push(args.session)
      return null
     case 'fetch_feed_xml':return deny()
     default:return null
    }
   }
  }
 },{version,station,bad,pendingHls,good,directAddress})
 const page=await context.newPage()
 const faults=[]
 page.setDefaultTimeout(9000)
 page.on('pageerror',error=>faults.push(error.message))
 const hit=loc=>touch?loc.tap():loc.press('Enter')
 const button=(name,within=page)=>within.getByRole('button',{name,exact:true})
 const selected=page.getByRole('region',{name:'Selected radio station',exact:true})
 const recents=page.getByRole('region',{name:'Recently played radio stations',exact:true})
 const bar=page.getByRole('complementary',{name:'Audio Playback Bar'})
 const alert=bar.getByRole('alert')
 const trace=()=>page.evaluate(()=>window.audio250)
 const shot=async name=>{if(out)await page.screenshot({path:path.join(out,`audio-${name}-${width}.png`),animations:'disabled'})}
 await page.goto(base+'/radio?station='+station.id)
 const detail=page.getByRole('dialog',{name:station.name,exact:true})
 await hit(button('Play Stream',detail))
 await page.keyboard.press('Escape')
 await detail.waitFor({state:'hidden'})
 await alert.waitFor({timeout:12_000})
 await page.waitForFunction(()=>window.audio250.closed.includes(25001))
 assert.deepEqual((await trace()).closed,[25001],'A real fatal HLS parse refusal must retire its owned session before retry.')
 await button('Play audio',bar).waitFor()
 await recents.waitFor({state:'hidden'})
 await shot('hls-fatal-release')
 await hit(button('Play audio',bar))
 await Promise.race([manifestSeen,new Promise((_,reject)=>setTimeout(()=>reject(Error('No held native-shaped HLS request')),9_000))])
 await selected.getByText(/Tuning into/).waitFor()
 assert.deepEqual((await trace()).closed,[25001])
 await hit(button('Tune Custom Radio URL'))
 const form=page.getByRole('form',{name:'Tune a custom station'})
 await form.getByLabel('Station name').fill('Direct replacement')
 await form.getByLabel('Radio stream URL').fill(directAddress)
 await hit(button('Play Stream',form))
 const direct=await page.waitForFunction(good=>{
  const a=document.querySelector('.audio-player-bar audio')
  return a?.currentSrc===good&&a.readyState>=2&&!a.paused&&a.currentTime>.35&&a.webkitAudioDecodedByteCount>0?{time:a.currentTime,bytes:a.webkitAudioDecodedByteCount}:null
 },good).then(h=>h.jsonValue())
 releaseManifest()
 await selected.getByText('Now playing:',{exact:true}).waitFor()
 await page.waitForFunction(({good,previous})=>{
  const a=document.querySelector('.audio-player-bar audio')
  return a?.currentSrc===good&&!a.paused&&a.currentTime>previous+.5
 },{good,previous:direct.time})
 assert.equal(await alert.count(),0,'Late retired HLS responses cannot paint an error on the new direct decoder.')
 const final=await trace()
 assert.deepEqual(final.closed,[25001,25002])
 assert.deepEqual(final.opens.map(a=>a.session),[25001,25002,25003])
 assert.ok(final.events.some(e=>e.url===good&&e.name==='playing'&&e.trusted))
 assert.deepEqual(final.unexpected,[])
 assert.deepEqual(unexpectedNetwork,[])
 assert.deepEqual(faults,[])
 await shot('direct-after-cancel')
 console.log(JSON.stringify({revision,productDelta,compiled,width,actualHlsParseFailure:true,heldHlsCancelled:true,closed:final.closed,replacement:direct,cancelled,authoredWavSha:sha(wav),nativeProcess:false,realProvider:false}))
 }finally{releaseManifest();await context.close()}
}finally{await browser.close()}
