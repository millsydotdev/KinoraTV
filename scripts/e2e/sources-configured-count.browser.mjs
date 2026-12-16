#!/usr/bin/env node
// Original #239: configured names/count and active management route are not readiness.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const root = path.resolve(process.env.REPO || '')
const origin = new URL(process.env.KINORA_ORIGIN ?? 'http://invalid.invalid')
const dir = process.env.KINORA_E2E_EVIDENCE_DIR
const expected = process.env.KINORA_E2E_EXPECTED_SHA
const pw = process.env.PW_REQUIRE
assert.ok(origin.hostname === '127.0.0.1' && origin.protocol === 'http:' && origin.pathname === '/' && dir && expected && pw)
const git = (args) => execFileSync('git', args, { cwd: root })
const sha = (body) => createHash('sha256').update(body).digest('hex')
const head = git(['rev-parse','HEAD']).toString().trim()
assert.equal(head, expected)
const delta = sha(git(['diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json','vite.config.*']))
if (process.env.KINORA_REVIEWED_DIFF_SHA) assert.equal(delta, process.env.KINORA_REVIEWED_DIFF_SHA)
else assert.equal(git(['status','--porcelain','--untracked-files=no']).toString(), '')
const index = await readFile(path.join(root, 'dist/index.html'))
const fetched = new Uint8Array(await (await fetch(origin)).arrayBuffer())
assert.equal(sha(fetched), sha(index), 'exact built frontend was not served')
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const red = process.env.KINORA_239_COUNT_RED === '1'
const refreshAudit=process.env.KINORA_239_REFRESH
if(refreshAudit)assert.ok(!red && ['baseline','candidate'].includes(refreshAudit))
const sourceOwner=process.env.KINORA_189_SOURCES_OWNER==='1'
const tabsAudit=process.env.KINORA_151_SOURCES_TABS
if(tabsAudit)assert.ok(!red&&!refreshAudit&&!sourceOwner&&['baseline','candidate'].includes(tabsAudit))
assert.ok(!sourceOwner||(!red&&!refreshAudit))
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), red, refreshAudit, sourceOwner, tabsAudit, observations: [], failures: [] }


const guards={
 'src/screens/Sources.tsx':red?'dbba116c80f6b0fae88a41718142c7de1e2039b098c413ce456eb6e8cb2ddb74':'222daf74ab68ff637d65e702a3df4e86c95497bc69386688b6c436c76806da97',
 'src/lib/mediaServer/manager.ts':'e7139bc8bbc7d060a2454eeb702688d5f237adbf0a0024505d0f21d65a0d7deb',
}
if (red || process.env.KINORA_239_EXACT_HISTORIC === '1') for(const [file,hash] of Object.entries(guards))assert.equal(sha(await readFile(path.join(root,file))),hash,file)
report.actionSources=guards
const states=tabsAudit ? [
 {name:'routed-source-tabs',servers:0,sample:0,on:false,sharedTabs:true},
] : sourceOwner ? [
 {name:'shared-source-owner',nativeRefresh:'files',servers:0,sample:0,on:false},
] : refreshAudit ? [
 {name:'file-only',nativeRefresh:'files',servers:0,sample:0,on:false},
 {name:'mixed-bulk',nativeRefresh:'mixed',servers:0,sample:0,on:false},
] : [
 {name:'empty',servers:0,sample:0,on:true},
 {name:'server-only',servers:1,sample:0,on:true},
 {name:'saved-tools-off',servers:1,sample:0,on:false},
 {name:'sample-plus-server',servers:1,sample:1,on:true},
 {name:'sample-only',servers:0,sample:1,on:true},
]
const widthOnly=Number(process.env.KINORA_239_COUNT_WIDTH??0)
assert([0,1440,390].includes(widthOnly))
try{
 for(const [width,height] of [[1440,900],[390,844]].filter(([w])=>!widthOnly||widthOnly===w)) for(const s of states){
  const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),args:binary?.args,headless:true})
  const touch=width===390
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage()
  page.setDefaultTimeout(8500)
  const blocked=[],errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const hit=el=>touch?el.tap():el.press('Enter')
  const snap=label=>page.screenshot({path:path.join(dir,width+'-239-'+s.name+'-'+label+'.png'),animations:'disabled',timeout:5000})
  try{
   await ctx.route('**/*',r=>{
    const url=new URL(r.request().url())
    if(url.origin===origin.origin||url.protocol==='data:'||url.href.startsWith('blob:'+origin.origin+'/'))return r.continue()
    blocked.push({type:r.request().resourceType(),host:url.hostname})
    return r.abort()
   })
   await ctx.addInitScript(({version,s})=>{
    if(location.protocol!=='http:'||location.hostname!=='127.0.0.1'||localStorage.getItem('kinora.version.v1'))return
    const put=(k,v)=>localStorage.setItem(k,JSON.stringify(v))
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.feature_flags.v1',{mediaServers:s.on,...(s.sharedTabs?{sourceDiscovery:false}:{})})
    put('kinora.prefs.v2',{demoMode:s.sample>0,viewMode:'desktop',layoutMode:'standard',sidebarCollapsed:false,soundFeedback:false,refreshSchedule:'manual',contextualGuidance:false})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    put('kinora.media_servers.v1',s.servers?[{id:'fixture-239-instance',name:'Authored 239 Saved Media Server',serverType:'jellyfin',url:'https://server-239.fixture.invalid',authToken:'',libraries:[{id:'fixture-library',kind:'movies',name:'Film library',enabled:true}]}]:[])
    if(s.nativeRefresh){
     const started=Date.now()-60_000
     const saved={sources:[{id:'pl-file239',name:'Owned file lineup',origin:'file',url:null,label:'lineup.m3u',
      addedAt:started,lastSuccess:started,skipped:0,duplicates:0,channels:[
       {key:'tvg:file239',tvgId:'file239',name:'Owned local lineup item',group:'Fixture',chno:1}
      ]}],guides:[],mappings:[],xtreamSources:s.nativeRefresh==='mixed'?[false,true].map(enabled=>({
       id:enabled?'xt-enabled239':'xt-disabled239',name:enabled?'Owned enabled service':'Owned disabled service',addedAt:started,
       lastSuccess:null,movies:0,series:0,enabled,
      })):[]}
     const calls=window.sourceRefresh239={refresh:[],unexpected:[],writes:[]}
     window.isTauri=true
     window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
     window.__TAURI_INTERNALS__={
      metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
      transformCallback(){return 1},unregisterCallback(){},convertFileSrc:v=>v,
      async invoke(cmd,args){
       if(cmd==='load_sources')return saved
       if(cmd==='is_xtream_connected')return saved.xtreamSources.some(x=>x.id===args?.sourceId)
       if(cmd==='load_xtream_catalogue')return null
       if(cmd==='refresh_xtream'){
        calls.refresh.push(args?.sourceId)
        if(!saved.xtreamSources.some(x=>x.id===args?.sourceId))throw new Error('Unowned fixture source')
        return {movies:[],series:[]}
       }
       if(cmd==='app_info')return {name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
       if(cmd==='get_platform_mode')return {mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
       if(cmd==='plugin:event|listen')return 1
       if(cmd==='save_sources')calls.writes.push(cmd)
       if(['fetch_playlist','fetch_guide','open_stream','remove_source','remove_playlist','disconnect_xtream'].includes(cmd))calls.unexpected.push(cmd)
       return null
      }
     }
    }
    put('kinora.sources.v1',{sources:s.sample?[{id:'sample-239',name:'Illustrative 239 sample',kind:'m3u',url:'https://sample-239.fixture.invalid/placeholder',addedAt:1,lastChecked:null,status:'pending',streams:null,scan:null,history:[],refreshInterval:'manual'}]:[]})
   },{version,s})
   await page.goto(new URL('/sources?tab=active',origin).href)
   await page.getByRole('heading',{name:'Sources',exact:true}).waitFor()
   const read=()=>page.evaluate(()=>({
    saved:localStorage.getItem('kinora.media_servers.v1'),sample:localStorage.getItem('kinora.sources.v1'),
    pref:localStorage.getItem('kinora.prefs.v2'),flags:localStorage.getItem('kinora.feature_flags.v1'),
   }))
   if(s.nativeRefresh){
    const opener=page.getByRole('button',{name:/^Owned file lineup.*Open details$/})
    await opener.waitFor()
    const expectedCount=s.nativeRefresh==='mixed'?3:1
    await page.getByText('Configured sources: '+expectedCount,{exact:true}).waitFor()
    const bar=page.getByRole('region',{name:'Sources refresh controls',exact:true})
    const attempt=bar.getByText(/^Last refresh attempt:/)
    await bar.getByText('Last refresh attempt: Never',{exact:true}).waitFor()
    const refresh=bar.getByRole('button',{name:'Refresh all',exact:true})
    const facts=()=>page.evaluate(()=>({
     stamp:localStorage.getItem('kinora.refresh.last_at.v1'),
     calls:window.sourceRefresh239.refresh.slice(),
     unexpected:window.sourceRefresh239.unexpected.slice(),
    }))
    if(sourceOwner){
     await page.getByText('Configured sources: 1',{exact:true}).waitFor()
     let pickers=0
     page.on('filechooser',()=>{pickers++})
     const before=await read()
     const initial=await facts()
     const writeCount=()=>page.evaluate(()=>window.sourceRefresh239.writes.length)
     const initialWrites=await writeCount()
     const detail=page.getByRole('dialog',{name:'Owned file lineup',exact:true})
     const confirm=page.getByRole('dialog',{name:'Remove this source?',exact:true})
     const inspect=async (dialog,role)=>{
      await dialog.waitFor()
      await page.waitForFunction(()=>document.querySelectorAll('dialog:modal').length===1)
      const sampled=await dialog.evaluate((el,role)=>{
       const style=getComputedStyle(el), bounds=el.getBoundingClientRect()
       return {mount:el.tagName,topLayer:el.matches(':modal'),role:el.dataset.materialSurface,
        focus:el.contains(document.activeElement),paint:style.backgroundColor,
        opacity:style.getPropertyValue('--material-opacity-effective').trim(),
        roleOpacity:style.getPropertyValue('--material-'+role+'-opacity-effective').trim(),
        backdrop:getComputedStyle(el,'::backdrop').backgroundColor,
        scrollport:el.querySelector('.dialog-body')?.clientHeight,
        bounds:bounds.toJSON(),inner:{width:window.innerWidth,height:window.innerHeight}}
      },role)
      assert.equal(sampled.mount,'DIALOG')
      assert.equal(sampled.topLayer,true)
      assert.equal(sampled.focus,true)
      assert.equal(sampled.role,role)
      assert.ok(sampled.roleOpacity && sampled.paint && sampled.scrollport>0)
      assert.equal(sampled.opacity,sampled.roleOpacity)
      assert.notEqual(sampled.backdrop,'rgba(0, 0, 0, 0)')
      assert.ok(sampled.bounds.left>=-1 && sampled.bounds.top>=-1 &&
       sampled.bounds.right<=sampled.inner.width+1 && sampled.bounds.bottom<=sampled.inner.height+1)
      const surface=await opener.evaluate(el=>el.getBoundingClientRect().width)
      assert.ok(surface>0,'Underlying route remains laid out')
      if(!touch)for(const key of ['Tab','Shift+Tab','Tab']){
       await page.keyboard.press(key)
       assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)||document.activeElement===document.body),
        'A source overlay may not pass focus to the underneath route')
      }
      return sampled
     }
     await opener.focus()
     await hit(opener)
     const sheet=await inspect(detail,'drawer')
     const actions=detail.getByRole('group',{name:'Playlist actions',exact:true})
     await actions.getByRole('button',{name:'Choose the file again',exact:true}).waitFor()
     assert.equal(await actions.getByRole('button',{name:'Refresh now',exact:true}).count(),0)
     await detail.getByText('Playback not tested.',{exact:true}).waitFor()
     await snap('189-drawer')
     if(touch) await hit(detail.getByRole('button',{name:'Close',exact:true}))
     else await page.keyboard.press('Escape')
     await detail.waitFor({state:'hidden'})
     assert.ok(await opener.evaluate(el=>el===document.activeElement),'Source sheet returns to the actual row')
     await hit(opener)
     await detail.waitFor()
     await hit(actions.getByRole('button',{name:'Remove',exact:true}))
     await detail.waitFor({state:'hidden'})
     const decision=await inspect(confirm,'dialog')
     await snap('189-confirmation')
     await hit(confirm.getByRole('button',{name:'Keep it',exact:true}))
     await confirm.waitFor({state:'hidden'})
     assert.ok(await opener.evaluate(el=>el===document.activeElement),'Non-destructive decision returns to the actual row')
     assert.equal(await opener.count(),1,'Cancel retains the configured item')
     assert.equal(pickers,0)
     assert.equal(await writeCount(),initialWrites)
     assert.deepEqual(await read(),before)
     assert.deepEqual(await facts(),initial)
     assert.deepEqual(initial.unexpected,[])
     assert.deepEqual(blocked.filter(r=>r.type!=='image'),[])
     assert.deepEqual(errors,[])
     report.observations.push({width,state:s.name,sheet,decision,sourceRetained:true,noSourceWrites:true,pickers})
     continue
    }
    if(s.nativeRefresh==='files'){
     if(refreshAudit==='baseline'){
      await hit(refresh)
      await page.waitForFunction(()=>localStorage.getItem('kinora.refresh.last_at.v1')!==null)
      assert.notEqual(await attempt.innerText(),'Last refresh attempt: Never')
      assert.equal((await facts()).calls.length,0,'Old UI manufactured an attempt without any source request')
     }else{
      assert.equal(await refresh.isDisabled(),true)
      assert.equal((await facts()).stamp,null)
      assert.equal(await attempt.innerText(),'Last refresh attempt: Never')
      const schedule=bar.getByRole('combobox',{name:'Refresh Schedule'})
      await schedule.selectOption('4h')
      await bar.getByText('Next: No eligible sources',{exact:true}).waitFor()
      await schedule.selectOption('manual')
      await bar.getByText('Next: Manual',{exact:true}).waitFor()
      assert.equal((await facts()).stamp,null)
     }
    }else{
     const disabled=page.getByRole('button',{name:/^Owned disabled service, IPTV provider/})
     const enabled=page.getByRole('button',{name:/^Owned enabled service, IPTV provider/})
     await disabled.getByText('Disabled',{exact:true}).waitFor()
     await enabled.getByText('Credentials loaded',{exact:true}).waitFor()
     assert.equal(await refresh.isEnabled(),true)
     await hit(refresh)
     await page.waitForFunction(()=>localStorage.getItem('kinora.refresh.last_at.v1')!==null)
     assert.notEqual(await attempt.innerText(),'Last refresh attempt: Never')
     assert.deepEqual((await facts()).calls,refreshAudit==='baseline'?['xt-disabled239','xt-enabled239']:['xt-enabled239'])
     await disabled.getByText('Disabled',{exact:true}).waitFor()
    }
    const result=await facts()
    assert.deepEqual(result.unexpected,[])
    assert.deepEqual(blocked.filter(r=>r.type!=='image'),[])
    assert.deepEqual(errors,[])
    await snap('refresh')
    report.observations.push({width,state:s.name,configuredCount:expectedCount,...result})
    continue
   }
   const total=s.servers+s.sample
   const tabs=page.getByRole('tablist',{name:'Sources',exact:true})
   const active=tabs.getByRole('tab',{name:red&&total?'Active Sources ('+total+')':'Active Sources',exact:true})
   const personal=tabs.getByRole('tab',{name:'My Sources (0)',exact:true})
   await active.waitFor()
   assert.equal(await active.getAttribute('aria-selected'),'true')
   const panel=page.locator('#sources-panel')
   const summary=panel.getByText(/^Configured sources: /)
   const absent=panel.getByRole('heading',{name:'No sources yet',exact:true})
   const configured=panel.getByRole('heading',{name:'Media servers are configured',exact:true})
   const tools=panel.getByRole('toolbar',{name:'Source tools and connectors',exact:true})
   const manage=tools.getByRole('button',{name:'Media Servers (1)',exact:true})
   const sample=panel.getByRole('button',{name:'Illustrative 239 sample, sample demonstration source. Streams not checked. Open details',exact:true})
   if(s.sample)await sample.waitFor()
   assert.equal(await sample.count(),s.sample)
   if(red||!total)assert.equal(await summary.count(),0)
   else assert.equal((await summary.innerText()).trim(),'Configured sources: '+s.servers+(s.sample?' · Sample sources: '+s.sample:''))
   const trueEmpty=(!s.servers&&!s.sample)||(red&&!s.sample)
   if(trueEmpty)await absent.waitFor()
   assert.equal(await absent.count(),trueEmpty?1:0)
   if(!red&&s.servers&&!s.sample){
    await configured.waitFor()
    await panel.getByText(s.on?'Open Media Servers to manage these connections. Saved settings do not confirm availability.':'Media-server tools are turned off. Saved connections have not been removed.',{exact:true}).waitFor()
   }else assert.equal(await configured.count(),0)
   assert.equal(await manage.count(),s.servers&&s.on?1:0)
   const before=await read()
   if(tabsAudit){
    const technical=tabs.getByRole('tab',{name:'Technical & EPG',exact:true})
    assert.equal(await tabs.getByRole('tab').count(),3,'Stays capability-aware; Discovery is disabled in this profile')
    const records=[]
    const audit=async (id,target,focusOwner='tab')=>{
     await page.waitForURL(u=>u.pathname==='/sources'&&(u.searchParams.get('tab')??'active')===id)
     // URL history can change before the controlled routes commit their ARIA owners.
     await page.waitForFunction(id=>{
      const t=document.getElementById('sources-tab-'+id)
      const p=document.getElementById('sources-panel')
      return t?.getAttribute('aria-selected')==='true' &&
       t.tabIndex===0 && p?.getAttribute('aria-labelledby')===t.id
     },id)
     const measured=await target.evaluate((el,id)=>{
      const r=el.getBoundingClientRect(), css=getComputedStyle(el), line=getComputedStyle(el,'::after')
      const outer=el.closest('[role=tablist]')
      const buttons=[...outer.querySelectorAll('button[role=tab]')]
      const focus=document.activeElement
      const panel=document.getElementById(el.getAttribute('aria-controls'))
      return {id:el.id,controlled:el.getAttribute('aria-controls'),selected:el.getAttribute('aria-selected'),
       preserve:el.hasAttribute('data-preserve-route-focus'),shared:el.dataset.tabId===id,
       focused:el===focus,focusInPanel:focus instanceof HTMLElement && panel?.contains(focus) &&
        !outer.contains(focus) && focus.matches('.sources-tools-bar button, .sources-tools-bar a, .technical-subtabs button'),
       focusLabel:focus?.getAttribute('aria-label')||focus?.textContent?.trim(),color:css.color,background:css.backgroundColor,
       line:line.backgroundColor,w:r.width,h:r.height,top:r.top,wrap:line.height,
       tabStops:buttons.filter(b=>b.tabIndex===0).map(b=>b.id)}
     },id)
     assert.equal(measured.id,'sources-tab-'+id)
     assert.equal(measured.controlled,'sources-panel')
     assert.equal(await panel.getAttribute('aria-labelledby'),measured.id)
     assert.equal(measured.preserve,true)
     assert.equal(measured.shared,tabsAudit==='candidate')
     assert.equal(measured.selected,'true')
     assert.deepEqual(measured.tabStops,[measured.id])
     assert.ok(measured.h>=(touch?44:40)&&measured.w>0)
     assert.equal(measured.wrap,'2px')
     if(focusOwner==='tab')assert.equal(measured.focused,true,'expected own top-level tab focus: '+JSON.stringify(measured))
     if(focusOwner==='panel')assert.equal(measured.focusInPanel,true,'vertical input should enter the actual selected panel: '+JSON.stringify(measured))
     records.push({focusOwner,...measured})
    }
    const mapped=(action,source)=>page.evaluate(({action,source})=>{
     const event=new CustomEvent('kinora:input-action',{detail:{action,source},cancelable:true})
     window.dispatchEvent(event)
     return event.defaultPrevented
    },{action,source})
    await active.focus()
    await audit('active',active)
    await active.press('ArrowLeft')
    await audit('technical',technical)
    await technical.press('ArrowDown')
    // Horizontal Tabs intentionally hand vertical movement back to normal
    // spatial navigation. Technical remains selected while focus enters it.
    await audit('technical',technical,'panel')
    assert.equal(await mapped('right','remote'),false,'Ordinary panel controls do not lend focus ownership back to the tab strip')
    await technical.press('Home')
    await audit('active',active)
    assert.equal(await mapped('right','remote'),true)
    await audit('my-sources',personal)
    assert.equal(await mapped('left','gamepad'),true)
    await audit('active',active)
    await active.press('End')
    await audit('technical',technical)
    if(touch)await personal.tap()
    else await technical.press('ArrowLeft')
    await audit('my-sources',personal,touch?'pointer':'tab')
    await snap('151-actual-shared-route-tabs')
    assert.deepEqual(await read(),before)
    assert.deepEqual(blocked.filter(r=>r.type!=='image'),[])
    assert.deepEqual(errors,[])
    report.observations.push({width,state:s.name,records,actualRoutes:true,mappedInputs:true,savedStateUntouched:true})
    continue
   }
   if(s.servers&&s.on){
    await hit(manage)
    const dialog=page.getByRole('dialog',{name:'Personal Media Servers (Jellyfin / Emby / Plex)',exact:true})
    const card=dialog.locator('.ms-card').filter({hasText:'Authored 239 Saved Media Server'})
    await card.getByText('Configuration saved; video libraries have not been synced yet.',{exact:true}).waitFor()
    await card.getByRole('button',{name:'Sync',exact:true}).waitFor()
    if(touch)await hit(dialog.getByRole('button',{name:'Close',exact:true}).last())
    else await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    await active.waitFor()
   }
   await snap('active')
   if(touch)await hit(personal)
   else await active.press('ArrowRight')
   await page.waitForURL(url=>url.searchParams.get('tab')==='my-sources')
   await page.locator('#sources-tab-my-sources[aria-selected=true]').waitFor()
   assert.equal(await personal.getAttribute('aria-selected'),'true')
   assert.equal(await panel.getAttribute('aria-labelledby'),'sources-tab-my-sources')
   assert.equal(await summary.count(),0,'Configured sources summary belongs to the active panel only')
   await hit(active)
   await page.waitForURL(url=>url.pathname==='/sources'&&!url.searchParams.has('tab'))
   await page.locator('#sources-tab-active[aria-selected=true]').waitFor()
   assert.equal(await active.getAttribute('aria-selected'),'true')
   if(!red&&total)await summary.waitFor()
   assert.deepEqual(await read(),before)
   assert.deepEqual(blocked.filter(r=>r.type!=='image'),[])
   assert.deepEqual(errors,[])
   report.observations.push({width,state:s.name,falseEmpty:red&&s.servers>0&&s.sample===0,configuredCount:s.servers,sampleCount:s.sample,managerReachable:!!(s.servers&&s.on),tabHandoff:true})
  }catch(e){
   await snap('failure').catch(()=>{})
   report.failures.push({width,state:s.name,error:e.stack,blocked,errors})
  }finally{await ctx.close(); await browser.close()}
 }
}finally{
 await writeFile(path.join(dir,'receipt-'+(sourceOwner?'189-source-role-owner':tabsAudit?'151-source-tabs-'+tabsAudit:'239-'+(refreshAudit?'bulk-refresh-'+refreshAudit:'configured-count-'+(red?'red':'green')))+'.json'),JSON.stringify(report,null,2)+'\n')
}
console.log(JSON.stringify(report))
assert.deepEqual(report.failures,[])
assert.equal(report.observations.length,(widthOnly?1:2)*states.length)
