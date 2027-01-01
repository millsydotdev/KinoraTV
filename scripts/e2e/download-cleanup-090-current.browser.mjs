#!/usr/bin/env node
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
const root=path.resolve(process.env.REPO||'.'),origin=new URL(process.env.KINORA_ORIGIN),out=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(out&&origin.protocol==='http:'&&origin.hostname==='127.0.0.1'&&origin.pathname==='/')
const sha=b=>createHash('sha256').update(b).digest('hex'),git=(...a)=>execFileSync('git',a,{cwd:root}).toString().trim()
const head=git('rev-parse','HEAD');assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const index=await readFile(path.join(root,'dist/index.html'))
assert.equal(sha(Buffer.from(await(await fetch(new URL('/library',origin),{redirect:'error'})).arrayBuffer())),sha(index))
const source={}
for(const f of ['src/components/DownloadsModal.tsx','src/lib/downloader.ts','src-tauri/src/downloader.rs','src-tauri/src/lib.rs'])source[f]=sha(await readFile(path.join(root,f)))
const version=JSON.parse(await readFile(path.join(root,'package.json'))).version
const req=createRequire(process.env.PW_REQUIRE),{chromium}=req('playwright-core')
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true,chromiumSandbox:true})
await mkdir(out,{recursive:true})
const report={head,tree:git('rev-parse','HEAD^{tree}'),index:sha(index),source,observations:[],failures:[],fixture:'Native-shaped boundary for queue responses only; no native storage/decoder claim'}
const widths=process.env.KINORA_090_WIDTH?[Number(process.env.KINORA_090_WIDTH)]:[1440,390]
const modes=process.env.KINORA_090_MODE?[process.env.KINORA_090_MODE]:['resolved-pending','rejected-pending','plain-browser']
assert.ok(widths.every(w=>[1440,390].includes(w)));assert.ok(modes.every(m=>['resolved-pending','rejected-pending','plain-browser'].includes(m)))
try{
for(const width of widths)for(const mode of modes){
 const height=width===390?844:900,touch=width===390,native=mode!=='plain-browser'
 const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
 const errors=[],blocked=[],events=[],shots=[]
 await context.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return r.continue();blocked.push({origin:u.origin,path:u.pathname});return r.abort()})
 if(native)await context.addInitScript(({origin,version,mode})=>{
  if(location.origin!==origin)return
  const key='a090.native.fixture.state'
  const transfer=(id,title,status,size,total,extra={})=>({id,url:'https://authored-download.invalid/'+id+'.mp4',title,kind:'movie',extension:'mp4',artworkUrl:null,status,downloadedBytes:size,totalBytes:total,speedBps:0,etaSeconds:null,errorMessage:null,filePath:size?'/authored-fixture/downloads/'+id+'/video.mp4':null,createdAt:1000,completedAt:status==='completed'?2000:null,...extra})
  const seed={rejectInventory:true,capacity:{status:'available',availableBytes:0,totalBytes:100},cancelCount:0,calls:[],rows:[
   transfer('dl-000000000001','Authored active transfer','downloading',40,100,{speedBps:12,etaSeconds:5}),
   transfer('dl-000000000002','Authored saved item','completed',200,200),
   transfer('dl-000000000003','Authored pending removal','cancelled',0,0,{errorMessage:'Download removal is pending. Saved data may remain; retry Delete.'}),
   transfer('dl-000000000004','Authored low space transfer','failed',30,100,{errorMessage:'Not enough confirmed free space for this download. Free some space, then retry.'}),
  ]}
  if(sessionStorage.getItem(key)===null)sessionStorage.setItem(key,JSON.stringify(seed))
  const read=()=>JSON.parse(sessionStorage.getItem(key)),write=s=>sessionStorage.setItem(key,JSON.stringify(s))
  window.a090Fixture={read,setInventory(value){const s=read();s.rejectInventory=value;write(s)},setCapacity(value){const s=read();s.capacity=value;write(s)}}
  window.isTauri=true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}}
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main',windowLabel:'main'}},transformCallback:()=>0,convertFileSrc:v=>v,
   async invoke(cmd,args){
    const s=read()
    switch(cmd){
     case 'get_downloads':if(s.rejectInventory)throw {code:'storage',message:'Saved download inventory was not verified. Restart Kinora after resolving storage.'};return s.rows
     case 'get_download_storage_capacity':return s.capacity
     case 'cancel_download':{
      if(args?.id!=='dl-000000000001')throw Error('Unexpected cancel')
      s.calls.push([cmd,args.id]);s.cancelCount++
      const item=s.rows.find(i=>i.id===args.id)
      if(s.cancelCount===1){
       Object.assign(item,{status:'cancelled',speedBps:0,etaSeconds:null,errorMessage:'Cancellation cleanup is pending. Saved progress may remain; retry cleanup.'});write(s)
       if(mode==='rejected-pending')throw {code:'storage',message:'Could not remove the partial download file.'}
      }else if(s.cancelCount===2){Object.assign(item,{status:'cancelled',downloadedBytes:0,totalBytes:0,completedAt:null,filePath:null,errorMessage:null});write(s)}
      else throw Error('No automatic replay authorized')
      return null
     }
     case 'delete_download':
      if(args?.id!=='dl-000000000003')throw Error('Unexpected delete')
      s.calls.push([cmd,args.id]);s.rows=s.rows.filter(i=>i.id!==args.id);write(s);return null
     case 'resume_download':
      if(args?.id!=='dl-000000000004')throw Error('Unexpected resume')
      s.calls.push([cmd,args.id]);{const i=s.rows.find(r=>r.id===args.id);Object.assign(i,{status:'downloading',errorMessage:null,speedBps:0,etaSeconds:null});write(s);return i}
     case 'app_info':return {name:'Kinora',version,profile:'release',os:'linux',arch:'x86_64',tauriVersion:'2.0.0'}
     case 'get_platform_mode':return {mode:'standalone',isServerActive:false,activeConnections:0,trustedDevicesCount:0}
     case 'load_sources':return {sources:[],guides:[],mappings:[],xtreamSources:[],notice:null}
     case 'get_local_libraries':case 'check_local_media_changes':case 'dvr_get_recordings':case 'dvr_get_rules':return []
     case 'get_local_media_catalogue':return {movies:[],series:[],music:[],totalMediaBytes:0}
     case 'plugin:event|listen':return 1
     default:
      if(/^(start_download|pause_download|open_stream|fetch_|save_sources)/.test(cmd))throw Error('Unexpected transport call '+cmd)
      return null
    }
   }}
 },{origin:origin.origin,version,mode})
 const p=await context.newPage();p.setDefaultTimeout(12000);p.on('pageerror',e=>errors.push(e.message))
 const b=(name,parent=p)=>parent.getByRole('button',{name,exact:true})
 const hit=async(l,label)=>{await l.scrollIntoViewIfNeeded();const rect=await l.evaluate(n=>{const r=n.getBoundingClientRect(),e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,inModal:!!n.closest('.downloads-modal'),hit:!!e&&n.contains(e)}});assert.ok(rect.hit&&rect.x>=-1&&rect.right<=width+1&&rect.y>=-1&&rect.bottom<=height+1,JSON.stringify(rect));if(touch&&rect.inModal)assert.ok(rect.w>=43.9&&rect.h>=43.9,JSON.stringify({label,rect}));events.push({label,rect});if(touch)await l.tap();else await l.press('Enter')}
 const snap=async label=>{await p.evaluate(()=>document.fonts.ready);const geom=await p.evaluate(()=>({w:innerWidth,doc:document.documentElement.scrollWidth,scrollX}));assert.ok(geom.doc<=width+1&&Math.abs(geom.scrollX)<=1,JSON.stringify(geom));const bytes=await p.screenshot({animations:'disabled'}),file=width+'-'+mode+'-'+label+'.png';await writeFile(path.join(out,file),bytes);shots.push({label,file,sha256:sha(bytes),geom})}
 const modal=p.getByRole('dialog',{name:'Downloads & Offline Playback',exact:true})
 const row=title=>modal.locator('.download-row').filter({has:p.getByText(title,{exact:true})})
 const state=()=>p.evaluate(()=>window.a090Fixture?.read()??null)
 try{
  await p.goto(new URL('/setup',origin).href)
  await p.waitForFunction(()=>{const r=JSON.parse(localStorage.getItem('kinora.profiles.v1')||'[]');return r.length===1&&r[0].id==='default'&&r[0].name==='Primary User'&&localStorage.getItem('kinora.active_profile.v1')==='default'})
  await p.getByRole('heading',{name:'Welcome to Kinora',exact:true,level:1}).waitFor();await hit(b('Set up later'),'real-defer');await p.waitForURL(u=>u.pathname==='/')
  await p.goto(new URL('/library',origin).href);await hit(b('Downloads'),'open-real-library-downloads');await modal.waitFor()
  if(!native){
   await modal.getByText('Downloads require the Kinora desktop app.',{exact:false}).waitFor()
   assert.equal(await modal.getByText('No downloads saved on this device',{exact:true}).count(),0);assert.equal(await modal.getByRole('tab',{name:'All (0)',exact:true}).count(),0)
   await snap('plain-browser-unsupported')
  }else{
   const alert=modal.getByRole('alert').filter({hasText:'saved inventory is unknown'})
   await alert.waitFor();assert.equal(await modal.getByText('No downloads saved on this device',{exact:true}).count(),0)
   assert.equal(await modal.getByRole('tab',{name:'All (0)',exact:true}).count(),0)
   assert.equal(await modal.locator('.download-row').count(),0);await snap('unknown-inventory')
   assert.deepEqual((await state()).calls,[])
   await p.evaluate(()=>window.a090Fixture.setInventory(false));await hit(b('Retry loading downloads',modal),'retry-inventory')
   const active=row('Authored active transfer'),saved=row('Authored saved item'),pendingDelete=row('Authored pending removal'),failed=row('Authored low space transfer')
   await active.waitFor();await saved.waitFor();await pendingDelete.waitFor();await failed.waitFor()
   assert.equal(await active.getByRole('progressbar').getAttribute('aria-valuenow'),'40')
   await modal.getByText('0 B available for downloads',{exact:true}).waitFor();await modal.getByText('Low storage space',{exact:true}).waitFor()
   await modal.getByText('Low space never automatically deletes saved downloads.',{exact:false}).waitFor()
   const readBefore=await state();await snap('known-low-space-retained')
   await p.evaluate(()=>window.a090Fixture.setCapacity({status:'unavailable'}));await hit(b('Refresh download space',modal),'capacity-unavailable')
   await modal.locator('.downloads-capacity-state').filter({hasText:'Download space couldn’t be checked.'}).waitFor();assert.equal(await modal.getByText('Low storage space',{exact:true}).count(),0)
   assert.deepEqual((await state()).rows,readBefore.rows);await snap('unavailable-not-full')
   await p.evaluate(()=>window.a090Fixture.setCapacity({status:'available',availableBytes:2147483648,totalBytes:4294967296}));await hit(b('Refresh download space',modal),'capacity-recovered')
   await modal.getByText('2.00 GB available for downloads',{exact:true}).waitFor()
   const confirm=modal.getByRole('group',{name:'Confirm cancelling download',exact:true})
   await hit(b('Cancel Authored active transfer',active),'cancel-request');await confirm.waitFor()
   assert.equal(await b('Keep download',confirm).evaluate(n=>n===document.activeElement),true)
   await hit(b('Keep download',confirm),'cancel-keep');await confirm.waitFor({state:'hidden'});assert.deepEqual((await state()).calls,[])
   await hit(b('Cancel Authored active transfer',active),'cancel-again');await hit(b('Cancel and discard',confirm),'confirm-cancel')
   await active.getByText('Cleanup pending',{exact:true}).waitFor()
   await modal.getByText('Cancellation cleanup is not confirmed. Use Retry cleanup to finish it.',{exact:true}).waitFor()
   assert.equal(await active.getByText('Cancelled',{exact:true}).count(),0);assert.equal(await active.getByRole('button',{name:/Resume download/}).count(),0)
   await active.getByText(/Cleanup not confirmed. Last recorded progress:/).waitFor()
   assert.equal((await b('Retry cleanup Authored active transfer',active).innerText()).trim(),'Retry cleanup')
   if(touch){
    const layout=await active.locator('.download-title').evaluate(n=>({client:n.clientWidth,scroll:n.scrollWidth,whiteSpace:getComputedStyle(n).whiteSpace}))
    assert.ok(layout.scroll<=layout.client+1&&layout.whiteSpace==='normal',JSON.stringify(layout))
    const panel=await modal.locator('.downloads-capacity-state').evaluate(n=>n.getBoundingClientRect().width)
    assert.ok(panel>=280,JSON.stringify({panel,width}))
   }
   await snap('cleanup-pending-no-false-cancel')
   await hit(modal.getByRole('tab',{name:/^Queue/}),'queue-filter');await active.waitFor();await pendingDelete.waitFor()
   await hit(b('Retry cleanup Authored active transfer',active),'retry-cleanup-request');await confirm.waitFor()
   await hit(b('Keep download',confirm),'retry-keep');assert.equal((await state()).cancelCount,1)
   await hit(b('Retry cleanup Authored active transfer',active),'retry-cleanup-again');await hit(b('Retry cleanup and discard',confirm),'retry-cleanup-confirm')
   await active.waitFor({state:'hidden'});assert.equal((await state()).cancelCount,2)
   await hit(modal.getByRole('tab',{name:/^All/}),'all-verified');await active.getByText('Cancelled',{exact:true}).waitFor();assert.equal(await active.getByRole('button',{name:/Retry cleanup/}).count(),0);await snap('cleanup-final-checked')
   await pendingDelete.getByText('Removal pending',{exact:true}).waitFor()
   await pendingDelete.getByText('Download removal is pending. Saved data may remain; select Retry removal.',{exact:true}).waitFor()
   assert.equal(await pendingDelete.getByRole('button',{name:/Retry cleanup|Resume download/}).count(),0)
   await hit(b('Retry removal Authored pending removal',pendingDelete),'delete-retry');const dc=modal.getByRole('group',{name:'Confirm deleting download',exact:true});await dc.waitFor()
   await hit(b('Delete download',dc),'delete-confirm');await pendingDelete.waitFor({state:'hidden'});await saved.waitFor();await snap('delete-checked-retained-sibling')
   await hit(b('Retry download Authored low space transfer',failed),'retry-failed-space');await failed.getByText('Downloading',{exact:true}).waitFor()
   await failed.getByRole('progressbar').waitFor();await saved.waitFor()
   const final=await state();assert.deepEqual(final.calls,[['cancel_download','dl-000000000001'],['cancel_download','dl-000000000001'],['delete_download','dl-000000000003'],['resume_download','dl-000000000004']])
   assert.deepEqual(final.rows.find(r=>r.id==='dl-000000000002'),readBefore.rows.find(r=>r.id==='dl-000000000002'))
   await snap('recovered-retry-retention')
  }
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[])
  report.observations.push({width,height,mode,events,shots,fixture:await state()})
 }catch(e){try{await snap('failure')}catch{}report.failures.push({width,mode,error:String(e),events,shots,errors,blocked,terminal:await state().catch(()=>null)});throw e}
 finally{await context.close()}
}
}finally{await browser.close();await writeFile(path.join(out,'a090-current.json'),JSON.stringify(report,null,2))}
assert.equal(report.observations.length,widths.length*modes.length);assert.deepEqual(report.failures,[])
