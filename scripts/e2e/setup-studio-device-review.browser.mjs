import assert from 'node:assert/strict';
import {mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
export async function recover126DeferredDeviceReview(p,{origin,touch,shot}){
 const u=new URL(origin);assert(u.hostname==='127.0.0.1'&&u.protocol==='http:'&&u.origin===origin);
 await p.goto(origin+'/setup');
 const hit=l=>touch?l.tap():l.press('Enter');
 const devices=p.getByRole('heading',{name:'Devices and controls',level:1,exact:true});
 const review=p.getByRole('heading',{name:'Setup review',level:1,exact:true});
 const state=()=>p.evaluate(()=>({
   setup:JSON.parse(localStorage.getItem('kinora.onboarding.v2')??'null'),
   prefs:localStorage.getItem('kinora.prefs.v2'),
   library:localStorage.getItem('kinora.library.v2'),
 }));
 await devices.waitFor();
 assert(await p.getByText('Requires the Kinora desktop app. Browser preview cannot scan your local network for receivers.',{exact:true}).isVisible());
 const before=await state();
 assert.equal(before.setup.step,'devices');
 assert.deepEqual(before.setup.unresolvedRequirements,['household']);
 await hit(p.getByRole('button',{name:'Continue without configuring',exact:true}));
 await review.waitFor();
 const later=p.getByText('Saved for later:',{exact:true}).locator('..');
 const complete=p.getByText('Completed steps:',{exact:true}).locator('..');
 await later.getByText(/Devices and controls/).waitFor();
 assert(!(await complete.innerText()).includes('Devices and controls'));
 assert.deepEqual((await state()).setup.unresolvedRequirements.slice().sort(),['devices','household']);
 const checklist=p.locator('.setup-checklist--header');
 const reopen=checklist.getByRole('button',{name:/^Devices and controls: Optional\./});
 await hit(reopen);
 await devices.waitFor();
 assert((await state()).setup.unresolvedRequirements.includes('devices'),'navigation alone must retain deferred status');
 await hit(p.getByRole('button',{name:'I have reviewed devices & controls',exact:true}));
 await review.waitFor();
 await complete.getByText(/Devices and controls/).waitFor();
 assert(!(await later.innerText()).includes('Devices and controls'));
 assert((await later.innerText()).includes('Profiles and household'));
 const earned=await state();assert.deepEqual(earned.setup.unresolvedRequirements,['household']);
 assert.deepEqual(earned.setup.completedSteps.slice().sort(),['appearance','devices']);
 assert.equal(earned.prefs,before.prefs);assert.equal(earned.library,before.library);
 await p.reload();
 await review.waitFor();
 await complete.getByText(/Devices and controls/).waitFor();
 assert.deepEqual(await state(),earned);
 if(shot)await shot('126-deferred-device-reviewed-other-task-preserved');
 return {deferredTaskOnly:true,otherTaskStayedOptional:true,reviewedNotConfigured:true,bridgeFree:true};
}

// Use the real Devices checklist and Settings controls, not synthetic callout injection.
async function verifyDeviceGuidePlacement(page,{origin,touch,workspace=false}){
 if(workspace){
  const served=await fetch(origin+'/setup');
  assert.equal(served.status,200);
  assert.deepEqual(Buffer.from(await served.arrayBuffer()),readFileSync('dist/index.html'));
 }
 await page.goto(origin+'/setup');
 const checklist=page.locator('.setup-checklist--header');
 const devices=page.locator('.setup-devices-step');
 const nextAction=devices.getByRole('button',{name:'Desktop',exact:true});
 const controls=['Controls','Casting','Remote'].map(name=>devices.getByRole('link',{name,exact:true}));
 const hit=l=>touch?l.tap():l.press('Enter');
 const sizes=async()=>Promise.all([nextAction,...controls].map(l=>l.evaluate(el=>{
  const r=el.getBoundingClientRect();return [Math.round(r.width),Math.round(r.height)];
 })));
 const read=()=>page.evaluate(()=>({
  prefs:localStorage.getItem('kinora.prefs.v2'),
  library:localStorage.getItem('kinora.library.v2'),
 }));
 if(workspace)await page.getByRole('heading',{name:'Spatial Configuration Studio',exact:true}).waitFor();
 else await nextAction.waitFor();
 const before=await read();
 let beforeSizes;
 if(workspace){
  await hit(page.locator('.setup-checklist--studio').getByRole('button',{name:/^Devices and controls:/}));
  await nextAction.waitFor();
 }else{
  beforeSizes=await sizes();
  await hit(checklist.getByRole('button',{name:/^Devices and controls:/}));
 }
 const panel=devices.locator('[data-tour="setup-devices-guide"] .guided-tour-callout');
 await panel.waitFor();
 assert.equal(await panel.getAttribute('data-placement'),'inline');
 assert.equal(await page.locator('[data-tour-spotlight]').count(),0,'An inline guide must not shade the original instructions');
 const geometry=await panel.evaluate(el=>{
  const r=el.getBoundingClientRect(), root=el.closest('.setup-devices-step')
  const intersects=other=>{
   const b=other.getBoundingClientRect();
   return Math.max(r.left,b.left)<Math.min(r.right,b.right) && Math.max(r.top,b.top)<Math.min(r.bottom,b.bottom);
  };
  return {position:getComputedStyle(el).position, width:r.width,
   overlaps:[...root.querySelectorAll('h1, :scope > p, .setup-option-card, .setup-actions')].filter(intersects).length,
   pageWidth:document.documentElement.clientWidth, documentWidth:document.documentElement.scrollWidth};
 });
 assert.equal(geometry.position,'static');
 assert.ok(geometry.width>0 && geometry.overlaps===0 && geometry.documentWidth===geometry.pageWidth);
 const guidedSizes=await sizes();
 if(!workspace)assert.deepEqual(guidedSizes,beforeSizes,'Guidance cannot shrink underlying controls');
 for(const control of controls){
  await control.scrollIntoViewIfNeeded();
  assert.ok(await control.evaluate(el=>{
   const {x,y,width,height}=el.getBoundingClientRect();
   return el.contains(document.elementFromPoint(x+width/2,y+height/2));
  }),'Device link must be genuinely clickable through its center point');
 }
 assert.deepEqual(await read(),before,'Tour targeting alone must not configure devices');
 if(touch)await hit(panel.getByRole('button',{name:'Pause tour',exact:true}));
 else await page.keyboard.press('Escape');
 await panel.waitFor({state:'hidden'});
 assert.deepEqual(await read(),before);
 if(workspace){
  beforeSizes=await sizes();
  assert.deepEqual(guidedSizes,beforeSizes,'The workspace guide does not shrink device actions');
  const saved=()=>page.evaluate(()=>({
   setup:JSON.parse(localStorage.getItem('kinora.onboarding.v2')??'null'),
   tour:JSON.parse(localStorage.getItem('kinora.guided_tour.v2.default.setup-step-devices')??'null'),
  }));
  const paused=await saved();
  assert.equal(paused.setup.step,'devices');
  assert.equal(paused.tour.status,'paused');
  assert.equal(paused.tour.stepId,'setup-devices');
  assert.ok(!paused.setup.completedSteps.includes('devices'));
  await hit(page.getByRole('button',{name:'Save and leave',exact:true}));
  await page.waitForURL(url=>url.pathname==='/');
  const resume=page.locator('.setup-checklist--home').getByRole('button',{name:/^Devices and controls:/});
  await hit(resume);
  await page.waitForURL(url=>url.pathname==='/setup');
  await panel.waitFor();
  const continued=await saved();
  assert.equal(continued.setup.step,paused.setup.step);
  assert.deepEqual(continued.setup.completedSteps,paused.setup.completedSteps);
  assert.equal(continued.tour.stepId,paused.tour.stepId);
  assert.equal(continued.tour.status,'in_progress');
  assert.equal(await panel.getAttribute('data-placement'),'inline');
  assert.deepEqual(await read(),before);
  if(process.env.KINORA_CAPTURE_DIR){
   mkdirSync(process.env.KINORA_CAPTURE_DIR,{recursive:true});
   await panel.scrollIntoViewIfNeeded();
   await page.screenshot({path:join(process.env.KINORA_CAPTURE_DIR,`175-workspace-${touch?'390':'1440'}.png`),animations:'disabled'});
  }
 }
 return {geometry,beforeSizes,linksReachable:true,explicitPause:true,workspace,exactResume:workspace};
}

import {createRequire} from 'node:module';
const req=createRequire(process.env.PW_REQUIRE);
const pkg=req('@sparticuz/chromium'), bin=pkg.default??pkg;
const {chromium}=req('playwright-core');
const mode=process.argv[2];
assert.ok(mode==='1440'||mode==='390');
const touch=mode==='390';
const workspace=process.env.KINORA_175_WORKSPACE==='1';
const origin=new URL(process.env.KINORA_E2E_ORIGIN??'http://127.0.0.1:4187').origin;
const b=await chromium.launch({args:bin.args,executablePath:await bin.executablePath(),headless:true});
try{
const page=await b.newPage({viewport:touch?{width:390,height:844}:{width:1440,height:900},hasTouch:touch,isMobile:touch,reducedMotion:'reduce',serviceWorkers:'block'});
page.setDefaultTimeout(8000);
await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
await page.addInitScript(workspace=>{const key='kinora.onboarding.v2';if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({version:2,status:'in_progress',path:'advanced',step:workspace?'advanced':'devices',interests:[],completedAt:null,completedSteps:['appearance'],unresolvedRequirements:['household'],pendingOperations:[],startedAt:1,updatedAt:1,legacyConfigured:false}));},workspace);
const action=workspace||process.env.KINORA_179_DEVICE_GUIDE==='1'?verifyDeviceGuidePlacement:recover126DeferredDeviceReview;
console.log(JSON.stringify(await action(page,{origin,touch,workspace})));
} finally{await b.close();}

