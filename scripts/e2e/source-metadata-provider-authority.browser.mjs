#!/usr/bin/env node
// S05.5: only the canonical Sources owner configures the existing metadata adapters.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import path from 'node:path'

const base=new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
const sha=data=>createHash('sha256').update(data).digest('hex')
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
const priorityMode=process.env.KINORA_239_METADATA_PRIORITY
if(priorityMode)assert.ok(['red','green'].includes(priorityMode))
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const delta=sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html']))
assert.equal(delta,(priorityMode?process.env.KINORA_239_METADATA_PRIORITY_DELTA:process.env.KINORA_240_METADATA_DELTA)??sha(''))
const index=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
for(const route of ['/settings/metadata','/sources?section=metadata']){
 const res=await fetch(base+route,{redirect:'error'})
 assert.equal(res.status,200)
 assert.equal(sha(Buffer.from(await res.arrayBuffer())),index)
}
const width=Number(process.env.KINORA_240_METADATA_WIDTH)
assert.ok([1440,390].includes(width))
const touch=width===390,height=touch?844:900
const version=JSON.parse(readFileSync('package.json','utf8')).version
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const packed=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const engine=packed?.default??packed
const dir=process.env.KINORA_E2E_EVIDENCE_DIR
if(dir)mkdirSync(dir,{recursive:true})
const browser=await chromium.launch({headless:true,args:engine?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath()})
try{
 const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 const foreign=[],errors=[]
 await ctx.route('**/*',route=>{
  const url=route.request().url()
  if(url.startsWith('data:')||url.startsWith('blob:'+base+'/')||new URL(url).origin===base)return route.continue()
  foreign.push({host:new URL(url).hostname,type:route.request().resourceType()})
  return route.abort()
 })
 await ctx.addInitScript(({version,priorityMode})=>{
  if(location.hostname!=='127.0.0.1'||localStorage.getItem('kinora.version.v1'))return
  const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value))
  localStorage.setItem('kinora.version.v1',version)
  put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
  put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',soundFeedback:false,contextualGuidance:false})
  put('kinora.metadataConfig.v1',{tmdbEnabled:false,tvmazeEnabled:false,tvdbEnabled:false,language:'en-US',...(priorityMode?{
   artworkSourcePreference:'provider-first',seriesProviderPriority:['tmdb','tvmaze','tvdb'],movieProviderPriority:['tvdb','tmdb'],
   tmdbApiKey:'',tvdbApiKey:'',tvdbPin:'',opensubtitlesApiKey:'',
  }:{})})
 },{version,priorityMode})
 const page=await ctx.newPage()
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(9000)
 const link=name=>page.getByRole('link',{name,exact:true})
 const hit=locator=>touch?locator.tap():locator.press('Enter')
 const panel=page.getByRole('region',{name:'Metadata and subtitle providers',exact:true})
 const sw=page.getByRole('switch',{name:'Enable TVmaze',exact:true})
 const locale=panel.getByRole('group',{name:'Metadata Language',exact:true}).getByRole('combobox')
 const waitConfig=(key,value)=>page.waitForFunction(({key,value})=>JSON.parse(localStorage.getItem('kinora.metadataConfig.v1')??'{}')[key]===value,{key,value})
 await page.goto(base+'/settings/metadata?highlight=set-enable-tmdb-metadata',{waitUntil:'domcontentloaded'})
 const shortcut=link('Manage metadata providers in Sources')
 await shortcut.waitFor()
 assert.equal(await page.locator('#set-enable-tmdb-metadata').count(),1)
 assert.equal(await sw.count(),0)
 assert.equal(await page.locator('input[type=password]').count(),0)
 await hit(shortcut)
 await page.waitForURL(u=>u.pathname==='/sources'&&u.searchParams.get('section')==='metadata')
 await panel.getByText('These connections supply descriptions, artwork and subtitles, not playable media.',{exact:true}).waitFor()
 if(priorityMode){
  const key='kinora.metadataConfig.v1'
  const row=panel.getByRole('group',{name:'TV Series Provider Priority',exact:true})
  const select=row.getByRole('combobox')
  const read=()=>page.evaluate(key=>({
   cfg:localStorage.getItem(key),
   unrelated:['kinora.prefs.v2','kinora.sources.v1','kinora.media_servers.v1','kinora.library.v2'].map(k=>localStorage.getItem(k)),
  }),key)
  const before=await read()
  const expectedInitial='tmdb,tvmaze,tvdb', replacement='tvmaze,tmdb,tvdb'
  assert.equal(await select.inputValue(),expectedInitial)
  await page.evaluate(({key,replacement})=>{
   const persist=Storage.prototype.setItem
   window.kinoraPriorityProof={refused:0,publications:[]}
   window.addEventListener('kinora:metadata-config-changed',()=>{
    const stored=JSON.parse(localStorage.getItem(key)??'{}')
    window.kinoraPriorityProof.publications.push(stored.seriesProviderPriority?.join(',')??null)
   })
   Storage.prototype.setItem=function(k,v){
    if(k===key&&JSON.parse(v).seriesProviderPriority?.join(',')===replacement){
     Storage.prototype.setItem=persist
     window.kinoraPriorityProof.refused++
     throw new DOMException('Authored preference storage refusal','QuotaExceededError')
    }
    return persist.call(this,k,v)
   }
  },{key,replacement})
  await select.focus()
  await select.selectOption(replacement)
  await page.waitForFunction(()=>window.kinoraPriorityProof.refused===1)
  assert.deepEqual(await read(),before)
  assert.deepEqual(await page.evaluate(()=>window.kinoraPriorityProof.publications),[])
  if(priorityMode==='red'){
   assert.equal(await select.inputValue(),replacement,'Old UI claims the rejected selection without effective data')
   assert.equal(await row.getByRole('alert').count(),0)
   await page.reload()
   await select.waitFor()
   assert.equal(await select.inputValue(),expectedInitial)
  }else{
   const failure=row.getByRole('alert')
   await failure.waitFor()
   assert.match(await failure.textContent(),/previous order is still in use/)
   assert.equal(await select.inputValue(),expectedInitial)
   assert.equal(await select.evaluate(el=>el===document.activeElement),true)
   assert.equal(await row.getByRole('status').count(),0)
   const box=await select.boundingBox()
   assert.ok(box.height>=44&&box.x>=0&&box.x+box.width<=width+1)
   if(dir)await page.screenshot({path:path.join(dir,'metadata-priority-refused-'+width+'.png'),animations:'disabled'})
   await select.selectOption(replacement)
   const confirmation=row.getByRole('status')
   await confirmation.waitFor()
   assert.equal((await confirmation.textContent()).trim(),'TV series provider priority saved.')
   assert.equal(await select.inputValue(),replacement)
   assert.equal(await row.getByRole('alert').count(),0)
   const accepted=await read()
   assert.deepEqual(JSON.parse(accepted.cfg),{...JSON.parse(before.cfg),seriesProviderPriority:replacement.split(',')})
   assert.deepEqual(accepted.unrelated,before.unrelated)
   assert.deepEqual(await page.evaluate(()=>window.kinoraPriorityProof.publications),[replacement])
   await page.reload()
   await select.waitFor()
   assert.equal(await select.inputValue(),replacement)
   assert.equal(await select.getAttribute('id'),'series-provider-priority')
   assert.equal(await panel.getByRole('combobox',{name:'TV Series Provider Priority',exact:true}).count(),1)
   assert.deepEqual(await read(),accepted)
   if(dir)await page.screenshot({path:path.join(dir,'metadata-priority-persisted-'+width+'.png'),animations:'disabled'})
  }
  assert.deepEqual(foreign,[],'Changing provider preference never contacts a provider')
  assert.deepEqual(errors,[])
  const receipt={revision,delta,index,width,height,touch,priorityMode,exactSourcePreference:true,
   ownedStorageOnly:true,credentialsEntered:false,providerRequests:foreign.length}
  if(dir)writeFileSync(path.join(dir,'metadata-priority-'+priorityMode+'-'+width+'.json'),JSON.stringify(receipt,null,2)+'\n')
  console.log(JSON.stringify(receipt))
 }else{
 assert.equal(await sw.getAttribute('aria-checked'),'false')
 await hit(sw)
 await waitConfig('tvmazeEnabled',true)
 await locale.selectOption('en-GB')
 await waitConfig('language','en-GB')
 await page.reload({waitUntil:'domcontentloaded'})
 await panel.waitFor()
 assert.equal(await sw.getAttribute('aria-checked'),'true')
 assert.equal(await locale.inputValue(),'en-GB')
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.metadataConfig.v1')??'{}'))
 assert.equal(saved.tvdbEnabled,false)
 assert.equal(saved.tmdbEnabled,false)
 assert.equal(Boolean(saved.tmdbApiKey||saved.tvdbApiKey||saved.tvdbPin||saved.opensubtitlesApiKey),false)
 await hit(sw)
 await waitConfig('tvmazeEnabled',false)
 await hit(link('Back to Active Sources'))
 await page.waitForURL(u=>u.pathname==='/sources'&&!u.searchParams.has('section'))
 // Address transition may be visible before React removes the prior panel.
 await panel.waitFor({state:'detached'})
 const entry=link('Metadata providers')
 await entry.waitFor()
 assert.equal(await sw.count(),0)
 await hit(entry)
 await panel.waitFor()
 assert.equal(await sw.getAttribute('aria-checked'),'false')
 assert.equal(await locale.inputValue(),'en-GB')
 assert.deepEqual(errors,[])
 assert.deepEqual(foreign,[],'Provider settings must not automatically fetch providers')
 const receipt={revision,delta,index,width,height,touch,settingsIsNavigationOnly:true,sharedStoredConfig:true,providerRequests:foreign.length,credentialsEntered:false}
 if(dir)writeFileSync(path.join(dir,`metadata-source-owner-${width}.json`),JSON.stringify(receipt,null,2)+'\n')
 console.log(JSON.stringify(receipt))
 }
 await ctx.close()
}finally{await browser.close()}
