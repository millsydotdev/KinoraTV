import assert from 'node:assert/strict'
import { fileURLToPath,pathToFileURL } from 'node:url'
import { access, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
const root=path.resolve(process.env.KINORA_APP_ROOT??fileURLToPath(new URL('../../',import.meta.url)))
const {preview}=await import(pathToFileURL(path.join(root,'node_modules/vite/dist/node/index.js')))
const outDir=path.resolve(process.env.KINORA_APP_DIST??path.join(root,'dist'))
const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim()
const sha=data=>createHash('sha256').update(data).digest('hex')
const cases=(process.env.KINORA_SEARCH_ACCEPTANCE_CASES??'search,diagnostics').split(',')
assert.ok(cases.length&&cases.every(x=>['search','diagnostics'].includes(x)))
assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'', /^[0-9a-f]{40}$/)
assert.equal(git('rev-parse','HEAD'),process.env.KINORA_E2E_EXPECTED_SHA)
const index=await readFile(path.join(outDir,'index.html'))
const tools=path.resolve(root,process.env.KINORA_BROWSER_TOOLS??'../.kinora-browser-tools/node_modules')
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/index.js')))).default
const server=await preview({root,configFile:false,build:{outDir},preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
let browser
try {
 const address=server.httpServer.address();assert.ok(address&&typeof address==='object')
 const origin='http://127.0.0.1:'+address.port
 const rootPage=await fetch(origin+'/');assert.ok(rootPage.ok)
 assert.equal(sha(Buffer.from(await rootPage.arrayBuffer())),sha(index))
 browser=await chromium.launch({headless:true,args:bin?.args,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]]) for(const name of cases){
  const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block',acceptDownloads:true})
  try{
   await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
   await context.addInitScript(()=>{
    if(localStorage.getItem('kinora.version.v1'))return
    localStorage.setItem('kinora.version.v1','0.6.2')
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
   })
   const page=await context.newPage(),errors=[]
   page.on('pageerror',error=>errors.push(String(error)))
   page.setDefaultTimeout(6500)
   const activate=locator=>touch?locator.tap():locator.press('Enter')
   const goto=p=>page.goto(origin+p,{waitUntil:'domcontentloaded'})
   const focused=async (locator)=>{
     const handle=await locator.elementHandle()
     assert.ok(handle)
     await page.waitForFunction(el=>document.activeElement===el,handle)
     await page.evaluate(()=>new Promise(resolve=>{ const until=performance.now()+120; const sampled=()=>performance.now()>=until?resolve():requestAnimationFrame(sampled); requestAnimationFrame(sampled) }))
     assert.ok(await locator.evaluate(el=>document.activeElement===el),'focus remained on exact target')
   }
   if(name==='search'){
    await goto('/help')
    await page.getByRole('heading',{name:'Find a guide',exact:true}).waitFor()
    await goto('/search?q=orbit&type=films')
    const opener=page.getByRole('button',{name:'Open on-screen keyboard',exact:true})
    const input=page.getByRole('searchbox',{name:'Search the catalogue and guide',exact:true})
    const kb=page.getByRole('dialog',{name:'Search Catalogue & Guide',exact:true})
    const assertQuery=async (query)=>{
      await page.waitForFunction(query=>{
       const p=new URLSearchParams(location.search)
       return p.get('type')==='films'&&p.get('q')===query&&
        document.querySelector('input[aria-label="Search the catalogue and guide"]')?.value===(query??'')&&
        (document.querySelector('.virtual-kb-backdrop')===null||
          (document.querySelector('.virtual-kb-value')?.textContent??'')===(query??''))
      },query)
      if(query)assert.equal(await page.getByRole('group',{name:'Result type',exact:true}).getByRole('button',{name:/^Movies/}).getAttribute('aria-pressed'),'true')
    }
    await assertQuery('orbit')
    const history=await page.evaluate(()=>window.history.length)
    await activate(opener);await kb.waitFor()
    await page.waitForFunction(()=>document.activeElement?.matches('.virtual-kb-key'))
    await activate(kb.getByRole('button',{name:'x',exact:true}))
    if(process.env.KINORA_SEARCH_ACCEPTANCE_RED==='1'){
     await page.waitForFunction(()=>new URLSearchParams(location.search).get('q')==='orbitx'&&window.history.length>0)
     await page.waitForFunction(()=>!new URLSearchParams(location.search).has('type'))
     assert.equal(await page.evaluate(()=>window.history.length),history+1)
     console.log(JSON.stringify({name,width,touch,baselineRed:true,cause:'type lost, history pushed'}));assert.deepEqual(errors,[]);continue
    }
    await assertQuery('orbitx')
    for(const q of ['orbit','orbi','orb','or','o',null]){
      await activate(kb.getByRole('button',{name:'Backspace',exact:true}));await assertQuery(q)
    }
    assert.equal(await page.evaluate(()=>window.history.length),history)
    if(touch)await activate(kb.getByRole('button',{name:'Close keyboard',exact:true}))
    else await page.keyboard.press('Escape')
    await kb.waitFor({state:'hidden'});await focused(opener)
    await activate(opener);await kb.waitFor()
    await page.waitForFunction(()=>document.activeElement?.matches('.virtual-kb-key'))
    await activate(kb.getByRole('button',{name:'Submit',exact:true}))
    await kb.waitFor({state:'hidden'});await focused(input)
    await page.goBack({waitUntil:'domcontentloaded'});await page.waitForURL(origin+'/help')
    await page.getByRole('heading',{name:'Find a guide',exact:true}).waitFor()
   }else if(name==='diagnostics'){
    await goto('/help')
    await activate(page.getByRole('navigation',{name:'Quick help'}).getByRole('link',{name:'Diagnostics',exact:true}))
    await page.waitForURL(u=>u.pathname==='/settings/data' && u.searchParams.get('highlight')==='set-diagnostic-report')
    const row=page.locator('#set-diagnostic-report'),review=row.getByRole('button',{name:'Review report',exact:true})
    const modal=page.getByRole('dialog',{name:'Review diagnostic report',exact:true})
    const contents=modal.getByLabel('Exact diagnostic report contents',{exact:true})
    await focused(row)
    let downloads=0;page.on('download',()=>downloads++)
    await activate(review);await modal.waitFor()
    await activate(modal.getByRole('button',{name:'Cancel',exact:true}))
    await modal.waitFor({state:'hidden'});assert.equal(downloads,0)
    await activate(review);await modal.waitFor()
    const shown=await contents.textContent()
    const report=JSON.parse(shown)
    assert.deepEqual(Object.keys(report).sort(),['app','display','generatedAt','sourceCounts'])
    assert.deepEqual(Object.keys(report.app).sort(),['buildProfile','commitHash','name','targetArch','targetOs','version'])
    assert.deepEqual(Object.keys(report.sourceCounts).sort(),['channels','guides','manualMappings','playlists'])
    assert.equal(report.app.name,'Kinora');assert.equal(report.app.version,'0.6.2')
    assert.equal(report.app.buildProfile,'unknown');assert.equal(report.app.commitHash,'unknown')
    assert.equal(report.display.viewportWidth,width)
    assert.ok(Number.isFinite(Date.parse(report.generatedAt)))
    const response=page.waitForEvent('download')
    await activate(modal.getByRole('button',{name:'Download report',exact:true}))
    const file=await response
    assert.match(file.suggestedFilename(),/^kinora-diagnostics-\d{4}-\d{2}-\d{2}\.json$/)
    const downloadPath=await file.path();await access(downloadPath)
    assert.equal((await readFile(downloadPath,'utf8')),shown)
    assert.equal(downloads,1)
   }
   assert.deepEqual(errors,[])
   console.log(JSON.stringify({name,width,height,touch,distIndexSha:sha(index),passed:true}))
  }finally{await context.close()}
 }
}finally{try{await browser?.close()}finally{await server.close()}}
