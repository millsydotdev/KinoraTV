#!/usr/bin/env node
// Real tour guidance material in a loopback preview; no native or hardware claims.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const version = JSON.parse(readFileSync('package.json','utf8')).version
const browserModules = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium } = await import(pathToFileURL(path.join(browserModules,'playwright-core/index.mjs')))
const binary = process.env.KINORA_CHROMIUM ? null : (await import(pathToFileURL(path.join(browserModules,'@sparticuz/chromium/build/esm/index.js')))).default
const base = new URL(process.env.KINORA_E2E_ORIGIN ?? 'http://127.0.0.1:4191').origin
assert.equal(new URL(base).hostname,'127.0.0.1')
const legacy=process.env.KINORA_183_LEGACY==='1'
const previewIndex=await fetch(base+'/help')
assert.equal(previewIndex.status,200)
assert.deepEqual(Buffer.from(await previewIndex.arrayBuffer()),readFileSync(process.env.KINORA_183_DIST_INDEX??'dist/index.html'))
const launch=async()=>chromium.launch({headless:true,args:binary?.args,executablePath:process.env.KINORA_CHROMIUM ?? await binary.executablePath()})

 const cases=legacy?[[1440,900,false,'legacy'],[390,844,true,'legacy']]:[[1440,900,false,'quick'],[1440,900,false,'detailed'],[390,844,true,'quick'],[390,844,true,'detailed'],[390,844,true,'refused']];
 for(const [width,height,touch,mode] of cases){
  const quick=mode!=='detailed';
  const browser=await launch();
  const c=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'});
  try {
   await c.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
   await c.addInitScript(({version,refused})=>{
    const init=Storage.prototype.setItem;
    if(!localStorage.getItem('kinora.quick-e2e')){
     init.call(localStorage,'kinora.quick-e2e','1');
     init.call(localStorage,'kinora.version.v1',version);
     init.call(localStorage,'kinora.prefs.v2',JSON.stringify({demoMode:false,contextualGuidance:false}));
     init.call(localStorage,'kinora.whats_new_seen.v2.default',JSON.stringify({versions:[version],features:[],pendingVersions:[],deferredVersions:[]}));
     init.call(localStorage,'kinora.onboarding.v2',JSON.stringify({version:2,status:'in_progress',path:'easy',step:'done',interests:['films','podcasts'],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:1,completedAt:null,legacyConfigured:false}));
    }
    window.quickAudit=[];
    window.refusedSetupWrites=0;
    if(refused)Storage.prototype.setItem=function(key,value){
     if(this===localStorage&&key==='kinora.onboarding.v2'&&JSON.parse(value).status==='completed'){
      window.refusedSetupWrites++;
      throw new DOMException('Authored setup storage refusal','QuotaExceededError');
     }
     return Reflect.apply(init,this,[key,value]);
    };
    window.addEventListener('kinora:start-tour',e=>window.quickAudit.push({id:e.detail?.tourId,profile:e.detail?.profileId,status:JSON.parse(localStorage.getItem('kinora.onboarding.v2')).status}));
   },{version,refused:mode==='refused'});
   const p=await c.newPage();p.setDefaultTimeout(8000);
   const errors=[];p.on('pageerror',e=>errors.push(e.message));
   const hit=l=>touch?l.tap():l.click();
   const btn=name=>p.getByRole('button',{name,exact:true});
   const panel=p.locator('.guided-tour-callout');
   const read=id=>p.evaluate(id=>localStorage.getItem('kinora.guided_tour.v2.default.'+id),id);
   const selected=quick?'first-run-quick':'first-run', other=quick?'first-run':'first-run-quick';
   await p.goto(base+'/setup');
   if(legacy){
    await btn('Take a guided tour').waitFor();
    assert.equal(await btn('Quick orientation').count(),0);
    console.log(JSON.stringify({width,mode,quickOffered:false}));
    continue;
   }
   const detailed=btn('Detailed guided tour');
   const quickChoice=btn('Quick orientation');
   await detailed.waitFor();await quickChoice.waitFor();
   for(const option of [detailed,quickChoice]){
    const box=await option.boundingBox();
    assert.ok(box&&box.x>=0&&box.x+box.width<=width+1);
   }
   const evidence=process.env.KINORA_E2E_EVIDENCE_DIR;
   if(evidence){
    mkdirSync(evidence,{recursive:true});
    await quickChoice.scrollIntoViewIfNeeded();
    await p.screenshot({path:path.join(evidence,width+'-setup-review-'+mode+'.png'),animations:'disabled'});
   }
   if(mode==='refused'){
    const saved=await p.evaluate(()=>localStorage.getItem('kinora.onboarding.v2'));
    await hit(quickChoice);
    await p.getByRole('heading',{name:'Setup needs attention',exact:true}).waitFor();
    await p.getByRole('button',{name:'Retry saving progress',exact:true}).waitFor();
    assert.equal(new URL(p.url()).pathname,'/setup');
    assert.deepEqual(await p.evaluate(()=>window.quickAudit),[]);
    assert.equal(await p.evaluate(()=>window.refusedSetupWrites),1);
    assert.equal(await p.evaluate(()=>localStorage.getItem('kinora.onboarding.v2')),saved);
    assert.equal(await read(selected),null);
    assert.equal(await read(other),null);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({width,mode,retainedSetup:true,noTour:true}));
    continue;
   }
   assert.equal(await read(selected),null);assert.equal(await read(other),null);
   await hit(btn(quick?'Quick orientation':'Detailed guided tour'));
   await p.waitForURL(u=>u.pathname==='/');
   const first=quick?'Find your way around Home':'Home';
   await panel.getByRole('heading',{name:first,exact:true}).waitFor();
   if(quick){
    const placement=touch?'sheet':'dock';
    await p.waitForFunction(expected=>document.querySelector('.guided-tour-callout')?.dataset.placement===expected,placement);
    const overviewGeometry=()=>panel.evaluate(el=>{
      const bounds=el.getBoundingClientRect(), v=window.visualViewport, heading=el.querySelector('h2');
      return {rightGap:(v?.width??innerWidth)+(v?.offsetLeft??0)-bounds.right,
        topGap:bounds.top-(v?.offsetTop??0),bottomGap:(v?.height??innerHeight)+(v?.offsetTop??0)-bounds.bottom,
        leftGap:bounds.left-(v?.offsetLeft??0),arrow:getComputedStyle(el,'::before').content,
        escaped:el.dataset.targetMissing,spotlight:Boolean(document.querySelector('[data-tour-spotlight]')),
        scroll:el.scrollWidth>el.clientWidth,heading:heading?.textContent};
    });
    const geometry=await overviewGeometry();
    assert.ok(Math.abs(geometry.rightGap-12)<2 && geometry.topGap>=11 && geometry.bottomGap>=11 && geometry.leftGap>=11);
    assert.ok(touch?geometry.bottomGap<19:geometry.topGap<14);
    assert.equal(geometry.arrow,'none'); assert.equal(geometry.escaped,undefined); assert.equal(geometry.spotlight,false); assert.equal(geometry.scroll,false);
    const evidence=process.env.KINORA_E2E_EVIDENCE_DIR;
    if(evidence){mkdirSync(evidence,{recursive:true});await p.screenshot({path:path.join(evidence,'175-overview-'+placement+'.png'),animations:'disabled'});}
    if(touch){
     const saved=await read(selected);
     await p.setViewportSize({width:667,height:375});
     await p.waitForFunction(()=>{const el=document.querySelector('.guided-tour-callout');return el?.dataset.placement==='sheet' && Math.abs(innerWidth-el.getBoundingClientRect().right-12)<2;});
     const rotated=await overviewGeometry();
     assert.ok(rotated.bottomGap>=11 && rotated.bottomGap<19 && rotated.topGap>=11);
     assert.equal(rotated.scroll,false); assert.equal(await read(selected),saved);
     if(evidence)await p.screenshot({path:path.join(evidence,'175-overview-landscape.png'),animations:'disabled'});
     await p.setViewportSize({width,height});
    }
   }else{
    await p.waitForFunction(()=>document.querySelector('[data-tour="home-cinematic-guide"] .guided-tour-callout')?.getAttribute('data-placement')==='cinematic');
    const stage=await panel.evaluate(el=>{
      const featured=document.querySelector('.home-hero-cinematic'), quick=document.querySelector('.home-quick-jump');
      const bounds=el.getBoundingClientRect(), hero=featured.getBoundingClientRect(), links=quick?.getBoundingClientRect();
      return {position:getComputedStyle(el).position,heroCleared:bounds.top>=hero.bottom,
        linksCleared:!links||bounds.bottom<=links.top, pageFits:document.documentElement.scrollWidth===innerWidth,
        shade:Boolean(document.querySelector('[data-tour-spotlight]')),
        nextAction:[...el.querySelectorAll('button')].some(button=>!button.disabled&&button.textContent.trim()==='Next')};
    });
    assert.deepEqual(stage,{position:'static',heroCleared:true,linksCleared:true,pageFits:true,shade:false,nextAction:true});
    const evidence=process.env.KINORA_E2E_EVIDENCE_DIR;
    if(evidence){mkdirSync(evidence,{recursive:true});await p.screenshot({path:path.join(evidence,'175-cinematic-home-'+width+'.png'),animations:'disabled'});}
   }
   const bar=panel.getByRole('progressbar',{name:'Tour progress',exact:true});
   assert.equal(await bar.getAttribute('aria-valuenow'),'1');
   assert.equal(await bar.getAttribute('aria-valuemax'),quick?'2':'7');
   assert.deepEqual(await p.evaluate(()=>window.quickAudit),[{id:selected,profile:'default',status:'completed'}]);
   assert.equal(await read(other),null);
   assert.equal(await p.evaluate(()=>[...document.querySelectorAll('audio,video')].some(e=>!e.paused)),false);
   await hit(panel.getByRole('button',{name:'Pause tour',exact:true}));await panel.waitFor({state:'hidden'});
   const paused=JSON.parse(await read(selected));
   assert.equal(paused.status,'paused');assert.equal(paused.stepId,quick?'quick-home':'home');
   assert.equal(await read(other),null);
   await p.goto(base+'/help');
   await hit(btn(quick?'Resume Quick orientation tour':'Resume Your Kinora tour'));
   await panel.getByRole('heading',{name:first,exact:true}).waitFor();
   assert.equal(JSON.parse(await read(selected)).stepId,paused.stepId);
   if(quick){
    await hit(panel.getByRole('button',{name:'Next',exact:true}));
    await panel.getByRole('heading',{name:'Find Help and learning',exact:true}).waitFor();
    assert.equal(new URL(p.url()).pathname,'/help');
    assert.equal(await bar.getAttribute('aria-valuenow'),'2');
    await hit(panel.getByRole('button',{name:'Finish tour',exact:true}));
    await panel.waitFor({state:'hidden'});
    assert.equal(JSON.parse(await read(selected)).status,'completed');
    await btn('Replay Quick orientation tour').waitFor();
   }else{
    await hit(panel.getByRole('button',{name:'Next',exact:true}));
    await panel.getByRole('heading',{name:'Search Kinora',exact:true}).waitFor();
    assert.equal(await p.locator('[data-tour="home-cinematic-guide"] .guided-tour-callout').count(),0);
    await p.locator('[data-tour-spotlight]').waitFor({state:'attached'});
    await hit(panel.getByRole('button',{name:'Next',exact:true}));
    await panel.getByRole('heading',{name:'Open Films',exact:true}).waitFor();
   }
   assert.equal(await read(other),null);assert.deepEqual(errors,[]);
   console.log(JSON.stringify({width,mode:selected,paused:paused.stepId,otherUnchanged:true}));
  } finally {await browser.close()}
 }
