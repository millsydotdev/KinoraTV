#!/usr/bin/env node
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
import {freshSidebarProfile} from './owned-browser-first-run.mjs'
const root=path.resolve(process.env.REPO||'.'),origin=new URL(process.env.KINORA_ORIGIN),out=process.env.KINORA_E2E_EVIDENCE_DIR
assert.equal(origin.hostname,'127.0.0.1');assert.equal(origin.protocol,'http:');assert.ok(out)
const sha=x=>createHash('sha256').update(x).digest('hex')
const git=(...a)=>execFileSync('git',a,{cwd:root,maxBuffer:16*1024*1024}).toString().trim()
const head=git('rev-parse','HEAD');assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA)
const pins={'src/components/Sidebar.tsx':'f99af63b7b5f49dadb23bc13ddff86a5d3f7593971697ddedf660e1f8fe9e90d','src/components/Sidebar.css':'37a0d5f22b62c6dd9cc3074c90a61f36e56a828f5e623145b02d258b60d15b8b','src/lib/sidebarNavigation.ts':'a75bfb395d531d1b2c37450eab20a94ffde447059bdda6acfb42e124e66b7950'}
for(const [file,digest] of Object.entries(pins))assert.equal(sha(await readFile(path.join(root,file))),digest)
const index=await readFile(path.join(root,'dist/index.html'))
assert.equal(sha(Buffer.from(await(await fetch(origin,{redirect:'error'})).arrayBuffer())),sha(index))
const req=createRequire(process.env.PW_REQUIRE),{chromium}=req('playwright-core')
await mkdir(out,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true})
const candidateTree=git('write-tree');if(process.env.KINORA_E2E_EXPECTED_TREE)assert.equal(candidateTree,process.env.KINORA_E2E_EXPECTED_TREE)
const report={head,tree:git('rev-parse','HEAD^{tree}'),candidateTree,index:sha(index),pins,cases:[],failures:[]}
try{
  for(const [width,height,touch] of [[1440,900,false],[1024,768,false],[390,844,true]]){
    const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'})
    const page=await context.newPage();page.setDefaultTimeout(10000)
    const errors=[],blocked=[],events=[],shots=[]
    page.on('pageerror',e=>errors.push(e.message))
    await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return route.continue();blocked.push({type:route.request().resourceType(),origin:u.origin});return route.abort()})
    const sidebar=page.locator('aside.sidebar'),main=page.locator('main#main'),header=page.locator('header.page-header')
    const btn=(name,scope=page)=>scope.getByRole('button',{name,exact:typeof name==='string'})
    const hit=target=>touch?target.tap():target.press('Enter')
    const shot=async label=>{await page.evaluate(()=>document.fonts.ready);const buffer=await page.screenshot({animations:'disabled'});const file=width+'-'+label+'.png';await writeFile(path.join(out,file),buffer);shots.push({label,file,sha256:sha(buffer)})}
    const geometry=async label=>{
      await sidebar.waitFor({state:'attached'});await main.waitFor({state:'attached'});await header.waitFor();await header.locator('.page-header-main-row').waitFor();await header.locator('.header-system-controls').waitFor({state:'attached'})
      const g=await page.evaluate(()=>{
        const rect=n=>{const r=n.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}}
        const side=document.querySelector('aside.sidebar'),main=document.querySelector('main#main'),head=document.querySelector('header.page-header')
        const row=head.querySelector('.page-header-main-row'),system=head.querySelector('.header-system-controls')
        const controls=[...row.querySelectorAll('button,a,input,select,time')].filter(n=>n.getClientRects().length&&getComputedStyle(n).visibility==='visible'&&n.getBoundingClientRect().width>0)
        return {viewport:innerWidth,viewportHeight:innerHeight,docWidth:document.documentElement.scrollWidth,scrollX,sidebar:rect(side),main:rect(main),header:rect(head),mainHeaderCount:main.querySelectorAll('header.page-header').length,fullEnclosure:head.classList.contains('material-surface'),system:rect(system),controls:controls.map(n=>({label:n.getAttribute('aria-label')||n.textContent.trim(),...rect(n)})),sidebarClasses:side.className,sidebarOpacity:getComputedStyle(side).getPropertyValue('--material-opacity-effective').trim(),sidebarBackground:getComputedStyle(side).backgroundColor,systemWrap:getComputedStyle(system).flexWrap}
      })
      assert.ok(g.docWidth<=width+1&&Math.abs(g.scrollX)<=1,JSON.stringify(g));assert.equal(g.mainHeaderCount,1)
      assert.equal(g.fullEnclosure,false,'Normal Settings/Library header must not be full enclosing material bar')
      assert.ok(g.system.left>=g.header.left-1&&g.system.right<=g.header.right+1)
      for(const p of g.controls)assert.ok(p.left>=g.header.left-1&&p.right<=g.header.right+1&&p.top>=g.header.top-1&&p.bottom<=g.header.bottom+1,JSON.stringify(p))
      for(let i=0;i<g.controls.length;i++)for(let j=i+1;j<g.controls.length;j++){
        const a=g.controls[i],b=g.controls[j];const overlap=Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1
        assert.ok(!overlap,JSON.stringify({a,b}))
      }
      events.push({label,geometry:g});return g
    }
    const keep=(a,b)=>{assert.ok(Math.abs(a.main.left-b.main.left)<1&&Math.abs(a.main.width-b.main.width)<1,JSON.stringify({a,b}))}
    try{
      await freshSidebarProfile(page,origin.origin)
      await page.goto(origin.origin+'/settings/appearance')
      await header.waitFor();await main.waitFor()
      if(width===1440){
        const base=await geometry('expanded-header')
        const separator=sidebar.getByRole('separator',{name:'Sidebar width',exact:true});await separator.waitFor()
        const before=Number(await separator.getAttribute('aria-valuenow'));await separator.press('ArrowRight')
        await page.waitForFunction(before=>Number(localStorage.getItem('kinora.sidebar.width.v1.default'))===Math.min(360,before+16),before)
        const changed=await geometry('resized')
        assert.ok(changed.sidebar.width>=base.sidebar.width+14&&changed.main.width<=base.main.width-14)
        await page.reload();await separator.waitFor();await geometry('resized-after-reload');await shot('resized-after-reload')
        assert.equal(Number(await separator.getAttribute('aria-valuenow')),Math.min(360,before+16))
        await separator.press('ArrowLeft');await page.waitForFunction(before=>Number(localStorage.getItem('kinora.sidebar.width.v1.default'))===before,before)
      } else if(width===1024){
        await page.mouse.move(width-10,height-10);await page.waitForFunction(()=>document.documentElement.dataset.sidebar==='collapsed')
        const base=await geometry('compact-closed')
        await shot('compact-closed')
        const brand=sidebar.getByRole('link',{name:'Kinora home',exact:true})
        await brand.hover();await sidebar.locator('.sidebar-collapse-btn').waitFor()
        await page.waitForFunction(()=>document.querySelector('aside.sidebar').classList.contains('is-compact-overlay'))
        const transient=await geometry('pointer-reveal');keep(base,transient);assert.ok(transient.sidebar.width>base.sidebar.width+60);assert.equal(transient.sidebarOpacity,'100%');await shot('pointer-reveal')
        await page.mouse.move(width-10,height-10)
        await page.waitForFunction(()=>document.querySelector('aside.sidebar').classList.contains('is-collapsed'))
        const dismissed=await geometry('pointer-dismiss');keep(base,dismissed);assert.equal(dismissed.sidebarOpacity,base.sidebarOpacity)
        await brand.focus();await page.waitForFunction(()=>document.querySelector('aside.sidebar').classList.contains('is-compact-overlay'));const keyboard=await geometry('keyboard-reveal');keep(base,keyboard);assert.equal(keyboard.sidebarOpacity,'100%')
        const pin=btn('Pin sidebar open',sidebar);await pin.press('Enter')
        await page.waitForFunction(()=>localStorage.getItem('kinora.sidebar.pinned.v1.default')==='true')
        await page.mouse.move(width-10,height-10)
        await page.reload();await page.waitForFunction(()=>document.querySelector('aside.sidebar').classList.contains('is-compact-overlay'))
        const pinned=await geometry('pinned-after-reload');keep(base,pinned);assert.equal(pinned.sidebarOpacity,'100%');await shot('pinned-after-reload')
        await btn('Unpin sidebar',sidebar).press('Enter')
        await page.waitForFunction(()=>localStorage.getItem('kinora.sidebar.pinned.v1.default')==='false')
        await page.locator('header.page-header h1').click();await page.mouse.move(width-10,height-10)
        await page.waitForFunction(()=>document.querySelector('aside.sidebar').classList.contains('is-collapsed'))
        const closed=await geometry('unpinned-closed');keep(base,closed);assert.equal(closed.sidebarOpacity,base.sidebarOpacity);await shot('unpinned-closed')
      } else {
        const base=await geometry('mobile-header');const opener=btn('Open menu')
        await opener.tap();const drawer=page.getByRole('dialog',{name:'Navigation menu',exact:true});await drawer.waitFor()
        keep(base,await geometry('touch-drawer-open'));await shot('touch-drawer-open')
        await page.keyboard.press('Escape');await drawer.waitFor({state:'hidden'})
        assert.equal(await opener.evaluate(n=>n===document.activeElement),true);keep(base,await geometry('touch-drawer-closed'));await shot('touch-drawer-closed')
      }
      // Real personalization UI owned by Settings; not a second editor in nav.
      if(width!==1024){
        await page.goto(origin.origin+'/settings/appearance?highlight=set-navigation-customization')
        const editor=page.getByRole('group',{name:'Navigation customization',exact:true});await editor.waitFor()
        assert.equal(await editor.getByRole('button',{name:'Hide Home',exact:true}).isDisabled(),true)
        assert.equal(await sidebar.getByRole('group',{name:'Navigation customization',exact:true}).count(),0)
        await hit(editor.getByRole('button',{name:'Hide Discover',exact:true}))
        await editor.getByRole('combobox',{name:'Navigation density',exact:true}).selectOption('compact')
        const prefs=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.sidebar.customization.v1.default')||'null'))
        const changed=await prefs();assert.ok(changed.hidden.includes('discover'));assert.equal(changed.density,'compact')
        await page.reload();await editor.waitFor();assert.deepEqual(await prefs(),changed)
        if(touch){await btn('Open menu').tap();await sidebar.locator('nav').first().waitFor()}
        assert.equal(await sidebar.locator('[aria-label="Discover"]').count(),0);assert.equal(await sidebar.getAttribute('data-density'),'compact')
        await shot('customization-applied')
        if(touch){await page.keyboard.press('Escape');await page.getByRole('dialog',{name:'Navigation menu',exact:true}).waitFor({state:'hidden'})}
        await hit(editor.getByRole('button',{name:'Reset navigation',exact:true}))
        assert.deepEqual(await prefs(),{order:[],favorites:[],hidden:[],density:'comfortable'})
        if(touch){await btn('Open menu').tap();await sidebar.locator('nav').first().waitFor()}
        assert.equal(await sidebar.locator('[aria-label="Discover"]').count(),1);assert.equal(await sidebar.getAttribute('data-density'),'comfortable')
        await shot('customization-reset')
        if(touch)await page.keyboard.press('Escape')
      }
      assert.deepEqual(errors,[]);assert.deepEqual(blocked.filter(x=>x.type!=='image'),[],'No off-origin non-presentation requests')
      report.cases.push({width,height,events,shots,blocked})
    }catch(error){try{await shot('failure')}catch{}report.failures.push({width,height,error:String(error),events,shots,errors,blocked});throw error}
    finally{await context.close()}
  }
}finally{await browser.close();await writeFile(path.join(out,'p07-current.json'),JSON.stringify(report,null,2))}
assert.equal(report.cases.length,3);assert.deepEqual(report.failures,[])
