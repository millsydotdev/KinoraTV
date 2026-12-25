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
const retry=process.env.KINORA_239_COMMIT_RETRY==='1'
const uncertain=process.env.KINORA_239_LOST_RECEIPT==='1'
assert.ok(!uncertain||(!retry&&!red),'Lost receipt fixture has its own acceptance path')
assert.ok(!retry||!red,'Retry fixture requires current contract')
const git=(...args)=>execFileSync('git',args,{cwd:root,maxBuffer:16*1024*1024})
const sha=x=>createHash('sha256').update(x).digest('hex')
const revision=git('rev-parse','HEAD').toString().trim()
assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const delta=sha(git('diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json','vite.config.*'))
assert.equal(delta,process.env.KINORA_REVIEWED_DIFF_SHA??sha(''))
const screen=sha(await readFile(path.join(root,'src/screens/Sources.tsx')))
assert.equal(screen,red?'7b3667f5f3bd087ba877225b5b472007222a936418d5f5a80bcdf88318470b6d':(process.env.KINORA_239_SOURCES_SHA??'3a5adf8e4a66ce66558f4766391c1a14eedb6ce80028ba69b03eb7b635ab05f8'))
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
assert.ok([0,1440,390,320].includes(only))
const report={revision,delta,screen,index,red,retry,uncertain,observations:[],geometry:[]}
await mkdir(output,{recursive:true})
try{
 for(const [width,height] of [[1440,900],[390,844],[320,700]].filter(([w])=>!only||w===only)){
  const context=await browser.newContext({viewport:{width,height},hasTouch:width<=390,reducedMotion:'reduce',serviceWorkers:'block'})
  const blocked=[],errors=[]
  const page=await context.newPage()
  const at=(url)=>new URL(url,origin).href
  const hit=el=>width<=390?el.tap():el.press('Enter')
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
  await context.addInitScript(({version,red,retry,uncertain})=>{
   if(location.protocol!=='http:'||location.hostname!=='127.0.0.1')return
   const put=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
   const profiles=JSON.parse(localStorage.getItem('kinora.profiles.v1')||'[]')
   const actualDefault=localStorage.getItem('kinora.active_profile.v1')==='default'&&profiles.length===1&&profiles[0].id==='default'&&profiles[0].name==='Primary User'&&!profiles[0].isKids&&Number.isFinite(profiles[0].createdAt)
   if(actualDefault){
   if(!localStorage.getItem('kinora.version.v1'))localStorage.setItem('kinora.version.v1',version)
   put('kinora.prefs.v2',{demoMode:false,viewMode:'desktop',layoutMode:'standard',soundFeedback:false,refreshSchedule:'manual',contextualGuidance:false})
   put('kinora.whats_new_seen.v2.default',{versions:[version],features:[],pendingVersions:[],deferredVersions:[]})
   put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,legacyConfigured:false})
   }
   const savedKey='proof239-account-saved', typeKey='proof239-account-types'
   const read=(key,fallback)=>JSON.parse(sessionStorage.getItem(key)||JSON.stringify(fallback))
   const store=(key,value)=>sessionStorage.setItem(key,JSON.stringify(value))
   const seed={sources:[],guides:[],mappings:[],notice:null,xtreamSources:[
    {id:'xt-legacy239-active',name:'Legacy summary only',addedAt:1,lastSuccess:1,movies:0,series:0,enabled:true,status:'Active'},
    {id:'xt-sibling239-expired',name:'Neighbour reported expiry',addedAt:2,lastSuccess:2,movies:0,series:0,enabled:true,status:'Expired'}
   ]}
   if(!sessionStorage.getItem(savedKey))store(savedKey,seed)
   const drafts=new Map()
   const calls=window.proof239={opened:[],unknown:[],prepared:[],committing:[],saved:()=>read(savedKey,seed),releaseCommit:null,refused:[],restarts:0,sourceReads:0,sourceWrites:0}
   const publication=reported=>(reported?'a':'b').repeat(32)
   const catalogue=(reported,sourceId)=>({playbackPublication:publication(reported),movies:[],series:[],liveStreams:[{id:'239-owned-line',name:'Authored indexed station',artworkKey:sourceId+':live:239-owned-line'}],userInfo:reported?{username:'',status:'Active',auth:1}:null})
   window.isTauri=true
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
   window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return 1},unregisterCallback(){},convertFileSrc:v=>v,
    async invoke(cmd,args={}){
     switch(cmd){
      case 'app_info':return{name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
      case 'get_platform_mode':return{mode:'desktop',serverUrl:null,isServerActive:false,activeConnections:0,trustedDevicesCount:0}
      case 'get_local_libraries':case 'get_downloads':case 'dvr_get_recordings':case 'dvr_get_rules':return[]
      case 'plugin:event|listen':return 1
      case 'load_sources':case 'read_saved_sources_receipt':calls.sourceReads++;return calls.saved()
      case 'save_sources':calls.sourceWrites++;store(savedKey,args.saved);return null
      case 'restart_app':{
       calls.restarts++;if(calls.restarts===1)throw Error('Authored restart refusal')
       return null // operator simulates the external process boundary separately
      }
      case 'is_xtream_connected':return calls.saved().xtreamSources.some(s=>s.id===args.sourceId)
      case 'load_xtream_catalogue':{
       const typed=read(typeKey,{})
       return Object.hasOwn(typed,args.sourceId)?catalogue(typed[args.sourceId],args.sourceId):null
      }
      case 'prepare_xtream_source':{
       const known=args.server==='https://reported-account-239.fixture.invalid'
       if(red||args.reconnect!==false||!/^xt-[a-z0-9-]+$/.test(args.sourceId)||(!known&&args.server!=='https://missing-account-239.fixture.invalid')||args.username!=='fixture-input'||args.password!=='authored-text'){calls.unknown.push(cmd);throw Error('Fixture refused unexpected prepare inputs.')}
       const token=(known?'c':'d').repeat(32)
       if(drafts.has(token))throw Error('Fixture refused duplicate preview')
       drafts.set(token,{sourceId:args.sourceId,known});calls.prepared.push({id:args.sourceId,reported:known});
       return {token,sourceId:args.sourceId,movies:0,series:0,liveChannels:1,liveCategories:0,vodCategories:0,seriesCategories:0,hasEpg:false,hasCatchup:false,status:known?'Active':null,expDate:null}
      }
      case 'cancel_prepared_xtream_source':return drafts.delete(args.token)
      case 'commit_prepared_xtream_source':{
       const draft=drafts.get(args.token)
       if(red||!draft||draft.sourceId!==args.sourceId||typeof args.name!=='string'||!args.name.trim()){calls.unknown.push(cmd);throw Error('Fixture refused wrong preview ownership')}
       drafts.delete(args.token);calls.committing.push({id:args.sourceId,reported:draft.known});
       await new Promise(resolve=>{calls.releaseCommit=resolve})
       calls.releaseCommit=null
       if(retry&&!draft.known&&calls.refused.length===0){calls.refused.push(args.sourceId);throw {code:'cancelled',message:'Authored durable commit refused before publication'}}
       const source={id:args.sourceId,name:args.name.trim(),addedAt:3,lastSuccess:3,movies:0,series:0,liveChannels:1,hasLive:true,hasVod:false,hasSeries:false,hasEpg:false,hasCatchup:false,status:draft.known?'Active':null,expDate:null,enabled:true}
       const previous=calls.saved();store(savedKey,{...previous,xtreamSources:[...previous.xtreamSources,source]})
       const typed=read(typeKey,{});typed[args.sourceId]=draft.known;store(typeKey,typed)
       calls.opened.push({id:args.sourceId,reported:draft.known});
       store('proof239-commit-count',read('proof239-commit-count',0)+1)
       if(uncertain&&!draft.known)throw Error('Authored IPC receipt lost after durable publication')
       return {source,catalogue:catalogue(draft.known,args.sourceId)}
      }
      case 'connect_xtream':{
       // Historical red build only; current production fixture rejects retired mutable IPC.
       if(!red){calls.unknown.push(cmd);throw Error('Retired connect cannot mutate a fixture')}
       const known=args.server==='https://reported-account-239.fixture.invalid'
       if(!/^xt-[a-z0-9-]+$/.test(args.sourceId)||(!known&&args.server!=='https://missing-account-239.fixture.invalid')||args.username!=='fixture-input'||args.password!=='authored-text'){
        calls.unknown.push(cmd)
        throw new Error('Fixture refused unexpected inputs.')
       }
       const typed=read(typeKey,{})
       typed[args.sourceId]=known
       store(typeKey,typed)
       calls.opened.push({id:args.sourceId,reported:known})
       return catalogue(known,args.sourceId)
      }
      default:
       if(/^(?:open_stream|disconnect_xtream|refresh_xtream|fetch_guide|fetch_playlist|test_xtream_connection)$/.test(cmd))calls.unknown.push(cmd)
       return null
     }
    }
   }
  },{version,red,retry,uncertain})
  let serialGeometry=0
  const saveGeometry=async value=>{report.geometry.push({width,...value});await writeFile(path.join(output,'geometry.json'),JSON.stringify(report.geometry,null,2))}
  const formGeometry=async label=>{
    const result=await page.evaluate(()=>{
      const rect=n=>{const r=n.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,height:r.height,scrollWidth:n.scrollWidth,clientWidth:n.clientWidth}}
      const selectors=['.add-source','.add-source .add-form','.add-source .field','.add-source .type-picker','.add-source .type-picker [role=radio]','.add-source input','.add-source .provider-add-actions','.add-source .add-actions','.add-source .validate-box']
      const boxes=[...new Set(selectors.flatMap(s=>[...document.querySelectorAll(s)]))].filter(n=>n.getClientRects().length).map(n=>({tag:n.tagName,role:n.getAttribute('role'),text:n.getAttribute('aria-label')||n.textContent?.trim().slice(0,70),...rect(n),textRects:Array.from(n.childNodes).filter(x=>x.nodeType===Node.TEXT_NODE&&x.textContent.trim()).flatMap(x=>{const range=document.createRange();range.selectNodeContents(x);return [...range.getClientRects()].map(r=>({left:r.left,right:r.right}))})}))
      return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,scrollX,boxes}
    })
    await saveGeometry({label,type:'form',...result})
    assert.ok(result.documentWidth<=result.viewport+1&&Math.abs(result.scrollX)<=1,JSON.stringify(result))
    assert.ok(result.boxes.length>1)
    for(const b of result.boxes){assert.ok(b.left>=-1&&b.right<=result.viewport+1,JSON.stringify(b));if(b.role==='radio')for(const t of b.textRects)assert.ok(t.left>=b.left-1&&t.right<=b.right+1,JSON.stringify(b))}
    await page.screenshot({path:path.join(output,width+'-'+(++serialGeometry)+'-'+label+'.png'),animations:'disabled'})
  }
  const visibleTarget=async(locator,label,body=null)=>{
    await locator.scrollIntoViewIfNeeded()
    const data=await locator.evaluate((n,within)=>{
      const r=n.getBoundingClientRect(),parent=within?n.closest('.dialog-body'):null;const b=parent?.getBoundingClientRect()
      const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
      return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:r.height,viewport:innerWidth,viewportHeight:innerHeight,scrollX,hit:!!hit&&(hit===n||n.contains(hit)),body:b?{top:b.top,bottom:b.bottom,scrollTop:parent.scrollTop,scrollHeight:parent.scrollHeight,clientHeight:parent.clientHeight,scrollWidth:parent.scrollWidth,clientWidth:parent.clientWidth}:null}
    },Boolean(body))
    await saveGeometry({label,type:'reachable-target',...data})
    assert.ok(data.left>=-1&&data.right<=data.viewport+1&&data.top>=-1&&data.bottom<=data.viewportHeight+1&&Math.abs(data.scrollX)<=1&&data.hit,JSON.stringify(data))
    if(data.body)assert.ok(data.top>=data.body.top-1&&data.bottom<=data.body.bottom+1&&data.body.scrollWidth<=data.body.clientWidth+1,JSON.stringify(data))
    if(width<=390&&!(label.includes('saved-fact')))assert.ok(data.height>=44,JSON.stringify(data))
    return data
  }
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
    await detail.getByText(count+(count===1?' channel':' channels'),{exact:true}).waitFor()
    const slug=name.toLowerCase().replaceAll(' ','-')
    await page.screenshot({path:path.join(output,width+'-'+slug+'.png'),animations:'disabled'})
    const body=detail.locator('.dialog-body')
    const title=detail.locator('.dialog-head h2')
    const close=detail.locator('.dialog-head .icon-btn')
    const head=await detail.evaluate(n=>{const rect=x=>{const r=x.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom}};return {viewport:innerWidth,dialog:rect(n),title:rect(n.querySelector('.dialog-head h2')),close:rect(n.querySelector('.dialog-head .icon-btn')),bodyWidth:n.querySelector('.dialog-body').clientWidth,bodyScrollWidth:n.querySelector('.dialog-body').scrollWidth}})
    await saveGeometry({label:slug,type:'dialog-head',...head})
    assert.ok(head.dialog.left>=-1&&head.dialog.right<=head.viewport+1&&head.title.right<=head.close.left+1&&head.bodyScrollWidth<=head.bodyWidth+1,JSON.stringify(head))
    await detail.getByText('Provider enabled',{exact:true}).waitFor()
    await detail.getByRole('switch',{name:'Provider Enabled'}).waitFor()
    const saved=detail.locator('dt').filter({hasText:/^Saved$/}).locator('..').locator('dd')
    await visibleTarget(saved,slug+'-saved-fact',body)
    await page.screenshot({path:path.join(output,width+'-'+(++serialGeometry)+'-'+slug+'-saved.png'),animations:'disabled'})
    const actions=detail.locator('.playlist-detail-actions > .btn')
    assert.ok(await actions.count()>=3)
    let scrollAdvanced=false
    for(const action of await actions.all()){
      const a=await visibleTarget(action,slug+'-'+(await action.innerText()).trim(),body)
      if(a.body.scrollTop>0)scrollAdvanced=true
    }
    const metrics=await body.evaluate(n=>({scrollHeight:n.scrollHeight,clientHeight:n.clientHeight,scrollTop:n.scrollTop}))
    if(metrics.scrollHeight>metrics.clientHeight+1)assert.ok(scrollAdvanced,JSON.stringify(metrics))
    await page.screenshot({path:path.join(output,width+'-'+(++serialGeometry)+'-'+slug+'-actions.png'),animations:'disabled'})
    await page.keyboard.press('Escape')
    await detail.waitFor({state:'hidden'})
    assert.ok(await opener.evaluate(n=>document.activeElement===n),'Source detail did not restore opener focus')
  }
  const add=async (name,reported)=>{
   await page.goto(at('/sources/add?kind=xtream'))
   const owner=reported?'reported':'missing'
   await page.getByLabel(/Provider server address/).fill('https://'+owner+'-account-239.fixture.invalid')
   await page.getByLabel('Username',{exact:true}).fill('fixture-input')
   await page.getByLabel('Password',{exact:true}).fill('authored-text')
   await formGeometry('provider-form')
   await visibleTarget(button('Test Connection'),'test-connection')
   await visibleTarget(button('Connect & Import Provider Services'),'connect-provider')
   await page.screenshot({path:path.join(output,width+'-'+(++serialGeometry)+'-provider-actions.png'),animations:'disabled'})
   await hit(button('Connect & Import Provider Services'))
   await page.getByText('Provider services discovered',{exact:true}).waitFor()
   if(!red){
    const staged=await page.evaluate(name=>({prepared:window.proof239.prepared,committing:window.proof239.committing,opened:window.proof239.opened,saved:window.proof239.saved().xtreamSources.some(s=>s.name===name)}),name)
    assert.equal(staged.prepared.length,1);assert.deepEqual(staged.committing,[]);assert.deepEqual(staged.opened,[]);assert.equal(staged.saved,false)
   }
   await page.getByLabel('Source name',{exact:true}).fill(name)
   await formGeometry('validate-provider')
   await visibleTarget(button('Continue'),'continue-provider')
   await hit(button('Continue'))
   await formGeometry('confirm-provider')
   await visibleTarget(button('Add Provider Source'),'add-provider')
   await hit(button('Add Provider Source'))
   if(!red){
    await page.waitForFunction(()=>typeof window.proof239.releaseCommit==='function')
    assert.equal(await page.evaluate(name=>window.proof239.saved().xtreamSources.some(s=>s.name===name),name),false)
    assert.deepEqual(await page.evaluate(()=>window.proof239.opened),[])
    await button('Saving…').waitFor()
    await page.evaluate(()=>window.proof239.releaseCommit())
   }
   if(uncertain&&!reported){
    await page.getByText(/The provider save could not be verified. Restart Kinora/).waitFor()
    assert.equal(await button('Add Provider Source').count(),0)
    const held=await page.evaluate(()=>({rows:window.proof239.saved().xtreamSources,commits:JSON.parse(sessionStorage.getItem('proof239-commit-count')),calls:window.proof239.committing.length}))
    assert.equal(held.rows.length,3);assert.equal(held.commits,1);assert.equal(held.calls,1)
    assert.equal(held.rows.filter(row=>row.name===name).length,1)
    await page.screenshot({path:path.join(output,width+'-lost-receipt-restart-required.png'),animations:'disabled'})
    const beforeRestart=await page.evaluate(()=>({reads:window.proof239.sourceReads,writes:window.proof239.sourceWrites,commits:window.proof239.committing.length,prepared:window.proof239.prepared.length,rows:window.proof239.saved().xtreamSources.length}))
    const restart=button('Restart Kinora')
    await visibleTarget(restart,'uncertain-restart')
    await restart.click()
    await page.getByRole('alert').filter({hasText:'Kinora could not restart automatically.'}).waitFor()
    assert.ok(await restart.isEnabled())
    await page.screenshot({path:path.join(output,width+'-restart-refusal.png'),animations:'disabled'})
    assert.deepEqual(await page.evaluate(()=>({reads:window.proof239.sourceReads,writes:window.proof239.sourceWrites,commits:window.proof239.committing.length,prepared:window.proof239.prepared.length,rows:window.proof239.saved().xtreamSources.length})),beforeRestart)
    assert.equal(await page.evaluate(()=>window.proof239.restarts),1)
    await restart.click()
    await button('Restarting…').waitFor()
    assert.ok(await button('Restarting…').isDisabled())
    await page.getByText(/The provider save could not be verified. Restart Kinora/).waitFor()
    assert.deepEqual(await page.evaluate(()=>({reads:window.proof239.sourceReads,writes:window.proof239.sourceWrites,commits:window.proof239.committing.length,prepared:window.proof239.prepared.length,rows:window.proof239.saved().xtreamSources.length})),beforeRestart)
    assert.equal(await page.evaluate(()=>window.proof239.restarts),2)
    await page.screenshot({path:path.join(output,width+'-restart-pending.png'),animations:'disabled'})
    // This is an authored browser simulation of the external new-process boundary,
    // not a native restart or journal-reconciliation claim.
    await page.goto(at('/sources?tab=active'));await info(name,'Not reported',1)
    assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('proof239-commit-count'))),1)
    await info('Legacy summary only','Not reported',0);await info('Neighbour reported expiry','Expired',0)
    const final=await page.evaluate(()=>({rows:window.proof239.saved().xtreamSources.length,commits:JSON.parse(sessionStorage.getItem('proof239-commit-count')),unexpected:window.proof239.unknown,opened:window.proof239.opened}))
    assert.deepEqual(final,{rows:3,commits:1,unexpected:[],opened:[]})
    return {uncertainRecovery:true,authoredProcessBoundary:true,restartRequests:2,final}
   }
   if(retry&&!reported){
    await page.getByText('The provider could not be saved. Review the source and try again.',{exact:true}).waitFor()
    await button('Connect & Import Provider Services').waitFor()
    await formGeometry('refused-provider')
    await visibleTarget(button('Connect & Import Provider Services'),'retry-provider')
    const denied=await page.evaluate(()=>({rows:window.proof239.saved().xtreamSources,refused:window.proof239.refused,opened:window.proof239.opened,committing:window.proof239.committing}))
    assert.equal(denied.rows.length,2)
    assert.equal(denied.refused.length,1)
    assert.equal(denied.committing.length,1)
    assert.deepEqual(denied.opened,[])
    assert.equal(denied.rows[0].id,'xt-legacy239-active')
    assert.equal(denied.rows[1].id,'xt-sibling239-expired')
    await page.screenshot({path:path.join(output,width+'-receipt-refusal.png'),animations:'disabled'})
    await page.getByLabel('Username',{exact:true}).fill('fixture-input')
    await page.getByLabel('Password',{exact:true}).fill('authored-text')
    await hit(button('Connect & Import Provider Services'))
    await page.getByText('Provider services discovered',{exact:true}).waitFor()
    await page.getByLabel('Source name',{exact:true}).fill(name)
    await hit(button('Continue'))
    await hit(button('Add Provider Source'))
    await page.waitForFunction(()=>typeof window.proof239.releaseCommit==='function')
    assert.equal(await page.evaluate(()=>window.proof239.saved().xtreamSources.length),2)
    assert.deepEqual(await page.evaluate(()=>window.proof239.opened),[])
    await button('Saving…').waitFor()
    await page.evaluate(()=>window.proof239.releaseCommit())
   }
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
  const registry=await page.waitForFunction(()=>{const p=JSON.parse(localStorage.getItem('kinora.profiles.v1')||'[]');return localStorage.getItem('kinora.active_profile.v1')==='default'&&p.length===1&&p[0].id==='default'&&p[0].name==='Primary User'&&!p[0].isKids&&Number.isFinite(p[0].createdAt)?p:false})
  await writeFile(path.join(output,width+'-actual-default-registry.json'),JSON.stringify(await registry.jsonValue()))
  await page.goto(at('/sources?tab=active'))
  try { await info('Legacy summary only',red?'Active':'Not reported',0) } catch(error) { await page.screenshot({path:path.join(output,width+'-startup-blocked.png')});await writeFile(path.join(output,width+'-startup-blocked.json'),JSON.stringify({url:page.url(),body:await page.locator('body').innerText(),errors,blocked},null,2));throw error }
  await info('Neighbour reported expiry','Expired',0)
  let missing
  try{missing=await add(titleMissing,false)}catch(error){await page.screenshot({path:path.join(output,width+'-add-failed.png')});await writeFile(path.join(output,width+'-add-failed.json'),JSON.stringify({url:page.url(),body:await page.locator('body').innerText(),errors,blocked},null,2));throw error}
  if(uncertain){assert.deepEqual(errors,[]);assert.deepEqual(blocked.filter(t=>t!=='image'),[]);report.observations.push({width,missing,crossOriginRequestsAllAborted:true});await context.close();continue}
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
