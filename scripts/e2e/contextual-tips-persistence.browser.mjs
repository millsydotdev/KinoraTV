// Run against the local production preview using disposable profile storage.
// The failed playlist is authored locally; no provider or source URL is contacted.
// KINORA_188_EXPECT_RED=1 verifies the known optimistic behavior on the old build.
import assert from 'node:assert/strict'
import path from 'node:path'
import {readFileSync, mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('../../',import.meta.url))
const appVersion=JSON.parse(readFileSync(new URL('../../package.json',import.meta.url),'utf8')).version
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),process.env.KINORA_E2E_EXPECTED_SHA)
const sourceDiff=execFileSync('git',['diff','--binary','HEAD','--','src','scripts/e2e/contextual-tips-persistence.browser.mjs'],{cwd:root})
assert.equal(sha(sourceDiff),process.env.KINORA_REVIEWED_DIFF_SHA??sha(''))
const evidence=process.env.KINORA_E2E_EVIDENCE_DIR
if(evidence)mkdirSync(evidence,{recursive:true})
const capture=async(p,width,label)=>{if(evidence)await p.screenshot({path:path.join(evidence,width+'-'+label+'.png'),animations:'disabled'})}
import {pathToFileURL} from 'node:url'
const origin=new URL(process.env.KINORA_E2E_ORIGIN??'http://127.0.0.1:4191').origin
assert.equal(new URL(origin).hostname,'127.0.0.1')
const served=await fetch(origin+'/help')
assert.equal(served.status,200)
assert.deepEqual(Buffer.from(await served.arrayBuffer()),readFileSync(path.join(root,'dist/index.html')))
const tipFirst='Start with a playlist you already have permission to use. You can skip this step and connect a source later. Opening Help saves your setup position first.'
const tipBooks='Open a local book here without connecting an online catalogue. To browse an OPDS address, use the desktop app.'
const tipMaterial='Start with a material preset, then adjust just the surface you want. A surface override can inherit again when you reset that property. Requested effects may differ from rendered effects.'
const tipRelease="Open What's New to review changes for your installed version. Development snapshots are not published releases, and feature tours start only when you choose them."

const tools=path.resolve(process.env.KINORA_BROWSER_TOOLS??'../.kinora-browser-tools/node_modules')
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/index.js')))).default
const expectRed=process.env.KINORA_188_EXPECT_RED==='1'
const b=await chromium.launch({headless:true,args:bin?.args,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
try{
for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
 const c=await b.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 const p=await c.newPage();p.setDefaultTimeout(9000)
 try{
  let playlistRequests=0
  await c.route('**/*',r=>{
   const url=new URL(r.request().url())
   if(url.hostname==='source-fixture.invalid')playlistRequests++
   return url.origin===origin?r.continue():r.abort()
  })
  await p.addInitScript(version=>{
   if(localStorage.getItem('qa-188-initialized'))return
   localStorage.setItem('qa-188-initialized','yes')
   localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Context QA owner',isKids:false,avatarIcon:'user',avatarColor:'#0b7d74',createdAt:1}]))
   localStorage.setItem('kinora.active_profile.v1','default')
   localStorage.setItem('kinora.version.v1',version)
   localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:false,contextualGuidance:true,refreshSchedule:'manual'}))
   localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
   localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
  },appVersion)
  const hit=async l=>touch?l.tap():l.press((await l.getAttribute('type'))==='checkbox'?'Space':'Enter')
  const libTip='If you’re browsing first, save one title to your watchlist. There is no need to connect a folder to use the watchlist.'
  const sourceTip='Start with channels if you want to watch Live TV. A programme guide supplies schedule information, not channels.'
  async function checkContext(on){
   await p.goto(origin+'/library')
   await p.getByRole('heading',{name:'Your library is empty',exact:true}).waitFor()
   await p.getByRole('link',{name:'Manage local folders',exact:true}).waitFor()
   await p.getByText(libTip,{exact:true}).waitFor({state:on?'visible':'hidden'})
   if(!expectRed)await capture(p,width,'library-'+on)
   await p.goto(origin+'/sources')
   await p.getByRole('heading',{name:'No sources yet',exact:true}).waitFor()
   await p.getByRole('link',{name:'Add Source',exact:true}).last().waitFor()
   await p.getByText(sourceTip,{exact:true}).waitFor({state:on?'visible':'hidden'})
   if(expectRed)return
   await capture(p,width,'sources-'+on)
   await p.goto(origin+'/books')
   await p.getByRole('button',{name:'Open a local book',exact:true}).waitFor()
   await p.getByText('Browser preview cannot fetch OPDS catalogue addresses. Catalogue browsing is available in the Kinora desktop app.',{exact:true}).waitFor()
   await p.getByText(tipBooks,{exact:true}).waitFor({state:on?'visible':'hidden'})
   await capture(p,width,'books-'+on)
   await p.goto(origin+'/settings/appearance')
   const customize=p.locator('details.appearance-customize')
   await customize.waitFor()
   if(!await customize.evaluate(el=>el.open))await hit(customize.locator(':scope > summary'))
   const material=p.locator('#set-material-glass')
   await material.waitFor()
   if(!await material.evaluate(el=>el.open))await hit(material.locator(':scope > summary'))
   await material.locator('#material-preset').waitFor()
   await material.getByText(tipMaterial,{exact:true}).waitFor({state:on?'visible':'hidden'})
   await capture(p,width,'material-'+on)
   await p.goto(origin+'/settings/about')
   await p.getByRole('button',{name:/^What's New in v/}).waitFor()
   await p.getByText(tipRelease,{exact:true}).waitFor({state:on?'visible':'hidden'})
   const currentRelease=JSON.parse(readFileSync(path.join(root,'src/data/changelog.json'),'utf8')).releases.find(r=>r.version===appVersion)
   const maturity={development:'Development',stable:'Stable',prerelease:'Prerelease'}[currentRelease?.channel]??'Unverified'
   await p.getByText(new RegExp('Release maturity: '+maturity+'\\.')).waitFor()
   if(on){const tipLink=p.locator('aside.contextual-tip').filter({hasText:tipRelease}).getByRole('link',{name:'Help & Learning',exact:true});assert.ok(await tipLink.evaluate(link=>getComputedStyle(link).textDecorationLine.includes('underline')));assert.ok((await tipLink.boundingBox()).height>=44)}
   assert.equal(await p.locator('.guided-tour-callout').count(),0)
   await capture(p,width,'release-'+on)
  }
  await checkContext(true)
  await p.goto(origin+'/help')
  const box=p.getByRole('checkbox',{name:'Show contextual tips',exact:true})
  const error=p.getByRole('alert').getByText('Could not save your tips setting. Check storage and try again.',{exact:true})
  const savedValue=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')).contextualGuidance)
  assert.equal(await box.isChecked(),true)
  await p.evaluate(()=>{
   const save=Storage.prototype.setItem
   window.end188Refusal=()=>{Storage.prototype.setItem=save}
   Storage.prototype.setItem=function(k,v){
    if(this===localStorage&&k==='kinora.prefs.v2'&&JSON.parse(v).contextualGuidance===false)throw new DOMException('fixture refusal','QuotaExceededError')
    return save.call(this,k,v)
   }
  })
  await hit(box)
  assert.equal(await savedValue(),true)
  if(expectRed){
   await p.waitForFunction(()=>document.querySelector('.help-contextual-guidance input')?.checked===false)
   assert.equal(await error.count(),0)
   await p.reload();await box.waitFor()
   assert.equal(await box.isChecked(),true,'refused optimistic state disappeared')
  }else{
   await error.waitFor()
   assert.equal(await box.isChecked(),true)
   if(!touch)assert.equal(await box.evaluate(el=>el===document.activeElement),true,'refused tip preference preserves keyboard focus')
   assert.equal(await box.getAttribute('aria-describedby'),'help-contextual-guidance-error')
   await p.evaluate(()=>window.end188Refusal())
   await hit(box)
   await error.waitFor({state:'hidden'})
   assert.equal(await box.isChecked(),false)
   if(!touch)assert.equal(await box.evaluate(el=>el===document.activeElement),true,'dismiss tips without moving focus')
   assert.equal(await savedValue(),false)
   await checkContext(false)
   // Authored saved failure, no real network activity. The operational alert and recovery
   // action must remain while only its optional explanatory tip follows the preference.
   await p.evaluate(()=>{
    localStorage.setItem('kinora.browser_playlists.v1',JSON.stringify([{
     id:'qa-188-failed',name:'Authored failed playlist',origin:'url',
     url:'https://source-fixture.invalid/lineup.m3u',label:'https://source-fixture.invalid/…',
     addedAt:1,status:'failed',op:1,lastAttempt:1,lastSuccess:null,channels:[],entries:[],
     skipped:0,duplicates:0,warnings:[],error:'The authored playlist check timed out.'
    }]))
   })
   const failedTip='Check whether this playlist still opens at its original location before refreshing it again.'
   const failureDetails=async(on)=>{
    await p.goto(origin+'/sources')
    await hit(p.getByRole('button',{name:/^Authored failed playlist, .*Open details$/}))
    const dialog=p.getByRole('dialog',{name:'Authored failed playlist',exact:true})
    await dialog.getByRole('alert').getByText('The authored playlist check timed out.',{exact:true}).waitFor()
    await dialog.getByRole('button',{name:'Refresh now',exact:true}).waitFor()
    await dialog.getByText(failedTip,{exact:true}).waitFor({state:on?'visible':'hidden'})
    await capture(p,width,'error-'+on)
   }
   await failureDetails(false)
   await p.goto(origin+'/help')
   assert.equal(await box.isChecked(),false)
   await hit(box);assert.equal(await savedValue(),true)
   if(!touch)assert.equal(await box.evaluate(el=>el===document.activeElement),true,'restore tips without moving focus')
   await failureDetails(true)
   assert.equal(playlistRequests,0)
   await p.goto(origin+'/help')
   assert.equal(await box.isChecked(),true)
   await p.getByRole('searchbox',{name:'Search Help and Learning',exact:true}).waitFor()
   await hit(p.getByRole('button',{name:'Guided tour: Appearance and accessibility',exact:true}))
   await p.waitForURL(u=>u.pathname==='/settings/appearance')
   await p.getByRole('heading',{name:'Choose a coordinated look',exact:true}).waitFor()
  }
  console.log(JSON.stringify({width,scope:'188 interaction optional contextual Help/Sources/Library',expected:expectRed?'known RED':'GREEN'}))
 }catch(error){const failed=c.pages()[0];if(failed){console.error("FAILED URL",failed.url());try{await capture(failed,width,"failure-"+Date.now());console.error((await failed.locator("body").innerText()).slice(0,5000))}catch{}}throw error}finally{await c.close()}
}
if(!expectRed){
 // Fresh owner: genuine first-run UI. This does not set the current step directly.
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
  for(const on of [true,false]){
   const c=await b.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
   try{
    const p=await c.newPage();p.setDefaultTimeout(9000)
    const offOrigin=[]
    await c.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();offOrigin.push(r.request().resourceType());return r.abort()})
    await c.addInitScript(({version,on})=>{
     if(localStorage.getItem('qa188-fresh'))return
     localStorage.setItem('qa188-fresh','yes')
     localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'First use QA',isKids:false,avatarIcon:'user',avatarColor:'#0b7d74',createdAt:1}]))
     localStorage.setItem('kinora.active_profile.v1','default')
     localStorage.setItem('kinora.version.v1',version)
     localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:false,contextualGuidance:on,refreshSchedule:'manual',soundFeedback:false}))
     localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
    },{version:appVersion,on})
    const hit=l=>touch?l.tap():l.press('Enter')
    await p.goto(origin+'/setup')
    await p.getByRole('heading',{name:'Welcome to Kinora',exact:true}).waitFor()
    const tv=p.locator('.setup-interests').getByRole('button',{name:'Live TV',exact:true})
    if(await tv.getAttribute('aria-pressed')!=='true')await hit(tv)
    await hit(p.getByRole('button',{name:'Easy Setup',exact:true}))
    await p.getByRole('heading',{name:'Add your channel source',exact:true}).waitFor()
    await p.getByText('This needs the desktop app',{exact:true}).waitFor()
    await p.getByText(tipFirst,{exact:true}).waitFor({state:on?'visible':'hidden'})
    assert.equal(await p.getByRole('button',{name:'Add Playlist',exact:true}).count(),0)
    await capture(p,width,'first-use-'+on)
    if(on){
     const tip=p.locator('aside.contextual-tip').filter({hasText:tipFirst})
     await hit(tip.getByRole('link',{name:'Help & Learning',exact:true}))
     await p.waitForURL(u=>u.pathname==='/help')
     await p.getByRole('searchbox',{name:'Search Help and Learning',exact:true}).waitFor()
     const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('kinora.onboarding.v2')))
     assert.equal(saved.status,'paused')
     assert.equal(saved.step,'channels')
     assert.equal(saved.completedSteps.includes('channels'),false)
    }
    assert.equal(offOrigin.filter(kind=>kind!=='image').length,0)
   }catch(error){const failed=c.pages()[0];if(failed){console.error("FAILED URL",failed.url());try{await capture(failed,width,"failure-"+Date.now());console.error((await failed.locator("body").innerText()).slice(0,5000))}catch{}}throw error}finally{await c.close()}
  }
 }
 // Real video decoder proof. The only media is Kinora's existing silent
 // first-party Lab clip, remuxed without changing any video packet. No audio
 // is authored or fetched. Verify packet payloads before the browser starts.
 const source=path.join(root,'src/components/prism-controls/assets/lab-motion-owned.webm')
 const file=process.env.KINORA_188_VIDEO_FIXTURE
 const expected=process.env.KINORA_188_VIDEO_SHA256
 assert.ok(file&&expected&&/^[a-f0-9]{64}$/.test(expected),'Provide the existing silent Lab video repeat and exact digest')
 assert.equal(sha(readFileSync(source)),'378f197f641c5b6fc0163e8c69ba8c4147f726da4e6063236a2f4945d6f5e93b')
 const packets=path=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v','-show_packets','-show_data_hash','sha256','-show_entries','packet=data_hash','-of','json',path],{encoding:'utf8'})).packets.map(row=>row.data_hash)
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,codec_type:format=duration','-of','json',file],{encoding:'utf8'}))
 assert.deepEqual(probe.streams,[{codec_name:'vp9',codec_type:'video'}])
 const duration=Number(probe.format.duration)
 assert.equal(duration,40,'exact repeated silent clip duration')
 const original=packets(source)
 assert.deepEqual(packets(file),Array.from({length:16},()=>original).flat(),'every video packet must be copied from the first-party fixture')
 const clip=readFileSync(file)
 assert.equal(sha(clip),expected)
 const videoPath='/qa188-existing-lab-repeat.webm'
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]){
  const c=await b.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
  try{
   const p=await c.newPage();p.setDefaultTimeout(9000)
   const requests=[],errors=[]
   p.on('pageerror',e=>errors.push(String(e)))
   await c.route('**/*',async r=>{
    const u=new URL(r.request().url())
    if(u.origin!==origin)return r.abort()
    if(u.pathname!==videoPath)return r.continue()
    const range=r.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/)
    const lo=Number(range?.[1]??0),hi=Math.min(clip.length-1,Number(range?.[2]||clip.length-1))
    const headers={'Content-Type':'video/webm','Accept-Ranges':'bytes','Cache-Control':'no-store'}
    if(lo>hi)return r.fulfill({status:416,headers:{...headers,'Content-Range':'bytes */'+clip.length}})
    const body=clip.subarray(lo,hi+1)
    requests.push({start:lo,end:hi,sha:sha(body)})
    return r.fulfill({status:range?206:200,headers:{...headers,...(range?{'Content-Range':'bytes '+lo+'-'+hi+'/'+clip.length}:{})},body})
   })
   // Native-shaped catalogue admission only; this is Chromium, not native
   // package playback. The production player owns the genuine decoder.
   await c.addInitScript(({version,origin,videoPath,duration,fileSizeBytes})=>{
    if(!localStorage.getItem('qa188-video')){
     localStorage.setItem('qa188-video','yes')
     localStorage.setItem('kinora.profiles.v1',JSON.stringify([{id:'default',name:'Playback QA',isKids:false,avatarIcon:'user',avatarColor:'#0b7d74',createdAt:1}]))
     localStorage.setItem('kinora.active_profile.v1','default')
     localStorage.setItem('kinora.version.v1',version)
     localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:false,contextualGuidance:true,refreshSchedule:'manual',soundFeedback:false,layoutMode:'standard'}))
     localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:['films'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
     localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
    }
    const id='lm_qa188motion'
    const library={id:'lib-qa188',name:'Kinora authored silent fixture',lastScannedAt:1,folders:['/fixture-owned/qa188'],mediaType:'movies',autoScan:false,scanIntervalHours:24}
    const catalogue={music:[],series:[],totalMediaBytes:fileSizeBytes,movies:[{id,libraryId:library.id,title:'Kinora authored motion test',filePath:'/fixture-owned/qa188/lab-motion-repeat.webm',year:null,edition:null,resolution:null,container:'webm',fileSizeBytes,durationSecs:duration,artPath:null,backdropPath:null,discoveredAt:1,modifiedAt:1}]}
    window.isTauri=true
    window.qa188={reads:[],streams:[],unexpected:[],mediaEvents:[]}
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    const originalFetch=window.fetch
    window.fetch=function(input,init){
     const raw=typeof input==='string'?input:input?.url??input?.href
     if(raw==='kstream://localhost/local/'+id+'/stream'){
      window.qa188.streams.push(id)
      return originalFetch.call(window,origin+videoPath,init)
     }
     if(raw?.startsWith('kstream://localhost/local/')){
      window.qa188.unexpected.push(raw)
      throw Error('Unexpected local fixture identity')
     }
     return originalFetch.call(window,input,init)
    }
    for(const type of ['playing','pause','ended','error','emptied'])document.addEventListener(type,event=>{
     if(event.target instanceof HTMLVideoElement && event.isTrusted)window.qa188.mediaEvents.push({type,at:event.target.currentTime,src:event.target.currentSrc})
    },true)
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
     async invoke(cmd,args){
      switch(cmd){
       case 'app_info':return{name:'Kinora',version,profile:'debug',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
       case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
       case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[]}
       case 'get_local_libraries':return[library]
       case 'get_local_media_catalogue':window.qa188.reads.push(cmd);return catalogue
       case 'check_local_media_changes':case 'dvr_get_recordings':case 'dvr_get_rules':case 'get_downloads':return[]
       case 'open_local_media_stream':case 'open_stream':case 'open_xtream_stream':
        window.qa188.unexpected.push(cmd);throw{code:'blocked',message:'Unexpected fixture stream authority'}
       default:return null
      }
     }
    }
   },{version:appVersion,origin,videoPath,duration,fileSizeBytes:clip.length})
   const hit=async l=>touch?l.tap():l.press((await l.getAttribute('type'))==='checkbox'?'Space':'Enter')
   const detail='/movies/'+encodeURIComponent('local-movie:lm_qa188motion')
   await p.goto(origin+detail)
   await p.getByRole('heading',{name:'Kinora authored motion test',exact:true}).waitFor()
   await hit(p.locator('.detail-hero .detail-actions').getByRole('link',{name:'Play',exact:true}))
   await p.waitForURL(u=>decodeURIComponent(u.pathname)==='/watch/local-movie:lm_qa188motion')
   await p.waitForFunction(()=>{
    const v=document.querySelector('.pip-video-element')
    if(!v||v.paused||v.readyState<2||v.currentTime<0.3||v.duration<30)return false
    window.qa188Decoder=v
    window.qa188StartEvent=window.qa188.mediaEvents.length
    return true
   })
   const advancing=async()=>{
    const at=await p.evaluate(()=>window.qa188Decoder.currentTime)
    await p.waitForFunction(at=>{const v=document.querySelector('.pip-dock-container video');return v===window.qa188Decoder&&!v.paused&&!v.ended&&v.currentTime>at+0.15},at)
   }
   await p.goBack()
   await p.getByRole('heading',{name:'Kinora authored motion test',exact:true}).waitFor()
   await p.getByRole('complementary',{name:'Picture-in-picture player',exact:true}).waitFor()
   await advancing()
   if(touch)await hit(p.getByRole('button',{name:'Open menu',exact:true}))
   await hit(p.locator('.sidebar a[href="/settings"]').filter({visible:true}).first())
   await p.waitForURL(u=>u.pathname.startsWith('/settings'))
   const mobile=p.getByRole('combobox',{name:'Settings category',exact:true})
   if(touch){await mobile.waitFor({state:'visible'});await mobile.selectOption('about')}
   else await hit(p.getByRole('navigation',{name:'Settings sub navigation'}).getByRole('button',{name:'About Kinora',exact:true}))
   await p.waitForURL(u=>u.pathname==='/settings/about')
   const tip=p.locator('aside.contextual-tip').filter({hasText:tipRelease})
   await tip.waitFor()
   assert.equal(await p.locator('.guided-tour-callout').count(),0)
   assert.equal(await p.locator('dialog[open]').count(),0)
   await advancing()
   const helpLink=tip.getByRole('link',{name:'Help & Learning',exact:true})
   await tip.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}))
   assert.ok(await helpLink.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}),'the real Help link must be in the visible viewport and not covered by PiP')
   await advancing()
   await capture(p,width,'tip-during-video')
   await hit(helpLink)
   await p.waitForURL(u=>u.pathname==='/help')
   await advancing()
   const box=p.getByRole('checkbox',{name:'Show contextual tips',exact:true})
   await hit(box);assert.equal(await box.isChecked(),false)
   if(!touch)assert.equal(await box.evaluate(el=>el===document.activeElement),true)
   await advancing()
   await hit(box);assert.equal(await box.isChecked(),true)
   if(!touch)assert.equal(await box.evaluate(el=>el===document.activeElement),true)
   await advancing()
   const observations=await p.evaluate(()=>({reads:window.qa188.reads,streams:window.qa188.streams,unexpected:window.qa188.unexpected,events:window.qa188.mediaEvents.slice(window.qa188StartEvent),time:window.qa188Decoder.currentTime}))
   assert.ok(observations.reads.length>0)
   assert.deepEqual([...new Set(observations.streams)],['lm_qa188motion'])
   assert.deepEqual(observations.unexpected,[])
   assert.ok(!observations.events.some(event=>['pause','ended','error','emptied'].includes(event.type)),'actual decoder must not be interrupted')
   assert.ok(requests.length>0,'browser decoder fetched exact existing fixture packets')
   assert.deepEqual(errors,[])
   await capture(p,width,'help-during-video')
   console.log(JSON.stringify({width,scope:'188 real Chromium video decoder continuity, native-shaped local catalogue only',sameDecoder:true,sourceSha:expected,requests:requests.length,...observations}))
  }catch(error){const failed=c.pages()[0];if(failed){console.error("FAILED URL",failed.url());try{await capture(failed,width,"failure-"+Date.now());console.error((await failed.locator("body").innerText()).slice(0,5000))}catch{}}throw error}finally{await c.close()}
 }
}
}finally{await b.close()}

