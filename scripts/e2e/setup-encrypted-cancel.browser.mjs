#!/usr/bin/env node
// Run against the exact built loopback Vite preview; set KINORA_ORIGIN and PW_REQUIRE.
// Uses disposable seeded stores; never chooses a backup file or reads a credential.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createCipheriv,createHash,pbkdf2Sync,randomBytes} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'
const requireBrowser=createRequire(process.env.PW_REQUIRE)
const {chromium}=requireBrowser('playwright-core')
const packed=requireBrowser('@sparticuz/chromium'); const binary=packed.default??packed
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname))
const compact=process.env.KINORA_168_RESTORE_LAYOUT
const phantom=process.env.KINORA_172_OPDS_SELECTION
assert.ok(!phantom||(['baseline','candidate'].includes(phantom)&&!compact))
const authoredPass='authored-loopback-172-only'
const reading={'authored-172-book':{bookKey:'authored-172-book',title:'Authored 172 Reading',chapterIndex:1,totalChapters:4,percent:25,bookmarks:[],updatedAt:'2026-01-01T00:00:00.000Z'}}
const vault=positive=>{
 // Compatible older v2 envelope per committed encryptedBackup.ts.
 const payload={app:'Kinora',version:2,exportedAt:'2026-01-01T00:00:00.000Z',prefs:{keepHistory:true},library:{},...(positive?{readingProgress:reading}:{})}
 const salt=randomBytes(16), iv=randomBytes(12)
 const key=pbkdf2Sync(authoredPass,salt,100000,32,'sha256')
 const cipher=createCipheriv('aes-256-gcm',key,iv)
 return Buffer.concat([Buffer.from('KINORA_BACKUP_V1'),salt,iv,cipher.update(JSON.stringify(payload)),cipher.final(),cipher.getAuthTag()])
}
let out,summary
if(compact||phantom){
 assert.ok(['baseline','candidate'].includes(compact||phantom))
 const root=path.resolve(process.env.KINORA_APP_ROOT??'.')
 const dist=path.resolve(process.env.KINORA_APP_DIST??path.join(root,'dist'))
 const git=args=>execFileSync('git',args,{cwd:root})
 const hash=b=>createHash('sha256').update(b).digest('hex')
 const head=git(['rev-parse','HEAD']).toString().trim()
 assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
 const index=hash(await readFile(path.join(dist,'index.html')))
 assert.equal(index,hash(Buffer.from(await (await fetch(origin+'/setup')).arrayBuffer())))
 const sourceDelta=hash(git(['diff','--binary','HEAD','--','src','package.json','vite.config.*']))
 out=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
 await mkdir(out,{recursive:true})
 summary={head,index,sourceDelta,mode:compact||phantom,cases:[]}
 if(phantom)assert.equal(sourceDelta,process.env.KINORA_172_PRODUCT_DELTA)
}
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await binary.executablePath(),chromiumSandbox:true,headless:true})
try{
 const viewports=compact?[[320,640,true],[667,375,true]]:[[1440,900,false],[390,844,true]]
 for(const [width,height,touch,positive] of phantom?viewports.flatMap(v=>[[...v,false],[...v,true]]):viewports){
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
  try{
   await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
   const p=await ctx.newPage();p.setDefaultTimeout(6500)
   const exceptions=[];p.on('pageerror',e=>exceptions.push(e.message))
   await p.addInitScript(compact=>{
      const set=(key,data)=>{if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(data))}
      set('kinora.onboarding.v2',{version:2,status:'in_progress',path:'advanced',step:'advanced',interests:['tv'],completedSteps:[],unresolvedRequirements:['guide'],pendingOperations:[],startedAt:1,updatedAt:1,completedAt:null,legacyConfigured:false})
      set('kinora.onboarding.v2.fixture-unrelated',{version:2,status:'paused',step:'books',interests:['books']})
      set('kinora.prefs.v2',{keepHistory:false,theme:'slate',refreshSchedule:'manual',
      ...(compact?{textSize:'large',typography:{version:1,textScale:150}}:{})})
   },Boolean(compact))
   if(compact){
    // Browser-only safe-area emulation uses the existing platform CSS tokens, not test-only product selectors.
    await ctx.addInitScript(width=>{
     const set=()=>{
      document.documentElement.style.setProperty('--safe-top',width===320?'24px':'8px')
      document.documentElement.style.setProperty('--safe-bottom','16px')
      document.documentElement.style.setProperty('--safe-left',width===320?'0px':'26px')
      document.documentElement.style.setProperty('--safe-right',width===320?'0px':'26px')
     }
     if(document.documentElement)set()
     else addEventListener('DOMContentLoaded',set,{once:true})
    },width)
   }
   if(phantom)await p.addInitScript(()=>{
     const seed=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
     const library={favourites:[],watchlist:['movie:sintel'],progress:{},watched:[],history:[],collections:[],reminders:[],recentSearches:[]}
     seed('kinora.library.v2',library)
     seed('kinora.library.v2.fixture-unrelated',{...library,watchlist:['movie:big-buck-bunny']})
     seed('kinora.prefs.v2.fixture-unrelated',{theme:'light',keepHistory:false})
     seed('kinora.reading_progress.v1.fixture-unrelated',{'unrelated-172':{title:'Unrelated reading',percent:10}})
   })
   let filePickers=0
   p.on('filechooser',()=>{filePickers++})
   const hit=l=>touch?l.tap():l.click()
   const read=()=>p.evaluate(()=>Object.fromEntries(['kinora.onboarding.v2','kinora.onboarding.v2.fixture-unrelated','kinora.prefs.v2','kinora.library.v2'].map(key=>[key,localStorage.getItem(key)])))
   const setupKey='kinora.onboarding.v2'
   await p.goto(origin+'/setup')
   const studio=p.getByText('Spatial Configuration Studio',{exact:true})
   await studio.waitFor()
   const original=await read()
   const handoff=p.getByRole('link',{name:/^Restore a backup/})
   await hit(handoff)
   await p.waitForURL(origin+'/settings/data?restore=encrypted')
   const modal=p.getByRole('dialog',{name:'Restore Encrypted Backup (.kinorabackup)',exact:true})
   await modal.waitFor()
   const paused=await read()
   assert.equal(JSON.parse(paused[setupKey]).status,'paused')
   assert.equal(JSON.parse(paused[setupKey]).step,'advanced')
   for(const key of Object.keys(original).filter(k=>k!==setupKey))assert.equal(paused[key],original[key])
   assert(await modal.evaluate(d=>d.contains(document.activeElement)),'restore disclosure focus escaped')
   if(phantom){
    const watchedKeys=['kinora.library.v2','kinora.library.v2.fixture-unrelated','kinora.prefs.v2.fixture-unrelated',
     'kinora.onboarding.v2.fixture-unrelated','kinora.active_profile.v1','kinora.opds.catalogs.v1','kinora.sources.v1',
     'kinora.reading_progress.v1.fixture-unrelated','kinora.reading_progress.v1','kinora.prefs.v2','kinora.backup_history.v1']
    const capture=()=>p.evaluate(keys=>Object.fromEntries(keys.map(k=>[k,localStorage.getItem(k)])),watchedKeys)
    const before=await capture()
    const [chooser]=await Promise.all([p.waitForEvent('filechooser'),hit(modal.getByRole('button',{name:/^Browse for \.kinorabackup file/}))])
    await chooser.setFiles({name:'authored-172.kinorabackup',mimeType:'application/octet-stream',buffer:vault(positive)})
    await modal.getByLabel('Decryption Passphrase',{exact:true}).fill(authoredPass)
    await hit(modal.getByRole('button',{name:'Inspect Backup & Continue',exact:true}))
    await modal.getByText('Step 2 of 2: Pre-Flight Review & Migration',{exact:true}).waitFor()
    assert.deepEqual(await capture(),before)
    const opds=modal.getByRole('checkbox',{name:/^OPDS Book Catalogs and Reading Progress/})
    const apply=modal.getByRole('button',{name:'Apply Restoration & Migrate',exact:true})
    const others=modal.getByRole('checkbox')
    for(const box of await others.all()){
     if(await box.evaluate(e=>e.closest('label')?.textContent?.includes('OPDS Book Catalogs')))continue
     if(await box.isEnabled()&&await box.isChecked())await hit(box)
     assert.equal(await box.isChecked(),false)
    }
    if(!positive&&phantom==='baseline'){
     assert.equal(await opds.isChecked(),true)
     assert.equal(await apply.isEnabled(),true)
     assert.deepEqual(await capture(),before)
     summary.cases.push({width,positive,stockPhantom:true,applied:false})
     continue
    }
    if(positive){
     assert.equal(await opds.isEnabled(),true)
     if(phantom!=='baseline'){assert.equal(await opds.isChecked(),false);assert.equal(await apply.isDisabled(),true);await hit(opds)}
     assert.equal(await opds.isChecked(),true)
    }else{
     assert.equal(await opds.isDisabled(),true)
     assert.equal(await opds.isChecked(),false)
     await modal.getByText('Select at least one section to restore.',{exact:true}).waitFor()
     assert.equal(await apply.isDisabled(),true)
     await hit(modal.getByRole('checkbox',{name:'Preferences, Themes, and Playback Calibration',exact:true}))
    }
    assert.equal(await apply.isEnabled(),true)
    await hit(apply)
    await modal.waitFor({state:'hidden'})
    const after=await capture()
    const changed=new Set(['kinora.backup_history.v1',positive?'kinora.reading_progress.v1':'kinora.prefs.v2'])
    for(const k of watchedKeys.filter(k=>!changed.has(k)))assert.equal(after[k],before[k],k)
    assert.notEqual(after['kinora.backup_history.v1'],before['kinora.backup_history.v1'])
    if(positive)assert.deepEqual(JSON.parse(after['kinora.reading_progress.v1']),reading)
    else {
     const prior=JSON.parse(before['kinora.prefs.v2']), next=JSON.parse(after['kinora.prefs.v2'])
     assert.equal(prior.keepHistory,false); assert.equal(next.keepHistory,true)
     for(const k of Object.keys(prior).filter(k=>k!=='keepHistory'))assert.deepEqual(next[k],prior[k],k)
    }
    assert.equal(filePickers,1)
    assert.deepEqual(exceptions,[])
    summary.cases.push({width,positive,applied:true,unselectedBytesUnchanged:true})
    continue
   }
   if(compact){
    const actions=modal.locator('.enc-backup-footer')
    await actions.scrollIntoViewIfNeeded()
    const measured=await actions.evaluate(footer=>{
     const dialog=footer.closest('dialog')
     const toRect=el=>el.getBoundingClientRect().toJSON()
     const d=toRect(dialog)
     const buttons=[...footer.querySelectorAll('button')].map(el=>({
      box:toRect(el),label:el.textContent.trim(),disabled:el.disabled,
     }))
     const top=Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-top'))||0
     const bottom=Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom'))||0
     const body=dialog.querySelector('.enc-backup-body')
     const fields=[...body.querySelectorAll('button,input,label')].filter(el=>el.getBoundingClientRect().width>0)
     const idOf=el=>[el.tagName,el.getAttribute('class')||el.getAttribute('type')||''].join(' ').trim()
     const offenders=[...dialog.querySelectorAll('*')].map(el=>{
      const box=toRect(el)
      const scrollRight=box.left+(el instanceof HTMLElement && getComputedStyle(el).overflowX==='visible'?el.scrollWidth:box.width)
      const end=Math.max(box.right,scrollRight)
      return {node:idOf(el),box,overrun:Math.max(d.left-box.left,end-d.right,0)}
     }).filter(({box,overrun})=>box.width>0 && overrun>1).sort((a,b)=>b.overrun-a.overrun).slice(0,10)
     return {dialog:d,footer:toRect(footer),buttons,overhang:dialog.scrollWidth-dialog.clientWidth,
      fieldBoxes:fields.map(el=>({node:idOf(el),box:toRect(el)})),offenders,
      topBottomSafe:d.top>=top-1&&d.bottom<=innerHeight-bottom+1,
      inlineSafe:d.left>=0&&d.right<=innerWidth,
      fit:buttons.every(({box})=>box.left>=d.left-1&&box.right<=d.right+1),
      wrap:getComputedStyle(footer).flexWrap,modal:dialog.matches(':modal')}
    })
    assert.equal(measured.modal,true)
    assert.equal(await actions.getByRole('button',{name:'Inspect Backup & Continue',exact:true}).isDisabled(),true)
    summary.cases.push({width,height,measured})
    if(compact==='baseline'){
     assert.equal(measured.wrap,'nowrap')
     if(width===320)assert.ok(measured.overhang>1||!measured.fit,'Current compact footer exceeds visible modal width')
    }else{
     assert.equal(measured.wrap,'wrap')
     assert.ok(measured.overhang<=1 && measured.fit && measured.topBottomSafe && measured.inlineSafe, JSON.stringify(measured))
     assert.ok(measured.fieldBoxes.every(({box})=>box.left>=measured.dialog.left-1&&box.right<=measured.dialog.right+1),
      'File picker and passphrase rows stay inside the actual compact modal '+JSON.stringify(measured))
     const browse=modal.getByRole('button',{name:/^Browse for \.kinorabackup file/})
     await browse.scrollIntoViewIfNeeded()
     assert.equal(await browse.evaluate(el=>{
      const r=el.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
      return h===el||el.contains(h)
     }),true,'Real file button is reachable without opening the picker')
     for(const {box} of measured.buttons)assert.ok(box.width>=44 && box.height>=44,JSON.stringify(measured))
     const cancel=actions.getByRole('button',{name:'Cancel',exact:true})
     await cancel.scrollIntoViewIfNeeded()
     assert.equal(await cancel.evaluate(el=>{
      const r=el.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
      return h===el||el.contains(h)
     }),true,'Footer Cancel remains reachable while the dialog owns vertical scrolling')
    }
    assert.equal(await modal.locator('input[type=password]').inputValue(),'')
    await p.screenshot({path:path.join(out,width+'-restore-footer.png'),animations:'disabled'})
   }
   if(touch)await modal.getByRole('button',{name:'Cancel',exact:true}).tap()
   else await p.keyboard.press('Escape')
   await p.waitForURL(origin+'/settings/data')
   await modal.waitFor({state:'hidden'})
   assert.deepEqual(await read(),paused,'dismissal must not alter any fixture-owned setup/storage')
   const focus=await p.evaluate(()=>document.activeElement?.textContent?.trim())
   console.log(JSON.stringify({width,dismissedIntoData:true,focus}))
   await p.goBack()
   await p.waitForURL(origin+'/setup')
   await studio.waitFor()
   const returned=await read(), state=JSON.parse(returned[setupKey])
   assert.equal(state.status,'in_progress')
   assert.equal(state.step,'advanced')
   assert.deepEqual(state.interests,['tv'])
   assert.deepEqual(state.unresolvedRequirements,['guide'])
   assert.deepEqual(state.completedSteps,[])
   for(const key of Object.keys(paused).filter(k=>k!==setupKey))assert.equal(returned[key],paused[key])
   assert.equal(await modal.count(),0)
   assert.deepEqual(exceptions,[])
   assert.equal(filePickers,0,'Safe cancellation never opens a file picker')
   console.log(JSON.stringify({width,exactCheckpointReturned:true,siblingAndLibraryUnchanged:true,filesSelected:0}))
  }finally{await ctx.close()}
 }
}finally{
 await browser.close()
 if(summary)await writeFile(path.join(out,phantom?'172-opds-'+phantom+'.json':'restore-layout-'+compact+'.json'),JSON.stringify(summary,null,2)+'\n')
}
