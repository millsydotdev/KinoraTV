#!/usr/bin/env node
// S07.2: typed IPC refusal, real Chromium invalid-media error, then decoded audio recovery.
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
assert.equal(productDelta,process.env.KINORA_249_PRODUCT_DELTA??sha(''))
const compiled=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const preview=await fetch(base+'/',{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),compiled)
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const packed=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const engine=packed?.default??packed
const width=Number(process.env.KINORA_249_WIDTH)
assert.ok([1440,390].includes(width),'Use one viewport per browser process.')
const touch=width===390
const out=process.env.KINORA_E2E_EVIDENCE_DIR
if(out)mkdirSync(out,{recursive:true})
const version=JSON.parse(readFileSync('package.json','utf8')).version
const station={id:'authored-engine-249',name:'Engine recovery radio',address:base+'/__owned-audio-249.wav'}
const stream=(hex)=>'http://kstream.localhost/'+hex.repeat(8)
const bad=stream('0249'),good=stream('2490')
const duration=12
const wav=Buffer.alloc(44+24000*duration)
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(12000,24);wav.writeUInt32LE(24000,28)
wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
for(let i=44;i<wav.length;i+=2)wav.writeInt16LE(Math.round(1300*Math.sin((i-44)*Math.PI*349/12000)),i)
const invalid=Buffer.from('This authored body is not an audio recording. It must not decode.')
const browser=await chromium.launch({headless:true,args:engine?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath()})
try{
 const context=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 const responses=[],unexpectedNetwork=[]
 let releaseAudio
 const release=new Promise(resolve=>{releaseAudio=resolve})
 try{
 await context.route('**/*',async route=>{
  const url=route.request().url()
  if(url===bad||url===good){
   const bytes=url===bad?invalid:wav
   const [,start,end]=route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)||[]
   const lo=Number(start??0),hi=Math.min(end?Number(end):bytes.length-1,bytes.length-1)
   const headers={'Access-Control-Allow-Origin':base,'Accept-Ranges':'bytes','Cache-Control':'no-store'}
   responses.push({url,lo,size:hi-lo+1})
   if(url===good)await release
   if(lo>hi)return route.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+bytes.length}})
   if(start)headers['Content-Range']=`bytes ${lo}-${hi}/${bytes.length}`
   return route.fulfill({status:start?206:200,contentType:'audio/wav',headers,body:bytes.subarray(lo,hi+1)})
  }
  if(url===station.address||url.includes('kstream.localhost')){unexpectedNetwork.push(url);return route.abort()}
  if(url.startsWith('data:')||url.startsWith('blob:'+base+'/')||new URL(url).origin===base)return route.continue()
  return route.abort()
 })
 await context.addInitScript(({version,station,bad,good})=>{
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
  let refuseNetwork
  const pendingNetwork=new Promise(resolve=>{refuseNetwork=resolve})
  const trace={opens:[],closed:[],events:[],unexpected:[],refuseNetwork}
  window.audio249=trace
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
      if(args.url!==station.address||trace.opens.length>=6)return deny()
      const attempt=trace.opens.length+1, session=24900+attempt
      trace.opens.push({attempt,session:attempt<=4?null:session})
      if(attempt===1){await pendingNetwork;throw {code:'network',message:'QA-NOT-FOR-DISPLAY'}}
      if(attempt===2)throw {code:'timeout',message:'QA-NOT-FOR-DISPLAY'}
      if(attempt===3)throw {code:'unsupported-stream',message:'QA-NOT-FOR-DISPLAY'}
      if(attempt===4)throw {code:'http-status',message:'Audio source answered with HTTP 403. QA-NOT-FOR-DISPLAY'}
      active.add(session)
      return {url:attempt===5?bad:good,session,format:'direct'}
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
 },{version,station,bad,good})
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
 const trace=()=>page.evaluate(()=>{const {refuseNetwork,...evidence}=window.audio249;return evidence})
 const shot=async name=>{if(out)await page.screenshot({path:path.join(out,`audio-${name}-${width}.png`),animations:'disabled'})}
 await page.goto(base+'/radio?station='+station.id)
 const detail=page.getByRole('dialog',{name:station.name,exact:true})
 await hit(button('Play Stream',detail))
 await page.keyboard.press('Escape')
 await detail.waitFor({state:'hidden'})
 await bar.getByRole('status').filter({hasText:'Resolving audio source'}).waitFor()
 assert.equal(responses.length,0,'Source resolution must not admit a decoder.')
 await shot('resolving')
 await page.evaluate(()=>window.audio249.refuseNetwork())
 await alert.filter({hasText:'Could not reach the audio source'}).waitFor()
 assert.equal(responses.length,0,'A network refusal must not admit a decoder.')
 await shot('network')
 for(const [copy,label] of [['The audio source took too long to respond','timeout'],['This kind of audio stream isn’t supported','unsupported-transport']]){
  await hit(button('Play audio',bar))
  await alert.filter({hasText:copy}).waitFor()
  assert.equal(responses.length,0,'A refused source must not admit a decoder.')
  assert.doesNotMatch(await page.locator('body').innerText(),/QA-NOT-FOR-DISPLAY/)
  await shot(label)
 }
 await hit(button('Play audio',bar))
 await alert.filter({hasText:'requires sign-in or permission'}).waitFor()
 assert.doesNotMatch(await page.locator('body').innerText(),/QA-NOT-FOR-DISPLAY/)
 await recents.waitFor({state:'hidden'})
 assert.equal(responses.length,0,'A typed refusal cannot start a decoder.')
 await shot('auth')
 await hit(button('Play audio',bar))
 await alert.filter({hasText:'audio format or source isn’t supported'}).waitFor()
 await page.waitForFunction(()=>window.audio249.closed.includes(24905))
 const error=(await trace()).events.find(e=>e.name==='error'&&e.url===bad)
 assert.ok(error?.trusted&&error.code===4,'A real decoder must reject the invalid audio file.')
 assert.deepEqual((await trace()).closed,[24905],'Failed handle must close before another Play.')
 await recents.waitFor({state:'hidden'})
 await shot('invalid-format')
 await hit(button('Play audio',bar))
 await bar.getByRole('status').filter({hasText:/Connecting to audio stream|Buffering audio/}).waitFor()
 await selected.getByText(/Tuning into/).waitFor()
 await recents.waitFor({state:'hidden'})
 assert.equal(await alert.count(),0)
 await shot('waiting')
 releaseAudio()
 const decoded=await page.waitForFunction(({good,duration})=>{
  const a=document.querySelector('.audio-player-bar audio')
  return a?.currentSrc===good&&a.readyState>=2&&!a.paused&&a.currentTime>.3&&a.duration===duration&&a.webkitAudioDecodedByteCount>0?
   {time:a.currentTime,decodedBytes:a.webkitAudioDecodedByteCount}:null
 },{good,duration}).then(h=>h.jsonValue())
 await selected.getByText('Now playing:',{exact:true}).waitFor()
 await button(station.name,recents).waitFor()
 await hit(button('Pause audio',bar))
 await page.waitForFunction(()=>document.querySelector('.audio-player-bar audio')?.paused===true)
 await selected.getByText('Now playing:',{exact:true}).waitFor({state:'hidden'})
 assert.equal(await bar.getByRole('status').filter({hasText:'Audio playback ended.'}).count(),0,'Ordinary pause is not natural completion.')
 assert.deepEqual((await trace()).closed,[24905],'Pause must not retire the usable session.')
 await hit(button('Play audio',bar))
 await page.waitForFunction(t=>{const a=document.querySelector('.audio-player-bar audio');return a&&!a.paused&&a.currentTime>t+.25},decoded.time)
 await selected.getByText('Now playing:',{exact:true}).waitFor()
 await shot('recovered')
 await page.waitForFunction(good=>window.audio249.events.some(e=>e.name==='ended'&&e.url===good&&e.trusted),good,{timeout:16000})
 await button('Play audio',bar).waitFor()
 await bar.getByRole('status').filter({hasText:'Audio playback ended.'}).waitFor()
 await shot('ended')
 await selected.getByText('Now playing:',{exact:true}).waitFor({state:'hidden'})
 const final=await trace()
 assert.equal(final.opens.length,6,'Resume after pause must reuse the original healthy session.')
 assert.deepEqual(final.unexpected,[])
 assert.deepEqual(faults,[])
 assert.deepEqual(unexpectedNetwork,[])
 const receipt={revision,productDelta,compiled,width,touch,decoded,realTrustedError:error,opened:final.opens,closedBeforeRetry:final.closed,
  announcedNaturalEnd:true,validEnded:final.events.some(e=>e.name==='ended'&&e.url===good&&e.trusted),bytesSha:sha(wav),typedAuthFixture:true,typedNetworkFixture:true,typedTimeoutFixture:true,typedUnsupportedTransportFixture:true,realProvider:false,nativeDecoder:false}
 if(out)writeFileSync(path.join(out,`audio-recovery-${width}.json`),JSON.stringify(receipt,null,2)+'\n')
 console.log(JSON.stringify(receipt))
 }finally{releaseAudio();await context.close()}
}finally{await browser.close()}
