#!/usr/bin/env node
// #243: real Local Music Smart Playlist edit, checked profile ownership, ordered PCM and cleanup.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'

const origin=new URL(process.env.KINORA_E2E_ORIGIN)
assert.equal(origin.hostname,'127.0.0.1')
assert.equal(origin.protocol,'http:')
assert.match(origin.origin,/^http:\/\/127\.0\.0\.1:\d+$/)
assert.equal(origin.href,origin.origin+'/')
const ui='http://tauri.localhost'
const evidence=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(evidence)
const baseline=process.env.KINORA_243_SMART_RED==='1'
const widthOnly=Number(process.env.KINORA_243_WIDTH||0)
assert.ok([0,1440,390].includes(widthOnly))
const git=(...args)=>execFileSync('git',args)
const hash=x=>createHash('sha256').update(x).digest('hex')
const revision=git('rev-parse','HEAD').toString().trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const delta=hash(git('diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json'))
assert.equal(delta,process.env.KINORA_REVIEWED_DIFF_SHA??hash(''))
const product={
 'src/screens/MusicScreen.tsx':baseline?'b9a92da50c3136a92ed07cc2bdfbdefe0ac0570eed02d1b40175926e4feda508':'c19241f828f25f4a639df75a1a79ee2adf8ac3d930c6ba7aa830264bc7b0981d',
 ...baseline?{}:{
  'src/lib/localMusicPlaylists.ts':'696162987df4b66f19a264ef01c218ef75ab7511c136f6e00355b9470b067512',
  'src/screens/LocalMusicPlaylists.tsx':'4e61b9cb1c7f34e6e07ba10ae315130f21de1879216d3fff8c0619f7aa9ab42c',
  'src/lib/localSmartMusicPlaylists.ts':'33e2823e76af1a188ee8cb797b79e0608286c0bad4d4ef5acd93f6a1441f935a',
  'src/screens/LocalSmartMusicPlaylists.tsx':'3b4d1a052992a20549c037f1a7a97b6bb06440d6b71326efb728ccedbccc2ac5',
 },
}
for(const [file,expected] of Object.entries(product))assert.equal(hash(await readFile(file)),expected,file)
const index=hash(await readFile(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const probe=await fetch(origin,{redirect:'error'})
assert.ok(probe.ok)
assert.equal(hash(Buffer.from(await probe.arrayBuffer())),index)
const {version}=JSON.parse(await readFile('package.json','utf8'))
const req=createRequire(process.env.PW_REQUIRE)
const {chromium}=req('playwright-core')
const mod=process.env.KINORA_CHROMIUM?null:req('@sparticuz/chromium')
const bin=mod?.default??mod
if(!baseline)assert.ok(process.env.KINORA_CHROMIUM,'Qualified sandbox-capable Chromium is required for current real manual and smart acceptance')
const browser=await chromium.launch({headless:true,chromiumSandbox:!baseline,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(),args:bin?.args.filter(a=>a!=='--single-process')})
const owner={id:'default',name:'Authored Smart Owner'}
const guest={id:'profile-guest243',name:'Authored Smart Guest'}
const rootkey='kinora.local_music_smart_playlists.v1.'
const keys={owner:rootkey+owner.id,guest:rootkey+guest.id,manual:'kinora.local_music_playlists.v1.default',video:'kinora.smart_collections.v1'}
const manual='[{"id":"lp_authored243","name":"Keep existing manual list","trackIds":["la_smart243tail"]}]'
const video='{"version":1,"collections":[]}'
const artist='Indigo Ensemble'
const album='Authored Vinyl'
const authored=[
 {id:'la_smart243two',title:'Alpha continuation',artist,album,trackNumber:2,durationSecs:9,hz:389,libraryId:'music243north',format:'wav'},
 {id:'la_smart243one',title:'Zulu opening',artist,album,trackNumber:1,durationSecs:8,hz:253,libraryId:'music243north',format:'wav'},
 {id:'la_smart243tail',title:'The Unrelated Tail',artist:'Unrelated Artist',album:'Elsewhere',trackNumber:1,durationSecs:11,hz:541,libraryId:'music243north',format:'wav'},
 {id:'la_smart243ghost',title:'Retired folder track',artist,album,trackNumber:1,durationSecs:9,hz:603,libraryId:'removed243',format:'wav'},
 {id:'la_smart243dup',title:'Ambiguous duplicate first',artist,album,trackNumber:1,durationSecs:8,hz:657,libraryId:'music243north',format:'wav'},
 {id:'la_smart243dup',title:'Ambiguous duplicate second',artist,album,trackNumber:1,durationSecs:8,hz:688,libraryId:'music243north',format:'wav'},
]
const [second, first, tail]=authored
const sourceFor=t=>'http://kstream.localhost/local/'+t.id+'/stream'
function pcm(track) {
 const n=track.durationSecs*12000,b=Buffer.alloc(44+n*2)
 b.write('RIFF'); b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8)
 b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(12000,24)
 b.writeUInt32LE(24000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34)
 b.write('data',36);b.writeUInt32LE(n*2,40)
 for(let i=0;i<n;i++)b.writeInt16LE(Math.round(1400*Math.sin(i*2*Math.PI*track.hz/12000)),44+i*2)
 return b
}
const media=new Map([first,second,tail].map(t=>[sourceFor(t),{track:t,body:pcm(t)}]))
await mkdir(evidence,{recursive:true})
const observations=[]
try{
 for(const [width,height] of [[1440,900],[390,844]].filter(([w])=>!widthOnly||w===widthOnly)){
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:width===390,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   const requests=[],denied=[],errors=[]
   await ctx.route('**/*',async route=>{
    const request=route.request(),u=new URL(request.url())
    const asset=media.get(u.href)
    if(asset){
     const bytes=asset.body,range=request.headers().range
     const m=range?.match(/^bytes=(\d+)-(\d*)$/)
     const headers={'Content-Type':'audio/wav','Access-Control-Allow-Origin':ui,'Accept-Ranges':'bytes','Cache-Control':'no-store'}
     if(request.method()==='HEAD')return route.fulfill({status:200,headers:{...headers,'Content-Length':String(bytes.length)}})
     if(request.method()!=='GET')return route.abort()
     const start=Number(m?.[1]??0),end=Math.min(bytes.length-1,Number(m?.[2]||bytes.length-1))
     if((range&&!m)||end<start)return route.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+bytes.length}})
     if(m)headers['Content-Range']='bytes '+start+'-'+end+'/'+bytes.length
     const body=bytes.subarray(start,end+1)
     requests.push({id:asset.track.id,start,end,size:body.length,sha:hash(body)})
     return route.fulfill({status:m?206:200,headers,body})
    }
    if(u.origin===ui){
     if(request.method()!=='GET'&&request.method()!=='HEAD'){denied.push({origin:u.origin,resource:'non-static method'});return route.abort()}
     const target=new URL(origin.origin+u.pathname+u.search)
     assert.equal(target.origin,origin.origin)
     const response=await route.fetch({url:target.href,maxRedirects:0})
     if(response.url()!==target.href||(response.status()>=300&&response.status()<400)||response.headers().location){
      denied.push({origin:u.origin,resource:'local redirect refused'});return route.abort()
     }
     return route.fulfill({response})
    }
    if(u.protocol==='data:'||u.href.startsWith('blob:'+ui+'/'))return route.continue()
    denied.push({origin:u.origin,resource:request.resourceType()})
    return route.abort()
   })
   await ctx.addInitScript(({version,ui,owner,guest,keys,manual,video,authored,tail,tailsrc})=>{
    if(location.origin!==ui)return
    const put=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
    if(!localStorage.getItem('kinora.version.v1'))localStorage.setItem('kinora.version.v1',version)
    if(!localStorage.getItem('kinora.active_profile.v1'))localStorage.setItem('kinora.active_profile.v1',owner.id)
    if(!localStorage.getItem(keys.manual))localStorage.setItem(keys.manual,manual)
    if(!localStorage.getItem(keys.video))localStorage.setItem(keys.video,video)
    put('kinora.profiles.v1',[owner,guest].map(p=>({...p,avatarColor:'#325697',avatarIcon:'user',isKids:false,createdAt:1})))
    for(const person of [owner,guest]){
     const suffix=person.id==='default'?'':'.'+person.id
     put('kinora.prefs.v2'+suffix,{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',soundFeedback:false,contextualGuidance:false})
     put('kinora.whats_new_seen.v2.'+person.id,{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
     put('kinora.onboarding.v2'+suffix,{version:2,status:'completed',path:'easy',step:'done',interests:['music'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,legacyConfigured:false})
    }
    put('kinora.audio_queue.v1',[{id:tail.id,name:tail.title,provider:'Authored tail',streamUrl:tailsrc,mediaType:'music'}])
    const trace=window.smart243={deny:false,refusals:0,ownerWrites:0,guestWrites:0,events:[],foreignCalls:[],clears:[],refuseCatalogue:false}
    const setItem=Storage.prototype.setItem
    Storage.prototype.setItem=function(key,value){
     if(this===localStorage&&key===keys.owner&&trace.deny){
      trace.refusals++
      throw new DOMException('Authored one-key storage refusal','QuotaExceededError')
     }
     const out=Reflect.apply(setItem,this,[key,value])
     if(this===localStorage&&key===keys.owner)trace.ownerWrites++
     if(this===localStorage&&key===keys.guest)trace.guestWrites++
     return out
    }
    for(const type of ['playing','ended'])document.addEventListener(type,event=>{
     if(event.target instanceof HTMLAudioElement)trace.events.push({type,src:event.target.currentSrc,trusted:event.isTrusted,seconds:event.target.currentTime})
    },true)
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 1},unregisterCallback(){},convertFileSrc:v=>v,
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
       case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0}
       case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
       case 'get_local_libraries':return[{id:'music243north',name:'Authored North Collection',mediaType:'music',folders:['/authored-only/north243'],lastScannedAt:1,autoScan:false,scanIntervalHours:24}]
       case 'get_local_media_catalogue':
        if(trace.refuseCatalogue)throw Error('Authored catalogue read refusal')
        return{movies:[],series:[],totalMediaBytes:0,music:authored.map(({hz,...t})=>t)}
       case 'check_local_media_changes':case 'get_downloads':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
       case 'plugin:event|listen':return 1
       case 'clear_trakt_credentials':case 'clear_podcast_profile':
        if(args.profileId!==guest.id){trace.foreignCalls.push(cmd);throw Error('Wrong fixture profile')}
        trace.clears.push({cmd,id:args.profileId});return null
       case 'load_trakt_credentials':case 'load_podcast_profile':return null
       default:
        if(/^(open_stream|open_local_media_stream|scan_local_library|fetch_feed_xml|save_local_library|delete_local_library)$/.test(cmd)){
         trace.foreignCalls.push(cmd);throw Error('Fixture refuses unexpected native activity')
        }
        return null
      }
     }
    }
   },{version,ui,owner,guest,keys,manual,video,authored,tail,tailsrc:sourceFor(tail)})
   const p=await ctx.newPage()
   p.setDefaultTimeout(10000)
   p.on('pageerror',error=>errors.push(error.message))
   const hit=loc=>width===390?loc.tap():loc.press('Enter')
   const panel=p.getByRole('region',{name:'Local Music',exact:true})
   const smart=panel.getByRole('region',{name:'Local smart playlists',exact:true})
   const bar=p.getByRole('complementary',{name:'Audio Playback Bar',exact:true})
   const features=panel.getByRole('button',{name:'Smart playlists',exact:true})
   const button=(name,parent=smart)=>parent.getByRole('button',{name,exact:true})
   const field=name=>smart.getByLabel(name,{exact:true})
   const snapshot=()=>p.evaluate(keys=>Object.fromEntries(Object.entries(keys).map(([role,key])=>[role,localStorage.getItem(key)])),keys)
   const shot=label=>p.screenshot({path:path.join(evidence,width+'-243-smart-'+label+'.png'),animations:'disabled'})
   const disabled=async name=>assert.ok(await button(name).isDisabled(),name+' must not be actionable')
   const selectNext=async (label,expected)=>{
    const control=field(label)
    await control.press('ArrowDown')
    if(await control.inputValue()!==expected)await control.press('Enter')
    assert.equal(await control.inputValue(),expected,label+' must receive supported keyboard selection')
   }
   const count=async n=>smart.getByRole('status').filter({hasText:new RegExp('^'+n+' matching tracks? in the checked index\\.$')}).waitFor()
   const preview=()=>smart.getByRole('list',{name:'Smart playlist preview',exact:true}).locator('li strong').allTextContents()
   const savedMessage=()=>smart.getByRole('status').filter({hasText:/^Smart playlist saved\.$/}).waitFor()
   const navigate=()=>p.goto(ui+'/music')
   const switchProfile=async (from,to)=>{
    await hit(button('Profile: '+from.name,p))
    const menu=p.getByRole('menu',{name:'Profile Switcher',exact:true})
    await hit(menu.getByRole('menuitem',{name:to.name,exact:true}))
    await button('Profile: '+to.name,p).waitFor()
    await p.waitForFunction(id=>localStorage.getItem('kinora.active_profile.v1')===id,to.id)
   }
   const decode=async (track,requestStart=0,eventStart=0)=>{
    await p.waitForFunction(({src,duration,eventStart})=>{
     const a=document.querySelector('aside.audio-player-bar audio')
     return a?.currentSrc===src&&!a.paused&&a.currentTime>.35&&Math.abs(a.duration-duration)<.05&&
       a.webkitAudioDecodedByteCount>0&&window.smart243.events.slice(eventStart).some(e=>e.src===src&&e.trusted&&e.type==='playing')
    },{src:sourceFor(track),duration:track.durationSecs,eventStart},{timeout:16000})
    const request=requests.slice(requestStart).find(r=>r.id===track.id&&r.size>44)
    assert.ok(request)
    assert.equal(request.sha,hash(media.get(sourceFor(track)).body.subarray(request.start,request.end+1)))
    return p.evaluate(()=>{const a=document.querySelector('aside.audio-player-bar audio');return{seconds:a.currentTime,bytes:a.webkitAudioDecodedByteCount,duration:a.duration}})
   }
   const waitQueue=ids=>p.waitForFunction(ids=>JSON.stringify(JSON.parse(localStorage.getItem('kinora.audio_queue.v1')||'[]').map(t=>t.id))===JSON.stringify(ids),ids)

   await navigate()
   await panel.getByRole('button',{name:'Play '+first.title,exact:true}).waitFor()
   const original=await snapshot()
   assert.deepEqual(original,{owner:null,guest:null,manual,video})
   if(baseline){
    await panel.getByRole('button',{name:'Playlists',exact:true}).waitFor()
    assert.equal(await features.count(),0)
    assert.deepEqual(requests,[])
    assert.deepEqual(errors,[])
    await shot('baseline-no-smart-action')
    observations.push({width,baselineNoSmartAction:true,manualUnchanged:true})
    continue
   }

   await hit(features)
   await smart.waitFor()
   await selectNext('Playback order','album')
   await field('Smart playlist name').fill('Authored Smart Evening')
   await field('Contains').fill('indigo')
   await count(2)
   assert.deepEqual(await preview(),[first.title,second.title])
   await disabled('Play smart playlist')
   assert.deepEqual(requests,[])
   await p.evaluate(()=>{window.smart243.deny=true})
   await hit(button('Save smart playlist'))
   await smart.getByRole('alert').filter({hasText:/^Could not save changes\. Saved smart playlists have not changed\.$/}).waitFor()
   assert.equal(await p.evaluate(()=>window.smart243.refusals),1)
   assert.equal(await field('Contains').inputValue(),'indigo')
   assert.deepEqual(await snapshot(),original)
   await disabled('Play smart playlist')
   assert.deepEqual(requests,[])
   await shot('refused-draft')

   await p.evaluate(()=>{window.smart243.deny=false})
   await hit(button('Save smart playlist'))
   await savedMessage()
   const after=await snapshot()
   const saved=JSON.parse(after.owner)
   assert.equal(saved.version,1)
   assert.equal(saved.lists.length,1)
   const rule=saved.lists[0]
   assert.match(rule.id,/^sp_[a-z0-9-]+$/)
   assert.deepEqual(rule,{id:rule.id,name:'Authored Smart Evening',field:'artist',query:'indigo',sort:'album'})
   assert.equal(after.manual,manual)
   assert.equal(after.video,video)
   assert.equal(after.guest,null)
   assert.ok(!await button('Play smart playlist').isDisabled())

   await field('Contains').fill('nonmatching-authorized-control')
   await count(0)
   await disabled('Play smart playlist')
   assert.equal((await snapshot()).owner,after.owner)
   await hit(button('Save smart playlist'))
   await savedMessage()
   await count(0)
   await disabled('Play smart playlist')
   assert.deepEqual(requests,[])
   assert.equal(JSON.parse((await snapshot()).owner).lists[0].query,'nonmatching-authorized-control')
   await field('Contains').fill('indigo')
   await count(2)
   await disabled('Play smart playlist')
   await hit(button('Save smart playlist'))
   await savedMessage()
   assert.equal((await snapshot()).owner,after.owner)

   await p.reload()
   await hit(features)
   await smart.waitFor()
   await selectNext('Saved smart playlists',rule.id)
   await count(2)
   assert.deepEqual(await preview(),[first.title,second.title])
   assert.deepEqual(await snapshot(),after)
   await p.evaluate(()=>{window.smart243.refuseCatalogue=true})
   await hit(panel.getByRole('button',{name:'Refresh music catalogue',exact:true}))
   await smart.getByText('Local music availability could not be verified. Refresh the catalogue before playing.',{exact:true}).waitFor()
   await disabled('Play smart playlist')
   assert.equal(await smart.getByText(/matching tracks? in the checked index/).count(),0)
   assert.deepEqual(await snapshot(),after)
   await p.evaluate(()=>{window.smart243.refuseCatalogue=false})
   await hit(panel.getByRole('button',{name:'Refresh music catalogue',exact:true}))
   await count(2)
   assert.deepEqual(requests,[])
   await hit(button('Play smart playlist'))
   const firstDecode=await decode(first)
   await waitQueue([second.id,tail.id])
   await shot('first-exact-owner')
   const secondDecode=await decode(second)
   await waitQueue([tail.id])
   assert.ok((await p.evaluate(()=>window.smart243.events)).some(e=>e.type==='ended'&&e.trusted&&e.src===sourceFor(first)))
   assert.ok(requests.every(r=>r.id===first.id||r.id===second.id))
   const mediaBeforeGuest=requests.length

   await switchProfile(owner,guest)
   await bar.waitFor({state:'hidden'})
   await hit(features)
   await smart.waitFor()
   assert.equal(await field('Saved smart playlists').getByRole('option',{name:rule.name,exact:true}).count(),0)
   await disabled('Play smart playlist')
   await field('Smart playlist name').fill('Disposable Guest rule')
   await field('Contains').fill('indigo')
   await count(2)
   await hit(button('Save smart playlist'))
   await savedMessage()
   const twoProfiles=await snapshot()
   assert.equal(twoProfiles.owner,after.owner)
   assert.equal(JSON.parse(twoProfiles.guest).lists[0].name,'Disposable Guest rule')
   assert.equal(twoProfiles.manual,manual)
   assert.equal(twoProfiles.video,video)
   assert.equal(requests.length,mediaBeforeGuest)
   assert.deepEqual(await p.evaluate(()=>window.smart243.foreignCalls),[])

   await switchProfile(guest,owner)
   await p.goto(ui+'/settings/profiles')
   await hit(button('Delete profile '+guest.name,p))
   const confirm=p.getByRole('dialog',{name:'Delete household profile?',exact:true})
   await confirm.getByText(guest.name,{exact:true}).waitFor()
   await hit(button('Delete profile',confirm))
   await button('Delete profile '+guest.name,p).waitFor({state:'hidden'})
   await p.waitForFunction(({guest,k})=>!JSON.parse(localStorage.getItem('kinora.profiles.v1')||'[]').some(p=>p.id===guest)&&localStorage.getItem(k)===null,{guest:guest.id,k:keys.guest})
   const cleanup=await snapshot()
   assert.deepEqual(cleanup,{...after,guest:null})
   const deletedVaults=await p.evaluate(()=>window.smart243.clears)
   assert.deepEqual(deletedVaults,[{cmd:'clear_trakt_credentials',id:guest.id},{cmd:'clear_podcast_profile',id:guest.id}])
   await shot('guest-profile-cleared')

   await navigate()
   await hit(features)
   await selectNext('Saved smart playlists',rule.id)
   await hit(button('Delete smart playlist'))
   await hit(button('Keep smart playlist'))
   assert.equal((await snapshot()).owner,after.owner)
   await hit(button('Delete smart playlist'))
   await hit(button('Confirm smart playlist deletion'))
   await smart.getByRole('status').filter({hasText:/^Smart playlist deleted\.$/}).waitFor()
   const final=await snapshot()
   assert.deepEqual(JSON.parse(final.owner),{version:1,lists:[]})
   assert.equal(final.guest,null)
   assert.equal(final.manual,manual)
   assert.equal(final.video,video)
   assert.equal(new URL(p.url()).pathname,'/music')
   assert.deepEqual(await p.evaluate(()=>window.smart243.foreignCalls),[])
   assert.deepEqual(errors,[])
   assert.deepEqual(denied.filter(x=>x.resource!=='image'),[])
   // The prior smart acceptance remains complete and unchanged. Now test the
   // separate manual playlist authority on the same authored decoder fixtures.
   await navigate()
   const manualMode=panel.getByRole('button',{name:'Playlists',exact:true})
   await hit(manualMode)
   const manualSelect=panel.getByLabel('Your local playlists',{exact:true})
   await manualSelect.press('ArrowDown')
   if(await manualSelect.inputValue()!=='lp_authored243')await manualSelect.press('Enter')
   assert.equal(await manualSelect.inputValue(),'lp_authored243')
   await panel.getByRole('heading',{name:'Keep existing manual list',exact:true}).waitFor()
   const manualButton=name=>panel.getByRole('button',{name,exact:true})
   const nameField=panel.getByLabel('Playlist name',{exact:true})
   const replaced=JSON.stringify([{id:'lp_authored243',name:'Peer replacement',trackIds:[second.id,first.id,'la_missing243']}])
   const requestsBeforeManual=requests.length
   const eventsBeforeManual=await p.evaluate(()=>window.smart243.events.length)
   const queueBeforeManual=await p.evaluate(()=>localStorage.getItem('kinora.audio_queue.v1'))
   // Authored peer storage replacement only; never inject an application
   // command, call the playback callback, or manufacture a decoder receipt.
   await p.evaluate(({key,raw})=>localStorage.setItem(key,raw),{key:keys.manual,raw:replaced})
   await hit(manualButton('Play playlist'))
   await panel.getByRole('alert').filter({hasText:'Saved playlists changed. Reload them before editing or playing.'}).waitFor()
   assert.equal(await p.evaluate(()=>localStorage.getItem('kinora.audio_queue.v1')),queueBeforeManual)
   assert.equal(await p.evaluate(()=>window.smart243.events.length),eventsBeforeManual)
   assert.equal(requests.length,requestsBeforeManual)
   assert.equal((await snapshot()).manual,replaced)
   assert.ok(await manualButton('Play playlist').isDisabled())
   await shot('manual-stale-play-refused')
   await hit(manualButton('Reload saved playlists'))
   await panel.getByRole('heading',{name:'Peer replacement',exact:true}).waitFor()
   await panel.getByText(/1 unavailable\. Playback skips them/).waitFor()
   await nameField.fill('Stale rename')
   await p.evaluate(({key,raw})=>localStorage.setItem(key,raw),{key:keys.manual,raw:manual})
   await hit(manualButton('Save name'))
   await panel.getByRole('alert').filter({hasText:'Saved playlists changed. Reload them before editing or playing.'}).waitFor()
   assert.equal((await snapshot()).manual,manual)
   assert.equal(await p.evaluate(()=>localStorage.getItem('kinora.audio_queue.v1')),queueBeforeManual)
   await p.evaluate(({key,raw})=>localStorage.setItem(key,raw),{key:keys.manual,raw:replaced})
   await hit(manualButton('Reload saved playlists'))
   await panel.getByRole('heading',{name:'Peer replacement',exact:true}).waitFor()
   await p.evaluate(()=>{window.smart243.refuseCatalogue=true})
   await hit(manualButton('Refresh music catalogue'))
   await panel.getByText('Local music availability could not be verified. Refresh the catalogue before playing or adding tracks.',{exact:true}).waitFor()
   assert.ok(await manualButton('Play playlist').isDisabled())
   assert.equal(requests.length,requestsBeforeManual)
   await p.evaluate(()=>{window.smart243.refuseCatalogue=false})
   await hit(manualButton('Refresh music catalogue'))
   await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Play playlist'&&!e.disabled))
   const remainder=JSON.parse(queueBeforeManual||'[]').map(t=>t.id).filter(id=>id!==first.id&&id!==second.id)
   await hit(manualButton('Play playlist'))
   const manualSecondDecode=await decode(second,requestsBeforeManual,eventsBeforeManual)
   await p.waitForFunction(({src,start})=>window.smart243.events.slice(start).some(e=>e.trusted&&e.type==='playing'&&e.src===src),{src:sourceFor(second),start:eventsBeforeManual})
   assert.ok(requests.slice(requestsBeforeManual).some(row=>row.id===second.id&&row.size>44))
   await waitQueue([first.id,...remainder])
   await shot('manual-reloaded-exact-order')
   const manualFirstDecode=await decode(first,requestsBeforeManual,eventsBeforeManual)
   await p.waitForFunction(({src,start})=>window.smart243.events.slice(start).some(e=>e.trusted&&e.type==='playing'&&e.src===src),{src:sourceFor(first),start:eventsBeforeManual})
   assert.ok(requests.slice(requestsBeforeManual).some(row=>row.id===first.id&&row.size>44))
   await waitQueue(remainder)
   assert.deepEqual(await snapshot(),{...final,manual:replaced})
   assert.deepEqual(await p.evaluate(()=>window.smart243.foreignCalls),[])
   assert.deepEqual(errors,[])
   assert.deepEqual(denied.filter(x=>x.resource!=='image'),[])
   observations.push({width,refusalAndRetry:true,reload:true,noMatchAndUnknownBlocked:true,guestIsolated:true,guestProfilePurged:true,
    exactOwnerListDeleted:true,manualAndVideoIntact:true,firstDecode,secondDecode,
    manualStalePlayAndEditRefused:true,manualUnknownCatalogueBlocked:true,manualReloadedExactOrder:true,manualSecondDecode,manualFirstDecode,deniedImages:denied.length,requests})
  }finally{await ctx.close()}
 }
}finally{await browser.close()}
const report={revision,delta,index,product,baseline,scope:'Actual built app Music and Settings profile; authored PCM and native-shaped catalogue/guest cleanup only',observations}
await writeFile(path.join(evidence,'243-smart-playlists-receipt.json'),JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify(report))
