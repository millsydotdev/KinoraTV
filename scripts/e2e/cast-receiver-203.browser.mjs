#!/usr/bin/env node
// #203: real production Player and receiver UI; authored native IPC only.
// No physical receiver, real network, remote decoding, or installed-device claim.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs'
import path from 'node:path'
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const sha=body=>createHash('sha256').update(body).digest('hex')
const index=sha(readFileSync('dist/index.html'))
const route='/watch/'+encodeURIComponent('channel:pl-203~owned-203')
const response=await fetch(origin+route,{redirect:'error'})
assert.equal(response.status,200)
assert.equal(sha(Buffer.from(await response.arrayBuffer())),index)
const version=JSON.parse(readFileSync('package.json','utf8')).version
const evidence=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(evidence);mkdirSync(evidence,{recursive:true})
const {chromium}=createRequire(process.env.PW_REQUIRE)('playwright-core')
const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.KINORA_CHROMIUM})
// Actual authored HLS decode, served by exact opaque local bridge URLs. No provider fetch.
const stream='https://fixture.invalid/private/203/master.m3u8?token=authored-fixture'
const assetDir=process.env.KINORA_203_HLS_DIR
assert.ok(assetDir)
const mediaFiles=readdirSync(assetDir).filter(name=>/^A-(master|video|english|german)(-init|-\d+)?\.(m3u8|mp4|m4s)$/.test(name)).sort()
for(const leaf of ['A-master.m3u8','A-video.m3u8','A-english.m3u8','A-german.m3u8','A-video-init.mp4','A-video-10.m4s'])assert.ok(mediaFiles.includes(leaf),leaf)
const hlsUrl=new Map(mediaFiles.map((name,i)=>[name,'http://kstream.localhost/'+(i+1).toString(16).padStart(32,'0')]))
const source=hlsUrl.get('A-master.m3u8')
const assets=new Map()
for(const leaf of mediaFiles){
 let bytes=readFileSync(path.join(assetDir,leaf))
 if(leaf.endsWith('.m3u8')){
  const input=bytes.toString('utf8')
  const rewrite=input.replace(/A-(?:master|video|english|german)(?:-init|-\d+)?\.(?:m3u8|mp4|m4s)/g,name=>{assert.ok(hlsUrl.has(name),name);return hlsUrl.get(name)})
  bytes=Buffer.from(rewrite)
 }
 assets.set(hlsUrl.get(leaf),{leaf,bytes,contentType:leaf.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp4'})
}
const authored=Object.fromEntries([...assets.values()].map(({leaf,bytes})=>[leaf,sha(bytes)]))
const receipt='c'.repeat(32),staleReceipt='d'.repeat(32),sourceEndedReceipt='e'.repeat(32)
const oldControl='http://192.0.2.203:8000/av',nextControl='http://192.0.2.203:8000/av-new',volumeControl='http://192.0.2.203:8000/volume'
try{
 for(const width of [390,1440]){
  const touch=width===390, height=touch?844:900
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const denied=[],networkAttempts=[],errors=[],shots=[],mediaRequests=[]
  await ctx.route('**/*',r=>{
   const u=r.request().url(), asset=assets.get(u)
   if(asset){
    const method=r.request().method()
    mediaRequests.push({leaf:asset.leaf,method})
    const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET, HEAD, OPTIONS','access-control-allow-headers':'Range','access-control-allow-private-network':'true','cache-control':'no-store'}
    if(method==='OPTIONS')return r.fulfill({status:204,headers})
    if(method!=='GET'&&method!=='HEAD')throw Error('Unexpected authored HLS method')
    return r.fulfill({status:200,body:method==='GET'?asset.bytes:undefined,contentType:asset.contentType,headers})
   }
   if(u.startsWith('data:')||u.startsWith('blob:'+origin+'/')||new URL(u).origin===origin)return r.continue()
   denied.push(new URL(u).origin);return r.abort()
  })
  await ctx.addInitScript(({version,stream,source,receipt,staleReceipt,sourceEndedReceipt,oldControl,nextControl,volumeControl})=>{
   const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
   // Existing prefs/onboarding require an exact admitted household owner.
   // This is authored fixture state, never a production recovery bypass.
   put('kinora.profiles.v1',[{id:'default',name:'Authored receiver owner',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}])
   localStorage.setItem('kinora.active_profile.v1','default')
   localStorage.setItem('kinora.version.v1',version)
   put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
   put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['live'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
   put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',soundFeedback:false,contextualGuidance:false})
   put('kinora.feature_flags.v1',{dlnaCasting:true})
   const playlistUrl='https://fixture.invalid/owned.m3u'
   const channel={key:'owned-203',tvgId:'owned-203',chno:1,name:'Authored receiver station',group:'Receiver QA',broadcastRole:'channel',logo:null,language:null,country:null,streamUrl:stream,streamDisplay:'Owned fixture',catchup:null,catchupDays:null,catchupSource:null}
   // Saved-source IPC only exposes saved metadata; the exact guarded refresh supplies stream address.
   const savedChannel={key:channel.key,tvgId:channel.tvgId,chno:channel.chno,name:channel.name,group:channel.group,broadcastRole:channel.broadcastRole}
   const emptyPodcastProfile=JSON.stringify({subscriptions:[],episodes:{},queue:[]})
   let endpoint=oldControl,castCount=0,release,commandCount=0,scanCount=0,selection,relayClosed=false
   const events=[],bad=[]
   window.receiverFixture={events,bad,replaceEndpoint(){endpoint=nextControl},endRelay(){relayClosed=true},release(){if(!release)throw Error('No held receiver call');const fn=release;release=undefined;fn(staleReceipt)}}
   const refuse=(cmd,args)=>{bad.push([cmd,args]);throw Error('Unexpected exact receiver fixture call')}
   window.isTauri=true
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
   window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:x=>x,
    async invoke(cmd,args={}){
     switch(cmd){
      case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
      case 'get_platform_mode':return{mode:'standalone',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
      case 'get_trusted_devices':return[]
      case 'load_podcast_profile':if(args.profileId!=='default')return refuse(cmd,args);events.push(['profile-vault',args.profileId]);return emptyPodcastProfile
      case 'load_sources':case 'read_saved_sources_receipt':events.push(['saved-source',cmd]);return{sources:[{id:'pl-203',name:'Authored receiver source',origin:'url',url:playlistUrl,label:'Owned fixture',addedAt:1,lastSuccess:2,skipped:0,duplicates:0,channels:[savedChannel]}],guides:[],mappings:[],xtreamSources:[],notice:null}
      case 'fetch_playlist':if(args.url!==playlistUrl)return refuse(cmd,args);events.push(['refresh-source',args.url]);return{channels:[channel],skipped:0,duplicates:0,warnings:[],host:'fixture.invalid'}
      case 'get_local_media_catalogue':return{movies:[],series:[],music:[],totalMediaBytes:0}
      case 'get_local_libraries':case 'dvr_get_recordings':case 'dvr_get_rules':case 'get_downloads':case 'check_local_media_changes':return[]
      case 'open_stream':if(args.url!==stream)return refuse(cmd,args);events.push(['open',args.url]);return{url:source,session:203,format:'hls'}
      case 'close_stream':return null
      case 'discover_dlna_renderers':selection=(++scanCount).toString(16).padStart(32,'0');events.push(['scan',endpoint,selection]);return[{id:'cast-192.0.2.205',admissionId:selection,name:'Authored DLNA receiver',manufacturer:'QA',model:'Local',ip:'192.0.2.203',port:8000,location:'http://192.0.2.203:8000/device',avTransportUrl:endpoint,renderingControlUrl:volumeControl}]
      case 'discover_kinora_servers':return[{name:'Unpaired authored receiver',ip:'192.0.2.204',port:8765,version:'0.7.0',mode:'server'}]
      case 'discover_google_cast':return[{id:'cast-192.0.2.205',name:'Authored Chromecast',ip:'192.0.2.205',model:'QA Cast'}]
      case 'cast_dlna_media':{
       if(args.deviceId!=='cast-192.0.2.205'||args.controlUrl!==endpoint||args.admissionId!==selection||args.source!==source||args.title!==channel.name||'mediaUrl' in args)return refuse(cmd,args)
       events.push(['cast',++castCount,args.controlUrl,args.source,args.title,args.admissionId])
       if(castCount===1)return null
       if(castCount===2)return new Promise(resolve=>{release=resolve})
       if(castCount===3)return receipt
       if(castCount===4)return sourceEndedReceipt
       return refuse(cmd,args)}
      case 'control_dlna_playback':{
       if(args.deviceId!=='cast-192.0.2.205'||'controlUrl' in args)return refuse(cmd,args)
       if(args.sessionId===staleReceipt&&args.action==='stop'&&args.volume===null){events.push(['stale-cleanup',args.sessionId]);return false}
       if(args.sessionId===sourceEndedReceipt&&args.action==='status'&&args.volume===null){events.push(['source-relay-status',relayClosed]);return !relayClosed}
       if(args.sessionId!==receipt)return refuse(cmd,args)
       if(args.action==='status'&&args.volume===null){events.push(['status',receipt]);return commandCount<5}
       const n=++commandCount,expect=[['play',null],['play',null],['volume',36],['stop',null],['stop',null]][n-1]
       if(!expect||args.action!==expect[0]||args.volume!==expect[1])return refuse(cmd,args)
       events.push(['command',n,args.action,args.sessionId,args.volume]);return n!==1&&n!==4}
      default:
       if(/cast|client_server|pair/i.test(cmd))return refuse(cmd,args)
       return null
     }
    }}
   },{version,stream,source,receipt,staleReceipt,sourceEndedReceipt,oldControl,nextControl,volumeControl})
  const page=await ctx.newPage()
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{const u=r.url();if(u.startsWith('http')&&new URL(u).origin!==origin&&!assets.has(u))networkAttempts.push(new URL(u).origin)})
  page.setDefaultTimeout(12000)
  const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
  const act=async loc=>{await loc.waitFor();touch?await loc.tap():await loc.press('Enter')}
  const dialog=page.getByRole('dialog',{name:'Cast to Device',exact:true})
  const alert=dialog.getByRole('alert')
  const receiver=()=>button('Connect to Authored DLNA receiver',dialog)
  const trace=()=>page.evaluate(()=>window.receiverFixture.events)
  const count=kind=>page.waitForFunction(kind=>window.receiverFixture.events.some(e=>e[0]===kind),kind)
  const capture=async label=>{
   const geometry=await dialog.evaluate(el=>({rect:el.getBoundingClientRect().toJSON(),width:innerWidth,height:innerHeight,scroll:el.scrollWidth,client:el.clientWidth}))
   assert.ok(geometry.rect.width>0&&geometry.rect.x>=-1&&geometry.rect.right<=width+1&&geometry.scroll<=geometry.client+1,JSON.stringify(geometry))
   const img=await page.screenshot({animations:'disabled'}),name=width+'-'+label+'.png'
   writeFileSync(path.join(evidence,name),img);shots.push({name,sha256:sha(img),geometry})
  }
  try{
   await page.goto(origin+route,{waitUntil:'domcontentloaded'})
   await page.evaluate(()=>document.fonts.ready)
   const fonts=await page.evaluate(()=>{const ctx=document.createElement('canvas').getContext('2d');ctx.font='16px sans-serif';return {metric:ctx.measureText('Kinora').width,loaded:[...document.fonts].filter(f=>f.status==='loaded').length}})
   assert.ok(fonts.metric>10&&fonts.loaded>0,JSON.stringify(fonts))
   await count('profile-vault')
   await count('saved-source')
   await count('refresh-source')
   const owner=await page.evaluate(()=>({active:localStorage.getItem('kinora.active_profile.v1'),registry:JSON.parse(localStorage.getItem('kinora.profiles.v1')),recovery:document.querySelector('#profile-registry-recovery')!==null}))
   assert.deepEqual(owner,{active:'default',registry:[{id:'default',name:'Authored receiver owner',avatarColor:'#117976',avatarIcon:'user',isKids:false,createdAt:1}],recovery:false})
   await count('open')
   await page.waitForFunction(()=>[...document.querySelectorAll('video')].some(video=>video.readyState>=2&&video.videoWidth===640&&video.videoHeight===360&&video.currentTime>0.2))
   const decoder=await page.evaluate(()=>{const v=[...document.querySelectorAll('video')].find(v=>v.videoWidth===640&&v.videoHeight===360);return{width:v.videoWidth,height:v.videoHeight,currentTime:v.currentTime,readyState:v.readyState}})
   // Keep the actual decoder attached but pause the local authored fixture so the
   // UI test cannot accidentally finish the 44-second media before a retry.
   await page.mouse.move(width/2,height/2)
   await act(button('Pause').first())
   await page.waitForFunction(()=>[...document.querySelectorAll('video')].some(v=>v.videoWidth===640&&v.paused))
   await act(button('Cast to device'))
   await receiver().waitFor()
   await act(button('Connect to Unpaired authored receiver (Kinora TV)',dialog))
   await alert.filter({hasText:'Pair and verify this exact HTTPS Kinora server'}).waitFor()
   assert.equal((await trace()).filter(e=>e[0]==='cast').length,0)
   await capture('unpaired-refused')
   await act(receiver())
   await alert.filter({hasText:'did not acknowledge the cast request'}).waitFor()
   await capture('cast-refused')
   assert.equal(await dialog.getByText('Active Casting Session',{exact:true}).count(),0)
   await act(receiver())
   await page.waitForFunction(()=>window.receiverFixture.events.some(e=>e[0]==='cast'&&e[1]===2))
   await page.evaluate(()=>window.receiverFixture.replaceEndpoint())
   await act(button('Scan for Devices',dialog))
   await page.waitForFunction(endpoint=>window.receiverFixture.events.some(e=>e[0]==='scan'&&e[1]===endpoint),nextControl)
   await dialog.getByText('Scanning…',{exact:true}).waitFor({state:'hidden'})
   await page.evaluate(()=>window.receiverFixture.release())
   await alert.filter({hasText:'admission changed before confirmation'}).waitFor()
   assert.equal(await dialog.getByText('Active Casting Session',{exact:true}).count(),0)
   await capture('stale-ack-refused')
   await act(receiver())
   await dialog.getByText('Request acknowledged; playback unverified: Authored receiver station',{exact:true}).waitFor()
   await dialog.getByText('Receiver volume and mute are unknown.',{exact:true}).waitFor()
   assert.equal(await dialog.locator('input[type=range]').count(),0)
   assert.equal(await dialog.getByRole('button',{name:'Mute',exact:true}).count(),0)
   await capture('acknowledged-unknown')
   const dlnaRow=dialog.locator('.cast-device-item').filter({hasText:'Authored DLNA receiver'})
   const google=button('Cast to Authored Chromecast (192.0.2.205)',dialog)
   assert.equal(await dlnaRow.count(),1)
   assert.equal(await google.count(),1)
   assert.ok((await dlnaRow.getAttribute('class')).includes('is-connected'))
   assert.ok(!(await google.getAttribute('class')).includes('is-connected'))
   await act(button('Scan for Devices',dialog))
   await page.waitForFunction(()=>window.receiverFixture.events.filter(e=>e[0]==='scan').length>=3)
   await dialog.getByText('Scanning…',{exact:true}).waitFor({state:'hidden'})
   assert.ok((await dlnaRow.getAttribute('class')).includes('is-connected'))
   assert.ok(!(await google.getAttribute('class')).includes('is-connected'))
   await act(google)
   await alert.filter({hasText:'End the current receiver session before selecting another receiver.'}).waitFor()
   assert.ok((await dlnaRow.getAttribute('class')).includes('is-connected'))
   assert.equal((await trace()).filter(e=>e[0]==='command').length,0)
   await capture('cross-protocol-owner-collision-refused')
   await act(button('Request receiver play',dialog))
   await alert.filter({hasText:'did not acknowledge play'}).waitFor()
   await capture('command-refused')
   await act(button('Request receiver play',dialog))
   await dialog.getByRole('status').filter({hasText:'play request acknowledged; receiver playback is not verified.'}).waitFor()
   await dialog.getByRole('spinbutton',{name:'Requested receiver volume'}).fill('36')
   await act(button('Request volume',dialog))
   await dialog.getByRole('status').filter({hasText:'Volume request acknowledged (36%); actual receiver volume is unknown.'}).waitFor()
   await capture('volume-acknowledged-unknown')
   const stop=button('Request receiver stop',dialog).first()
   await act(stop);await alert.filter({hasText:'did not acknowledge stop'}).waitFor()
   await capture('stop-refused')
   await act(stop)
   await dialog.getByText('Active Casting Session',{exact:true}).waitFor({state:'hidden'})
   await capture('stop-acknowledged')
   await act(receiver())
   await dialog.getByText('Request acknowledged; playback unverified: Authored receiver station',{exact:true}).waitFor()
   await page.evaluate(()=>window.receiverFixture.endRelay())
   await alert.filter({hasText:'Remote playback was not confirmed stopped'}).waitFor()
   await dialog.getByText('Active Casting Session',{exact:true}).waitFor({state:'hidden'})
   await capture('source-relay-ended')
   const events=await trace()
   assert.deepEqual(events.filter(e=>e[0]==='cast').map(e=>e.slice(1,4)),[[1,oldControl,source],[2,oldControl,source],[3,nextControl,source],[4,nextControl,source]])
   assert.equal(events.filter(e=>e[0]==='cast')[0][5],events.filter(e=>e[0]==='cast')[1][5])
   assert.notEqual(events.filter(e=>e[0]==='cast')[1][5],events.filter(e=>e[0]==='cast')[2][5])
   assert.ok(events.some(e=>e[0]==='source-relay-status'&&e[1]===true))
   assert.deepEqual(events.filter(e=>e[0]==='stale-cleanup'),[['stale-cleanup',staleReceipt]])
   assert.deepEqual(events.filter(e=>e[0]==='command').map(e=>e.slice(1)),[[1,'play',receipt,null],[2,'play',receipt,null],[3,'volume',receipt,36],[4,'stop',receipt,null],[5,'stop',receipt,null]])
   assert.ok(mediaRequests.some(e=>e.leaf==='A-master.m3u8'&&e.method==='GET'))
   assert.ok(mediaRequests.some(e=>e.leaf.startsWith('A-video-')&&e.leaf.endsWith('.m4s')&&e.method==='GET'))
   assert.deepEqual(await page.evaluate(()=>window.receiverFixture.bad),[])
   assert.deepEqual(networkAttempts,[]);assert.deepEqual(denied,[]);assert.deepEqual(errors,[])
   writeFileSync(path.join(evidence,width+'.json'),JSON.stringify({head,index,width,height,touch,fonts,owner,decoder,authored,mediaRequests,events,shots,networkAttempts,denied,errors,scope:'Real Player/HLS browser decoder and modal; mocked narrow native IPC receiver/relay receipts; no physical receiver or native relay transport proof'},null,2)+'\n')
  }catch(error){
   // Keep exact failure evidence even if the player never opens or mounts.
   const observed=await page.evaluate(()=>({location:location.pathname,heading:document.querySelector('h1')?.textContent??null,registryRecovery:document.querySelector('#profile-registry-recovery')!==null,activeProfile:localStorage.getItem('kinora.active_profile.v1'),events:window.receiverFixture?.events??[],bad:window.receiverFixture?.bad??[]})).catch(()=>null)
   try{const img=await page.screenshot({animations:'disabled'}),name=width+'-failure.png';writeFileSync(path.join(evidence,name),img);shots.push({name,sha256:sha(img)})}catch{}
   writeFileSync(path.join(evidence,width+'-failure.json'),JSON.stringify({head,index,width,height,touch,failure:String(error),observed,authored,mediaRequests,shots,networkAttempts,denied,errors},null,2)+'\n')
   throw error
  }finally{await ctx.close()}
 }
}finally{await browser.close()}
