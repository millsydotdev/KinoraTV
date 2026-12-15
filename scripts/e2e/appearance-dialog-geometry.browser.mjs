import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {resolve,join} from 'node:path'
async function check155Geometry(page,{origin,touch,shot}) {
 const u=new URL(origin);
 assert.equal(u.origin,origin);assert.equal(u.hostname,'127.0.0.1');
 const hit=l=>touch?l.tap():l.press('Enter');
 const prefs=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'null'));
 const library=()=>page.evaluate(()=>['kinora.library.v2','kinora.demoLibrary.v1'].map(k=>localStorage.getItem(k)));
 const measure=l=>l.evaluate(e=>{
  const r=e.getBoundingClientRect(),s=getComputedStyle(e);
  return {x:r.x,y:r.y,right:r.right,w:r.width,h:r.height,radius:parseFloat(s.borderTopLeftRadius),
   token:parseFloat(s.getPropertyValue('--geometry-radius-dialog')),focused:e===document.activeElement,outline:s.outlineStyle,modal:e.matches(':modal')};
 });
 const name='Geometry preset';
 const settings=async()=>{await page.goto(origin+'/settings/appearance');const select=page.getByLabel(name,{exact:true});const customize=page.locator('details.appearance-customize');await customize.locator('> summary[data-tour=appearance-fine-tune]').waitFor();if(!(await customize.evaluate(d=>d.open)))await hit(customize.locator('> summary[data-tour=appearance-fine-tune]'));await select.waitFor();return select};
 const apply=async preset=>{
   const select=await settings();
   if(await select.inputValue()!==preset) await select.selectOption(preset);
   const button=page.getByRole('button',{name:'Apply changes',exact:true});
   if(await button.isEnabled()) await hit(button);
   await page.waitForFunction(p=>JSON.parse(localStorage.getItem('kinora.prefs.v2')??'null')?.geometry?.preset===p,preset);
 };
 const sample=async preset=>{
   await apply(preset);
   await page.goto(origin+'/library?tab=collections');
   const start=page.getByRole('button',{name:'New collection',exact:true});
   const panel=page.locator('.state').filter({has:page.getByRole('heading',{name:'No collections yet',exact:true})});
   await panel.waitFor();
   const before=await library();
   const structural=await measure(panel);
   const control=await measure(start);
   let floating=null;
   if(!touch){
     const collapse=page.getByRole('button',{name:/^Collapse sidebar/});
     if(await collapse.isVisible()) await collapse.click();
     const discover=page.getByRole('button',{name:'Discover',exact:true});
     await hit(discover);
     const menu=page.getByRole('navigation',{name:'Discover navigation',exact:true});
     await menu.waitFor();
     const item=menu.getByRole('link').first();
     floating={outer:await measure(menu),inner:await measure(item)};
     assert.ok(floating.inner.h>=43.99);
     assert.ok(floating.inner.radius<=floating.outer.radius);
     await page.keyboard.press('Escape');
     await menu.waitFor({state:'hidden'});
   }
   await hit(start);
   const dialog=page.getByRole('dialog',{name:'New collection',exact:true});
   await dialog.waitFor();
   const cancel=dialog.getByRole('button',{name:'Cancel',exact:true});
   const modal=await measure(dialog);
   const inner=await measure(cancel);
   assert.ok(modal.modal&&modal.x>=0&&modal.right<=page.viewportSize().width+1);
   if(shot)await shot('155-'+preset+'-dialog');
   if(touch){await hit(cancel);await dialog.waitFor({state:'hidden'});}
   else{
     await page.keyboard.press('Tab');
     assert.ok(await dialog.evaluate(e=>e.contains(document.activeElement)));
     await page.keyboard.press('Escape');
     await dialog.waitFor({state:'hidden'});
     assert.ok(await start.evaluate(e=>e===document.activeElement));
   }
   assert.deepEqual(await library(),before);
   assert.equal((await prefs()).geometry.preset,preset);
   return {structural,control,floating,modal,inner};
 };
 const rounded=await sample('rounded'),refined=await sample('refined');
 assert.ok(rounded.structural.radius>refined.structural.radius);
 if(!touch)assert.ok(rounded.floating.outer.radius>refined.floating.outer.radius);
 // Stock global CSS currently gives this true modal a fixed --r-xl. Report, do not waive or rewrite here.
 return {touch,refined,rounded,responsiveModal:rounded.modal.radius>refined.modal.radius};
}

const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(sha,process.env.KINORA_E2E_EXPECTED_SHA)
const origin=new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const expected=await readFile('dist/index.html')
const response=await fetch(origin+'/library?tab=collections')
assert.ok(response.ok)
assert.deepEqual(Buffer.from(await response.arrayBuffer()),expected)
const width=Number(process.env.KINORA_155_WIDTH)
assert.ok([1440,390].includes(width))
const touch=width===390
const out=resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
await mkdir(out,{recursive:true})
const rq=createRequire(process.env.PW_REQUIRE)
const {chromium}=rq('playwright-core')
const packed=rq('@sparticuz/chromium');const bin=packed.default??packed
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM??await bin.executablePath(),args:bin.args,headless:true})
try {
const ctx=await browser.newContext({viewport:{width,height:touch?844:900},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
const page=await ctx.newPage()
const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000)
await page.addInitScript(()=>{
const set=(k,v)=>{if(localStorage.getItem(k)===null)localStorage.setItem(k,JSON.stringify(v))}
set('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:1,completedAt:1,legacyConfigured:false})
set('kinora.prefs.v2',{demoMode:false,sidebarCollapsed:true,refreshSchedule:'manual'})
set('kinora.whats_new_seen.v2.default',{versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]})
})
const result=await check155Geometry(page,{origin,touch,shot:name=>page.screenshot({path:join(out,name+'.png'),animations:'disabled'})})
await writeFile(join(out,'receipt.json'),JSON.stringify({sha,width,result,errors},null,2)+'\n')
assert.deepEqual(errors,[])
if(process.env.KINORA_155_GEOMETRY_OLD==='1'){
 assert.equal(result.responsiveModal,false)
 assert.notEqual(result.refined.modal.token,result.rounded.modal.token)
}else{
 assert.equal(result.responsiveModal,true)
 for(const p of ['refined','rounded'])assert.equal(result[p].modal.radius,result[p].modal.token)
}
}finally{await browser.close()}
