import assert from 'node:assert/strict';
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

import {createRequire} from 'node:module';
const req=createRequire(process.env.PW_REQUIRE);
const pkg=req('@sparticuz/chromium'), bin=pkg.default??pkg;
const {chromium}=req('playwright-core');
const mode=process.argv[2];
assert.ok(mode==='1440'||mode==='390');
const touch=mode==='390';
const origin=new URL(process.env.KINORA_E2E_ORIGIN??'http://127.0.0.1:4187').origin;
const b=await chromium.launch({args:bin.args,executablePath:await bin.executablePath(),headless:true});
try{
const page=await b.newPage({viewport:touch?{width:390,height:844}:{width:1440,height:900},hasTouch:touch,isMobile:touch,reducedMotion:'reduce',serviceWorkers:'block'});
page.setDefaultTimeout(8000);
await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
await page.addInitScript(()=>{const key='kinora.onboarding.v2';if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({version:2,status:'in_progress',path:'advanced',step:'devices',interests:[],completedAt:null,completedSteps:['appearance'],unresolvedRequirements:['household'],pendingOperations:[],startedAt:1,updatedAt:1,legacyConfigured:false}));});
console.log(JSON.stringify(await recover126DeferredDeviceReview(page,{origin,touch})));
} finally{await b.close();}

