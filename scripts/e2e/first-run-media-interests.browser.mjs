#!/usr/bin/env node
// Exercise actual personalized Help tours without starting provider, file or playback actions.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const base=new URL(process.env.KINORA_E2E_ORIGIN).origin
assert.equal(new URL(base).hostname,'127.0.0.1')
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.match(process.env.KINORA_E2E_EXPECTED_SHA??'',/^[0-9a-f]{40}$/)
assert.equal(sha,process.env.KINORA_E2E_EXPECTED_SHA)
const app=await fetch(base+'/help',{redirect:'error'})
assert.ok(app.ok)
assert.deepEqual(Buffer.from(await app.arrayBuffer()),readFileSync(process.env.KINORA_183_DIST_INDEX??'dist/index.html'))
const version=JSON.parse(readFileSync('package.json','utf8')).version
const modules=path.resolve(process.env.KINORA_BROWSER_TOOLS??'../.kinora-browser-tools/node_modules')
const { chromium }=await import(pathToFileURL(path.join(modules,'playwright-core/index.mjs')))
const binary=process.env.KINORA_CHROMIUM?null:(await import(pathToFileURL(path.join(modules,'@sparticuz/chromium/build/esm/index.js')))).default
const touch=process.env.KINORA_183_INPUT==='touch'
const matrix={
 tv:{label:'TV Guide',path:'/live',destination:'nav-live',group:'nav-group-live',explore:'live-filter'},
 films:{label:'Films',path:'/movies',destination:'nav-films',group:'nav-group-films',explore:'movies-search'},
 music:{label:'Music',path:'/music',destination:'nav-music',group:'nav-group-audio',explore:'media-search'},
 radio:{label:'Radio',path:'/radio',destination:'nav-radio',group:'nav-group-audio',explore:'radio-custom'},
 podcasts:{label:'Podcasts',path:'/podcasts',destination:'nav-podcasts',group:'nav-group-audio',explore:'podcast-feed'},
 books:{label:'Books',path:'/books',destination:'nav-books',group:'nav-group-reading',explore:'book-open'},
 audiobooks:{label:'Audiobooks',path:'/audiobooks',destination:'nav-audiobooks',group:'nav-group-audio',explore:'media-search'},
}
const cases=process.env.KINORA_183_AREAS?.split(',')??Object.keys(matrix)
assert.ok(cases.length&&cases.every(key=>key in matrix))
const browser=await chromium.launch({headless:true,args:binary?.args.filter(arg=>arg!=='--single-process'),executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath()})

try{
 for(const interest of cases){
  const spec=matrix[interest]
  const viewport=touch?{width:390,height:844}:{width:1440,height:900}
  const context=await browser.newContext({viewport,hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  const writes=[],out=[],effects=[],errors=[],activations=[]
  let page
  try{
   await context.route('**/*',r=>{
    const req=r.request(),url=new URL(req.url())
    if(!['GET','HEAD'].includes(req.method()))writes.push(req.method())
    if(url.origin===base)return r.continue()
    if(req.resourceType()==='media')out.push(req.resourceType())
    return r.abort()
   })
   await context.addInitScript(({interest,version})=>{
    if(localStorage.getItem('kinora.183-interest-matrix'))return
    localStorage.setItem('kinora.183-interest-matrix','1')
    localStorage.setItem('kinora.version.v1',version)
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[interest],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}))
    localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:true,viewMode:'desktop',layoutMode:'standard',refreshSchedule:'manual',contextualGuidance:false}))
   },{interest,version})
   page=await context.newPage()
   page.setDefaultTimeout(8000)
   page.on('pageerror',err=>errors.push(err.message))
   page.on('filechooser',async chooser=>{effects.push('file chooser');await chooser.setFiles([]).catch(()=>{})})
   page.on('download',()=>effects.push('download'))
   await page.goto(base+'/help',{waitUntil:'domcontentloaded'})
   const panel=page.locator('.guided-tour-callout')
   const key='kinora.guided_tour.v2.default.first-run'
   const read=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)??'null'),key)
   const protectedState=()=>page.evaluate(()=>{
     const exactKeys=['kinora.onboarding.v2','kinora.sources.v1','kinora.library.v2','kinora.browser_playlists.v1','kinora.podcast.subscriptions.v1','kinora.prefs.v2']
     return Object.fromEntries(exactKeys.map(key=>[key,localStorage.getItem(key)]))
   })
   const hit=locator=>touch?locator.tap():locator.press('Enter')
   const start=page.getByRole('button',{name:'Guided tour: Your Kinora',exact:true})
   await start.waitFor()
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
   const before=await protectedState()
   await hit(start)
   await panel.getByRole('heading',{name:'Home',exact:true}).waitFor()
   assert.deepEqual(await read(),{step:0,stepId:'home',status:'in_progress',context:interest})
   await hit(panel.getByRole('button',{name:'Next',exact:true}))
   await panel.getByRole('heading',{name:'Search Kinora',exact:true}).waitFor()
   await hit(panel.getByRole('button',{name:'Next',exact:true}))
   await panel.getByRole('heading',{name:'Open '+spec.label,exact:true}).waitFor()
   assert.equal((await read()).stepId,'open-'+interest)
   const candidates=['nav-toggle',spec.group,spec.destination]
   for(let count=0;count<3;count++){
    const handle=await page.waitForFunction(({candidates,seen})=>{
     const current=document.activeElement
     const id=current?.getAttribute('data-tour')
     return candidates.includes(id)&&!seen.includes(id)?id:false
    },{candidates,seen:activations})
    const id=await handle.jsonValue()
    const owner=page.locator('[data-tour="'+id+'"]:focus')
    if(id===spec.destination)assert.equal(await owner.getAttribute('href'),spec.path)
    activations.push(id)
    await hit(owner)
    if(id===spec.destination)break
   }
   assert.equal(activations.at(-1),spec.destination)
   await page.waitForURL(url=>url.origin===base&&url.pathname===spec.path)
   await panel.getByRole('heading',{name:'Explore '+spec.label,exact:true}).waitFor()
   await page.waitForFunction(expected=>document.activeElement?.getAttribute('data-tour')===expected,spec.explore)
   assert.equal(await panel.getAttribute('data-target-missing'),null)
   assert.deepEqual(await read(),{step:3,stepId:'explore-'+interest,status:'in_progress',context:interest})
   await hit(panel.getByRole('button',{name:'Next',exact:true}))
   await page.waitForURL(url=>url.origin===base&&url.pathname==='/help')
   await panel.getByRole('heading',{name:'Help and learning',exact:true}).waitFor()
   await hit(panel.getByRole('button',{name:'Finish tour',exact:true}))
   await panel.waitFor({state:'hidden'})
   assert.deepEqual(await read(),{step:4,stepId:'help',status:'completed',context:interest})
   await page.reload({waitUntil:'domcontentloaded'})
   await page.getByRole('button',{name:'Replay Your Kinora tour',exact:true}).waitFor()
   assert.deepEqual(await protectedState(),before)
   assert.deepEqual(writes,[]);assert.deepEqual(out,[]);assert.deepEqual(effects,[]);assert.deepEqual(errors,[])
   console.log(JSON.stringify({sha,interest,width:viewport.width,touch,actualRoute:spec.path,activations,actualTarget:spec.explore,onlySelectedInterest:true,completedAndReplays:true,noLibraryOrProviderSideEffects:true}))
  }catch(error){
   if(page)console.error(JSON.stringify({sha,interest,touch,activations,url:page.url(),active:await page.evaluate(()=>({target:document.activeElement?.getAttribute('data-tour')??null,label:document.activeElement?.getAttribute('aria-label')??null,step:document.querySelector('.guided-tour-callout h2')?.textContent??null}))}))
   throw error
  }finally{await context.close()}
 }
}finally{await browser.close()}
