#!/usr/bin/env node
// Original 229/D03: one representative built Settings -> Library grammar proof.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {readFileSync,readdirSync} from 'node:fs'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'

const repo=path.resolve(process.env.KINORA_APP_ROOT??'.')
const origin=new URL(process.env.KINORA_ORIGIN)
assert.equal(origin.href,origin.origin+'/')
assert.equal(origin.protocol,'http:');assert.equal(origin.hostname,'127.0.0.1')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const git=(...args)=>execFileSync('git',args,{cwd:repo})
const head=git('rev-parse','HEAD').toString().trim()
assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const sourceDiff=hash(git('diff','--binary','HEAD','--','src')); if(process.env.KINORA_219_SOURCE_DIFF)assert.equal(sourceDiff,process.env.KINORA_219_SOURCE_DIFF);else assert.equal(git('status','--porcelain','--untracked-files=no').toString(),'')
const dist=path.resolve(process.env.KINORA_APP_DIST??path.join(repo,'dist'))
const names=readdirSync(path.join(dist,'assets')).filter(n=>/^Library-[A-Za-z0-9_-]+\.js$/.test(n))
assert.equal(names.length,1,'Extract the exact built Library chunk from this build')
const chunk='/assets/'+names[0], index=hash(readFileSync(path.join(dist,'index.html')))
const chunkHash=hash(readFileSync(path.join(dist,chunk)))
for(const [url,sha] of [['/library?tab=collections',index],[chunk,chunkHash]]){
 const response=await fetch(new URL(url,origin),{redirect:'error'})
 assert.equal(response.status,200)
 assert.equal(hash(Buffer.from(await response.arrayBuffer())),sha,'The preview must serve the recorded build')
}
const dir=path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
await mkdir(dir,{recursive:true})
const req=createRequire(path.resolve(process.env.PW_REQUIRE))
const {chromium}=req('playwright-core')
const m=process.env.KINORA_CHROMIUM?null:req('@sparticuz/chromium')
const bin=m?.default??m
const executablePath=process.env.KINORA_CHROMIUM??await bin.executablePath()
const launch=()=>chromium.launch({headless:true,args:bin?.args,executablePath})
const report={head,index,chunk,chunkHash,sourceDiff,cases:[]}
const cases=[
 {width:1440,height:900,mode:'standard',name:/^Standard/,reduced:false,touch:false},
 {width:390,height:844,mode:'compact',name:/^Compact/,reduced:true,touch:true},
 {width:1440,height:900,mode:'wide',name:/^Wide/,reduced:true,touch:false},
 {width:1920,height:1080,mode:'tv',name:/^TV Mode/,reduced:true,touch:false},
]
const narrowCases=process.env.KINORA_219_PRESS==='1'?cases.filter(x=>x.mode==='standard'||x.mode==='compact'):cases
const uri=url=>new URL(url,origin).href
const rootState=p=>p.evaluate(()=>Object.fromEntries(['mode','layout','transparency','motion','motionSource','theme'].map(k=>[k,document.documentElement.dataset[k]])))
const colors=locator=>locator.evaluate(element=>{
 const rgba=s=>{
  const m=/^rgba?\(([^)]+)\)$/.exec(s)
  if(!m)return null
  const [r,g,b,a=1]=m[1].split(',').map(Number)
  return [r,g,b,a].every(Number.isFinite)?[r,g,b,a]:null
 }
 const blend=(a,b)=>[0,1,2].map(i=>a[i]*a[3]+b[i]*(1-a[3])).concat(1)
 const lum=rgb=>rgb.slice(0,3).map(v=>{const x=v/255;return x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0)
 const foreground=rgba(getComputedStyle(element).color), surfaces=[]
 if(!foreground)return null
 for(let node=element;node;node=node.parentElement){
  const css=getComputedStyle(node), bg=rgba(css.backgroundColor)
  if(!bg||css.backgroundImage!=='none'||css.opacity!=='1'||css.backdropFilter!=='none'||css.filter!=='none'||css.mixBlendMode!=='normal')return null
  surfaces.push(bg)
  if(bg[3]===1){
   const paper=surfaces.reduceRight((below,above)=>blend(above,below),bg)
   const a=lum(blend(foreground,paper)),b=lum(paper)
   return {foreground,paper,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)}
  }
 }
 return null
})
try{
 for(const {width,height,mode,name,reduced,touch} of narrowCases){
  const b=await launch()
  try{
  const c=await b.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'no-preference',serviceWorkers:'block'})
  let release=()=>{}
  let p
  const q={width,height,mode,reduced,touch,shots:[],errors:[]};report.cases.push(q)
  try{
   await c.route('**/*',r=>new URL(r.request().url()).origin===origin.origin?r.continue():r.abort())
   await c.addInitScript(({mode})=>{
    if(location.protocol!=='http:'||location.hostname!=='127.0.0.1'||localStorage.getItem('e2e.d03.seed'))return
    localStorage.setItem('e2e.d03.seed','1')
    localStorage.setItem('kinora.version.v1','0.6.2')
    localStorage.setItem('kinora.onboarding.v2',JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
    localStorage.setItem('kinora.whats_new_seen.v2.default',JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
    localStorage.setItem('kinora.prefs.v2',JSON.stringify({theme:'slate',themeMode:'slate',accent:'red',demoMode:false,viewMode:'desktop',layoutMode:mode==='standard'?'wide':'standard',reduceMotion:false,reduceTransparency:false,animatedTransitions:true,contextualGuidance:false}))
   },{mode})
   p=await c.newPage();p.setDefaultTimeout(9000);p.on('pageerror',e=>q.errors.push(e.message))
   const hit=l=>touch?l.tap():l.click()
   const snap=async tag=>{
    const buf=await p.screenshot({animations:'allow',scale:'css'})
    const file=mode+'-'+tag+'.png'
    await writeFile(path.join(dir,file),buf)
    q.shots.push({file,sha256:hash(buf)})
   }
   await p.goto(uri('/settings/appearance'))
   const group=p.getByRole('radiogroup',{name:'Layout mode',exact:true})
   const fine=p.locator('.appearance-customize > summary')
   if(!await group.isVisible()){
    await fine.waitFor()
    if(!await fine.evaluate(el=>el.parentElement.open))await hit(fine)
   }
   await group.waitFor()
   const accent=p.getByRole('radio',{name:'Accent violet',exact:true})
   await hit(accent);assert.equal(await accent.getAttribute('aria-checked'),'true')
   const choice=group.getByRole('radio',{name})
   await hit(choice);assert.equal(await choice.getAttribute('aria-checked'),'true')
   const toggles=['Reduce motion','Reduce transparency'].map(name=>p.getByRole('switch',{name,exact:true}))
   for(const toggle of toggles){
    assert.equal(await toggle.isChecked(),false)
    if(reduced)await hit(toggle)
    assert.equal(await toggle.isChecked(),reduced)
   }
   await p.waitForFunction(({mode,reduced})=>{
    const state=document.documentElement.dataset
    return state.layout===mode&&state.mode===(mode==='tv'?'tv':'desktop')&&state.transparency===(reduced?'reduced':'full')&&(!reduced||(state.motion==='reduce'&&state.motionSource==='application'))
   },{mode,reduced})
   const apply=p.getByRole('button',{name:'Apply changes',exact:true})
   await hit(apply)
   await p.waitForFunction(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')||'{}').accent==='violet')
   q.settings=await rootState(p)
   const preload=new Promise(ok=>{release=ok})
   let requested=0
   await p.route(u=>u.origin===origin.origin&&u.pathname===chunk,async r=>{
    requested++
    await preload
    await r.continue()
   })
   await p.goto(uri('/library?tab=collections'),{waitUntil:'commit'})
   const loading=p.getByRole('status').filter({hasText:'Loading page'})
   await loading.waitFor()
   assert.equal(requested,1)
   assert.equal(await p.getByRole('button',{name:'New collection',exact:true}).count(),0)
   q.loading=await loading.evaluate(el=>{
    const line=el.querySelector('.ds-skeleton-line')
    const style=getComputedStyle(line)
    return {rows:el.querySelectorAll('.route-skeleton-list > span').length,animation:style.animationDuration,role:el.getAttribute('role')}
   })
   assert.equal(q.loading.rows,5)
   if(reduced)assert.equal(q.loading.animation,'0s')
   await snap('loading')
   release()
   await loading.waitFor({state:'hidden'})
   assert.deepEqual(await rootState(p),q.settings,'same profile layout/appearance after navigation')
   const canvas=p.locator('.page.library')
   const empty=p.getByRole('status').filter({has:p.getByRole('heading',{name:'No collections yet',exact:true})})
   await empty.waitFor()
   assert.equal(await empty.getByRole('button',{name:'Create a collection',exact:true}).isVisible(),true)
   q.geometry=await canvas.evaluate(el=>({width:el.getBoundingClientRect().width,content:document.documentElement.scrollWidth,viewport:innerWidth}))
   assert.ok(q.geometry.width>0)
   assert.ok(q.geometry.content<=q.geometry.viewport+1)
   q.emptyColors=await colors(empty.getByRole('heading',{name:'No collections yet',exact:true}))
   const tabs=p.getByRole('tablist',{name:'Library sections',exact:true})
   const collection=tabs.getByRole('tab',{name:'Collections',exact:true})
   await collection.press('ArrowLeft')
   const sources=tabs.getByRole('tab',{name:'Saved Sources',exact:true})
   await p.waitForURL(url=>url.searchParams.get('tab')==='sources')
   await sources.and(p.locator('[aria-selected=true]')).waitFor()
   await p.keyboard.press('ArrowRight')
   await p.waitForURL(url=>url.searchParams.get('tab')==='collections')
   await collection.and(p.locator('[aria-selected=true]')).waitFor()
   q.focus=await collection.evaluate(el=>{const s=getComputedStyle(el);let r=el.getBoundingClientRect();return{focused:el===document.activeElement&&el.matches(':focus-visible'),outline:s.outlineStyle,outlineWidth:s.outlineWidth,shadow:s.boxShadow,height:r.height}})
   assert.equal(q.focus.focused,true)
   assert.ok((q.focus.outline!=='none'&&parseFloat(q.focus.outlineWidth)>0)||q.focus.shadow!=='none','The visible keyboard focus needs a painted indicator')
   await snap('focus')
   const create=p.getByRole('button',{name:'New collection',exact:true})
   const dialog=p.getByRole('dialog',{name:'New collection',exact:true})
   if(process.env.KINORA_219_PRESS==='1'&&mode==='standard'){
    const rect=await create.boundingBox();assert.ok(rect);
    q.actionHeight=rect.height;
    console.log(JSON.stringify({mode,actionHeight:rect.height}));
    const ink=()=>create.evaluate(e=>{const s=getComputedStyle(e);return {ink:s.color,fill:s.backgroundColor,border:s.borderColor,hover:e.matches(':hover'),active:e.matches(':active')}});
    const finishPaint=()=>create.evaluate(async el=>{await new Promise(f=>requestAnimationFrame(()=>requestAnimationFrame(f)));await Promise.allSettled(el.getAnimations().map(a=>a.finished))});
    await p.mouse.move(1,1);await finishPaint();const normal=await ink();
    await create.hover();await finishPaint();
    const hover=await ink();
    assert.equal(hover.hover,true);assert.equal(hover.active,false);
    await snap('219-action-hover');
    try{
     await p.mouse.down(); await finishPaint(); const pressed=await ink();
     assert.equal(pressed.active,true);
     q.distinctPress=pressed.fill!==hover.fill||pressed.border!==hover.border||pressed.ink!==hover.ink;
     await snap('219-action-pressed');q.press={normal,hover,pressed};
    }finally{await p.mouse.move(1,1);await p.mouse.up()}
    assert.equal(await dialog.isVisible(),false,'drag-out released without opening modal');
    console.log(JSON.stringify({mode,height:rect.height,distinctPress:q.distinctPress,paint:q.press}));
    assert.equal(q.distinctPress,!process.env.KINORA_219_BASELINE,'momentary press must paint differently from mere hover in current build');
    if(!process.env.KINORA_219_BASELINE)assert.ok(rect.height>=43.5);
   }

   if(process.env.KINORA_219_PRESS==='1'&&mode==='compact'&&!process.env.KINORA_219_BASELINE){
    const mobileTarget=await create.boundingBox();assert.ok(mobileTarget?.height>=43.5);
   }
   await create.press('Enter');await dialog.waitFor()
   q.dialog=await dialog.evaluate(d=>({modal:d.matches(':modal'),blur:getComputedStyle(d).backdropFilter,scrim:getComputedStyle(d,'::backdrop').backgroundColor}))
   assert.equal(q.dialog.modal,true)
   if(reduced)assert.equal(q.dialog.blur,'none')
   await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'})
   assert.equal(await create.evaluate(el=>el===document.activeElement),true)
   const contents=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('kinora.library.v2')??'{}').collections??[])
   assert.deepEqual(await contents(),[])
   await hit(create);await dialog.waitFor()
   const submit=dialog.getByRole('button',{name:'Create',exact:true})
   const input=dialog.getByRole('textbox',{name:'Name',exact:true})
   await hit(submit)
   const error=dialog.getByRole('alert').filter({hasText:'Give the collection a name.'})
   await error.waitFor()
   assert.equal(await input.getAttribute('aria-invalid'),'true')
   assert.deepEqual(await contents(),[])
   q.errorColors=await colors(error);await snap('validation')
   const nameEntered='D03 '+mode+' collection'
   await input.fill(nameEntered)
   assert.equal(await input.getAttribute('aria-invalid'),null)
   await hit(submit);await dialog.waitFor({state:'hidden'})
   const notice=p.locator('.ds-toast-stack[role=status][aria-live=polite]').getByText('Created “'+nameEntered+'”',{exact:true})
   await notice.waitFor()
   await p.getByRole('heading',{name:nameEntered,exact:true}).waitFor()
   await p.getByRole('status').filter({hasText:'This collection is empty'}).waitFor()
   const saved=await contents()
   assert.deepEqual(saved.map(c=>[c.name,c.items]),[[nameEntered,[]]])
   const target=new URL(p.url()).searchParams.get('c')
   assert.equal(saved[0].id,target)
   q.noticeColors=await colors(notice)
   await snap('feedback')
   if(reduced){
    for(const part of ['emptyColors','errorColors','noticeColors']){
     assert.ok(q[part]&&q[part].ratio>=4.5,part+' resolved solid-text contrast at least 4.5:1: '+JSON.stringify(q[part]))
    }
   }
   await p.reload({waitUntil:'domcontentloaded'})
   await p.getByRole('heading',{name:nameEntered,exact:true}).waitFor()
   assert.deepEqual(await contents(),saved)
   assert.deepEqual(await rootState(p),q.settings)
   assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('kinora.prefs.v2')).accent),'violet')
   assert.deepEqual(q.errors,[])
   q.pass=true
  }catch(e){q.failure=String(e.stack||e);console.error(q.failure);await p?.screenshot({path:path.join(dir,mode+'-failure.png')}).catch(()=>{});}
  finally{release();await c.close()}
  }finally{await b.close()}
 }
}finally{await writeFile(path.join(dir,'229-material-roles.json'),JSON.stringify(report,null,2)+'\n')}
console.log(JSON.stringify(report))
assert.equal(report.cases.filter(c=>c.pass).length,narrowCases.length,'Representative cases must all pass')
