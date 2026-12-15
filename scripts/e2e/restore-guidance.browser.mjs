#!/usr/bin/env node
// Exercise the real Help-to-Data restore guidance without opening a file or starting a restore.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(sha,process.env.KINORA_E2E_EXPECTED_SHA)
const widthOnly=Number(process.env.KINORA_183_WIDTH)
assert.ok([1440,390].includes(widthOnly))
const old=process.env.KINORA_183_RESTORE_OLD==='1'
const evidence=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
mkdirSync(evidence,{recursive:true})
const version = JSON.parse(readFileSync('package.json','utf8')).version
const browserModules = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium } = await import(pathToFileURL(path.join(browserModules,'playwright-core/index.mjs')))
const binary = process.env.KINORA_CHROMIUM ? null : (await import(pathToFileURL(path.join(browserModules,'@sparticuz/chromium/build/esm/index.js')))).default
const base = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4191').origin
assert.equal(new URL(base).hostname,'127.0.0.1')
const previewIndex=await fetch(base+'/help')
assert.equal(previewIndex.status,200)
assert.deepEqual(Buffer.from(await previewIndex.arrayBuffer()),readFileSync('dist/index.html'))
const launch=async()=>chromium.launch({headless:true,args:binary?.args,executablePath:process.env.KINORA_CHROMIUM ?? await binary.executablePath()})

const browser=await launch()
try {
 for(const [width,height,touch] of [[1440,900,false],[390,844,true]].filter(([w])=>w===widthOnly)){
  const c=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'});
  try{
   const unusual=[],errors=[],choosers=[],downloads=[];
   await c.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin!==base){if(r.request().resourceType()!=='image'||r.request().method()!=='GET')unusual.push(u.pathname);return r.abort()}if(!['GET','HEAD'].includes(r.request().method()))unusual.push(u.pathname);return r.continue()});
   await c.addInitScript(version=>{
    if(localStorage.getItem('kinora.restore-tour-e2e'))return;
    localStorage.setItem('kinora.restore-tour-e2e','1');
    localStorage.setItem('kinora.version.v1',version);
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:['films'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}));
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}));
    localStorage.setItem('kinora.settings.group.your-data', 'false');
    localStorage.setItem('kinora.prefs.v2',JSON.stringify({demoMode:false,refreshSchedule:'manual',contextualGuidance:false}));
    const k=id=>'kinora.guided_tour.v2.default.'+id;
    localStorage.setItem(k('first-run-quick'),JSON.stringify({step:1,stepId:'quick-help',status:'paused'}));
    localStorage.setItem(k('first-run'),JSON.stringify({step:0,stepId:'home',status:'paused',context:'films'}));
   },version)
   const p=await c.newPage();p.setDefaultTimeout(9000);
   p.on('filechooser',async chooser=>{choosers.push('opened');await chooser.setFiles([]).catch(()=>{});});
   p.on('download',()=>downloads.push('downloaded'));p.on('pageerror',e=>errors.push(e.message));
   const hit=l=>touch?l.tap():l.press('Enter');
   const button=n=>p.getByRole('button',{name:n,exact:true});
   const panel=p.locator('.guided-tour-callout');
   const read=id=>p.evaluate(id=>localStorage.getItem('kinora.guided_tour.v2.default.'+id),id);
   const protectedBytes=()=>p.evaluate(()=>Object.fromEntries(['kinora.guided_tour.v2.default.first-run-quick','kinora.guided_tour.v2.default.first-run','kinora.prefs.v2','kinora.library.v2','kinora.sources.v1','kinora.onboarding.v2'].map(k=>[k,localStorage.getItem(k)])));
   await p.goto(base+'/help');
   const entry=button('Guided tour: Restore guidance');
   if(old){
    await button('Guided tour: Quick orientation').waitFor()
    assert.equal(await entry.count(),0)
    assert.equal(await panel.count(),0)
    assert.equal(await read('restore-guidance'),null)
    writeFileSync(path.join(evidence,'receipt.json'),JSON.stringify({sha,width,touch,existingHelp:true,restoreEntryAbsent:true}))
    continue
   }
   await entry.waitFor();
   const before=await protectedBytes();assert.equal(await read('restore-guidance'),null);
   assert.equal(await panel.count(),0);
   await hit(entry);
   await p.waitForURL(u=>u.pathname==='/settings/data'&&!u.searchParams.has('restore'));
   const step=async(id,title,n,target)=>{
    await panel.getByRole('heading',{name:title,exact:true}).waitFor();
    assert.equal(await panel.getAttribute('data-interaction'),'information');
    const progress=panel.getByRole('progressbar',{name:'Tour progress',exact:true});
    assert.equal(await progress.getAttribute('aria-valuenow'),String(n));
    assert.equal(JSON.parse(await read('restore-guidance')).stepId,id);
    await p.locator(target).waitFor();
    await p.waitForFunction(target=>document.activeElement?.matches(target),target);
    await p.locator('[data-tour-spotlight]').waitFor();
    assert.equal(await p.locator(':modal').count(),0);
   };
   await panel.getByText('Open Your data in Settings to find Restore from backup. The tour will not choose a file.',{exact:true}).waitFor();
   assert.equal(await panel.getAttribute('data-target-missing'),'true');
   assert.equal(await p.locator('[data-tour-spotlight]').count(),0);
   const group=button('Your data');
   assert.equal(await group.getAttribute('aria-expanded'),'false');
   await hit(group);
   assert.equal(await group.getAttribute('aria-expanded'),'true');
   await step('prepare-restore','Choose a backup format',1,'#set-restore-from-backup');
   await hit(panel.getByRole('button',{name:'Next',exact:true}));
   await step('review-restore','Review before restoring',2,'#set-restore-encrypted-vault');
   await p.screenshot({path:path.join(evidence,'encrypted-restore-guidance.png'),animations:'disabled'});
   if(process.env.KINORA_175_RESTORE_DEMO==='1'){
    const start=()=>panel.getByRole('button',{name:'Practice reviewing a backup',exact:true});
    const close=()=>panel.getByRole('button',{name:'Close practice review',exact:true});
    const look=panel.getByRole('checkbox',{name:'Appearance preferences',exact:true});
    const saved=panel.getByRole('checkbox',{name:'Saved library',exact:true});
    const checkpoint=await read('restore-guidance');
    await hit(start());assert.equal(await close().getAttribute('aria-expanded'),'true');
    if(touch)await panel.getByText('Appearance preferences',{exact:true}).tap();
    else await look.press('Space');
    assert.equal(await look.isChecked(),true);
    if(touch)await panel.getByText('Saved library',{exact:true}).tap();
    else await saved.press('Space');
    await panel.getByRole('status').filter({hasText:'Practice selection: Appearance preferences and Saved library.'}).waitFor();
    assert.equal(await read('restore-guidance'),checkpoint);
    assert.deepEqual(await protectedBytes(),before);
    assert.equal(await p.locator(':modal').count(),0)
    await p.screenshot({path:path.join(evidence,'restore-practice-demo.png'),animations:'disabled'});
    await hit(close());await hit(start());
    assert.equal(await look.isChecked(),false);
    assert.equal(await saved.isChecked(),false);
    await hit(close());assert.equal(await start().getAttribute('aria-expanded'),'false');
   }

   await hit(panel.getByRole('button',{name:'Pause tour',exact:true}));
   await panel.waitFor({state:'hidden'});
   assert.equal(JSON.parse(await read('restore-guidance')).status,'paused');
   assert.deepEqual(await protectedBytes(),before);
   await p.goto(base+'/help');
   await hit(button('Resume Restore guidance tour'));
   await step('review-restore','Review before restoring',2,'#set-restore-encrypted-vault');
   await hit(panel.getByRole('button',{name:'Finish tour',exact:true}));
   await panel.waitFor({state:'hidden'});
   assert.equal(JSON.parse(await read('restore-guidance')).status,'completed');
   assert.deepEqual(await protectedBytes(),before);
   assert.deepEqual(choosers,[]);assert.deepEqual(downloads,[]);assert.deepEqual(unusual,[]);assert.deepEqual(errors,[]);
   const receipt={sha,width,touch,manual:true,unchanged:true,noFileOrRestore:true,collapsedRecovery:true,practiceExecuted:process.env.KINORA_175_RESTORE_DEMO==='1'};
   writeFileSync(path.join(evidence,'receipt.json'),JSON.stringify(receipt));
   console.log(JSON.stringify(receipt));
  }finally{await c.close()}
 }
}finally{await browser.close()}
