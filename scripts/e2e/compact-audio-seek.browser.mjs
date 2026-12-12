import assert from 'node:assert/strict'
import path from 'node:path'
import {mkdir} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
const root=process.env.KINORA_BROWSER_TOOLS
if(!root||!process.env.KINORA_ORIGIN) throw Error('Set KINORA_BROWSER_TOOLS (node_modules) and loopback KINORA_ORIGIN')
const origin=new URL(process.env.KINORA_ORIGIN)
assert.equal(origin.hostname,'127.0.0.1')
assert.equal(origin.protocol,'http:')
assert(!origin.username&&!origin.password&&origin.pathname==='/'&&!origin.search&&!origin.hash)
const {chromium}=await import(pathToFileURL(path.join(root,'playwright-core/index.mjs')))
const {default:lambda}=await import(pathToFileURL(path.join(root,'@sparticuz/chromium/build/index.js')))
const feedUrl='https://kinora-audio.example.test/040.xml'
const enclosure='https://kinora-audio.example.test/040.wav'
const handle='http://kstream.localhost/04004004004004004004004004004004'
const title='Decoder authority fixture'
const n=30*12000
const wav=Buffer.alloc(44+n*2)
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8)
wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22)
wav.writeUInt32LE(12000,24);wav.writeUInt32LE(24000,28);wav.writeUInt16LE(2,32)
wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(n*2,40)
for(let i=0;i<n;i++) wav.writeInt16LE(Math.round(2200*Math.sin(i*2*Math.PI*293/12000)),44+i*2)
const rss='<?xml version="1.0"?><rss version="2.0"><channel><title>Original 040 fixture show</title><link>'+origin.origin+'</link><description>Only authored local bytes</description><item><title>'+title+'</title><guid isPermaLink="false">original-040-fixture</guid><pubDate>Mon, 07 Dec 2026 10:00:00 GMT</pubDate><enclosure url="'+enclosure+'" length="'+wav.length+'" type="audio/wav"/></item></channel></rss>'
const b=await chromium.launch({executablePath:await lambda.executablePath(),args:[...lambda.args,'--mute-audio']})
try{
 const p=await b.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
 const errors=[], requests=[]
 p.on('pageerror',e=>errors.push(e.message))
 await p.route('**/*',r=>{
  const url=r.request().url()
  if(url===handle) {
   const m=r.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)
   const start=Number(m?.[1]??0),end=Math.min(wav.length-1,Number(m?.[2]||wav.length-1))
   const headers={'Content-Type':'audio/wav','Accept-Ranges':'bytes','Access-Control-Allow-Origin':origin.origin}
   requests.push([start,end])
   if(start>end) return r.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+wav.length}})
   if(m) headers['Content-Range']='bytes '+start+'-'+end+'/'+wav.length
   return r.fulfill({status:m?206:200,headers,body:wav.subarray(start,end+1)})
  }
  if(url.startsWith(origin.origin+'/')||url.startsWith('blob:'+origin.origin+'/'))return r.continue()
  return r.abort()
 })
 await p.addInitScript(({feedUrl,enclosure,rss,handle})=>{
   const seed=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
   seed('kinora.profiles.v1',[{id:'default',name:'040 QA',avatarColor:'#e32643',avatarIcon:'user',isKids:false,createdAt:1}])
   localStorage.setItem('kinora.active_profile.v1','default')
   seed('kinora.prefs.v2',{themeMode:'dark',demoMode:false})
   seed('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[]})
   seed('kinora.whats_new_seen.v2.default',{versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]})
   window.isTauri=true
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
   let session=0
   const vault=new Map()
   window.__040vault={reads:0,writes:0,matchedReadbacks:0,subscribed:false}
   let awaitingReadback=null
   window.__TAURI_INTERNALS__={
    metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
    transformCallback(){return 1},unregisterCallback(){},
    async invoke(cmd,args){
     if(cmd==='load_sources')return {sources:[],guides:[],mappings:[],xtreamSources:[]}
     if(cmd==='get_platform_mode')return {mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
     if(cmd==='load_podcast_profile'){
      const data=vault.get(args.profileId)??null
      window.__040vault.reads++
      if(awaitingReadback===args.profileId&&data!==null){window.__040vault.matchedReadbacks++;awaitingReadback=null}
      return data
     }
     if(cmd==='save_podcast_profile'){
      if(typeof args.data!=='string')throw Error('Unexpected podcast fixture IPC shape')
      const data=JSON.parse(args.data)
      if(data.subscriptions.some(item=>item.feedUrl===feedUrl)) window.__040vault.subscribed=true
      vault.set(args.profileId,args.data)
      window.__040vault.writes++
      awaitingReadback=args.profileId
      return null
     }
     if(cmd==='fetch_feed_xml'&&args.url===feedUrl)return rss
     if(cmd==='open_stream'&&args.url===enclosure)return {url:handle,session:++session,format:'direct'}
     return null
    },
   }
   window.__040events=[]
   window.__040inputs=[]
   document.addEventListener('input',e=>{
    if(e.target instanceof HTMLInputElement&&e.target.getAttribute('aria-label')==='Seek audio position')window.__040inputs.push({trusted:e.isTrusted,value:Number(e.target.value)})
   },true)
   for(const name of ['playing','seeked','pause','error','ended']) document.addEventListener(name,e=>{
      if(e.target instanceof HTMLAudioElement)window.__040events.push({name,time:e.target.currentTime,trusted:e.isTrusted})
   },true)
 },{feedUrl,enclosure,rss,handle})
 const bar=p.getByRole('complementary',{name:'Audio Playback Bar'})
 const seek=bar.getByRole('slider',{name:'Seek audio position',exact:true})
 const audio=p.locator('.audio-player-bar audio')
 const info=()=>audio.evaluate(a=>({t:a.currentTime,duration:a.duration,bytes:a.webkitAudioDecodedByteCount,rangeCount:a.seekable.length,paused:a.paused,seeking:a.seeking}))
 const raw=()=>p.evaluate(()=>localStorage.getItem('kinora.podcast.progress.v1')??'{}')
 const waitTime=(min)=>p.waitForFunction(min=>{const a=document.querySelector('.audio-player-bar audio');return a&&a.currentTime>min&&!a.paused&&a.webkitAudioDecodedByteCount>0&&a.duration===30},min)
 const pause=async()=>{await bar.getByRole('button',{name:'Pause audio',exact:true}).click();await p.waitForFunction(()=>document.querySelector('.audio-player-bar audio').paused)}
 const play=()=>bar.getByRole('button',{name:'Play audio',exact:true}).click()
 await p.goto(origin.origin+'/podcasts')
 await p.getByRole('textbox',{name:'Podcast RSS feed URL',exact:true}).fill(feedUrl)
 await p.getByRole('button',{name:'Subscribe Feed',exact:true}).click()
 await p.waitForFunction(()=>window.__040vault.subscribed&&window.__040vault.matchedReadbacks>0)
 await p.getByRole('button',{name:'Play '+title,exact:true}).click()
 await waitTime(1.25)
 const decoded=await info();assert(decoded.rangeCount>0)
 await pause()
 await seek.waitFor()
 // Real positive seek using the existing labelled native range and trusted keyboard input.
 await seek.focus()
 await seek.press('Home')
 await p.waitForFunction(()=>{const a=document.querySelector('.audio-player-bar audio');return a.currentTime<.15&&!a.seeking})
 await seek.press('ArrowRight')
 await p.waitForFunction(()=>{const a=document.querySelector('.audio-player-bar audio');return Math.abs(a.currentTime-1)<.15&&!a.seeking&&window.__040events.some(e=>e.name==='seeked'&&e.trusted&&Math.abs(e.time-1)<.15)})
 assert(await seek.evaluate(el=>document.activeElement===el))
 const clickAt=async ratio=>{
   const box=await seek.boundingBox()
   assert(box&&box.width>48&&box.height>0,'Compact slider must have a clickable geometry')
   await p.mouse.click(box.x+box.width*ratio,box.y+box.height/2)
 }
 await clickAt(.48)
 await p.waitForFunction(()=>{const a=document.querySelector('.audio-player-bar audio');return a.currentTime>11&&a.currentTime<17&&!a.seeking&&window.__040events.some(e=>e.name==='seeked'&&e.trusted&&e.time>11&&e.time<17)})
 const landed=(await info()).t
 assert(Object.values(JSON.parse(await raw())).some(x=>Math.abs(x.positionMs-landed*1000)<500))
 const beforeInputCount=await p.evaluate(()=>window.__040inputs.length)
 const vaultBefore=await p.evaluate(()=>({...window.__040vault}))
 const pre=await info()
 const snapshot=await raw()
 // Explicitly emulated capability only after genuine decode; do not dispatch progress until stale control was exercised.
 await audio.evaluate(a=>Object.defineProperty(a,'seekable',{configurable:true,get:()=>({length:0,start(){throw new RangeError()},end(){throw new RangeError()}})}))
 assert.equal((await info()).rangeCount,0)
 await clickAt(.78)
 const newInputs=await p.evaluate(previous=>window.__040inputs.slice(previous),beforeInputCount)
 assert(newInputs.some(input=>input.trusted&&input.value>18&&input.value<28),'trusted pointer emitted a distinct out-of-range request')
 assert(Math.abs((await info()).t-pre.t)<.15)
 assert.equal(await raw(),snapshot,'refused action must not persist')
 assert.deepEqual(await p.evaluate(()=>window.__040vault),vaultBefore,'refused action must not change vault fixture transactions')
 await audio.evaluate(a=>a.dispatchEvent(new Event('progress')))
 await seek.waitFor({state:'hidden'})
 const refused=await info()
 await play()
 await waitTime(refused.t+.35)
 const continued=await info()
 assert.equal(continued.rangeCount,0)
 assert(continued.bytes>0)
 assert.equal(await seek.count(),0)
 await audio.evaluate(a=>{delete a.seekable;a.dispatchEvent(new Event('progress'))})
 await seek.waitFor()
 assert((await info()).rangeCount>0)
 assert(requests.length>0)
 assert.deepEqual(errors,[])
 const vault=await p.evaluate(()=>window.__040vault)
 assert(vault.subscribed&&vault.matchedReadbacks>=2,'initial and subscribed vault writes must be read back')
 if(process.env.KINORA_E2E_EVIDENCE_DIR){
  const evidence=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
  await mkdir(evidence,{recursive:true})
  await p.screenshot({path:path.join(evidence,'compact-audio-seek.png')})
 }
 console.log(JSON.stringify({decoded,pre,refused,continued,rangeResponses:requests.length,vault,capability:'explicit emulation after genuine local Chromium decode; no native or network transport claim'}))
}finally{await b.close()}
