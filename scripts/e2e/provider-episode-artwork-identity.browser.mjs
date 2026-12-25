#!/usr/bin/env node
// Original C16: an isolated typed provider-shaped artwork response; no external provider or playback.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { preview } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const env = process.env
const mode = env.KINORA_231_PROVIDER_ART
assert.ok(['red','green'].includes(mode))
const sha = value => createHash('sha256').update(value).digest('hex')
const head = execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
assert.match(env.KINORA_E2E_EXPECTED_SHA ?? '',/^[0-9a-f]{40}$/)
assert.equal(head,env.KINORA_E2E_EXPECTED_SHA)
const diff = sha(execFileSync('git',['diff','--binary','HEAD','--','src','src-tauri/src','package.json','index.html'],{cwd:root,maxBuffer:8e6}))
assert.match(env.KINORA_231_PROVIDER_DELTA ?? '',/^[0-9a-f]{64}$/)
assert.equal(diff,env.KINORA_231_PROVIDER_DELTA)
const index = await readFile(path.join(root,'dist/index.html'))
const evidence = env.KINORA_E2E_EVIDENCE_DIR
if (evidence) await mkdir(evidence,{recursive:true})
const fixtures = {}
for (const [key,name,digest,width,height] of [
 ['series','ninth-ward','b898a65995db721e20b05aaaa926e228e97f071cd5cd6148a26dc1f476423c47',1920,1072],
 ['a','ninth-ward-2','2d97d41d80ed22e115af1a5314df51cc9eabe3c4df3d69547746cc779fa60011',1376,768],
 ['b','ninth-ward-3','9c4b6722a32bf93719aafca35d0f13a35226563cb35d59e33fecb7423b30a155',1376,768],
]) {
 const raw = await readFile(path.join(root,'public','art',name+'.jpg'))
 assert.equal(sha(raw),digest)
 assert.equal(raw.subarray(0,3).toString('hex'),'ffd8ff')
 fixtures[key] = {base64:raw.toString('base64'),sha:digest,width,height}
}
const tools = path.resolve(root,env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium } = await import(pathToFileURL(path.join(tools,'playwright-core/index.mjs')))
const bin = env.KINORA_CHROMIUM ? null :
 (await import(pathToFileURL(path.join(tools,'@sparticuz/chromium/build/esm/index.js')))).default
const previewServer = await preview({root,configFile:false,preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}})
const address = previewServer.httpServer.address()
assert.ok(address && typeof address!=='string')
const base = 'http://127.0.0.1:'+address.port
const version = JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version
const names = {series:'Authored Provider Picture Relay',source:'Controlled Picture Catalogue',a:'First Picture',b:'Second Picture',c:'Third Picture'}
const identity = {sourceId:'xt-c16-picture-relay', seriesId:'400'}
const uri = '/series/'+encodeURIComponent('xt:'+identity.sourceId+':'+identity.seriesId)
const widthChoice = env.KINORA_271_WIDTH
if(widthChoice) assert.ok(['1440','390'].includes(widthChoice))
let browser
try {
 const resp=await fetch(base+uri,{redirect:'error'})
 assert.equal(resp.status,200)
 assert.deepEqual(Buffer.from(await resp.arrayBuffer()),index)
 browser=await chromium.launch({headless:true,args:bin?.args.filter(arg=>arg!=='--single-process'),executablePath:env.KINORA_CHROMIUM??await bin.executablePath()})
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]].filter(([width])=>!widthChoice||String(width)===widthChoice)){
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   const prevented=[]
   await ctx.route('**/*',r=>{
    const req=r.request(),url=new URL(req.url())
    if(req.resourceType()==='media'){prevented.push('media');return r.abort()}
    if(url.origin===base||url.protocol==='data:'||url.protocol==='blob:'&&url.origin===base)return r.continue()
    prevented.push('egress')
    return r.abort()
   })
   await ctx.addInitScript(({fixtures,version,names,identity,mode})=>{
    if(location.hostname!=='127.0.0.1')return
    const {sourceId,seriesId}=identity
    const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value))
    localStorage.setItem('kinora.version.v1',version)
    put('kinora.prefs.v2',{demoMode:false,refreshSchedule:'manual',soundFeedback:false,layoutMode:'standard'})
    put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:['series'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
    put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
    const publication='1'.repeat(32),detailPublication='2'.repeat(32)
    const keys=mode==='red'?Object.fromEntries(['series','a','b','c'].map(key=>[key,'authored:c16:image:'+key])):{series:`${sourceId}:series:${seriesId}:poster:${'1'.repeat(24)}`,a:`${sourceId}:episode:a:poster:${'2'.repeat(24)}`,b:`${sourceId}:episode:b:poster:${'3'.repeat(24)}`,c:`${sourceId}:episode:c:poster:${'4'.repeat(24)}`}
    const now=Math.floor(Date.now()/1000)
    const source={id:sourceId,name:names.source,addedAt:now,lastSuccess:now,movies:0,series:1,enabled:true}
    const catalogue={playbackPublication:publication,movies:[],series:[{id:seriesId,name:names.series,categoryId:'drama',year:2024,plot:'Authored source-shaped preview only.',extension:'webm',artworkKey:keys.series}]}
    const episode=(id,index)=>({id,title:names[id],number:index,plot:'One distinct authored episode.',runtimeSeconds:1200,releaseDate:'2024-08-09',extension:'webm',artworkKey:keys[id]})
    const details={sourceId,seriesId,playbackPublication:publication,detailPublication,plot:'A preview under one configured source.',genre:'Drama',cast:'Authored Field',seasons:[{number:1,episodes:[episode('a',1),episode('b',2),episode('c',3)]}]}
    const gates={}
    const release={}
    for(const key of ['b','c']) gates[key]=new Promise(resolve=>{release[key]=resolve})
    const receipts={requests:[],completions:[],seriesDetails:[],unexpected:[],release}
    window.kinoraC16Provider=receipts
    window.isTauri=true
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
    window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
     transformCallback(){return 0},unregisterCallback(){},convertFileSrc:v=>v,
     async invoke(cmd,args){
      switch(cmd){
       case 'app_info':return {name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
       case 'get_platform_mode':return {mode:'desktop',serverUrl:null,isServerActive:false,trustedDevicesCount:0,activeConnections:0}
       case 'load_sources':return {sources:[],guides:[],mappings:[],xtreamSources:[source]}
       case 'is_xtream_connected':return args?.sourceId===sourceId
       case 'load_xtream_catalogue':return args?.sourceId===sourceId?catalogue:null
       case 'xtream_series_details':
        if(args?.sourceId!==sourceId||args?.seriesId!==seriesId){
         receipts.unexpected.push(cmd);throw new Error('Wrong series owner')
        }
        receipts.seriesDetails.push([args.sourceId,args.seriesId]);return mode==='green'&&receipts.seriesDetails.length===1?{...details,seriesId:'wrong-parent'}:details
       case 'xtream_artwork':case 'xtream_artwork_receipt': {
        if((mode==='red')!==(cmd==='xtream_artwork')){receipts.unexpected.push(cmd);return null}
        const key=Object.keys(keys).find(key=>keys[key]===args?.artworkKey)
        if(!key){receipts.unexpected.push(cmd);return null}
        receipts.requests.push(key)
        if(gates[key])await gates[key]
        receipts.completions.push(key)
        if(key==='c'&&mode==='red')return null
        const returned=key==='c'?'a':key
        const bytes=Array.from(atob(fixtures[returned].base64),char=>char.charCodeAt(0))
        return {artworkKey:keys[returned],sha256:fixtures[returned].sha,mimeType:'image/jpeg',bytes}
       }
       case 'get_local_libraries':return []
       case 'get_local_media_catalogue':return {movies:[],series:[],music:[],totalMediaBytes:0}
       default:
        if(/^(?:connect_|refresh_xtream|open_|start_(?:play|stream)|play_|.*secret)/i.test(cmd)){
         receipts.unexpected.push(cmd);throw new Error('Not an allowed operation for artwork-only replay')
        }
        return null
      }
     }
    }
   },{fixtures,version,names,identity,mode})
   const page=await ctx.newPage()
   const errors=[]
   page.on('pageerror',e=>errors.push(e.message))
   page.setDefaultTimeout(9500)
   const act=loc=>touch?loc.tap():loc.press('Enter')
   const button=(scope,name)=>scope.getByRole('button',{name,exact:typeof name==='string'})
   const panel=(id,index)=>page.getByRole('dialog',{name:'S01 E0'+index+': '+names[id],exact:true})
   const artwork=owner=>owner.locator('.episode-detail-hero-media')
   const dimsAndSource=async(locator,key)=>{
    const handle=await locator.elementHandle()
    const expected='data:image/jpeg;base64,'+fixtures[key].base64
    const receipt=await page.waitForFunction(({el,expected})=>{
     const src=el.currentSrc||el.src
     return el.complete&&el.naturalWidth>0&&src===expected ? {src,width:el.naturalWidth,height:el.naturalHeight}:false
    },{el:handle,expected})
    const {src,width,height}=await receipt.jsonValue()
    assert.match(src,/^data:image\/jpeg;base64,/)
    return {sha:sha(Buffer.from(src.split(',')[1],'base64')),width,height}
   }
   const exactFixture=async(locator,key)=>{
    const actual=await dimsAndSource(locator,key)
    assert.deepEqual(actual,{sha:fixtures[key].sha,width:fixtures[key].width,height:fixtures[key].height})
    return actual
   }
   const release=key=>page.evaluate(key=>window.kinoraC16Provider.release[key](),key)
   const requestCount=key=>page.evaluate(key=>window.kinoraC16Provider.requests.filter(item=>item===key).length,key)
   const requested=(key,before)=>page.waitForFunction(({key,before})=>window.kinoraC16Provider.requests.filter(item=>item===key).length>before,{key,before})
   const completed=key=>page.waitForFunction(key=>window.kinoraC16Provider.completions.includes(key),key)
   const paint=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
   const shot=label=>evidence?page.screenshot({path:path.join(evidence,'231-provider-'+mode+'-'+width+'-'+label+'.png'),animations:'disabled'}):null
   await page.goto(base+uri,{waitUntil:'domcontentloaded'})
   await page.getByRole('heading',{name:names.series,exact:true}).waitFor()
   await page.getByText('TV Show · '+names.source,{exact:true}).waitFor()
   if(mode==='green'){
    await page.getByRole('heading',{name:'Could not load episodes',exact:true}).waitFor()
    assert.equal(await page.locator('.episode-item').count(),0)
    assert.equal(await page.locator('a[href^="/watch/"]').count(),0)
    await shot('wrong-series-parent-refused')
    await act(button(page,'Try again'))
   }
   const hero=page.locator('.detail-backdrop').getByRole('img',{name:names.series,exact:true})
   const ownedSeries=await exactFixture(hero,'series')
   const opener=button(page,'View details for '+names.a)
   const cards=page.locator('.episode-item')
   const cardA=cards.filter({has:page.getByRole('heading',{name:names.a,exact:true})})
   await cardA.scrollIntoViewIfNeeded()
   const ownedCard=await exactFixture(cardA.locator('.episode-card-art img'),'a')
   await act(opener)
   const a=panel('a',1)
   const ownedA=await exactFixture(artwork(a).locator('img'),'a')
   const beforeB=await requestCount('b')
   await act(button(a,/Next Episode.*Second Picture/))
   const b=panel('b',2)
   await b.waitFor()
   await artwork(b).scrollIntoViewIfNeeded()
   await requested('b',beforeB)
   const wrongImage=artwork(b).locator('img')
   if(mode==='red'){
    await exactFixture(wrongImage,'a')
    await shot('wrong-old-episode-under-new-title')
   }else{
    await artwork(b).getByRole('img',{name:'Loading artwork for '+names.b,exact:true}).waitFor()
    await artwork(b).getByText('Loading still',{exact:true}).waitFor()
    assert.equal(await wrongImage.count(),0)
    assert.equal(await artwork(b).getByRole('img',{name:/artwork unavailable/i}).count(),0)
    await shot('held-exact-episode')
   }
   const beforeC=await requestCount('c')
   await act(button(b,/Next Episode.*Third Picture/))
   const c=panel('c',3)
   await c.waitFor()
   await artwork(c).scrollIntoViewIfNeeded()
   await requested('c',beforeC)
   if(mode==='green'){
    await artwork(c).getByRole('img',{name:'Loading artwork for '+names.c,exact:true}).waitFor()
   }
   await release('b')
   await completed('b')
   await paint()
   if(mode==='green'){
    assert.equal(await artwork(c).locator('img').count(),0,'Late B must not appear as C')
    assert.equal(await artwork(c).getByRole('img',{name:'Loading artwork for '+names.c,exact:true}).count(),1)
   }
   await release('c')
   await completed('c')
   await artwork(c).getByRole('img',{name:names.c+', artwork unavailable',exact:true}).waitFor()
   assert.equal(await artwork(c).locator('img').count(),0)
   if(mode==='green') await artwork(c).getByText('Still unavailable',{exact:true}).waitFor()
   await shot('actually-unavailable')
   await act(button(c,/Previous Episode.*Second Picture/))
   const ownedB=await exactFixture(artwork(b).locator('img'),'b')
   assert.notEqual(ownedA.sha,ownedB.sha)
   assert.notEqual(ownedSeries.sha,ownedB.sha)
   assert.equal(await b.getByRole('img',{name:/Loading artwork|artwork unavailable|Source rating|BBFC|MPA/i}).count(),0)
   await shot('decoded-exact-episode')
   if(touch)await button(b,'Close episode details').tap()
   else await page.keyboard.press('Escape')
   await b.waitFor({state:'hidden'})
   if(!touch) await page.waitForFunction(el=>document.activeElement===el,await opener.elementHandle())
   const trace=await page.evaluate(()=>{
    const {requests,completions,seriesDetails,unexpected}=window.kinoraC16Provider
    return {requests,completions,seriesDetails,unexpected}
   })
   assert.ok(trace.seriesDetails.length>0)
   assert.ok(trace.seriesDetails.every(value=>JSON.stringify(value)===JSON.stringify([identity.sourceId,identity.seriesId])))
   assert.deepEqual(new Set(trace.completions),new Set(['series','a','b','c']))
   assert.deepEqual(trace.unexpected,[])
   assert.equal(prevented.filter(kind=>kind==='media').length,0)
   assert.deepEqual(errors,[])
   const viewport=await page.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.clientWidth])
   assert.ok(viewport[0]<=viewport[1]+1)
   console.log(JSON.stringify({head,diff,indexSha:sha(index),mode,width,touch,ownedSeries,ownedCard,ownedA,ownedB,trace,blockedNonMediaEgress:prevented.length,actualProvider:false,officialRating:false}))
  }finally{await ctx.close()}
 }
}finally{try{await browser?.close()}finally{await previewServer.close()}}
