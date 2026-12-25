#!/usr/bin/env node
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
const root=path.resolve(process.env.REPO||'.'),origin=new URL(process.env.KINORA_ORIGIN),out=process.env.KINORA_E2E_EVIDENCE_DIR
assert.ok(out&&origin.protocol==='http:'&&origin.hostname==='127.0.0.1'&&origin.pathname==='/')
const sha=b=>createHash('sha256').update(b).digest('hex')
const git=(...args)=>execFileSync('git',args,{cwd:root,maxBuffer:16*1024*1024}).toString().trim()
const head=git('rev-parse','HEAD');assert.equal(head,process.env.KINORA_E2E_EXPECTED_SHA);assert.equal(git('status','--porcelain','--untracked-files=no'),'')
const index=await readFile(path.join(root,'dist/index.html'))
assert.equal(sha(Buffer.from(await (await fetch(origin,{redirect:'error'})).arrayBuffer())),sha(index))
const sourcePins={
   'src/screens/Setup.tsx':'497892d63208e72b98ae51415df934fe77edcb4ced1ed8881d0493fbb90e627d',
   'src/screens/Setup.css':'cafdaf2251ade3374aa5df254338271b82145c92f72f130951c8500f55a5e0de',
   'docs/design/spatial-glass-programme/onboarding-phase4-prototype/review-evidence/references/spatial-configuration-studio.webp':'eeac0cda24f233697ca9d738046c1af4a965635234c66e27348654d985d1a223'
}
for(const [f,hash] of Object.entries(sourcePins))assert.equal(sha(await readFile(path.join(root,f))),hash,f)
const req=createRequire(process.env.PW_REQUIRE),{chromium}=req('playwright-core')
const browser=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,headless:true})
await mkdir(out,{recursive:true})
const report={head,tree:git('rev-parse','HEAD^{tree}'),index:sha(index),sourcePins,observations:[],failures:[]}
const requiredNav=['Welcome','Appearance & Accessibility','Sources & Services','Media Library','Finish']
try {
  for(const [width,height] of [[1440,900],[1920,1080]]){
    const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce',serviceWorkers:'block'})
    const page=await context.newPage();page.setDefaultTimeout(10000)
    const errors=[],blocked=[],events=[],shots=[]
    page.on('pageerror',e=>errors.push(e.message))
    await context.route('**/*',route=>{
      const u=new URL(route.request().url())
      if(u.origin===origin.origin||u.protocol==='data:'||u.href.startsWith('blob:'+origin.origin+'/'))return route.continue()
      blocked.push({type:route.request().resourceType(),origin:u.origin});return route.abort()
    })
    const goto=route=>page.goto(new URL(route,origin).href)
    const heading=(name,level=1)=>page.getByRole('heading',{name,exact:true,level})
    const studio=page.locator('.setup-studio')
    const plans=studio.locator('.setup-preview-plan li')
    const plan=()=>plans.locator('span').allTextContents()
    const button=(name,parent=page)=>parent.getByRole('button',{name,exact:true})
    const snap=async label=>{await page.evaluate(()=>document.fonts.ready);const bytes=await page.screenshot({animations:'disabled'});const file=width+'-'+label+'.png';await writeFile(path.join(out,file),bytes);shots.push({label,file,sha256:sha(bytes)})}
    const checkpoint=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.onboarding.v2')||'null'))
    const hit=async(target,label)=>{
      await target.scrollIntoViewIfNeeded();await target.focus()
      const r=await target.evaluate(n=>{const r=n.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,hit:!!h&&(h===n||n.contains(h)),focused:n===document.activeElement,outline:getComputedStyle(n).outlineStyle}})
      assert.ok(r.left>=-1&&r.right<=width+1&&r.top>=-1&&r.bottom<=height+1&&r.hit&&r.focused,JSON.stringify(r));events.push({label,rect:r})
      await page.keyboard.press('Enter')
    }
    const geometry=async label=>{
      const g=await studio.evaluate(n=>{
        const box=x=>{const r=x.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}
        const nav=n.querySelector('.setup-studio-nav'),ws=n.querySelector('.setup-studio-workspace'),pv=n.querySelector('.setup-studio-preview'),footer=n.querySelector('.setup-studio-footer'),scroll=n.querySelector('.setup-studio-workspace-scroll'),sel=nav.querySelector('[aria-current=page]')
        return{viewport:innerWidth,docWidth:document.documentElement.scrollWidth,scrollX,nav:box(nav),ws:box(ws),preview:box(pv),footer:box(footer),scroll:{...box(scroll),scrollHeight:scroll.scrollHeight,clientHeight:scroll.clientHeight},selected:{text:sel.textContent.trim(),radius:parseFloat(getComputedStyle(sel).borderRadius),background:getComputedStyle(sel).backgroundColor,image:getComputedStyle(sel).backgroundImage,color:getComputedStyle(sel).color},otherColor:getComputedStyle(nav.querySelector('a.setup-studio-nav-item')).backgroundColor,otherImage:getComputedStyle(nav.querySelector('a.setup-studio-nav-item')).backgroundImage,navDivider:getComputedStyle(nav).borderRightWidth,previewDivider:getComputedStyle(pv).borderLeftWidth,navRows:[...nav.querySelectorAll('.setup-studio-nav-item')].map(x=>({text:x.textContent.trim(),icon:!!x.querySelector('svg'),...box(x)}))}
      })
      assert.ok(g.docWidth<=width+1&&Math.abs(g.scrollX)<=1)
      assert.ok(g.nav.x>=-1&&g.nav.right<=g.ws.x+1&&g.ws.right<=g.preview.x+1&&g.preview.right<=width+1)
      assert.ok(g.nav.width>0&&g.ws.width>g.nav.width&&g.ws.width>g.preview.width&&g.preview.width>0)
      assert.ok(g.footer.x>=g.ws.x-1&&g.footer.right<=g.ws.right+1&&g.footer.bottom<=height+1&&g.footer.y>=g.scroll.bottom-1)
      assert.deepEqual(g.navRows.map(x=>x.text),requiredNav);assert.ok(g.navRows.every(x=>x.icon&&x.height>=44))
      events.push({label,preAssertGeometry:g});assert.equal(g.selected.text,'Welcome');assert.ok(g.selected.radius>0&&(g.selected.background!==g.otherColor||(g.selected.image!=='none'&&g.selected.image!==g.otherImage)),JSON.stringify(g.selected)+' other '+g.otherColor+' '+g.otherImage)
      assert.ok(parseFloat(g.navDivider)>0&&parseFloat(g.previewDivider)>0)
      events.push({label,geometry:g});return g
    }
    try{
      await goto('/setup')
      const registry=await page.waitForFunction(()=>{const p=JSON.parse(localStorage.getItem('kinora.profiles.v1')||'[]');return localStorage.getItem('kinora.active_profile.v1')==='default'&&p.length===1&&p[0].id==='default'&&p[0].name==='Primary User'&&!p[0].isKids&&Number.isFinite(p[0].createdAt)?true:false})
      assert.equal(await registry.jsonValue(),true)
      await heading('Welcome to Kinora').waitFor()
      await hit(button('Advanced Setup'),'enter-advanced');await studio.waitFor()
      await heading('Spatial Configuration Studio',2).waitFor()
      await geometry('initial-studio');await snap('initial-studio')
      const advanced=studio.locator('.setup-studio-paths').getByRole('button',{name:/^Advanced Setup/}),easy=studio.locator('.setup-studio-paths').getByRole('button',{name:/^Easy Setup/})
      const podcast=studio.locator('[data-interest="Podcasts"]'),tv=studio.locator('[data-interest="Live TV"]')
      await hit(podcast,'podcast-interest');assert.equal(await podcast.getAttribute('aria-pressed'),'true')
      assert.ok((await plan()).includes('Podcasts'))
      await hit(easy,'easy-path');assert.equal(await easy.getAttribute('aria-pressed'),'true');assert.equal(await advanced.getAttribute('aria-pressed'),'false')
      assert.ok((await plan()).includes('Podcasts'));assert.ok(!(await plan()).includes('Devices and controls'))
      await studio.locator('.setup-preview-path').getByText('Path: Easy Setup',{exact:true}).waitFor();await snap('easy-context')
      await hit(advanced,'advanced-path');assert.equal(await advanced.getAttribute('aria-pressed'),'true')
      assert.ok((await plan()).includes('Devices and controls'));assert.ok((await plan()).includes('Profiles and household'))
      await studio.locator('.setup-preview-path').getByText('Path: Advanced Setup',{exact:true}).waitFor()
      const initial=await checkpoint();assert.equal(initial.path,'advanced');assert.ok(initial.interests.includes('podcasts'))
      await snap('advanced-context')
      // Actual chooser: opens distinct dialog, cancel must not save or navigate.
      const sample=studio.locator('.setup-studio-paths').getByRole('button',{name:/^Explore sample content/})
      const beforeSample=await checkpoint();await hit(sample,'sample-chooser')
      const chooser=page.getByRole('dialog',{name:'Explore sample content',exact:true});await chooser.waitFor();await snap('sample-chooser')
      await page.keyboard.press('Escape');await chooser.waitFor({state:'hidden'});assert.equal(await sample.evaluate(n=>n===document.activeElement),true);assert.deepEqual(await checkpoint(),beforeSample)
      // Primary action dispatches real first selected module, not repeated dummy panel.
      await hit(button('Continue setup',studio),'continue-podcasts')
      await heading('Podcasts').waitFor();await page.getByRole('link',{name:'Open Podcasts',exact:true}).waitFor();assert.equal(await page.getByRole('link',{name:'Open Podcasts',exact:true}).getAttribute('href'),'/podcasts?onboarding=podcasts');await snap('podcast-handoff')
      await hit(button('Back'),'podcast-back');await studio.waitFor()
      await hit(tv,'tv-interest');assert.equal(await tv.getAttribute('aria-pressed'),'true')
      assert.ok((await plan()).includes('Live TV sources'));assert.ok((await plan()).includes('TV guide'))
      await snap('live-tv-context')
      await hit(button('Continue setup',studio),'continue-live');await heading('Add your channel source').waitFor()
      await page.getByText('This needs the desktop app',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Add Playlist',exact:true}).count(),0);await snap('live-tv-handoff')
      await hit(button('Back'),'live-back');await studio.waitFor()
      await geometry('restored-studio')
      // Last activity and actual footer can be reached without overlapping or clipping.
      const books=studio.locator('[data-interest="Books"]');await books.focus();const br=await books.evaluate(n=>{const r=n.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return{hit:!!h&&n.contains(h),focused:n===document.activeElement,top:r.top,bottom:r.bottom}});assert.ok(br.hit&&br.focused&&br.top>=0&&br.bottom<=height);await snap('last-interest-focus')
      const back=button('Back to Welcome',studio);await hit(back,'secondary-back');await heading('Welcome to Kinora').waitFor()
      await hit(button('Advanced Setup'),'reenter-studio');await studio.waitFor()
      await geometry('final-studio');await snap('final-studio')
      // Distinct actual existing settings route; no preference writes.
      const appearance=studio.getByRole('link',{name:'Appearance & Accessibility',exact:true});await hit(appearance,'nav-appearance')
      await page.waitForURL(u=>u.pathname==='/settings/appearance');await page.locator('#appearance-studio-stage-title').waitFor();await snap('appearance-destination')
      await page.goBack();await studio.waitFor();await geometry('return-from-appearance')
      assert.equal(await page.locator('video,audio').evaluateAll(nodes=>nodes.some(n=>!n.paused)),false)
      assert.deepEqual(errors,[]);assert.deepEqual(blocked,[])
      report.observations.push({width,height,events,shots,checkpoint:await checkpoint()})
    }catch(error){try{await snap('failure')}catch{}report.failures.push({width,height,error:String(error),events,shots,errors,blocked});throw error}
    finally{await context.close()}
  }
}finally{await browser.close();await writeFile(path.join(out,'a04-current.json'),JSON.stringify(report,null,2))}
assert.equal(report.observations.length,2);assert.deepEqual(report.failures,[])
