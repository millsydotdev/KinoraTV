#!/usr/bin/env node
// S05.5/S05.4: OPDS connects at the common manager; actual Books consumes the saved source by ID.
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
assert.equal(productDelta,process.env.KINORA_240_PRODUCT_DELTA??sha(''))
const compiled=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const preview=await fetch(base+'/',{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),compiled)
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const packed=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const engine=packed?.default??packed
const width=Number(process.env.KINORA_240_WIDTH)
assert.ok([1440,390].includes(width),'One viewport per process.')
const touch=width===390,out=process.env.KINORA_E2E_EVIDENCE_DIR
const confirmAudit=process.env.KINORA_151_SOURCE_CONFIRM
if(confirmAudit)assert.ok(['baseline','candidate'].includes(confirmAudit))
if(out)mkdirSync(out,{recursive:true})
const version=JSON.parse(readFileSync('package.json','utf8')).version
const baseFixture='https://owned-book-manager-240.invalid', secret='AUTHORED-SOURCE-TOKEN'
const addresses={builtin:'https://m.gutenberg.org/ebooks.opds/',denied:baseFixture+'/denied.xml',
 catalogue:baseFixture+'/reader.xml?key='+secret,text:baseFixture+'/harbour.txt'}
const managerName='Saved Reading Catalogue',feedName='Authored Harbour Catalogue',title='The Harbour Log'
const content='The keeper wrote down the wind direction and time at the harbour lantern.'
const novel=['Chapter 1: Lamps','',content,'','Chapter 2: Tide','','The tide went out before dawn.'].join('\n')
const frame=(title,entries='')=>`<feed xmlns="http://www.w3.org/2005/Atom"><id>urn:owned-opds:240</id><title>${title}</title>${entries}</feed>`
const feeds={
 builtin:frame('Authored built-in preview'),
 own:frame(feedName,`<entry><id>urn:owned-book:240</id><title>${title}</title><author><name>M. Bay</name></author>
 <link rel="http://opds-spec.org/acquisition/open-access" href="${addresses.text}" type="text/plain" title="Read full text"/></entry>`),
}
const browser=await chromium.launch({headless:true,args:engine?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath()})
try{
 const context=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
 try{
 const outside=[]
 await context.route('**/*',route=>{
  const url=route.request().url()
  if(url.startsWith('data:')||url.startsWith('blob:'+base+'/')||new URL(url).origin===base)return route.continue()
  if(url.startsWith(baseFixture)||url===addresses.builtin)outside.push(url)
  return route.abort()
 })
 await context.addInitScript(({version,addresses,feeds,novel,confirmAudit})=>{
  if(location.hostname!=='127.0.0.1')return
  const seed=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
  localStorage.setItem('kinora.version.v1',version)
  seed('kinora.prefs.v2',{demoMode:false,contextualGuidance:false,soundFeedback:false})
  seed('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['books'],completedSteps:[],
   unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
  seed('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  window.opds240={reads:[],unexpected:[],profileWrites:0}
  const profileFixture=JSON.stringify({subscriptions:[{
   id:'owned-151-podcast',title:'Authored Signal Notes',feedUrl:'https://owned-book-manager-240.invalid/feed.xml',
   subscribedAt:'2026-12-12T00:00:00Z',lastRefreshedAt:'2026-12-12T00:00:00Z',episodesCount:0,
  }],episodes:{},queue:[]})
  window.isTauri=true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
   async invoke(cmd,args={}){
    switch(cmd){
     case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
     case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
     case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
     case 'load_podcast_profile':return confirmAudit&&args.profileId==='default'?profileFixture:null
     case 'save_podcast_profile':if(confirmAudit)window.opds240.profileWrites++;return null
     case 'get_local_libraries':case 'get_downloads':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
     case 'fetch_feed_xml':
      if(args.url===addresses.text&&args.accept==='text/plain'){window.opds240.reads.push('text');return novel}
      if(args.accept?.includes('application/opds+json')){
       if(args.url===addresses.builtin){window.opds240.reads.push('built-in');return feeds.builtin}
       if(args.url===addresses.catalogue){window.opds240.reads.push('catalogue');return feeds.own}
       if(args.url===addresses.denied){window.opds240.reads.push('denied');throw {code:'http-status',message:'Owned transport returned HTTP 403.'}}
      }
      window.opds240.unexpected.push(cmd)
      throw {code:'blocked',message:'Address is outside the authored test inventory.'}
     default:return null
    }
   }
  }
 },{version,addresses,feeds,novel,confirmAudit})
 const page=await context.newPage()
 const faults=[]
 page.setDefaultTimeout(10000)
 page.on('pageerror',error=>faults.push(error.message))
 const hit=locator=>touch?locator.tap():locator.press('Enter')
 const btn=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
 const dialog=name=>page.getByRole('dialog',{name,exact:true})
 const trace=()=>page.evaluate(()=>window.opds240)
 const store=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.opds.catalogs.v1')??'[]'))
 const manager=page.getByRole('region',{name:'OPDS book catalogues',exact:true})
 const shots=[],confirmations=[]
 const capture=async name=>{if(out)shots.push(sha(await page.screenshot({path:path.join(out,`opds-source-${width}-${name}.png`),animations:'disabled'})))}
 const checkConfirmation=async(title,opener,actionName,kept)=>{
  const active=dialog(title)
  const cancel=btn('Cancel',active)
  const action=btn(actionName,active)
  const sameData=await kept()
  await opener.focus()
  await hit(opener)
  await cancel.waitFor()
  const details=await action.evaluate(el=>{
   const r=el.getBoundingClientRect()
   const owner=el.closest('dialog')
   const close=[...owner.querySelectorAll('button')].find(button=>button.textContent.trim()==='Cancel')
   const c=close.getBoundingClientRect()
   return {topLayer:owner.matches(':modal'),footer:!!el.closest('.dialog-foot'),
    removeType:el.classList.contains('ds-btn-destructive')?'shared destructive':el.classList.contains('btn-primary')?'legacy primary':'unknown',
    cancelType:close.classList.contains('ds-btn-secondary')?'shared secondary':'legacy',
    initial:owner.contains(document.activeElement),startsOnCancel:document.activeElement===close,
    width:r.width,height:r.height,cancelWidth:c.width,cancelHeight:c.height}
  })
  assert.ok(details.topLayer&&details.initial)
  if(confirmAudit==='candidate'){
   assert.equal(details.footer,true)
   assert.equal(details.removeType,'shared destructive')
   assert.equal(details.cancelType,'shared secondary')
   assert.equal(details.startsOnCancel,true)
   assert.ok(Math.min(details.height,details.width,details.cancelHeight,details.cancelWidth)>=44)
  }else{
   assert.equal(details.footer,false)
   assert.equal(details.removeType,'legacy primary')
  }
  await capture('151-'+actionName.toLowerCase().replace(/ +/g,'-'))
  await hit(cancel)
  await active.waitFor({state:'hidden'})
  assert.equal(await opener.evaluate(el=>el===document.activeElement),true,'Cancel returned to the exact management control')
  assert.deepEqual(await kept(),sameData,'Checking/dismissing confirmation must not remove data or start a request')
  confirmations.push({title,...details,focusReturned:true,noRemovalOnCancel:true})
 }
 await page.goto(base+'/books')
 await hit(btn('Browse OPDS Catalogues'))
 const preview=dialog('Authored built-in preview')
 await preview.waitFor()
 assert.equal(await preview.locator('input.opds-custom-input').count(),0)
 assert.equal(await preview.getByRole('button',{name:'Load Feed',exact:true}).count(),0)
 await hit(preview.getByRole('link',{name:'Manage OPDS catalogues in Sources',exact:true}))
 await page.waitForURL('**/sources?section=opds')
 const address=manager.getByRole('textbox',{name:'Public OPDS catalogue address',exact:true})
 await address.waitFor()
 assert.equal(await address.evaluate(el=>document.activeElement===el),true)
 assert.deepEqual((await trace()).reads,['built-in'],'Opening the manager does not contact any catalogue.')

 await address.fill(addresses.denied)
 await hit(btn('Connect catalogue',manager))
 await manager.getByRole('alert').filter({hasText:'requires permission'}).waitFor()
 assert.deepEqual(await store(),[])
 await manager.getByRole('textbox',{name:'Catalogue name (optional)',exact:true}).fill(managerName)
 await address.fill(addresses.catalogue)
 await hit(btn('Connect catalogue',manager))
 await manager.getByRole('heading',{name:managerName,exact:true}).waitFor()
 await page.getByText('Configured sources: 1',{exact:true}).waitFor()
 assert.equal(await page.getByRole('heading',{name:'No sources yet',exact:true}).count(),0)
 assert.deepEqual((await trace()).reads,['built-in','denied','catalogue'])
 const added=(await store()).filter(item=>!item.isDefault)
 assert.equal(added.length,1)
 assert.ok(added[0].lastValidatedAt>0)
 assert.equal((await store()).filter(item=>item.isDefault).length,2)
 assert.doesNotMatch(await manager.innerText(),new RegExp(secret))
 const browse=manager.getByRole('link',{name:'Browse '+managerName,exact:true})
 assert.equal(await browse.getAttribute('href'),'/books?catalogue='+added[0].id)
 await address.fill(addresses.catalogue+'#duplicate')
 await hit(btn('Connect catalogue',manager))
 await manager.getByRole('alert').filter({hasText:'already exists'}).waitFor()
 assert.deepEqual((await trace()).reads,['built-in','denied','catalogue'])
 await capture('configured')
 await hit(browse)
 await page.waitForURL('**/books?catalogue='+added[0].id)
 const catalogue=dialog(feedName)
 await catalogue.getByRole('heading',{name:title,exact:true}).waitFor()
 await hit(btn('Read full text',catalogue))
 const reader=dialog('Reading: '+title)
 await reader.getByText(content,{exact:true}).waitFor()
 assert.deepEqual((await trace()).reads,['built-in','denied','catalogue','catalogue','text'])
 await capture('reader')
 await hit(btn('Close reader',reader))
 await reader.waitFor({state:'hidden'})
 await page.goto(base+'/sources?section=opds')
 if(confirmAudit){
  await checkConfirmation('Remove OPDS catalogue?',btn('Remove '+managerName,manager),'Remove catalogue',store)
  await page.goto(base+'/sources?tab=my-sources')
  const podcasts=page.getByRole('region',{name:'Podcast feeds',exact:true})
  const owned=podcasts.locator('li').filter({has:page.getByRole('heading',{name:'Authored Signal Notes',exact:true})})
  const preserve=async()=>({trace:await trace(),list:await owned.count()})
  await owned.waitFor()
  await checkConfirmation('Remove podcast feed?',btn('Remove feed',owned),'Remove podcast feed',preserve)
  await page.goto(base+'/sources?section=opds')
 }
 await hit(btn('Remove '+managerName,manager))
 const confirmation=dialog('Remove OPDS catalogue?')
 await confirmation.getByText(/Downloaded books and reading progress are kept/).waitFor()
 await hit(btn('Remove catalogue',confirmation))
 await manager.getByRole('status').filter({hasText:'Cached books and reading progress were kept'}).waitFor()
 assert.equal((await store()).filter(item=>!item.isDefault).length,0)
 await page.getByText('Configured sources: 1',{exact:true}).waitFor({state:'hidden'})
 await capture('removed')
 await page.goto(base+'/books')
 await hit(page.getByRole('button',{name:/^The Harbour Log \(TXT\) · Saved Reading Catalogue/}))
 await reader.getByText(content,{exact:true}).waitFor()
 assert.deepEqual((await trace()).reads,[],'Reopening privately cached text does not refetch the removed connection.')
 assert.deepEqual((await trace()).unexpected,[])
 assert.deepEqual(outside,[])
 assert.deepEqual(faults,[])
 const receipt={revision,productDelta,compiled,width,touch,shots,guardedPermissionFailure:true,configuredCount:1,
  opaqueBooksHandoff:true,duplicateRefused:true,removedWithoutDeletingCachedRead:true,nativeBridgeFixture:true,realProvider:false,confirmAudit,confirmations}
 if(out)writeFileSync(path.join(out,`opds-sources-${width}.json`),JSON.stringify(receipt,null,2)+'\n')
 console.log(JSON.stringify(receipt))
 }finally{await context.close()}
}finally{await browser.close()}
