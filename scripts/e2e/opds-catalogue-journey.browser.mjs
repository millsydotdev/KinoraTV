#!/usr/bin/env node
// S08.2: compiled Chromium UI with a disposable authored catalogue and local IndexedDB.
// Does not claim native HTTP/download or real provider acceptance.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,rmSync} from 'node:fs'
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
const address={catalogue:fixture+'/catalogue.xml',next:fixture+'/catalogue-2.xml',search:fixture+'/search.xml?q=Voyage%20%26%20Log',book:fixture+'/voyage.txt',epub:fixture+'/lantern.epub',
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
 entry('lantern','Northern Lantern Edition',address.epub,'open-access','application/epub+zip','Download full EPUB')+
 entry('loan','Loan only',address.loan,'borrow','application/epub+zip','Borrow')+
 entry('sample','Sample only',address.sample,'sample','text/plain','Open complete book')+
 entry('unsupported','Format not supported',address.unsupported,'open-access','application/zip','Download archive'))
// An independently authored valid EPUB with one XHTML chapter. No external content.
const epub=Buffer.from('UEsDBBQAAAAAAAAAkF1vYassFAAAABQAAAAIAAAAbWltZXR5cGVhcHBsaWNhdGlvbi9lcHViK3ppcFBLAwQUAAAAAAAAAJBdRFag3b8AAAC/AAAAFgAAAE1FVEEtSU5GL2NvbnRhaW5lci54bWw8Y29udGFpbmVyIHhtbG5zPSJ1cm46b2FzaXM6bmFtZXM6dGM6b3BlbmRvY3VtZW50OnhtbG5zOmNvbnRhaW5lciIgdmVyc2lvbj0iMS4wIj48cm9vdGZpbGVzPjxyb290ZmlsZSBmdWxsLXBhdGg9ImJvb2sub3BmIiBtZWRpYS10eXBlPSJhcHBsaWNhdGlvbi9vZWJwcy1wYWNrYWdlK3htbCIvPjwvcm9vdGZpbGVzPjwvY29udGFpbmVyPlBLAwQUAAAAAAAAAJBdybyizWUCAABlAgAACAAAAGJvb2sub3BmPHBhY2thZ2UgeG1sbnM9Imh0dHA6Ly93d3cuaWRwZi5vcmcvMjAwNy9vcGYiIHZlcnNpb249IjMuMCIgdW5pcXVlLWlkZW50aWZpZXI9ImlkIj48bWV0YWRhdGEgeG1sbnM6ZGM9Imh0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvIj48ZGM6aWRlbnRpZmllciBpZD0iaWQiPnVybjpvcGRzOm93bmVkLWxhbnRlcm48L2RjOmlkZW50aWZpZXI+PGRjOnRpdGxlPk5vcnRoZXJuIExhbnRlcm4gRWRpdGlvbjwvZGM6dGl0bGU+PGRjOmNyZWF0b3I+RS4gTWVyaWRpYW48L2RjOmNyZWF0b3I+PGRjOmxhbmd1YWdlPmVuPC9kYzpsYW5ndWFnZT48bWV0YSBwcm9wZXJ0eT0iZGN0ZXJtczptb2RpZmllZCI+MjAyNi0xMi0xNlQwMDowMDowMFo8L21ldGE+PC9tZXRhZGF0YT48bWFuaWZlc3Q+PGl0ZW0gaWQ9ImNoYXB0ZXIiIGhyZWY9ImNoYXB0ZXIueGh0bWwiIG1lZGlhLXR5cGU9ImFwcGxpY2F0aW9uL3hodG1sK3htbCIvPjxpdGVtIGlkPSJuYXYiIGhyZWY9Im5hdi54aHRtbCIgbWVkaWEtdHlwZT0iYXBwbGljYXRpb24veGh0bWwreG1sIiBwcm9wZXJ0aWVzPSJuYXYiLz48L21hbmlmZXN0PjxzcGluZT48aXRlbXJlZiBpZHJlZj0iY2hhcHRlciIvPjwvc3BpbmU+PC9wYWNrYWdlPlBLAwQUAAAAAAAAAJBdBNDNqJEAAACRAAAADQAAAGNoYXB0ZXIueGh0bWw8aHRtbCB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMTk5OS94aHRtbCI+PGhlYWQ+PHRpdGxlPkxhbnRlcm48L3RpdGxlPjwvaGVhZD48Ym9keT48cD5BIGxhbnRlcm4gaGVsZCBzdGVhZHkgb24gdGhlIHVwcGVyIGRlY2suPC9wPjwvYm9keT48L2h0bWw+UEsDBBQAAAAAAAAAkF2dyZvd3QAAAN0AAAAJAAAAbmF2LnhodG1sPGh0bWwgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkveGh0bWwiIHhtbG5zOmVwdWI9Imh0dHA6Ly93d3cuaWRwZi5vcmcvMjAwNy9vcHMiPjxoZWFkPjx0aXRsZT5Db250ZW50czwvdGl0bGU+PC9oZWFkPjxib2R5PjxuYXYgZXB1Yjp0eXBlPSJ0b2MiPjxvbD48bGk+PGEgaHJlZj0iY2hhcHRlci54aHRtbCI+TGFudGVybjwvYT48L2xpPjwvb2w+PC9uYXY+PC9ib2R5PjwvaHRtbD5QSwECFAMUAAAAAAAAAJBdb2GrLBQAAAAUAAAACAAAAAAAAAAAAAAAgAEAAAAAbWltZXR5cGVQSwECFAMUAAAAAAAAAJBdRFag3b8AAAC/AAAAFgAAAAAAAAAAAAAAgAE6AAAATUVUQS1JTkYvY29udGFpbmVyLnhtbFBLAQIUAxQAAAAAAAAAkF3JvKLNZQIAAGUCAAAIAAAAAAAAAAAAAACAAS0BAABib29rLm9wZlBLAQIUAxQAAAAAAAAAkF0E0M2okQAAAJEAAAANAAAAAAAAAAAAAACAAbgDAABjaGFwdGVyLnhodG1sUEsBAhQDFAAAAAAAAACQXZ3Jm93dAAAA3QAAAAkAAAAAAAAAAAAAAIABdAQAAG5hdi54aHRtbFBLBQYAAAAABQAFACIBAAB4BQAAAAA=','base64')
const offlineRoute='/__owned-opds-255/downloads/owned-lantern-255/video.epub'
const opening='The harbour lights faded behind the stern as the tide turned.'
const resume='Stars filled the northern horizon while the compass held steady.'
const prose=['Chapter 1: Departure','',opening,'','Chapter 2: Open Water','',resume,'','Chapter 3: Landfall','','Morning fog lifted over the headland.'].join('\n')
const profile=mkdtempSync(path.join(tmpdir(),'kinora-opds255-'))
const executablePath=process.env.KINORA_CHROMIUM??await engine.executablePath()
const browserOptions={headless:true,args:engine?.args.filter(arg=>arg!=='--single-process'),executablePath,
 viewport:{width,height:touch?844:900},hasTouch:touch,serviceWorkers:'block',reducedMotion:'reduce'}
let context
try{
 const blocked=[], downloadedReads=[], refusedAfterRestart=[]
 const installBoundary=async(cold=false)=>{
 context=await chromium.launchPersistentContext(profile,browserOptions)
 await context.route('**/*',route=>{
  const url=route.request().url()
  if(url===base+offlineRoute){if(cold){refusedAfterRestart.push(url);return route.abort()} downloadedReads.push(url);return route.fulfill({status:200,contentType:'application/epub+zip',body:epub})}
  if(url.startsWith('data:')||url.startsWith('blob:'+base+'/')||new URL(url).origin===base)return route.continue()
  blocked.push(url)
  return route.abort()
 })
 await context.addInitScript(({version,address,catalogue,pageTwo,results,prose,offlineRoute,epubSize,cold})=>{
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
  const offline='kstream://localhost/downloads/owned-lantern-255/video.epub'
  const nativeFetch=window.fetch.bind(window)
  window.fetch=(input,init)=>nativeFetch(input===offline?location.origin+offlineRoute:input,init)
  const storageKey='opds255.downloadState'
  const downloadRow=status=>({id:'owned-lantern-255',url:address.epub,title:'Northern Lantern Edition',
    kind:'book',extension:'epub',status,totalBytes:epubSize,downloadedBytes:status==='completed'?epubSize:0})
  window.opds255=trace
  window.isTauri=true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
  let attempts=0
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:value=>value,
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
     case 'get_downloads':return !cold&&localStorage.getItem(storageKey)?[downloadRow(localStorage.getItem(storageKey))]:[]
     case 'get_local_libraries':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
     case 'fetch_feed_xml':
      if(cold){trace.wrongOperations.push(cmd);throw {code:'blocked',message:'Network acquisition is disabled after restart.'}}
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
     case 'start_download':
      if(!cold&&args.url===address.epub&&args.kind==='book'&&args.extension==='epub'&&args.title==='Northern Lantern Edition'&&!localStorage.getItem(storageKey)){
        localStorage.setItem(storageKey,'queued')
        trace.requests.push({url:args.url,accept:'native-download-admission'})
        return downloadRow('queued')
      }
      trace.wrongOperations.push({cmd,args})
      throw {code:'blocked',message:'Only one authorized EPUB acquisition is allowed.'}
     case 'open_stream':
      trace.wrongOperations.push({cmd,args})
      throw {code:'blocked',message:'No native download or stream is authorized by this fixture.'}
     default:return null
    }
   }
  }
 },{version,address,catalogue,pageTwo,results,prose,offlineRoute,epubSize:epub.length,cold})
 const nextPage=context.pages()[0]??await context.newPage()
 nextPage.setDefaultTimeout(9000)
 nextPage.on('pageerror',error=>faults.push(error.message))
 return nextPage
 }
 const faults=[]
 let page=await installBoundary()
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
 // Exercise the persistent binary download handoff separately from the text-edition path.
 await hit(button('Close reader',reader))
 await hit(browse)
 await first.getByRole('heading',{name:'Authored Volume 28',exact:true}).waitFor()
 const epubSearch=first.getByRole('textbox',{name:'Search catalogue publications'})
 await epubSearch.fill('Voyage & Log')
 await epubSearch.press('Enter')
 await hit(button('Download full EPUB',card('Northern Lantern Edition')))
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.bookshelf.v1.default')??'[]').some(x=>x.downloadId==='owned-lantern-255'&&!x.hasCachedFile))
 assert.deepEqual((await trace()).requests.filter(x=>x.url===address.epub),[{url:address.epub,accept:'native-download-admission'}])
 await page.goto(base+'/books')
 const lantern=button(/^Northern Lantern Edition \(EPUB\)/)
 await hit(lantern)
 await page.getByText('"Northern Lantern Edition" is queued. View Downloads to check its progress.',{exact:true}).waitFor()
 assert.deepEqual(downloadedReads,[],'No file access while the download is queued.')
 await page.evaluate(()=>localStorage.setItem('opds255.downloadState','completed'))
 await page.reload({waitUntil:'domcontentloaded'})
 await hit(lantern)
 const lanternReader=dialog('Reading: Northern Lantern Edition')
 await lanternReader.getByText('A lantern held steady on the upper deck.',{exact:true}).waitFor()
 assert.deepEqual(downloadedReads,[base+offlineRoute])
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.bookshelf.v1.default')??'[]').some(x=>x.id==='download:owned-lantern-255'&&x.hasCachedFile))
 await capture('owned-epub-reader')
 // Close the Chromium process and reopen its same disposable disk profile, with no native file access.
 // No script copies or injects the indexed DB data; the previous app writes are the only cache contents.
 await page.evaluate(()=>localStorage.removeItem('opds255.downloadState'))
 await context.close()
 page=await installBoundary(true)
 const coldResponse=await page.goto(base+'/books',{waitUntil:'domcontentloaded'})
 assert.ok(coldResponse?.ok())
 assert.equal(sha(await coldResponse.body()),compiled,'Restart must serve the same exact compiled index.')
 const coldLantern=button(/^Northern Lantern Edition \(EPUB\)/)
 const coldReader=dialog('Reading: Northern Lantern Edition')
 await coldLantern.waitFor()
 await switchProfile('OPDS Owner','OPDS Guest','opds-guest')
 await coldLantern.waitFor({state:'hidden'})
 await switchProfile('OPDS Guest','OPDS Owner','default')
 await hit(coldLantern)
 await coldReader.getByText('A lantern held steady on the upper deck.',{exact:true}).waitFor()
 assert.deepEqual(refusedAfterRestart,[],'A cold reopen must not even request the persisted native download.')
 assert.deepEqual(downloadedReads,[base+offlineRoute])
 assert.deepEqual(await trace(),{requests:[],wrongOperations:[]})
 assert.deepEqual(faults,[])
 await capture('owned-epub-cold-cache')
 const receipt={revision,productDelta,compiled,width,touch,fixtureSha:sha(catalogue+pageTwo+results+prose),
  acquisitionRequests:originalRequests.requests.map(entry=>entry.url.slice(fixture.length)),
  pagination:28,query:'Voyage & Log',permissionTimeoutWrongFormat:true,loanSampleUnsupportedSuppressed:true,
  chapter:saved.progress.chapterIndex,bookmarks:saved.progress.bookmarks.length,guestIsolated:true,offlineCachedReopen:true,
  ownedEpubSha:sha(epub),ownedEpubReads:downloadedReads.length,ownedEpubCachedReopen:true,chromiumProcessRestart:true,coldGuestIsolated:true,
  nativeNetwork:false,nativeDownload:false,realProvider:false}
 if(out)writeFileSync(path.join(out,`opds-${width}.json`),JSON.stringify(receipt,null,2)+'\n')
 console.log(JSON.stringify(receipt))
}finally{try{await context?.close()}finally{rmSync(profile,{recursive:true,force:true})}}
