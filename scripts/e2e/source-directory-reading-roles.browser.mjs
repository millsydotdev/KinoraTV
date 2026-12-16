#!/usr/bin/env node
// #236 source type vs exact owned book, four real app routes, no live provider call.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
const hash=s=>createHash('sha256').update(s).digest('hex')
const head=process.env.KINORA_E2E_EXPECTED_SHA
assert.match(head??'',/^[a-f0-9]{40}$/)
assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),head)
const loop=new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.match(loop,/^http:\/\/127\.0\.0\.1:\d+$/)
const ui='http://tauri.localhost'
const served=await fetch(loop+'/sources?tab=discovery',{redirect:'error'})
assert.equal(served.status,200)
const index=hash(readFileSync(path.join(process.env.KINORA_APP_DIST??'dist','index.html')))
assert.equal(hash(Buffer.from(await served.arrayBuffer())),index)
const mode=process.env.KINORA_236_EXPECT
assert.ok(['misleading-reader','typed'].includes(mode))
const catalogueTitle='Authored public book catalogue'
const marker='A local reader opened this actual one-page fixture, not the source listing.'
const expectedOpds='https://www.gutenberg.org/ebooks/'
const publicRecords=[
 ['Internet Archive Open Library','Metadata Database'],
 ['Comic Book Plus Golden Age Archive','Public Archive Portal'],
 ['MIT OpenCourseWare','Public Archive Portal'],
]
const tools=path.resolve(process.env.KINORA_BROWSER_TOOLS)
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const width=Number(process.env.KINORA_E2E_WIDTH??0)
assert.ok([0,1440,390].includes(width))
function seed({expectedOpds,catalogueTitle}){
 const put=(key,value)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(value))}
 localStorage.setItem('kinora.version.v1','0.6.2')
 put('kinora.prefs.v2',{demoMode:false,soundFeedback:false})
 put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
 put('kinora.whats_new_seen.v2.default',{versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]})
 window.isTauri=true
 window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
 window.__sourceRoles={feed:[],unexpected:[]}
 window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
  async invoke(cmd,args={}){
   if(cmd==='load_sources')return {sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
   if(cmd==='app_info')return {version:'0.6.2',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
   if(cmd==='get_platform_mode')return {mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
   if(cmd==='fetch_feed_xml'&&args.url===expectedOpds){
    window.__sourceRoles.feed.push('known catalogue fixture')
    return '<feed xmlns="http://www.w3.org/2005/Atom"><id>urn:test:catalogue</id><title>'+catalogueTitle+'</title><entry><id>urn:test:book-1</id><title>Authored edition listing</title><author><name>Fixture Writer</name></author><link rel="http://opds-spec.org/acquisition/open-access" type="application/epub+zip" href="https://edition.fixture.invalid/one.epub"/></entry></feed>'
   }
   if(/^open_(stream|xtream)|^start_download|^fetch_feed_xml$/.test(cmd)){window.__sourceRoles.unexpected.push(cmd);throw Error('Outside fixture scope')}
   if(['get_local_libraries','dvr_get_recordings','dvr_get_rules','get_downloads'].includes(cmd))return []
   return null
  },
 }
}
for(const [w,h] of [[1440,900],[390,844]])if(!width||width===w){
  const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM||await bin.executablePath(),args:bin?.args,headless:true})
  try{
  const context=await browser.newContext({viewport:{width:w,height:h},hasTouch:w===390,reducedMotion:'reduce',serviceWorkers:'block'})
  const errors=[]
  try{
   await context.route('**/*',async route=>{
    const u=new URL(route.request().url())
    if(u.origin===ui)return route.fulfill({response:await route.fetch({url:loop+u.pathname+u.search,maxRedirects:0})})
    if(u.protocol==='data:')return route.continue()
    return route.abort()
   })
   await context.addInitScript(seed,{expectedOpds,catalogueTitle})
   const p=await context.newPage()
   p.setDefaultTimeout(12000)
   p.on('pageerror',e=>errors.push(e.message))
   const active=l=>w===390?l.tap():l.click()
   const openRef=async name=>{
    const dir=p.getByRole('searchbox',{name:'Search the media directory',exact:true})
    await dir.fill(name)
    await active(p.getByRole('button',{name:'Open details for '+name,exact:true}))
    const d=p.getByRole('dialog',{name,exact:true})
    await d.waitFor()
    return d
   }
   const dismiss=async d=>{await p.keyboard.press('Escape');await d.waitFor({state:'hidden'})}
   const trace=()=>p.evaluate(()=>window.__sourceRoles)
   await p.goto(ui+'/sources?tab=discovery')
   await active(p.getByRole('button',{name:'All Media Directory',exact:true}))
   for(const [name,role] of (process.env.KINORA_151_ENABLE ? publicRecords.slice(0,1) : publicRecords)){
    const d=await openRef(name)
    const old=d.getByRole('button',{name:'Open Book Reader',exact:true})
    if(mode==='misleading-reader'){
     await active(old)
     const empty=p.getByRole('dialog',{name:'Reading: '+name,exact:true})
     await empty.waitFor()
     console.log(JSON.stringify({mode,w,unfoundedReaderFor:name}))
     await dismiss(empty)
     if(await d.isVisible())await dismiss(d)
     continue
    }else{
     assert.equal(await old.count(),0)
     assert.equal(await d.locator('.res-cap-pill').textContent(),role)
     await d.getByText('This is a source listing, not a book or lesson you can open in Kinora.',{exact:true}).waitFor()
     assert.match(await d.locator('.res-detail-props-grid').innerText(),/External \/ Catalog Reference/)
    }
    await active(d.getByRole('button',{name:/^Open Resource Portal/}))
    const boundary=p.getByRole('dialog',{name:'Open External Resource?',exact:true})
    await boundary.waitFor()
    await active(boundary.getByRole('button',{name:'Cancel',exact:true}))
    await boundary.waitFor({state:'hidden'})
    if(name===publicRecords[0][0]){
     await active(d.getByRole('button',{name:'Save to My Sources',exact:true}))
     await d.getByRole('button',{name:'Remove from My Sources',exact:true}).waitFor()
     assert.equal(await d.locator('.res-provenance-pill').textContent(),'Personal Source')
    }
    await dismiss(d)
   }
   if(process.env.KINORA_151_ENABLE) {
    assert.equal(mode,'typed')
    const name=publicRecords[0][0]
    const red=process.env.KINORA_151_ENABLE==='baseline'
    assert.ok(red||process.env.KINORA_151_ENABLE==='candidate')
    await active(p.getByRole('tab',{name:/^My Sources \(/}))
    const card=p.locator('article.res-card').filter({has:p.getByRole('heading',{name,exact:true})})
    await card.waitFor();
    const value=()=>p.evaluate(id=>{
      const all=JSON.parse(localStorage.getItem('kinora.personalMediaLibrary.v1')??'{}').items??{};
      const row=all[id];
      return row?.resourceId===id?row.enabled!==false:null;
    },'res-boo-open-library')
    assert.equal(await value(),true)
    if(red){
      assert.equal(await card.getByRole('switch').count(),0)
      await active(card.getByRole('button',{name:'Active',exact:true}))
      await card.getByRole('button',{name:'Disabled',exact:true}).waitFor()
    }else{
      const toggle=card.getByRole('switch',{name:'Enable '+name,exact:true})
      await toggle.waitFor()
      assert.equal(await toggle.getAttribute('aria-checked'),'true')
      if(w===390)await toggle.tap();else await toggle.press('Space')
      await card.getByRole('switch',{name:'Enable '+name,checked:false,exact:true}).waitFor()
      if(w!==390)assert.ok(await toggle.evaluate(e=>e===document.activeElement))
    }
    assert.equal(await value(),false)
    await p.reload()
    await card.waitFor()
    assert.equal(await value(),false)
    if(!red)await card.getByRole('switch',{name:'Enable '+name,checked:false,exact:true}).waitFor()
    assert.deepEqual((await trace()).feed,[])
    assert.deepEqual((await trace()).unexpected,[])
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({head,w,scope:'151-wide-source-enable',red,savedAfterReload:true}))
    continue
   }
   assert.deepEqual((await trace()).feed,[])
   if(mode==='misleading-reader')continue
   const cat=await openRef('Project Gutenberg Ebook Archive')
   await active(cat.getByRole('button',{name:'Browse OPDS Catalogue',exact:true}))
   const feed=p.getByRole('dialog',{name:catalogueTitle,exact:true})
   await feed.getByRole('heading',{name:'Authored edition listing',exact:true}).waitFor()
   assert.equal((await trace()).feed.length,1)
   assert.equal(await p.getByRole('dialog',{name:/^Reading:/}).count(),0)
   await dismiss(feed);await dismiss(cat)
   await p.goto(ui+'/books')
   const choose=p.waitForEvent('filechooser')
   await active(p.getByRole('button',{name:'Open a local book',exact:true}))
   await (await choose).setFiles({name:'Source role owned reading.txt',mimeType:'text/plain',buffer:Buffer.from(marker)})
   const reader=p.getByRole('dialog',{name:/^Reading: .*Source role owned reading/i})
   await reader.getByText(marker,{exact:true}).waitFor()
   assert.deepEqual((await trace()).unexpected,[])
   assert.deepEqual(errors,[])
   console.log(JSON.stringify({head,w,h,mode,index,referenceControls:3,actualCatalogueEntry:true,actualLocalReader:true}))
  }finally{await context.close()}
  }finally{await browser.close()}
}
