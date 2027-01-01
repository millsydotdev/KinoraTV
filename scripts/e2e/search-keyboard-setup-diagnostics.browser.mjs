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
assert.ok(cases.length&&cases.every(x=>['search','diagnostics','clipboard'].includes(x)))
assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'', /^[0-9a-f]{40}$/)
assert.equal(git('rev-parse','HEAD'),process.env.KINORA_E2E_EXPECTED_SHA)
const index=await readFile(path.join(outDir,'index.html'))
const tools=path.resolve(root,process.env.KINORA_BROWSER_TOOLS??'../.kinora-browser-tools/node_modules')
const {chromium}=await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const server=await preview({root,configFile:false,build:{outDir},preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
let browser
try {
 const address=server.httpServer.address();assert.ok(address&&typeof address==='object')
 const origin='http://127.0.0.1:'+address.port
 const rootPage=await fetch(origin+'/');assert.ok(rootPage.ok)
 assert.equal(sha(Buffer.from(await rootPage.arrayBuffer())),sha(index))
 browser=await chromium.launch({headless:true,args: bin?.args.filter(arg => arg !== '--single-process'),executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath()})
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
   const soundProof=name==='clipboard' && process.env.KINORA_220_COPY_FEEDBACK==='1'
   if(soundProof) await context.addInitScript(()=>{
    const records=[]
    window.copyToneProof=records
    const original=AudioContext.prototype.createOscillator
    AudioContext.prototype.createOscillator=function(...args){
     const oscillator=Reflect.apply(original,this,args)
     const record={from:null,to:null,ended:false}
     records.push(record)
     const set=oscillator.frequency.setValueAtTime.bind(oscillator.frequency)
     const ramp=oscillator.frequency.exponentialRampToValueAtTime.bind(oscillator.frequency)
     oscillator.frequency.setValueAtTime=(frequency,...rest)=>{record.from=frequency;return set(frequency,...rest)}
     oscillator.frequency.exponentialRampToValueAtTime=(frequency,...rest)=>{record.to=frequency;return ramp(frequency,...rest)}
     oscillator.addEventListener('ended',()=>{record.ended=true},{once:true})
     return oscillator
    }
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
   }else if(name==='clipboard'){
    await context.grantPermissions(['clipboard-read','clipboard-write'],{origin})
    await goto('/search?q=orbit&type=films')
    const opener=page.getByRole('button',{name:'Open on-screen keyboard',exact:true})
    const kb=page.getByRole('dialog',{name:'Search Catalogue & Guide',exact:true})
    const paste=kb.getByRole('button',{name:'Paste',exact:true})
    const status=kb.getByRole('status')
    const query=()=>page.evaluate(()=>({q:new URLSearchParams(location.search).get('q'),type:new URLSearchParams(location.search).get('type'),length:history.length}))
    const check=async(q,length)=>{
     await page.waitForFunction(({q,length})=>{
      const u=new URLSearchParams(location.search)
      return u.get('q')===q&&u.get('type')==='films'&&history.length===length
       &&document.querySelector('input[aria-label="Search the catalogue and guide"]')?.value===q
     },{q,length})
    }
    const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const initial=await query()
    assert.equal(initial.q,'orbit')
    await page.evaluate(()=>navigator.clipboard.writeText(' cinema'))
    await activate(opener)
    await activate(paste)
    await status.filter({hasText:/^Pasted from clipboard$/}).waitFor()
    await check('orbit cinema',initial.length)
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),' cinema')
    // Controlled denial and delay use only the clipboard boundary; route, key, and feedback remain production.
    await page.evaluate(()=>Object.defineProperty(navigator.clipboard,'readText',{
      configurable:true,value:()=>Promise.reject(new DOMException('Authored clipboard refusal','NotAllowedError')),
    }))
    await activate(paste)
    await status.filter({hasText:/^Clipboard access unavailable$/}).waitFor()
    await check('orbit cinema',initial.length)
    const hold=()=>page.evaluate(()=>Object.defineProperty(navigator.clipboard,'readText',{
      configurable:true,value:()=>new Promise(resolve=>{window.releaseOwnedPaste=resolve}),
    }))
    const release=()=>page.evaluate(()=>{ const resolve=window.releaseOwnedPaste;delete window.releaseOwnedPaste;resolve(' stale') })
    await hold();await activate(paste)
    await status.filter({hasText:/^Checking clipboard…$/}).waitFor()
    assert.equal(await paste.getAttribute('aria-busy'),'true')
    await activate(kb.getByRole('button',{name:'x',exact:true}))
    await release();await settle()
    await check('orbit cinemax',initial.length)
    assert.equal(await status.textContent(),'')
    await hold();await activate(paste)
    await status.filter({hasText:/^Checking clipboard…$/}).waitFor()
    await activate(kb.getByRole('button',{name:'Close keyboard',exact:true}))
    await kb.waitFor({state:'hidden'})
    await focused(opener)
    await activate(opener)
    await release();await settle()
    assert.equal(await status.textContent(),'')
    await check('orbit cinemax',initial.length)
    await page.evaluate(()=>{ delete navigator.clipboard.readText })
    await page.evaluate(()=>navigator.clipboard.writeText(''))
    await activate(paste)
    await status.filter({hasText:/^Clipboard is empty$/}).waitFor()
    await check('orbit cinemax',initial.length)

    await page.evaluate(()=>{
      const key='kinora.prefs.v2'
      localStorage.setItem(key,JSON.stringify({...JSON.parse(localStorage.getItem(key)??'{}'),demoMode:true}))
    })
    if(soundProof){
     await goto('/settings/audio')
     await activate(page.locator('summary').filter({hasText:'Levels by sound'}))
     for(const label of ['Copy confirmation sound level','Copy errors sound level']){
      const range=page.getByRole('slider',{name:label,exact:true})
      assert.equal(await range.inputValue(),'0')
      await range.press('End')
      assert.equal(await range.inputValue(),'100')
     }
     await page.waitForFunction(()=>{
      const levels=JSON.parse(localStorage.getItem('kinora.prefs.v2')??'{}').interfaceSoundCategories
      return levels?.confirm===100&&levels?.error===100
     })
    }
    await goto('/movies/sintel')
    const share=page.getByRole('button',{name:'Share Sintel',exact:true})
    await activate(share)
    const modal=page.getByRole('dialog',{name:'Share Sintel',exact:true})
    const copy=modal.getByRole('button',{name:'Copy Link',exact:true})
    const link=await modal.getByLabel('Kinora share URL',{exact:true}).inputValue()
    assert.ok(link.endsWith('/movies/sintel'))
    await page.evaluate(()=>Object.defineProperty(navigator.clipboard,'writeText',{
      configurable:true,value:()=>Promise.reject(new DOMException('Authored clipboard refusal','NotAllowedError')),
    }))
    await activate(copy)
    await page.getByText('Could not access clipboard',{exact:true}).waitFor()
    assert.equal(await modal.getByRole('button',{name:'Copied!',exact:true}).count(),0)
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'')
    if(soundProof){
     await page.waitForFunction(()=>window.copyToneProof.length===1&&window.copyToneProof[0].ended)
     assert.deepEqual(await page.evaluate(()=>window.copyToneProof),[{from:320,to:240,ended:true}])
    }
    await page.evaluate(()=>{delete navigator.clipboard.writeText})
    await activate(copy)
    await modal.getByRole('button',{name:'Copied!',exact:true}).waitFor()
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),link)
    if(soundProof){
     await page.waitForFunction(()=>window.copyToneProof.length===2&&window.copyToneProof[1].ended)
     assert.deepEqual(await page.evaluate(()=>window.copyToneProof),[
      {from:320,to:240,ended:true},{from:440,to:588,ended:true},
     ])
     if(!touch) await focused(modal.getByRole('button',{name:'Copied!',exact:true}))
    }
   }else if(name==='diagnostics'){
    const privateSource='https://diag-source.fixture.invalid/private-epg?token=SOURCE-SECRET-212'
    const privateHistory='PRIVATE-PROGRAMME-212'
    const privateReferrer='https://diag-referrer.fixture.invalid/PRIVATE-REFERRER-212'
    await goto('/help')
    await page.evaluate(({privateSource,privateHistory,privateReferrer})=>{
      localStorage.setItem('kinora.browser_playlists.v1',JSON.stringify([{
        id:'qa-212-private',name:'Authorised QA playlist 212',origin:'url',url:privateSource,label:'https://diag-source.fixture.invalid/…',
        addedAt:1,status:'failed',op:1,lastAttempt:1,lastSuccess:null,channels:[],entries:[],
        skipped:0,duplicates:0,warnings:[],error:'The authored playlist check timed out.',
      }]))
      localStorage.setItem('kinora.library.v2',JSON.stringify({recentSearches:[privateHistory],history:[{ref:"movie:"+privateHistory,at:1700000000000}]}))
      localStorage.setItem('kinora.prefs.v2',JSON.stringify({customReferrer:privateReferrer,refreshSchedule:'manual'}))
    },{privateSource,privateHistory,privateReferrer})
    await page.reload({waitUntil:'domcontentloaded'})
    const helpSearch=page.getByRole('searchbox',{name:'Search Help and Learning',exact:true})
    await helpSearch.fill('connection timed out')
    await activate(page.getByRole('link',{name:'Recover a source connection',exact:true}))
    await page.waitForURL(u=>u.pathname==='/sources')
    await activate(page.getByRole('button',{name:/^Authorised QA playlist 212, .*Open details$/}))
    const source=page.getByRole('dialog',{name:'Authorised QA playlist 212',exact:true})
    await source.getByRole('alert').getByText('The authored playlist check timed out.',{exact:true}).waitFor()
    await source.getByRole('button',{name:'Refresh now',exact:true}).waitFor()
    await goto('/help')
    await helpSearch.fill('diagnostic report')
    await activate(page.getByRole('link',{name:'Troubleshooting',exact:true}))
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
    for (const privateValue of [privateSource, privateHistory, privateReferrer, 'SOURCE-SECRET-212', 'Authorised QA playlist 212', 'diag-source.fixture.invalid', 'diag-referrer.fixture.invalid']) {
      assert.ok(!shown.includes(privateValue),'private data is absent from the exact report preview')
    }
    const report=JSON.parse(shown)
    assert.equal(report.sourceCounts.playlists,1,'the authored private source was actually loaded')
    assert.deepEqual(Object.keys(report).sort(),['app','display','generatedAt','sourceCounts'])
    assert.deepEqual(Object.keys(report.app).sort(),['buildProfile','commitShortId','name','targetArch','targetOs','version'])
    assert.deepEqual(Object.keys(report.sourceCounts).sort(),['channels','guides','manualMappings','playlists'])
    assert.equal(report.app.name,'Kinora');assert.equal(report.app.version,'0.6.2')
    assert.equal(report.app.buildProfile,'unknown');assert.equal(report.app.commitShortId,'unknown')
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
