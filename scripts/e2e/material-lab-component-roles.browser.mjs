import assert from 'node:assert/strict';
async function lab144MountedOverlays(p,{origin,touch}){
 const u=new URL(origin);assert(u.protocol==='http:'&&u.origin===origin&&u.hostname==='127.0.0.1');
 await p.goto(origin+'/dev/material-lab');
 const group=p.locator('.material-lab-component-sample');
 await group.getByRole('heading',{name:'Production components',exact:true}).waitFor();
 const read=()=>p.evaluate(()=>[localStorage.getItem('kinora.prefs.v2'),localStorage.getItem('kinora.library.v2')]);
 const before=await read();
 const openDialog=group.getByRole('button',{name:'Open sample dialog',exact:true});
 const openMenu=group.getByRole('button',{name:'Open sample menu',exact:true});
 const tooltip=p.locator('.ds-tooltip-floating').filter({hasText:'This button opens a production design-system dialog.'});
 const hit=l=>touch?l.tap():l.press('Enter');
 if(!touch){
   await openMenu.focus();
   await p.keyboard.press('Shift+Tab');
   assert(await openDialog.evaluate(e=>e===document.activeElement));
   await tooltip.waitFor({state:'visible'});
   assert.equal(await tooltip.getAttribute('data-material-surface'),'popover');
   assert(await openDialog.evaluate(e=>(e.getAttribute('aria-describedby')??'').split(/\s+/).some(id=>document.getElementById(id)?.getAttribute('role')==='tooltip')));
   await p.keyboard.press('Tab');
   await tooltip.waitFor({state:'hidden'});
   await openDialog.hover();
   await tooltip.waitFor({state:'visible'});
   await p.keyboard.press('Escape');
   await tooltip.waitFor({state:'hidden'});
   assert.equal(await tooltip.count(),0,'Closed tooltip must unmount rather than remain painted');
   await p.mouse.move(0,0);
   await openDialog.hover();
   await tooltip.waitFor({state:'visible'});
   await p.keyboard.press('Escape');
   await tooltip.waitFor({state:'hidden'});
   assert.equal(await tooltip.count(),0);
 }
 await openDialog.scrollIntoViewIfNeeded();
 await hit(openDialog);
 const dialog=p.getByRole('dialog',{name:'Production dialog',exact:true});
 await dialog.waitFor();
 assert.equal(await dialog.getAttribute('data-material-surface'),'dialog');
 assert(await dialog.evaluate(e=>e.getAttribute('aria-modal')==='true'&&!e.matches('dialog:modal')));
 if(!touch){
   await p.keyboard.press('Tab');
   assert(await dialog.evaluate(e=>e.contains(document.activeElement)));
   await p.keyboard.press('Escape');
 }else await dialog.getByRole('button',{name:'Close dialog',exact:true}).tap();
 await dialog.waitFor({state:'hidden'});
 if(!touch)assert(await openDialog.evaluate(e=>e===document.activeElement));
 await openMenu.scrollIntoViewIfNeeded();
 await hit(openMenu);
 const menu=p.getByRole('menu',{name:'Context Menu',exact:true});
 const parent=menu.getByRole('menuitem',{name:'More options',exact:true});
 const sub=p.getByRole('menu',{name:'More options submenu',exact:true});
 await menu.waitFor();
 if(!touch){
   assert(await menu.getByRole('menuitem',{name:'Open sample action',exact:true}).evaluate(e=>e===document.activeElement));
   await p.keyboard.press('ArrowDown');
   assert(await parent.evaluate(e=>e===document.activeElement));
   await p.keyboard.press('ArrowRight');
   await sub.waitFor();
   assert(await sub.getByRole('menuitem',{name:'Nested sample action',exact:true}).evaluate(e=>e===document.activeElement));
   await p.keyboard.press('ArrowLeft');
   await sub.waitFor({state:'hidden'});
   assert(await parent.evaluate(e=>e===document.activeElement));
   await p.keyboard.press('ArrowRight');
 }else await parent.tap();
 await sub.waitFor();
 assert(await menu.isVisible(),'parent menu must remain mounted and visible with the submenu');
 assert.equal(await sub.getAttribute('data-material-surface'),'submenu');
 await hit(sub.getByRole('menuitem',{name:'Nested sample action',exact:true}));
 await menu.waitFor({state:'hidden'});
 await sub.waitFor({state:'hidden'});
 if(!touch)assert(await openMenu.evaluate(e=>e===document.activeElement));
 const combo=group.getByRole('combobox',{name:'Sample popover surface',exact:true});
 await hit(combo);
 const list=p.getByRole('listbox',{name:'Sample popover surface',exact:true});
 await list.waitFor();
 assert.equal(await list.getAttribute('data-material-surface'),'menu');
 if(touch)await list.getByRole('option',{name:'Menu surface',exact:true}).tap();
 else{await p.keyboard.press('ArrowDown');await p.keyboard.press('Enter');}
 await list.waitFor({state:'hidden'});
 assert.equal((await combo.innerText()).trim(),'Menu surface');
 assert.deepEqual(await read(),before);
 return {staticFixture:false,keyboardPointerTooltip:!touch,nestedMenuChosen:true,companionModalDismissed:true,actualPopupSelected:true,writes:false};
}

async function verify144Lab(p, {origin,touch}) {
 const result=await lab144MountedOverlays(p,{origin,touch});
 const section=p.locator('.material-lab-component-sample');
 const tablo=section.getByRole('tablist',{name:'Material Lab component examples',exact:true});
 const surfaces=section.getByRole('tabpanel',{name:'Surface examples',exact:true});
 const hit=l=>touch?l.tap():l.press('Enter');
 assert.ok(await p.locator('header.page-header').isVisible());
 if(!touch)assert.ok(await p.getByRole('navigation',{name:'Primary navigation',exact:true}).first().isVisible());
 const sw=surfaces.getByRole('switch',{name:/Directional highlight/});
 const original=await sw.getAttribute('aria-checked');
 await hit(sw);
 assert.notEqual(await sw.getAttribute('aria-checked'),original);
 await hit(sw);
 const range=surfaces.getByRole('slider',{name:/Highlight strength/});
 await range.waitFor();
 if(!touch){
   const old=await range.inputValue();
   await range.press('ArrowRight');
   assert.ok(Number(await range.inputValue())>Number(old));
 }
 const control=tablo.getByRole('tab',{name:'Controls',exact:true});
 if(touch) await hit(control);else await tablo.getByRole('tab',{name:'Surfaces',exact:true}).press('ArrowRight');
 assert.equal(await control.getAttribute('aria-selected'),'true');
 const ctl=section.getByRole('tabpanel',{name:'Control examples',exact:true});
 const txt=ctl.getByRole('textbox',{name:'Sample input',exact:true});
 await txt.fill('Lab specimen');
 assert.equal(await txt.inputValue(),'Lab specimen');
 const cb=ctl.getByRole('checkbox',{name:'Use preview setting',exact:true});
 const checked=await cb.isChecked();
 if(touch)await ctl.locator('label').filter({hasText:'Use preview setting'}).tap();else await cb.press('Space');
 assert.equal(await cb.isChecked(),!checked);
 await hit(tablo.getByRole('tab',{name:'Media & player',exact:true}));
 const specimen=section.getByRole('tabpanel',{name:'Media and player examples',exact:true});
 await specimen.waitFor();
 assert.equal(await specimen.locator('div[inert] [data-material-surface="playerHub"]').count(),1);
 assert.equal(await specimen.locator('div[inert] a[href="/movies/harbour-lights"]').count(),1);
 assert.equal(await specimen.locator('video,audio').count(),0);
 return {...result,realInputs:true,actualHubPaintOnly:true};
}

import {createRequire} from 'node:module'
import {mkdir,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
const require=createRequire(process.env.PW_REQUIRE)
const {chromium}=require('playwright-core')
const bundled=require('@sparticuz/chromium')
const bin=bundled.default??bundled
const origin=process.env.KINORA_ORIGIN
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
const evidence=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR??'.local/material-lab-component-roles')
await mkdir(evidence,{recursive:true})
const sourceDiffSha256=createHash('sha256').update(execFileSync('git',['diff','--binary','HEAD','--','src'])).digest('hex')
const cases=[]
for(const width of [1440,390]){
 const b=await chromium.launch({headless:true,args:bin.args,executablePath:await bin.executablePath()})
 try{
  const p=await b.newPage({viewport:{width,height:width===390?844:900},hasTouch:width===390,reducedMotion:'reduce',serviceWorkers:'block'})
  p.setDefaultTimeout(9000)
  await p.route('**/*',r=>{const u=new URL(r.request().url());return u.origin===origin||u.protocol==='data:'||u.protocol==='blob:'&&u.origin===origin?r.continue():r.abort()})
  await p.addInitScript(()=>{
   if(location.hostname!=='127.0.0.1')return
   const put=(k,v)=>{if(!localStorage.getItem(k))localStorage.setItem(k,JSON.stringify(v))}
   put('kinora.onboarding.v2',{version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false})
   put('kinora.whats_new_seen.v2.default',{versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]})
   put('kinora.prefs.v2',{demoMode:false,refreshSchedule:'manual',viewMode:'desktop',layoutMode:'standard',contextualGuidance:false,soundFeedback:false})
   localStorage.setItem('kinora.version.v1','0.6.2')
  })
  try {
   const proof=await verify144Lab(p,{origin,touch:width===390})
   cases.push({width,proof})
  }catch(e){
   cases.push({width,failure:String(e.stack??e)})
   console.error(width,e)
  }
  await p.screenshot({path:path.join(evidence,width+'.png')}).catch(()=>{})
 }finally{await b.close()}
}
await writeFile(path.join(evidence,'result.json'),JSON.stringify({revision,sourceDiffSha256,cases},null,2)+'\n')
assert.equal(cases.filter(c=>c.proof).length,2)
