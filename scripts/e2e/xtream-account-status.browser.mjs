#!/usr/bin/env node
// Original #239: real Sources Add, Details and cold reload; only authored native-shaped data.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {createRequire} from 'node:module'

const root=path.resolve(process.env.REPO||'.')
const origin=new URL(process.env.KINORA_ORIGIN)
assert.equal(origin.hostname,'127.0.0.1')
assert.equal(origin.protocol,'http:')
assert.equal(origin.pathname,'/')
assert.equal(origin.search+origin.hash+origin.username+origin.password,'')
const output=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(output)
const red=process.env.KINORA_239_ACCOUNT_RED==='1'
const git=(...args)=>execFileSync('git',args,{cwd:root})
const sha=x=>createHash('sha256').update(x).digest('hex')
const revision=git('rev-parse','HEAD').toString().trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const delta=sha(git('diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json','vite.config.*'))
assert.equal(delta,process.env.KINORA_REVIEWED_DIFF_SHA??sha(''))
const screen=sha(await readFile(path.join(root,'src/screens/Sources.tsx')))
assert.equal(screen,red?'7b3667f5f3bd087ba877225b5b472007222a936418d5f5a80bcdf88318470b6d':'3a5adf8e4a66ce66558f4766391c1a14eedb6ce80028ba69b03eb7b635ab05f8')
const index=sha(await readFile(path.join(path.resolve(root,process.env.KINORA_APP_DIST||'dist'),'index.html')))
const preview=await fetch(origin,{redirect:'error'})
assert.ok(preview.ok)
assert.equal(sha(Buffer.from(await preview.arrayBuffer())),index)
const {version}=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'))
const req=createRequire(process.env.PW_REQUIRE)
const {chromium}=req('playwright-core')
const engine=process.env.KINORA_CHROMIUM?null:req('@sparticuz/chromium')
const bin=engine?.default??engine
const browser=await chromium.launch({headless:true,executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(),args:bin?.args.filter(a=>a!=='--single-process')})
const only=Number(process.env.KINORA_239_WIDTH||0)
assert.ok([0,1440,390].includes(only))
const report={revision,delta,screen,index,red,observations:[]}
await mkdir(output,{recursive:true})
try{
 for(const [width,height] of [[1440,900],[390,844]].filter(([w])=>!only||w===only)){
  const context=await browser.newContext({viewport:{width,height},hasTouch:width===390,reducedMotion:'reduce',serviceWorkers:'block'})
  const blocked=[],errors=[]
  const page=await context.newPage()
  const at=(url)=>new URL(url,origin).href
  const hit=el=>width===390?el.tap():el.press('Enter')
  const button=(name,parent=page)=>parent.getByRole('button',{name,exact:true})
  const titleMissing='Authored account metadata absent', titlePositive='Authored reported account'
  page.setDefaultTimeout(9000)
  page.on('pageerror',error=>errors.push(error.message))
  await context.route('**/*',async route=>{
   const request=new URL(route.request().url())
   if(request.origin===origin.origin||request.protocol==='data:')return route.continue()
   blocked.push(route.request().resourceType())
   return route.abort()
  })
  await context.addInitScript(({version})=>{
   if(location.protocol!=='http:'||location.hostname!=='127.0.0.1')return
   const put=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
   if(!localStorage.getItem('kinora.version.v1'))localStorage.setItem('kinora.version.v1',version)
   put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',soundFeedback:false,refreshSchedule:'manual',contextualGuidance:false})
   put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
   put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,legacyConfigured:false})
   const savedKey='proof239-account-saved', typeKey='proof239-account-types'
   const read=(key,fallback)=>JSON.parse(sessionStorage.getItem(key)||JSON.stringify(fallback))
   const store=(key,value)=>sessionStorage.setItem(key,JSON.stringify(value))
   const seed={sources:[],guides:[],mappings:[],notice:null,xtreamSources:[
    {id:'xt-legacy239-active',name:'Legacy summary only',addedAt:1,lastSuccess:1,movies:0,series:0,enabled:true,status:'Active'},
    {id:'xt-sibling239-expired',name:'Neighbour reported expiry',addedAt:2,lastSuccess:2,movies:0,series:0,enabled:true,status:'Expired'}
   ]}
   if(!sessionStorage.getItem(savedKey))store(savedKey,seed)
   const calls=window.proof239={opened:[],unknown:[],saved:()=>read(savedKey,seed)}
   const catalogue=(reported)=>({movies:[],series:[],liveStreams:[{id:'239-owned-line',name:'Authored indexed station',artworkKey:'proof-239:live:239-owned-line'}],userInfo:reported?{username:'fixture-account',status:'Active',auth:1}:null})
   window.isTauri=true
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
   window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 1},unregisterCallback(){},convertFileSrc:v=>v,
    async invoke(cmd,args={}){
     switch(cmd){
      case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
      case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
      case 'get_local_libraries':case 'get_downloads':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
      case 'plugin:event|listen':return 1
      case 'load_sources':return calls.saved()
      case 'save_sources':store(savedKey,args.saved);return null
      case 'is_xtream_connected':return calls.saved().xtreamSources.some(s=>s.id===args.sourceId)
      case 'load_xtream_catalogue':{
       const typed=read(typeKey,{})
       return Object.hasOwn(typed,args.sourceId)?catalogue(typed[args.sourceId]):null
      }
      case 'connect_xtream':{
       const known=args.server==='https://reported-account-239.fixture.invalid'
       if(!/^xt-[a-z0-9-]+$/.test(args.sourceId)||(!known&&args.server!=='https://missing-account-239.fixture.invalid')||args.username!=='fixture-input'||args.password!=='authored-text'){
        calls.unknown.push(cmd)
        throw new Error('Fixture refused unexpected inputs.')
       }
       const typed=read(typeKey,{})
       typed[args.sourceId]=known
       store(typeKey,typed)
       calls.opened.push({id:args.sourceId,reported:known})
       return catalogue(known)
      }
      default:
       if(/^(?:open_stream|disconnect_xtream|refresh_xtream|fetch_guide|fetch_playlist|test_xtream_connection)$/.test(cmd))calls.unknown.push(cmd)
       return null
     }
    }
   }
  },{version})
  const info=async (name,expected,count)=>{
    const opener=button(name+', IPTV provider. Open details')
    await opener.waitFor()
    await hit(opener)
    const detail=page.getByRole('dialog',{name,exact:true})
    await detail.waitFor()
    const field=detail.locator('dt').filter({hasText:/^Last reported account status$/}).locator('..').locator('dd')
    await field.filter({hasText:new RegExp('^'+expected+'$')}).waitFor()
    assert.equal(await field.textContent(),expected)
    await detail.getByText('Credentials loaded',{exact:true}).waitFor()
    await detail.getByText('Credential status does not confirm account validity, availability or playback.',{exact:true}).waitFor()
    await detail.getByText(count+' channels',{exact:true}).waitFor()
    await page.screenshot({path:path.join(output,width+'-'+name.toLowerCase().replaceAll(' ','-')+'.png'),animations:'disabled'})
    await page.keyboard.press('Escape')
    await detail.waitFor({state:'hidden'})
  }
  const add=async (name,reported)=>{
   await page.goto(at('/sources/add?kind=xtream'))
   const owner=reported?'reported':'missing'
   await page.getByLabel(/Provider server address/).fill('https://'+owner+'-account-239.fixture.invalid')
   await page.getByLabel('Username',{exact:true}).fill('fixture-input')
   await page.getByLabel('Password',{exact:true}).fill('authored-text')
   await hit(button('Connect & Import Provider Services'))
   await page.getByText('Provider services discovered',{exact:true}).waitFor()
   await page.getByLabel('Source name',{exact:true}).fill(name)
   await hit(button('Continue'))
   await hit(button('Add Provider Source'))
   await page.waitForURL(/\/sources(?:\?|$)/)
   await page.waitForFunction(name=>window.proof239.saved().xtreamSources.some(s=>s.name===name),name)
   const result=await page.evaluate(name=>({record:window.proof239.saved().xtreamSources.find(s=>s.name===name),trace:window.proof239.opened,unexpected:window.proof239.unknown}),name)
   assert.equal(result.trace.length,1)
   assert.deepEqual(result.trace[0],{id:result.record.id,reported})
   assert.deepEqual(result.unexpected,[])
   assert.equal(result.record.status,reported||red?'Active':null)
   assert.equal(result.record.liveChannels,1)
   for(const key of ['server','username','password','userInfo'])assert.ok(!Object.hasOwn(result.record,key))
   await info(name,reported||red?'Active':'Not reported',1)
   return {persisted:result.record.status,reported}
  }
  await page.goto(at('/sources?tab=active'))
  await info('Legacy summary only',red?'Active':'Not reported',0)
  await info('Neighbour reported expiry','Expired',0)
  const missing=await add(titleMissing,false)
  const positive=await add(titlePositive,true)
  await page.reload()
  await info(titleMissing,red?'Active':'Not reported',1)
  await info(titlePositive,'Active',1)
  await info('Legacy summary only',red?'Active':'Not reported',0)
  await info('Neighbour reported expiry','Expired',0)
  const final=await page.evaluate(()=>({saved:window.proof239.saved(),unknown:window.proof239.unknown}))
  assert.equal(final.saved.xtreamSources.length,4)
  assert.deepEqual(final.unknown,[])
  assert.deepEqual(errors,[])
  assert.deepEqual(blocked.filter(t=>t!=='image'),[],'No off-origin non-artwork activity permitted.')
  report.observations.push({width,missing,positive,legacy:red?'Active':'Not reported',neighbour:'Expired',crossOriginRequestsAllAborted:true,blockedPresentationImages:blocked.length})
  await context.close()
 }
}finally{await browser.close()}
await writeFile(path.join(output,'account-status-239.json'),JSON.stringify(report,null,2))
console.log(JSON.stringify(report))
