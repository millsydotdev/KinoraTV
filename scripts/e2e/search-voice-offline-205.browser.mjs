#!/usr/bin/env node
// #205 scoped real Search UI, authored native/speech boundary only. No microphone or platform speech service is used.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const hash=data=>createHash('sha256').update(data).digest('hex')
const delta=hash(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json']))
assert.equal(delta,process.env.KINORA_REVIEWED_DIFF_SHA??hash(''))
const sources={"src/lib/inputManager.ts":"86ab36f6a1329cf000500513682bb6d590a49423336f1c6d312e64ba8c1a2624","src/lib/remoteNav.ts":"9b5d0fa54d7a5b4fcff64ed6209b20292c9db52283122c71fc45a450265d72ad","src/components/VoiceSearchButton.tsx":"305a59958015d53c726b53ba36eadf7d6667e42db751605cd3c308cd033d6063","src/lib/voiceAndAgent.ts":"88ac42b9758d84d7219e38a95eb3a97a49548a521a937e7dc6802c750a1515e7","src/lib/overlayFocus.ts":"0b500ad3d21ece0d17e3890085591e4f25ca1a0d1e5192ced15b248f58be7bfb","src/components/VoiceSearchButton.css":"d1b4084686f44505bb2dab0d1df90a858e8ba810591a340af33709b3ae1d284d","src/lib/voiceCommand.ts":"799438de903e694fce2e9597c834644c7bd19f9ba1f1f73fd56bed90ded66c1a","src/screens/Search.tsx":"e0c26897f08994b260489dcb8685ac22edfacb4e3ea429dd9ac1176241cda359"}
for(const [file,expected] of Object.entries(sources))assert.equal(hash(await readFile(file)),expected,file)
const origin=new URL(process.env.KINORA_E2E_ORIGIN)
assert.equal(origin.protocol,'http:');assert.equal(origin.hostname,'127.0.0.1');assert.match(origin.origin,/^http:\/\/127\.0\.0\.1:\d+$/);assert.equal(origin.href,origin.origin+'/')
const index=hash(await readFile(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const probe=await fetch(origin,{redirect:'error'});assert.ok(probe.ok);assert.equal(hash(Buffer.from(await probe.arrayBuffer())),index)
const {version}=JSON.parse(await readFile('package.json','utf8'))
const evidence=process.env.KINORA_E2E_EVIDENCE_DIR;assert.ok(evidence);await mkdir(evidence,{recursive:true})
const req=createRequire(process.env.PW_REQUIRE);const {chromium}=req('playwright-core')
assert.ok(process.env.KINORA_CHROMIUM,'Qualified sandbox Chromium is mandatory')
const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.KINORA_CHROMIUM})
const widthOnly=Number(process.env.KINORA_205_WIDTH??0);assert.ok([0,1440,390].includes(widthOnly))
const observed=[]
try{
 for(const width of [1440,390].filter(w=>!widthOnly||w===widthOnly))for(const mode of ['offline','browser','browser-optout','unavailable','android-unavailable']){
  const touch=width===390,ui=mode.startsWith('browser')?origin.origin:'http://tauri.localhost'
  const ctx=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   const denied=[],errors=[]
   await ctx.route('**/*',async route=>{
    const u=new URL(route.request().url())
    if(u.origin===ui){
     const request=route.request()
     if(request.method()!=='GET'&&request.method()!=='HEAD'){
      denied.push({origin:u.origin,kind:'non-static method'});return route.abort()
     }
     const target=new URL(origin.origin+u.pathname+u.search)
     assert.equal(target.origin,origin.origin)
     // Do not follow even a first-party redirect in the request helper.
     // A browser-side continuation could otherwise leave the loopback gate.
     const response=await route.fetch({url:target.href,maxRedirects:0})
     if(response.url()!==target.href||(response.status()>=300&&response.status()<400)||response.headers().location){
      denied.push({origin:u.origin,kind:'local redirect refused'});return route.abort()
     }
     return route.fulfill({response})
    }
    if(u.protocol==='data:'||u.href.startsWith('blob:'+ui+'/'))return route.continue()
    denied.push({origin:u.origin,kind:route.request().resourceType()})
    return route.abort()
   })
   await ctx.addInitScript(({ui,mode,version})=>{
    if(location.origin!==ui)return
    const set=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
    if(localStorage.getItem('kinora.version.v1')===null)localStorage.setItem('kinora.version.v1',version)
    if(localStorage.getItem('kinora.active_profile.v1')===null)localStorage.setItem('kinora.active_profile.v1','default')
    set('kinora.profiles.v1',[{id:'default',name:'Authored Voice Owner',avatarColor:'#325697',avatarIcon:'user',isKids:false,createdAt:1}])
    set('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',soundFeedback:false,contextualGuidance:false})
    set('kinora.feature_flags.v1',{voiceSearch:true})
    set('kinora.ai_voice_config.v2.default',{microphoneEnabled:mode!=='browser-optout',spokenResponsesEnabled:false,voiceLanguage:'en-GB',providerKind:'none',providerEndpoint:'',providerModel:''})
    set('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    set('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,legacyConfigured:false})
    const trace=window.voice205={browserAborts:0,remoteBackKeys:[],nativeRequests:[],nativeCancels:[],supports:0,browserConstructs:0,browserStarts:0,unexpected:[],pending:new Map(),
      finishNative(id,text){const finish=trace.pending.get(id);if(!finish)throw Error('No exact authored speech request');trace.pending.delete(id);finish(text)},
      browser:null,late:null,beginBrowser(){if(!trace.browser)throw Error('No authored browser recognition');trace.browser.onstart?.()},
      saveLateBrowser(){const rec=trace.browser;if(!rec)throw Error('No authored browser recognition');trace.late={start:rec.onstart,result:rec.onresult,end:rec.onend}},
      finishLateBrowser(text){if(!trace.late)throw Error('No retired callbacks');trace.late.start?.();trace.late.result?.({resultIndex:0,results:[{isFinal:true,0:{transcript:text}}]});trace.late.end?.()},
      denyBrowser(){const rec=trace.browser;if(!rec)throw Error('No authored browser recognition');rec.onerror?.({error:'not-allowed'});rec.onend?.()},
      finishBrowser(text){const rec=trace.browser;if(!rec)throw Error('No authored browser recognition');rec.onresult?.({resultIndex:0,results:[{isFinal:true,0:{transcript:text}}]});rec.onend?.()}}
    // Deliberately prevent any real platform recognizer or microphone API.
    class FakeRecognition{
     constructor(){trace.browserConstructs++}
     start(){trace.browserStarts++;trace.browser=this}
     stop(){this.onend?.()}
     abort(){trace.browserAborts++}
    }
    Object.defineProperty(window,'SpeechRecognition',{value:FakeRecognition,configurable:true})
    Object.defineProperty(window,'webkitSpeechRecognition',{value:undefined,configurable:true})
    if(navigator.mediaDevices)Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{trace.unexpected.push('real microphone');throw Error('Microphone forbidden')},configurable:true})
    if(mode.startsWith('browser'))return
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 1},unregisterCallback(){},convertFileSrc:x=>x,
     async invoke(cmd,args={}){
      switch(cmd){
       case 'app_info':return {name:'Kinora',version,profile:'release',os:mode==='android-unavailable'?'android':'linux',arch:mode==='android-unavailable'?'aarch64':'x86_64',tauriVersion:'2.0.0'}
       case 'get_platform_mode':return {mode:'standalone',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
       case 'linux_speech_available':trace.supports++;return mode==='offline'
       case 'transcribe_linux_speech':
        if(mode!=='offline'||!Number.isInteger(args.sessionId)){trace.unexpected.push(cmd);throw Error('Unsupported authored speech request')}
        trace.nativeRequests.push(args.sessionId);return new Promise(resolve=>trace.pending.set(args.sessionId,resolve))
       case 'cancel_linux_speech':trace.nativeCancels.push(args.sessionId);return null
       case 'load_sources':return {sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
       case 'get_local_libraries':case 'get_downloads':case 'dvr_get_recordings':case 'dvr_get_rules':return []
       case 'get_local_media_catalogue':return {movies:[],series:[],music:[],totalMediaBytes:0}
       case 'plugin:event|listen':return 1
       case 'load_trakt_credentials':case 'load_podcast_profile':return null
       default:
        if(/^(open_stream|open_local_media_stream|fetch_feed_xml|scan_local_library|start_remote_server|set_platform_mode|save_sources)$/.test(cmd)){
         trace.unexpected.push(cmd);throw Error('Authored fixture refuses external or mutating command')
        }
        return null
      }
     }
    }
   },{ui,mode,version})
   const page=await ctx.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message))
   const hit=loc=>touch?loc.tap():loc.press('Enter')
   const shot=label=>page.screenshot({path:path.join(evidence,`${width}-${mode}-${label}.png`)})
   const trace=()=>page.evaluate(()=>({nativeRequests:window.voice205.nativeRequests,nativeCancels:window.voice205.nativeCancels,supports:window.voice205.supports,browserConstructs:window.voice205.browserConstructs,browserStarts:window.voice205.browserStarts,browserAborts:window.voice205.browserAborts,remoteBackKeys:window.voice205.remoteBackKeys,unexpected:window.voice205.unexpected}))
   await page.goto(ui+'/search')
   // The trigger and the in-panel cancel control can share an accessible
   // name while busy. Assert the trigger's current action and operate the
   // distinct in-panel control without guessing by element order.
   const cancelCapture=page.locator('[data-voice-interaction="active"][role="status"]').getByRole('button',{name:'Cancel voice input',exact:true})
   const mic=page.getByRole('button',{name:'Search by voice',exact:true})
   const input=page.getByRole('searchbox',{name:'Search the catalogue and guide',exact:true})
   await mic.waitFor();await input.waitFor()
   const micBox=await mic.boundingBox();assert.ok(micBox&&micBox.width>=44&&micBox.height>=44,'actual microphone hit target must be at least 44px')
   if(mode==='offline'){
    await page.waitForFunction(()=>document.querySelector('.voice-search-btn')?.title==='Search with offline voice')
    assert.deepEqual((await trace()).nativeRequests,[])
    await hit(mic)
    await page.getByRole('status').filter({hasText:'Offline voice capture requested'}).waitFor()
    await page.waitForFunction(()=>window.voice205.nativeRequests.length===1)
    const first=(await trace()).nativeRequests[0]
    await shot('held-native-request')
    await hit(cancelCapture)
    assert.equal(await mic.evaluate(e=>document.activeElement===e),true)
    await page.waitForFunction(id=>window.voice205.nativeCancels.includes(id),first)
    await page.evaluate(id=>window.voice205.finishNative(id,'search for retired authored result'),first)
    assert.equal(await input.inputValue(),'')
    await hit(mic)
    await page.waitForFunction(()=>window.voice205.nativeRequests.length===2)
    const next=(await trace()).nativeRequests[1]
    assert.notEqual(first,next)
    await page.evaluate(id=>window.voice205.finishNative(id,'search for authored offline result'),next)
    await page.waitForURL(u=>u.searchParams.get('q')==='authored offline result')
    assert.equal(await input.inputValue(),'authored offline result')
    const value=await trace();assert.deepEqual(value.nativeCancels,[first]);assert.equal(value.browserConstructs,0);assert.equal(value.browserStarts,0)
    await shot('terminal-native-shaped-result')
   }else if(mode==='browser'){
    await hit(mic)
    const consent=page.getByRole('group',{name:'Browser voice recognition consent',exact:true})
    await consent.getByText(/may send microphone audio/).waitFor()
    assert.equal((await trace()).browserStarts,0)
    assert.equal(await consent.getAttribute('id'),'voice-browser-consent')
    assert.equal(await page.getByRole('button',{name:'Dismiss browser voice consent',exact:true}).getAttribute('aria-controls'),await consent.getAttribute('id'))
    await shot('explicit-browser-consent')
    await hit(consent.getByRole('button',{name:'Use typed search instead',exact:true}))
    assert.equal(await input.evaluate(e=>document.activeElement===e),true)
    assert.equal((await trace()).browserStarts,0)
    await input.fill('authored typed fallback');await input.press('Enter')
    await page.waitForURL(u=>u.searchParams.get('q')==='authored typed fallback')
    const requestBrowser=async count=>{
     await hit(mic);await hit(consent.getByRole('button',{name:'Use browser recognition',exact:true}))
     await page.waitForFunction(count=>window.voice205.browserStarts===count,count)
     await page.getByRole('status').filter({hasText:'Browser voice capture requested'}).waitFor()
     assert.equal(await page.getByRole('button',{name:'Cancel voice input',exact:true}).and(page.locator('.voice-search-btn')).getAttribute('aria-busy'),'true')
    }
    await requestBrowser(1)
    await shot('browser-request-pending')
    await page.evaluate(()=>window.voice205.saveLateBrowser())
    await hit(cancelCapture)
    assert.equal(await mic.evaluate(e=>document.activeElement===e),true)
    await page.evaluate(()=>window.voice205.finishLateBrowser('search for cancelled browser input'))
    assert.equal(await input.inputValue(),'authored typed fallback')
    await requestBrowser(2)
    await page.evaluate(()=>window.voice205.finishBrowser('search for early terminal'))
    await page.getByRole('alert').filter({hasText:'Voice recognition did not complete'}).waitFor()
    assert.equal(await mic.getAttribute('aria-busy'),'false')
    assert.equal(await input.inputValue(),'authored typed fallback')
    await requestBrowser(3)
    await page.evaluate(()=>window.voice205.beginBrowser())
    await page.getByRole('status').filter({hasText:'Listening...'}).waitFor()
    await page.evaluate(()=>window.voice205.finishBrowser('search for authored browser result'))
    await page.waitForURL(u=>u.searchParams.get('q')==='authored browser result')
    assert.equal((await trace()).browserStarts,3)
    await shot('mock-browser-terminal')
    await requestBrowser(4)
    await page.evaluate(()=>window.voice205.denyBrowser())
    await page.getByRole('alert').filter({hasText:'Voice access was denied. Check browser microphone permission.'}).waitFor()
    assert.equal(await input.inputValue(),'authored browser result')
    await requestBrowser(5)
    await page.evaluate(()=>{window.voice205.beginBrowser();window.voice205.finishBrowser('open movies')})
    const review=page.getByRole('group',{name:'Review voice command',exact:true})
    await review.getByText('open movies',{exact:true}).waitFor()
    assert.equal(new URL(page.url()).pathname,'/search')
    assert.equal(await review.getAttribute('id'),'voice-command-review')
    assert.equal(await page.getByRole('button',{name:'Dismiss voice command review',exact:true}).getAttribute('aria-controls'),await review.getAttribute('id'))
    await shot('non-search-review')
    if(touch)await hit(review.getByRole('button',{name:'Cancel voice command',exact:true}))
    else {await review.getByRole('button',{name:'Run voice command',exact:true}).focus();await page.keyboard.press('Escape')}
    assert.equal(new URL(page.url()).pathname,'/search')
    assert.equal(await mic.evaluate(e=>document.activeElement===e),true)
    // Actual Chromium hardware-key proxy through the app's shared remote
    // mapping, not dispatchEvent('Escape') or a substituted controller.
    // CDP supports the native BrowserBack DOM key even when Playwright's
    // keyboard-name table has no corresponding media key.
    await page.evaluate(()=>{
      window.addEventListener('keydown',event=>{
        if(event.key==='BrowserBack')queueMicrotask(()=>window.voice205.remoteBackKeys.push({key:event.key,code:event.code,trusted:event.isTrusted,prevented:event.defaultPrevented}))
      },true)
    })
    const client=await ctx.newCDPSession(page)
    const remoteBack=async locator=>{
      const previous=await trace()
      const before=page.url()
      await locator.focus()
      const active=await locator.evaluate(e=>document.activeElement===e)
      assert.equal(active,true,'remote Back proxy must target the real current control')
      const key={key:'BrowserBack',code:'BrowserBack',windowsVirtualKeyCode:166,nativeVirtualKeyCode:166}
      await client.send('Input.dispatchKeyEvent',{type:'rawKeyDown',...key})
      await client.send('Input.dispatchKeyEvent',{type:'keyUp',...key})
      await page.waitForFunction(count=>window.voice205.remoteBackKeys.length===count,previous.remoteBackKeys.length+1)
      const receipt=(await trace()).remoteBackKeys.at(-1)
      assert.deepEqual(receipt,{key:'BrowserBack',code:'BrowserBack',trusted:true,prevented:true})
      assert.equal(page.url(),before,'Shared Back must not navigate history while voice owns the foreground')
      assert.equal(await mic.evaluate(e=>document.activeElement===e),true)
      assert.equal(await page.locator('[data-voice-interaction="active"]').count(),0)
    }
    try {
      await hit(mic)
      await consent.getByText(/may send microphone audio/).waitFor()
      await remoteBack(consent.getByRole('button',{name:'Use browser recognition',exact:true}))
      assert.equal((await trace()).browserStarts,5)
      await shot('shared-back-consent-retired')
      await requestBrowser(6)
      await page.evaluate(()=>window.voice205.saveLateBrowser())
      const beforeAbort=(await trace()).browserAborts
      await remoteBack(cancelCapture)
      assert.equal((await trace()).browserAborts,beforeAbort+1)
      assert.equal(await mic.getAttribute('aria-busy'),'false')
      await page.evaluate(()=>window.voice205.finishLateBrowser('search for retired remote back result'))
      assert.equal(await input.inputValue(),'authored browser result')
      assert.equal(new URL(page.url()).searchParams.get('q'),'authored browser result')
      await shot('shared-back-active-capture-retired')
      await requestBrowser(7)
      await page.evaluate(()=>{window.voice205.beginBrowser();window.voice205.finishBrowser('open movies')})
      await review.getByText('open movies',{exact:true}).waitFor()
      await remoteBack(review.getByRole('button',{name:'Run voice command',exact:true}))
      assert.equal(await review.count(),0)
      assert.equal(new URL(page.url()).pathname,'/search')
      assert.equal((await trace()).remoteBackKeys.length,3)
      await shot('shared-back-review-retired')
    } finally {await client.detach()}
    await requestBrowser(8)
    await page.evaluate(()=>{window.voice205.beginBrowser();window.voice205.finishBrowser('open movies')})
    await review.getByText('open movies',{exact:true}).waitFor()
    assert.equal(new URL(page.url()).pathname,'/search')
    await hit(review.getByRole('button',{name:'Run voice command',exact:true}))
    await page.waitForURL(u=>u.pathname==='/movies')
    assert.equal((await trace()).browserStarts,8)
    await shot('confirmed-non-search-navigation')
   }else if(mode==='browser-optout'){
    await hit(mic)
    await page.getByRole('alert').filter({hasText:'Enable microphone access in Settings before using voice search'}).waitFor()
    assert.equal((await trace()).browserStarts,0)
    assert.equal(await page.getByRole('group',{name:'Browser voice recognition consent',exact:true}).count(),0)
    await shot('profile-opt-out')
    await input.fill('authored opt-out typed fallback');await input.press('Enter')
    await page.waitForURL(u=>u.searchParams.get('q')==='authored opt-out typed fallback')
    assert.equal((await trace()).browserStarts,0)
   }else if(mode==='android-unavailable'){
    await page.waitForFunction(()=>document.querySelector('.voice-search-btn')?.title==='Voice search unavailable')
    await hit(mic)
    await page.getByRole('alert').filter({hasText:'unavailable in this Android build'}).waitFor()
    const value=await trace();assert.equal(value.supports,0);assert.equal(value.browserConstructs,0);assert.equal(value.browserStarts,0);assert.deepEqual(value.nativeRequests,[])
    await shot('android-no-admitted-microphone')
    await input.fill('authored android typed fallback');await input.press('Enter')
    await page.waitForURL(u=>u.searchParams.get('q')==='authored android typed fallback')
   }else{
    await page.waitForFunction(()=>document.querySelector('.voice-search-btn')?.title==='Voice search unavailable')
    await hit(mic)
    await page.getByRole('alert').filter({hasText:'Type your search instead.'}).waitFor()
    const value=await trace();assert.ok(value.supports>0);assert.equal(value.browserConstructs,0);assert.equal(value.browserStarts,0);assert.deepEqual(value.nativeRequests,[])
    await input.fill('authored unavailable fallback');await input.press('Enter')
    await page.waitForURL(u=>u.searchParams.get('q')==='authored unavailable fallback')
    await shot('unavailable-typed-fallback')
   }
   const value=await trace()
   assert.deepEqual(value.unexpected,[]);assert.deepEqual(denied,[]);assert.deepEqual(errors,[])
   observed.push({width,mode,...value})
  }finally{await ctx.close()}
 }
}finally{await browser.close()}
const report={revision,delta,index,sources,scope:'Actual built Search UI and real browser interactions with authored speech/IPC fixtures only; no physical microphone, OS speech recognition, network speech service or external AI used.',observed}
await writeFile(path.join(evidence,'205-search-voice-receipt.json'),JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify(report))
