#!/usr/bin/env node
// S06.3: current-profile source admission, guarded authored schedule, and actual PCM decode.
// The native bridge is scoped to this authored fixture; no real station/provider is contacted.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync} from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'

const base=new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=data=>createHash('sha256').update(data).digest('hex')
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const productDelta=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
assert.equal(productDelta,process.env.KINORA_244_PRODUCT_DELTA??sha(''))
const compiled=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const preview=await fetch(base+'/',{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),compiled)
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const packed=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const engine=packed?.default??packed
const width=Number(process.env.KINORA_244_WIDTH)
assert.ok([1440,390].includes(width),'Use one viewport per browser process')
const touch=width===390
const out=process.env.KINORA_E2E_EVIDENCE_DIR
if(out)mkdirSync(out,{recursive:true})
const version=JSON.parse(readFileSync('package.json','utf8')).version
const baseKey='kinora.personalMediaLibrary.v1',recentKey='kinora.recently_played_stations.v1'
const owner={id:'owner-station-244',name:'Authored Owner Station',profile:'default',url:base+'/__244-owner.wav',handle:'http://kstream.localhost/'+('0244'.repeat(8)),schedule:'https://radio-fixture.invalid/api/station/owner/schedule',art:base+'/__244-owner.png'}
const guest={id:'guest-station-244',name:'Authored Guest Station',profile:'radio-guest-244',url:base+'/__244-guest.wav',handle:'http://kstream.localhost/'+('2440'.repeat(8)),art:base+'/__244-guest.png'}
const stationHandoff=process.env.KINORA_263_HOME_STATION_DETAILS
if(stationHandoff)assert.ok(['red','green'].includes(stationHandoff))
const homeMode=process.env.KINORA_263_HOME_RADIO==='1'||Boolean(stationHandoff)
const replacement={...owner,url:base+'/__263-owner-replacement.wav',handle:'http://kstream.localhost/'+('0263'.repeat(8))}
const records=homeMode?[owner,guest,replacement]:[owner,guest]
const bitmaps={owner:'iVBORw0KGgoAAAANSUhEUgAAAHgAAAB4CAIAAAC2BqGFAAAB80lEQVR4nO3cy1FEMQwF0cmEBRGQHxmRI0UCMJ/HtS21uqp3XlzVCcC397cP29Dt+AVDElpoVkILzUpooVkJLTQroYVmJbTQrIQWmpXQQrMSWmhWQgvNSmihWQktNCuhhWYltNCshBaaldBCsxJaaFZC74L+/vo8fsSF2p29Dzo71O7se9CVadqdXQL6wlC7sy9CH6dpd3Z16L+e2p2dh95D0+7smzQ06HY02aF70MNpgNA1abJDF6En0MyCPkiTfcpDY2jy0NLQoHvRZIceQE+mYUIXpMkOXYfG04yDPkWTfVoCzaBZAi0NDboRTXboMfRYGix0NZrs0L+g2TQToY/QZJ9WQQNoVkFLQ4PuQpMdegp6Jg0ZuhRNdui/0GCaodD7abJPC6G70yyEloYG3YImO/Qs9EAaOHQdmuxQAJpKMxd6M032aS10a5q10NLQoOvTZIdegJ5Gw4cuQpMdykAjaUZD76TJnr0cui9Nduj3H2ikQUEXp8kOvQY9imYEdAWa7FMMmkczHXrbUD/opjTZoT8/GJQGBV2ZJjv0MvQcminQx2myT0loGI3Q9yp79iboOE27s6/8H12Bpt3Z56GvDbU7O/wjemXos2eXht7WhrP9439TQgvNSmihWQktNCuhhWYltNCshBaaldBCsxJ6Uz8c7NaT0FKRhQAAAABJRU5ErkJggg==',guest:'iVBORw0KGgoAAAANSUhEUgAAAHgAAAB4CAIAAAC2BqGFAAAB9ElEQVR4nO3cy1FEMQwF0UmDQNiSLQGQEaGQAMzncW1Lra7qnRdXdQLw7e39wzZ0O37BkIQWmpXQQrMSWmhWQgvNSmihWQktNCuhhWYltNCshBaaldBCsxJaaFZCC81KaKFZCS00K6GFZiW00KyEFpqV0Lugv74/jx9xoXZn74PODrU7+x50ZZp2Z5eAvjDU7uyL0Mdp2p1dHfqvp3Zn56H30LQ7+yYNDbodTXboHvRwGiB0TZrs0EXoCTSzoA/SZJ/y0BiaPLQ0NOheNNmhB9CTaZjQBWmyQ9eh8TTjoE/RZJ+WQDNolkBLQ4NuRJMdegw9lgYLXY0mO/QvaDbNROgjNNmnVdAAmlXQ0tCgu9Bkh56CnklDhi5Fkx36LzSYZij0fprs00Lo7jQLoaWhQbegyQ49Cz2QBg5dhyY7FICm0syF3kyTfVoL3ZpmLbQ0NOj6NNmhF6Cn0fChi9BkhzLQSJrR0Dtpsmcvh+5Lkx36/QcaaVDQxWmyQ69Bj6IZAV2BJvsUg+bRTIfeNtQPuilNdujPDwalQUFXpskOvQw9h2YK9HGa7FMSGkYj9L3Knr0JOk7T7uwr/0dXoGl39nnoa0Ptzg7/iF4Z+uzZpaG3teFs//jflNBCsxJaaFZCC81KaKFZCS00K6GFZiW00KyE3tQPnwc67cr2KBMAAAAASUVORK5CYII='}
const pcm=(frequency)=>{
 const wav=Buffer.alloc(44+16000*15)
 wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
 wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28)
 wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
 for(let i=44;i<wav.length;i+=2)wav.writeInt16LE(Math.round(1100*Math.sin((i-44)*Math.PI*frequency/8000)),i)
 return wav
}
const waves=new Map([[owner.handle,pcm(415)],[guest.handle,pcm(665)]])
assert.notEqual(sha(waves.get(owner.handle)),sha(waves.get(guest.handle)))
if(homeMode)waves.set(replacement.handle,pcm(535))
const browser=await chromium.launch({headless:true,args:engine?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath()})
try{
 const context=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 const audioRequests=[]
 let releaseOwner
 let ownerPending=true
 const ownerHold=new Promise(resolve=>{releaseOwner=resolve})
 try{
  await context.route('**/*',async route=>{
   const raw=route.request().url()
   if(waves.has(raw)){
    const wav=waves.get(raw)
    const [,first,last]=route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)||[]
    const lo=Number(first??0),hi=Math.min(last?Number(last):wav.length-1,wav.length-1)
    if(raw===owner.handle&&ownerPending)await ownerHold
    const headers={'Access-Control-Allow-Origin':base,'Accept-Ranges':'bytes','Cache-Control':'no-store'}
    if(lo>hi)return route.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+wav.length}})
    if(first)headers['Content-Range']='bytes '+lo+'-'+hi+'/'+wav.length
    audioRequests.push({handle:raw,offset:lo,bytes:hi-lo+1})
    return route.fulfill({status:first?206:200,headers,contentType:'audio/wav',body:wav.subarray(lo,hi+1)})
   }
   if(raw.startsWith('data:')||raw.startsWith('blob:'+base+'/'))return route.continue()
   if(new URL(raw).origin!==base||records.some(record=>record.url===raw||record.art===raw))return route.abort()
   return route.continue()
  })
  await context.addInitScript(({version,owner,guest,bitmaps,baseKey,recentKey,homeMode,replacement})=>{
   if(location.hostname!=='127.0.0.1')return
   const write=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
   const suffix=profile=>profile==='default'?'':'.'+profile
   const profile=(id,name)=>({id,name,avatarColor:'#335775',avatarIcon:'user',isKids:false,createdAt:1})
   const resource=(record,overrides={})=>({id:record.id,name:record.name,resourceType:'stream',category:'radio',
    subcategory:'music-radio-stations',country:'Scotland',region:'Central Belt',language:'English',provider:'Authored Radio',
    description:'Owned station metadata',url:record.url,playbackType:'audio',playbackUrl:record.url,artworkUrl:record.art,
    verificationStatus:'discovered',dateDiscovered:'2026-12-01',lastVerified:'Not checked',provides:'Authored audio',supportedByKinora:true,tags:['Jazz','personal'],...overrides})
   const recent=(record,url=record.url)=>({id:record.id,name:record.name,provider:'Authored Radio',streamUrl:url,mediaType:'radio'})
   const defaults={version:2,status:'completed',path:'easy',step:'done',interests:['radio'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}
   localStorage.setItem('kinora.version.v1',version)
   write('kinora.profiles.v1',[profile('default','Radio Owner'),profile(guest.profile,'Radio Guest')])
   if(!localStorage.getItem('kinora.active_profile.v1'))localStorage.setItem('kinora.active_profile.v1','default')
   const disabled={id:'disabled-244',name:'Disabled retired station',url:location.origin+'/disabled.wav'}
   const changed={id:'changed-244',name:'Replaced retired station',url:location.origin+'/changed-now.wav'}
   const removed={id:'removed-244',name:'Removed retired station',url:location.origin+'/removed.wav'}
   for(const record of [owner,guest]){
    const ext=suffix(record.profile)
    write('kinora.prefs.v2'+ext,{demoMode:false,soundFeedback:false,contextualGuidance:false})
    write('kinora.onboarding.v2'+ext,defaults)
    write('kinora.whats_new_seen.v2.'+record.profile,{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    const current=[record,...(record===owner?[disabled,changed]:[])]
    if(homeMode&&record===owner)current.push({id:'home-directory-263',name:'Authored radio directory only',url:location.origin+'/__263-not-a-stream'})
    const catalogue=Object.fromEntries(current.map(item=>[item.id,resource(item,item.id==='home-directory-263'?{resourceType:'archive'}:{})]))

    write(baseKey+ext,{version:1,customResources:catalogue,lastUpdated:1,items:Object.fromEntries(current.map(item=>[item.id,{
     resourceId:item.id,addedAt:1,enabled:item!==disabled,isFavourite:false,customResource:catalogue[item.id],radioScheduleUrl:item.schedule,
    }]))})
    write(recentKey+ext,record===owner?[recent(disabled),recent(changed,location.origin+'/retired-old.wav'),recent(removed)]:[recent(guest)])
   }
   const trace={open:[],close:[],schedule:[],unexpected:[]}
   window.radio244=trace
   window.isTauri=true
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
   let next=24400
   const sessions=new Map()
   window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
    async invoke(cmd,args={}){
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
      case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
      case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
      case 'get_local_libraries':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
      case 'fetch_programme_artwork':{
       const key=args.url===owner.art?'owner':args.url===guest.art?'guest':null
       return key ? {mimeType:'image/png',bytes:Array.from(atob(bitmaps[key]), char=>char.charCodeAt(0))} : null
      }
      case 'fetch_feed_xml':{
       if(args.url===owner.schedule&&localStorage.getItem('kinora.active_profile.v1')==='default'){
        trace.schedule.push(args.url)
        const now=Math.floor(Date.now()/1000)
        return JSON.stringify([{id:1,type:'playlist',title:'Authored scheduled show',start_timestamp:now-90,end_timestamp:now+500}])
       }
       trace.unexpected.push(cmd);throw{code:'blocked',message:'Unexpected schedule fixture'}
      }
      case 'open_stream':{
       const record=(homeMode?[owner,guest,replacement]:[owner,guest]).find(item=>item.url===args.url&&item.profile===localStorage.getItem('kinora.active_profile.v1'))
       if(!record){trace.unexpected.push(cmd);throw{code:'blocked',message:'Unexpected station fixture'}}
       const session=++next
       sessions.set(session,record.id)
       trace.open.push(homeMode?{id:record.id,session,url:record.url}:{id:record.id,session})
       return {url:record.handle,session,format:'direct'}
      }
      case 'close_stream':
       if(!sessions.has(args.session)){trace.unexpected.push(cmd);throw{code:'blocked',message:'Unexpected station session'}}
       trace.close.push({session:args.session})
       sessions.delete(args.session)
       return null
      default:return null
     }
    }
   }
  },{version,owner,guest,bitmaps,baseKey,recentKey,homeMode,replacement})
  const page=await context.newPage()
  page.setDefaultTimeout(10000)
  const faults=[]
  page.on('pageerror',error=>faults.push(error.message))
  const hit=loc=>touch?loc.tap():loc.press('Enter')
  const button=(name,within=page)=>within.getByRole('button',{name,exact:true})
  const dialog=name=>page.getByRole('dialog',{name,exact:true})
  const recents=page.getByRole('region',{name:'Recently played radio stations',exact:true})
  const selected=page.getByRole('region',{name:'Selected radio station',exact:true})
  const coldTrace=()=>page.evaluate(()=>window.radio244)
  const read=(key)=>page.evaluate(k=>localStorage.getItem(k),key)
  const close=async owner=>{await page.keyboard.press('Escape');await owner.waitFor({state:'hidden'})}
  const decoder=async record=>page.waitForFunction(handle=>{
   const a=document.querySelector('.audio-player-bar audio')
   return a?.currentSrc===handle&&a.readyState>=2&&!a.paused&&a.currentTime>.25&&a.webkitAudioDecodedByteCount>0
    ? {time:a.currentTime,bytes:a.webkitAudioDecodedByteCount,duration:a.duration}:null
  },record.handle).then(handle=>handle.jsonValue())
  const profile=async(name,to,id)=>{
   await hit(button('Profile: '+name))
   await hit(page.getByRole('menuitem',{name:to,exact:true}))
   await page.waitForFunction(id=>localStorage.getItem('kinora.active_profile.v1')===id,id)
  }
  const sourceRoute=base+'/sources?tab=my-sources'
  const stationPage=(record)=>base+'/radio?station='+encodeURIComponent(record.id)
  const sourceCard=(record)=>page.locator('.res-card').filter({has:button('Open details for '+record.name)})
  const saveShot=async(label)=>{if(out)await page.screenshot({path:path.join(out,label+'-'+width+'.png'),animations:'disabled'})}
  if(stationHandoff){
   const red=stationHandoff==='red'
   const rail=page.locator('[data-rail-id="radio-audio"]')
   const ownDetail=()=>rail.getByRole('link',{name:'Station details for '+owner.name,exact:true})
   const activeDetail=dialog(owner.name)
   const station=(state='')=>button(owner.name+', Authored Radio'+(state?', '+state:''),rail)
   const nativeClose=async d=>{
    if(touch)await hit(button('Close',d))
    else await page.keyboard.press('Escape')
    await d.waitFor({state:'hidden'})
   }
   const goHome=async()=>{
    await page.goBack()
    await page.waitForURL(base+'/')
    await rail.waitFor()
   }
   await page.goto(base+'/',{waitUntil:'domcontentloaded'})
   await station().waitFor()
   const initialSource=await read(baseKey)
   const siblingSource=await read(baseKey+'.'+guest.profile)
   assert.ok(initialSource&&siblingSource)
   if(red){
    assert.equal(await ownDetail().count(),0,'Old Home has no station-specific inspection action')
    await hit(rail.locator('a[href="/radio"]'))
    await page.waitForURL(u=>u.pathname==='/radio'&&!u.searchParams.has('station'))
    assert.equal(await activeDetail.count(),0)
    assert.deepEqual((await coldTrace()).open,[])
    await goHome()
    await hit(station())
   }else{
    await ownDetail().waitFor()
    assert.equal(await ownDetail().getAttribute('href'),'/radio?station='+encodeURIComponent(owner.id))
    assert.equal(await rail.getByRole('link',{name:/disabled retired|directory only/i}).count(),0)
    assert.equal(await rail.getByRole('link',{name:'Station details for '+guest.name,exact:true}).count(),0)
    const box=await ownDetail().boundingBox()
    const canvas=await page.evaluate(()=>({width:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth}))
    assert.ok(box.height>=44&&canvas.scrollWidth<=canvas.width+1)
    await hit(ownDetail())
    await page.waitForURL(stationPage(owner))
    await activeDetail.getByText('Owned station metadata',{exact:true}).waitFor()
    assert.deepEqual((await coldTrace()).schedule,[])
    assert.deepEqual((await coldTrace()).open,[],'Opening the exact station must not tune it')
    await hit(button('Load schedule',activeDetail))
    const schedule=activeDetail.getByRole('region',{name:'Station schedule'})
    await schedule.getByText('Authored scheduled show',{exact:true}).waitFor()
    assert.match(await schedule.innerText(),/Scheduled for this time/)
    assert.deepEqual((await coldTrace()).schedule,[owner.schedule])
    assert.deepEqual((await coldTrace()).open,[],'Asking for the explicit schedule must not tune')
    assert.equal(await read(baseKey),initialSource)
    await saveShot('home-radio-owned-schedule')
    await hit(button('Play Stream',activeDetail))
    await nativeClose(activeDetail)
    await page.waitForURL(u=>u.pathname==='/radio'&&!u.searchParams.has('station'))
    await goHome()
   }
   releaseOwner();ownerPending=false
   const before=await decoder(owner)
   await station('playing').waitFor()
   const nav=page.locator('[data-tour="nav-sources"]:visible').first()
   if(!await nav.isVisible())await hit(page.locator('[data-tour="nav-toggle"]:visible').first())
   await hit(nav)
   await page.waitForURL(u=>u.pathname==='/sources')
   await hit(page.getByRole('tab',{name:/^My Sources/}))
   const card=sourceCard(owner)
   await hit(card.getByRole('button',{name:'Open details for '+owner.name,exact:true}))
   const sourceDialog=dialog(owner.name)
   await hit(button('Edit Source Config',sourceDialog))
   await sourceDialog.getByPlaceholder('https://... direct audio or video stream',{exact:true}).fill(replacement.url)
   await hit(button('Save Changes',sourceDialog))
   await page.waitForFunction(({baseKey,owner,replacement})=>{
    const state=JSON.parse(localStorage.getItem(baseKey)??'{}')
    return state.customResources?.[owner.id]?.playbackUrl===replacement.url ||
      state.items?.[owner.id]?.customResource?.playbackUrl===replacement.url
   },{baseKey,owner,replacement})
   await nativeClose(sourceDialog)
   await goHome()
   await station().waitFor()
   assert.equal(await station('playing').count(),0)
   assert.deepEqual((await coldTrace()).open.map(item=>item.url),[owner.url])
   if(red){
    // No Home route exists on red. Visit the real receiver via SPA history so the old audio remains selected.
    await hit(rail.locator('a[href="/radio"]'))
    await page.waitForURL(u=>u.pathname==='/radio')
    await hit(sourceCard(owner).getByRole('button',{name:'Open details for '+owner.name,exact:true}))
    await button('Pause Audio',activeDetail).waitFor()
    assert.equal(await button('Play Stream',activeDetail).count(),0)
   }else{
    await hit(ownDetail())
    await page.waitForURL(stationPage(owner))
    await button('Play Stream',activeDetail).waitFor()
    assert.equal(await button('Pause Audio',activeDetail).count(),0,'A changed address must never borrow the other active stream')
    assert.deepEqual((await coldTrace()).open.map(item=>item.url),[owner.url])
    await hit(button('Play Stream',activeDetail))
    const after=await decoder(replacement)
    assert.deepEqual((await coldTrace()).open.map(item=>item.url),[owner.url,replacement.url])
    assert.deepEqual([...new Set(audioRequests.map(item=>item.handle))],[owner.handle,replacement.handle])
    await saveShot('home-radio-exact-details-replacement')
    console.log(JSON.stringify({revision,productDelta,compiled,width,scope:'Home station details and schedule, then exact changed-address tune',before,after}))
   }
   assert.equal(await read(baseKey+'.'+guest.profile),siblingSource)
   assert.deepEqual((await coldTrace()).unexpected,[])
   assert.deepEqual(faults,[])
   if(red)console.log(JSON.stringify({revision,productDelta,compiled,width,scope:'Home had only generic browse; received same-ID edit falsely offered Pause',before}))
  }else
  if(homeMode){
   const rail=page.locator('[data-rail-id="radio-audio"]')
   const ownerName=owner.name+', Authored Radio'
   const station=state=>button(ownerName+(state?', '+state:''),rail)
   await page.goto(base+'/',{waitUntil:'domcontentloaded'})
   await station().waitFor()
   if(process.env.KINORA_263_HOME_BASELINE==='1'){
    const disabledCount=await rail.getByRole('button',{name:/Disabled retired station/}).count()
    const directoryCount=await rail.getByRole('button',{name:/Authored radio directory only/}).count()
    assert.ok(disabledCount+directoryCount>0,'The prior build must expose an ineligible action')
    assert.equal((await coldTrace()).open.length,0)
    console.log(JSON.stringify({revision,width,homeRadioBaseline:true,disabledCount,directoryCount}))
   }else{
    assert.equal(await rail.getByRole('button',{name:/Disabled retired station/}).count(),0)
    assert.equal(await rail.getByRole('button',{name:/Authored radio directory only/}).count(),0)
    assert.equal((await coldTrace()).open.length,0)
    await hit(station())
    await station('tuning').waitFor()
    assert.equal(await station('playing').count(),0)
    releaseOwner();ownerPending=false
    const before=await decoder(owner)
    await station('playing').waitFor()
    const nav=page.locator('[data-tour="nav-sources"]:visible').first()
    if(!await nav.isVisible())await hit(page.locator('[data-tour="nav-toggle"]:visible').first())
    await hit(nav)
    await page.waitForURL(url=>url.pathname==='/sources')
    await hit(page.getByRole('tab',{name:/^My Sources/}))
    const card=sourceCard(owner)
    await hit(card.getByRole('button',{name:'Open details for '+owner.name,exact:true}))
    const details=dialog(owner.name)
    await hit(button('Edit Source Config',details))
    await details.getByPlaceholder('https://... direct audio or video stream',{exact:true}).fill(replacement.url)
    await hit(button('Save Changes',details))
    await page.waitForFunction(({baseKey,owner,replacement})=>{
     const state=JSON.parse(localStorage.getItem(baseKey)??'{}')
     return state.customResources?.[owner.id]?.playbackUrl===replacement.url ||
       state.items?.[owner.id]?.customResource?.playbackUrl===replacement.url
    },{baseKey,owner,replacement})
    await close(details)
    await page.goBack()
    await page.waitForURL(base+'/')
    await station().waitFor()
    assert.equal(await station('playing').count(),0,'Replaced card must not borrow the old Playing state.')
    assert.deepEqual((await coldTrace()).open.map(item=>item.url),[owner.url])
    await hit(station())
    const after=await decoder(replacement)
    await station('playing').waitFor()
    assert.deepEqual((await coldTrace()).open.map(item=>item.url),[owner.url,replacement.url])
    assert.deepEqual((await coldTrace()).unexpected,[])
    assert.deepEqual(faults,[])
    await saveShot('home-radio-replacement')
    console.log(JSON.stringify({revision,productDelta,compiled,width,before,after,disabledAndDirectoryExcluded:true,heldDecodeNotPlaying:true,realEditedExactReplacement:true}))
   }
  }else{
  await page.goto(base+'/radio')
  const search=page.getByRole('searchbox',{name:'Search media and sources',exact:true})
  const ownerCard=sourceCard(owner)
  await ownerCard.waitFor()
  await search.fill('imaginary-market-244')
  await ownerCard.waitFor({state:'hidden'})
  await search.fill('Central Belt')
  await ownerCard.waitFor()
  await search.fill('Jazz')
  await ownerCard.waitFor()
  assert.equal((await coldTrace()).open.length,0,'Searching geographic and genre metadata must not tune.')
  await page.goto(stationPage(owner))
  const owned=dialog(owner.name)
  await owned.waitFor()
  for(const text of ['Authored Radio','Scotland','Central Belt','Owned station metadata'])await owned.getByText(text,{exact:true}).first().waitFor()
  const art=page.locator('.res-card').filter({has:page.locator('button[aria-label="Open details for Authored Owner Station"]')}).locator('img[src^="data:image/png"]')
  await art.first().waitFor({state:'attached'})
  assert.ok(await art.first().evaluate(async image=>{await image.decode();return image.naturalWidth===120&&image.naturalHeight===120}))
  await button('Favourite',owned).waitFor()
  await hit(button('Favourite',owned))
  await button('Favourited',owned).waitFor()
  await owned.getByText('Station listing and schedule do not confirm live playback. Play Stream attempts to tune this station.',{exact:true}).waitFor()
  await close(owned)
  await page.waitForFunction(({key,id})=>JSON.parse(localStorage.getItem(key)??'{}').items?.[id]?.isFavourite===true,{key:baseKey,id:owner.id})
  const favouriteReload=await page.reload({waitUntil:'domcontentloaded'})
  assert.ok(favouriteReload?.ok())
  assert.equal(sha(await favouriteReload.body()),compiled)
  await hit(page.getByRole('radio',{name:'Favourites',exact:true}))
  // The region inherits the result count from its labelled heading.
  const favourites=page.getByRole('region',{name:/^Favourite direct media \(1\)$/})
  await favourites.getByRole('button',{name:'Open details for '+owner.name,exact:true}).waitFor()
  assert.equal(await favourites.getByRole('button',{name:'Open details for '+guest.name,exact:true}).count(),0)
  await hit(favourites.getByRole('button',{name:'Open details for '+owner.name,exact:true}))
  await button('Favourited',owned).waitFor()
  assert.deepEqual((await coldTrace()).open,[],'Reopening a persisted favourite must not tune audio.')
  await hit(button('Load schedule',owned))
  const schedule=owned.getByRole('region',{name:'Station schedule'})
  await schedule.getByText('Authored scheduled show',{exact:true}).waitFor()
  assert.match(await schedule.innerText(),/Scheduled for this time/)
  assert.equal(await selected.count(),0)
  assert.equal((await coldTrace()).open.length,0,'schedule and catalogue checks must not open audio')
  await hit(button('Play Stream',owned))
  await close(owned)
  await selected.getByText(/Tuning into/).waitFor()
  await recents.waitFor({state:'hidden'})
  releaseOwner();ownerPending=false
  const ownerAudio=await decoder(owner)
  await selected.getByText('Now playing:',{exact:true}).waitFor()
  await button(owner.name,recents).waitFor()
  assert.equal(await recents.getByRole('button').count(),1,'disabled, removed and retired-address records are not live actions')
  await saveShot('radio-owner-now-playing')
  const initialOwner=await read(baseKey),initialOwnerRecents=await read(recentKey)
  assert.equal(JSON.parse(initialOwner).items[owner.id].isFavourite,true)
  await page.evaluate(()=>{window.owner244Audio=document.querySelector('.audio-player-bar audio')})
  await profile('Radio Owner','Radio Guest',guest.profile)
  await page.waitForFunction(()=>!window.owner244Audio.isConnected||window.owner244Audio.paused)
  await button(owner.name,recents).waitFor({state:'hidden'})
  await button(guest.name,recents).waitFor()
  await page.goto(sourceRoute)
  const guestCard=sourceCard(guest)
  await guestCard.waitFor()
  const guestDetails=dialog(guest.name)
  const openGuest=()=>hit(guestCard.getByRole('button',{name:'Open details for '+guest.name,exact:true}))
  await openGuest()
  await hit(button('Active',guestDetails))
  await button('Disabled',guestDetails).waitFor()
  assert.equal(await button('Play Stream',guestDetails).count(),0)
  const disabledGuest=JSON.parse(await read(baseKey+'.'+guest.profile))
  assert.equal(disabledGuest.items[guest.id].enabled,false)
  assert.equal(await read(baseKey),initialOwner)
  await page.goto(stationPage(guest))
  await page.getByText('This station is not available in your current profile.',{exact:true}).waitFor()
  await button(guest.name,recents).waitFor({state:'hidden'})
  assert.equal((await coldTrace()).open.length,0)
  await page.goto(sourceRoute)
  await openGuest()
  await hit(button('Disabled',guestDetails))
  await button('Active',guestDetails).waitFor()
  await page.goto(base+'/radio')
  await hit(button(guest.name,recents))
  const guestAudio=await decoder(guest)
  await selected.getByText('Now playing:',{exact:true}).waitFor()
  const final=await coldTrace()
  assert.deepEqual(final.open.map(request=>request.id),[guest.id])
  assert.deepEqual(final.unexpected,[])
  assert.equal(await read(baseKey),initialOwner)
  assert.equal(await read(recentKey),initialOwnerRecents)
  assert.deepEqual([...new Set(audioRequests.map(r=>r.handle))],[owner.handle,guest.handle])
  assert.deepEqual(faults,[])
  await saveShot('radio-guest-now-playing')
  console.log(JSON.stringify({revision,productDelta,compiled,width,ownerAudio,guestAudio,confirmedOwnerAndGuest:true,ownerIsolation:true,ownedScheduleWithoutTune:true,observedStationGenreAndRegionSearch:true,observedFavouritesCollection:true,realProviderContact:false}))
  }
 }finally{releaseOwner();await context.close()}
}finally{await browser.close()}
