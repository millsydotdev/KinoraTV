#!/usr/bin/env node
// Independent A08 navigation and failure-honesty acceptance of the built app.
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
const red = process.env.KINORA_226_RED === '1'
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), red, observations: [], failures: [] }


const src=path.join(root,'src/screens/DocumentariesScreen.tsx')
const observed=sha(await readFile(src))
if(red)assert.equal(observed,'c797d19d50c1ac959c1a5ebf7dd812da0a4e6aa97e9027e51c03062d9e560491')
else{
 assert.match(process.env.KINORA_226_DOCUMENTARY_SHA??'',/^[a-f0-9]{64}$/)
 assert.equal(observed,process.env.KINORA_226_DOCUMENTARY_SHA)
}
assert.notEqual(!red&&observed,'c797d19d50c1ac959c1a5ebf7dd812da0a4e6aa97e9027e51c03062d9e560491')
const source={id:'xt-226-audit',name:'S02 configured fixture',addedAt:1,lastSuccess:1,movies:0,series:0,enabled:true}
const unknown={...source,id:source.id+'-unknown',name:'Credential check unavailable'}
const missing={...source,id:source.id+'-missing',name:'Credentials absent'}
function boot({version,source,unknown,missing,red}){
 const put=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
 localStorage.setItem('kinora.version.v1',version)
 put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
 put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
 put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',contextualGuidance:false,soundFeedback:false})
 window.fixture226={catalogue:[],requestedStreams:[]}
 window.isTauri=true
 window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
 window.__TAURI_INTERNALS__={
  metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
  async invoke(cmd,args){
   if(cmd==='app_info')return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
   if(cmd==='get_platform_mode')return{mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
   if(cmd==='load_sources')return{sources:[],guides:[],mappings:[],xtreamSources:red?[source]:[source,unknown,missing],notice:null}
   if(cmd==='is_xtream_connected'){
    if(args?.sourceId===unknown.id)throw Error('Auth bridge status unavailable')
    return args?.sourceId===source.id
   }
   if(cmd==='load_xtream_catalogue'&&args?.sourceId===source.id){
    window.fixture226.catalogue.push(source.id);return{playbackPublication:'7'.repeat(32),movies:[],series:[]}
   }
   if(/^open_(?:stream|xtream)|^start_download/.test(cmd)){
    window.fixture226.requestedStreams.push(cmd);throw Error('Unexpected media start')
   }
   if(['get_local_libraries','dvr_get_recordings','dvr_get_rules','get_downloads'].includes(cmd))return []
   return null
  },
 }
}
const launch=async()=>chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),args:binary?.args.filter(x=>x!=='--single-process'),headless:true})
try{
 for(const [w,h] of [[1440,900],[390,844]]){
  const browser=await launch()
  const context=await browser.newContext({viewport:{width:w,height:h},hasTouch:w===390,reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await context.newPage()
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  try{
   await context.route('**/*',r=>new URL(r.request().url()).origin===origin.origin?r.continue():r.abort())
   await context.addInitScript(boot,{version,source,unknown,missing,red})
   const take=name=>page.screenshot({path:path.join(dir,w+'-'+name+'.png'),animations:'disabled'})
   const hit=target=>w===390?target.tap():target.press('Enter')
   const heading=name=>page.getByRole('heading',{name,exact:true})
   const result=page.getByRole('region',{name:'Documentary results',exact:true})
   const manage=result.getByRole('link',{name:'Manage connected sources',exact:true})
   const provider=page.getByRole('button',{name:source.name+', IPTV provider. Open details',exact:true})
   await page.goto(new URL('/documentaries',origin).href)
   await heading('Documentaries').waitFor()
   await result.getByText('No documentary films or series are available in your connected sources.',{exact:true}).waitFor()
   if(process.env.KINORA_189_DOCUMENTARY==='1'){
    assert.equal(await result.getAttribute('data-material-surface'),'content')
    assert.equal(await result.evaluate(node=>Boolean(node.closest('dialog, [aria-modal="true"]'))),false)
    assert.ok(await manage.evaluate(node=>{const r=node.getBoundingClientRect();return r.width>0&&r.height>0}))
   }
   await page.waitForFunction(id=>window.fixture226?.catalogue.includes(id),source.id)
   const find=page.getByRole('link',{name:'Find documentary sources',exact:true})
   const expectScoped=!red && process.env.KINORA_274_DOCUMENTARY_DIRECTORY!=='stock'
   const discoveryHref='/sources?tab=discovery'+(expectScoped?'&media=documentaries':'')
   assert.equal(await find.getAttribute('href'),discoveryHref)
   if(process.env.KINORA_274_DOCUMENTARY_DIRECTORY){
    await hit(find)
    await page.waitForURL(new URL(discoveryHref,origin).href)
    const directory=page.getByRole('button',{name:'All Media Directory',exact:true})
    await directory.waitFor()
    assert.equal(await directory.getAttribute('aria-pressed'),String(expectScoped))
    if(expectScoped){
     const filters=page.getByRole('region',{name:'Media source directory'})
     assert.equal(await filters.getByRole('combobox',{name:'Filter by category',exact:true}).inputValue(),'documentaries')
    }else assert.equal(await page.getByRole('button',{name:/^Source Indexes/}).getAttribute('aria-pressed'),'true')
    await take('274-documentary-discovery')
    await page.goBack()
    await heading('Documentaries').waitFor()
    await manage.waitFor()
   }
   const target=await manage.getAttribute('href')
   assert.equal(target,red?'/sources?tab=my-sources':'/sources?tab=active')
   await take('226-documentary-empty')
   await hit(manage)
   await page.waitForURL(new URL(target,origin).href)
   await heading('Sources').waitFor()
   const active=page.getByRole('tab',{name:/^Active Sources(?: \(\d+\))?$/})
   const saved=page.getByRole('tab',{name:/^My Sources(?: \(\d+\))?$/})
   if(red){
    assert.equal(await saved.getAttribute('aria-selected'),'true')
    assert.equal(await provider.count(),0)
    // Real secondary action demonstrates that the absent configured row was not a fixture boot failure.
    await hit(active)
   }
   await provider.waitFor()
   assert.equal(await active.getAttribute('aria-selected'),'true')
   assert.equal(await saved.getAttribute('aria-selected'),'false')
   const managed=page.locator('.source-row').filter({has:provider})
   await managed.getByText(red?'Active':'Credentials loaded',{exact:true}).waitFor()
   if(!red){
    for(const [item,status,canRefresh] of [
     [source,'Credentials loaded',true],
     [unknown,'Credential status unknown',false],
     [missing,'Credentials not loaded',false],
    ]){
     const row=page.getByRole('button',{name:item.name+', IPTV provider. Open details',exact:true})
     await row.getByText(status,{exact:true}).waitFor()
     await hit(row)
     const detail=page.getByRole('dialog').filter({hasText:item.name})
     await detail.getByText(status,{exact:true}).waitFor()
     await detail.getByText('Credential status does not confirm account validity, availability or playback.',{exact:true}).waitFor()
     assert.equal(await detail.getByRole('button',{name:'Refresh all services',exact:true}).count(),Number(canRefresh))
     if(item===unknown)assert.equal(await detail.getByRole('link',{name:'Open provider login',exact:true}).count(),1)
     await hit(detail.getByRole('button',{name:'Close',exact:true}))
     // The title disappears before the native dialog closes and restores focus.
     await page.locator('dialog[open]').waitFor({state:'hidden'})
     if(w===1440)await page.waitForFunction((label)=>document.activeElement?.getAttribute('aria-label')===label,item.name+', IPTV provider. Open details')
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    }
   }
   await take('226-manager-owner')
   // Sources tab switch uses history replace; actual Back still returns to the documentary empty owner.
   await page.goBack()
   await heading('Documentaries').waitFor()
   await manage.waitFor()
   const drawerState=await page.evaluate(()=>({w:document.documentElement.clientWidth,sw:document.documentElement.scrollWidth,streams:window.fixture226.requestedStreams}))
   assert.ok(drawerState.sw<=drawerState.w+1)
   assert.deepEqual(drawerState.streams,[])
   assert.deepEqual(errors,[])
   report.observations.push({w,red,firstDestination:target,discoveryHref,scopedDiscovery:expectScoped,configuredFixtureVisibleInActive:true,backToDocumentaries:true,authoredBridgeOnly:true,mediaStarted:false})
  }catch(error){
   report.failures.push({w,error:error.stack??String(error),errors})
   await page.screenshot({path:path.join(dir,w+'-226-failure.png')}).catch(()=>{})
  }finally{await browser.close()}
 }
}finally{
 await writeFile(path.join(dir,'receipt-226-documentary-manager.json'),JSON.stringify(report,null,2)+'\n')
}
console.log(JSON.stringify(report))
assert.equal(report.observations.length,2)
assert.deepEqual(report.failures,[])
