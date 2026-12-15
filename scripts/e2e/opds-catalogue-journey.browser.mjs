#!/usr/bin/env node
// S08.2: compiled Chromium UI with a disposable authored catalogue and local IndexedDB.
// Does not claim native HTTP/download or real provider acceptance.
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
assert.equal(productDelta,process.env.KINORA_255_PRODUCT_DELTA??sha(''))
const compiled=sha(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
const preview=await fetch(base+'/',{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),compiled)
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const packed=process.env.KINORA_CHROMIUM?null:require('@sparticuz/chromium')
const engine=packed?.default??packed
const width=Number(process.env.KINORA_255_WIDTH)
assert.ok([1440,390].includes(width),'Use one viewport per browser process.')
const touch=width===390
const out=process.env.KINORA_E2E_EVIDENCE_DIR
if(out)mkdirSync(out,{recursive:true})
const version=JSON.parse(readFileSync('package.json','utf8')).version
const fixture='https://authored-opds-255.invalid'
const address={catalogue:fixture+'/catalogue.xml',next:fixture+'/catalogue-2.xml',search:fixture+'/search.xml?q=Voyage%20%26%20Log',book:fixture+'/voyage.txt',
 extra:fixture+'/extra.txt',loan:fixture+'/loan.epub',sample:fixture+'/sample.txt',unsupported:fixture+'/unsupported.zip',
 permission:fixture+'/permission.xml',timeout:fixture+'/timeout.xml',invalid:fixture+'/not-atom.xml'}
const entry=(id,title,href,rel='open-access',type='text/plain',label='Read full text')=>
 `<entry><id>urn:owned-opds:${id}</id><title>${title}</title><author><name>E. Meridian</name></author><link rel="http://opds-spec.org/acquisition/${rel}" href="${href}" type="${type}" title="${label}"/></entry>`
const feed=(id,title,children)=>`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><id>urn:owned-opds:${id}</id><title>${title}</title>${children}</feed>`
const catalogue=feed('main','Authored OPDS catalogue',`<link rel="next" href="${address.next}" type="application/atom+xml"/><link rel="search" href="${fixture}/search.xml?q={searchTerms}" type="application/atom+xml"/>`+
 Array.from({length:28},(_,index)=>entry(index+1,`Authored Volume ${String(index+1).padStart(2,'0')}`,fixture+`/volume-${index+1}.txt`)).join(''))
const pageTwo=feed('secondary','Authored catalogue: page 2',`<link rel="previous" href="${address.catalogue}" type="application/atom+xml"/>`+
 entry('second','Last independent volume',address.extra))
const results=feed('search','Voyage search results',entry('voyage','Northern Voyage Log',address.book)+
 entry('loan','Loan only',address.loan,'borrow','application/epub+zip','Borrow')+
 entry('sample','Sample only',address.sample,'sample','text/plain','Open complete book')+
 entry('unsupported','Format not supported',address.unsupported,'open-access','application/zip','Download archive'))
const opening='The harbour lights faded behind the stern as the tide turned.'
const resume='Stars filled the northern horizon while the compass held steady.'
const prose=['Chapter 1: Departure','',opening,'','Chapter 2: Open Water','',resume,'','Chapter 3: Landfall','','Morning fog lifted over the headland.'].join('\n')
const browser=await chromium.launch({headless:true,args:engine?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await engine.executablePath()})
try{
 const context=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'})
 const blocked=[]
 await context.route('**/*',route=>{
  const url=route.request().url()
  if(url.startsWith('data:')||url.startsWith('blob:'+base+'/')||new URL(url).origin===base)return route.continue()
  blocked.push(url)
  return route.abort()
 })
 await context.addInitScript(({version,address,catalogue,pageTwo,results,prose})=>{
  if(location.hostname!=='127.0.0.1')return
  const write=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
  const owner={id:'default',name:'OPDS Owner',avatarColor:'#335775',avatarIcon:'user',isKids:false,createdAt:1}
  const guest={...owner,id:'opds-guest',name:'OPDS Guest'}
  localStorage.setItem('kinora.version.v1',version)
  write('kinora.profiles.v1',[owner,guest])
  if(!localStorage.getItem('kinora.active_profile.v1'))localStorage.setItem('kinora.active_profile.v1','default')
  const defaults={version:2,status:'completed',path:'easy',step:'done',interests:['books'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}
  for(const profile of [owner,guest]){
   const suffix=profile.id==='default'?'':'.'+profile.id
   write('kinora.prefs.v2'+suffix,{demoMode:false,soundFeedback:false,contextualGuidance:false})
   write('kinora.onboarding.v2'+suffix,defaults)
   write('kinora.whats_new_seen.v2.'+profile.id,{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
  }
  write('kinora.opds.catalogs.v1',[
   {id:'authored-255',name:'Authored OPDS catalogue',url:address.catalogue,isDefault:true},
   {id:'permission-255',name:'Permission test catalogue',url:address.permission,isDefault:true},
   {id:'timeout-255',name:'Timeout test catalogue',url:address.timeout,isDefault:true},
   {id:'parse-255',name:'Wrong format test catalogue',url:address.invalid,isDefault:true},
  ])
  const trace={requests:[],wrongOperations:[]}
  window.opds255=trace
  window.isTauri=true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
  let attempts=0
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:value=>value,
   async invoke(cmd,args={}){
    switch(cmd){
     case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
     case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
     case 'load_sources':return{sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
     case 'get_local_libraries':case 'get_downloads':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
     case 'fetch_feed_xml':
      trace.requests.push({url:args.url,accept:args.accept})
      if(args.url===address.book&&args.accept==='text/plain'){
       if(++attempts===1)throw {code:'timeout',message:'Authored text edition timed out once.'}
       return prose
      }
      if(typeof args.accept==='string'&&args.accept.includes('application/opds+json')){
       if(args.url===address.catalogue)return catalogue
       if(args.url===address.next)return pageTwo
       if(args.url===address.search)return results
       if(args.url===address.permission)throw {code:'http-status',message:'Authored host answered with HTTP 403 instead of a feed document.'}
       if(args.url===address.timeout)throw {code:'timeout',message:'Authored feed timed out.'}
       if(args.url===address.invalid)return '<html><head><title>Maintenance only</title></head></html>'
      }
      trace.wrongOperations.push({cmd,args})
      throw {code:'blocked',message:'Address or media type was not permitted by this fixture.'}
     case 'start_download':case 'open_stream':
      trace.wrongOperations.push({cmd,args})
      throw {code:'blocked',message:'No native download or stream is authorized by this fixture.'}
     default:return null
    }
   }
  }
 },{version,address,catalogue,pageTwo,results,prose})
 const page=await context.newPage()
 const faults=[]
 page.setDefaultTimeout(9000)
 page.on('pageerror',error=>faults.push(error.message))
 const hit=locator=>touch?locator.tap():locator.press('Enter')
 const button=(name,scope=page)=>scope.getByRole('button',{name,exact:typeof name==='string'})
 const dialog=name=>page.getByRole('dialog',{name,exact:true})
 const trace=()=>page.evaluate(()=>window.opds255)
 const capture=async label=>{if(out)await page.screenshot({path:path.join(out,`opds-${label}-${width}.png`),animations:'disabled'})}
 const switchProfile=async(from,to,id)=>{
  await hit(button('Profile: '+from))
  await hit(page.getByRole('menuitem',{name:to,exact:true}))
  await page.waitForFunction(value=>localStorage.getItem('kinora.active_profile.v1')===value,id)
  // Allow the route-owned UI to render the new profile before asserting shelf absence.
  await button('Profile: '+to).waitFor()
 }
 await page.goto(base+'/books')
 const browse=button('Browse OPDS Catalogues')
 await hit(browse)
 const first=dialog('Authored OPDS catalogue')
 await first.getByRole('heading',{name:'Authored Volume 28',exact:true}).waitFor()
 assert.equal(await first.locator('.opds-book-card').count(),28)
 for(const [source,message] of [
  ['Permission test catalogue','requires permission'],
  ['Timeout test catalogue','timed out'],
  ['Wrong format test catalogue','could not read this catalogue response'],
 ]){
  await hit(button(source,first))
  await first.getByRole('alert').filter({hasText:message}).waitFor()
  await first.getByRole('heading',{name:'Authored Volume 28',exact:true}).waitFor()
 }
 await hit(button('Next Page',first))
 const second=dialog('Authored catalogue: page 2')
 await second.getByRole('heading',{name:'Last independent volume',exact:true}).waitFor()
 await hit(button('Previous Page',second))
 const terms=first.getByRole('textbox',{name:'Search catalogue publications'})
 await terms.fill('Voyage & Log')
 await terms.press('Enter')
 const found=dialog('Voyage search results')
 const card=title=>found.locator('article').filter({has:page.getByRole('heading',{name:title,exact:true})})
 for(const [name,explanation] of [['Loan only','Borrowing is not supported'],['Sample only','Only a sample is offered'],['Format not supported','does not support this format']]){
  await card(name).getByRole('note').filter({hasText:explanation}).waitFor()
  assert.equal(await card(name).getByRole('button').count(),0)
 }
 assert.deepEqual((await trace()).requests.map(mark=>mark.url),[address.catalogue,address.permission,address.timeout,address.invalid,address.next,address.catalogue,address.search])
 await capture('results')
 await hit(button('Read full text',card('Northern Voyage Log')))
 await found.getByRole('alert').filter({hasText:'this edition timed out'}).waitFor()
 await hit(button('Retry edition',found))
 const reader=dialog('Reading: Northern Voyage Log')
 await reader.getByText(opening,{exact:true}).waitFor()
 await hit(button('Next page',reader))
 await reader.getByText(resume,{exact:true}).waitFor()
 await hit(button('Bookmark',reader))
 const saved=await page.waitForFunction(()=>{
  const shelf=JSON.parse(localStorage.getItem('kinora.bookshelf.v1.default')??'[]').find(row=>row.title==='Northern Voyage Log')
  const progress=JSON.parse(localStorage.getItem('kinora.reading_progress.v1')??'{}')[shelf?.id]
  return shelf?.hasCachedFile&&progress?.chapterIndex===1&&progress.bookmarks?.length===1?{shelf,progress}:null
 }).then(handle=>handle.jsonValue())
 assert.match(saved.shelf.id,/^opds-v2-[a-f0-9]{64}$/)
 assert.equal(saved.shelf.opdsCatalogueName,'Authored OPDS catalogue')
 const originalRequests=await trace()
 assert.deepEqual(originalRequests.requests.slice(-2),Array.from({length:2},()=>({url:address.book,accept:'text/plain'})))
 assert.deepEqual(originalRequests.wrongOperations,[])
 await capture('reader')
 await hit(button('Close reader',reader))
 const shelfBook=button(/^Northern Voyage Log \(TXT\) · Authored OPDS catalogue/)
 await shelfBook.waitFor()
 await switchProfile('OPDS Owner','OPDS Guest','opds-guest')
 await shelfBook.waitFor({state:'hidden'})
 assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.bookshelf.v1.opds-guest')??'[]')),[])
 await switchProfile('OPDS Guest','OPDS Owner','default')
 await shelfBook.waitFor()
 await page.reload({waitUntil:'domcontentloaded'})
 await hit(shelfBook)
 await reader.getByText(resume,{exact:true}).waitFor()
 await hit(button(/^Contents/,reader))
 await button(/^Remove bookmark /,reader).waitFor()
 assert.deepEqual(await trace(),{requests:[],wrongOperations:[]},'Cold reopen must read the cached file, not fetch it.')
 assert.deepEqual(blocked.filter(url=>url.startsWith(fixture)),[],'Authored fixture URLs must be owned only by guarded IPC.')
 assert.deepEqual(faults,[])
 await capture('offline-reopen')
 const receipt={revision,productDelta,compiled,width,touch,fixtureSha:sha(catalogue+pageTwo+results+prose),
  acquisitionRequests:originalRequests.requests.map(entry=>entry.url.slice(fixture.length)),
  pagination:28,query:'Voyage & Log',permissionTimeoutWrongFormat:true,loanSampleUnsupportedSuppressed:true,
  chapter:saved.progress.chapterIndex,bookmarks:saved.progress.bookmarks.length,guestIsolated:true,offlineCachedReopen:true,
  nativeNetwork:false,nativeDownload:false,realProvider:false}
 if(out)writeFileSync(path.join(out,`opds-${width}.json`),JSON.stringify(receipt,null,2)+'\n')
 console.log(JSON.stringify(receipt))
}finally{await browser.close()}
