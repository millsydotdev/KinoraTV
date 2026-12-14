import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
const req=createRequire(process.env.PW_REQUIRE)
const {chromium}=req('playwright-core')
const pkg=req('@sparticuz/chromium');const bin=pkg.default??pkg
const b=await chromium.launch({executablePath:process.env.KINORA_CHROMIUM,args:bin.args,headless:true})
const origin=new URL(process.env.KINORA_ORIGIN)
const out=process.env.EVIDENCE
assert.equal(origin.hostname,'127.0.0.1')
await mkdir(out,{recursive:true})
const index=await readFile(process.env.VERIFIED_INDEX)
const get=await fetch(origin);assert.ok(get.ok);assert.deepEqual(Buffer.from(await get.arrayBuffer()),index)
const hash=x=>createHash('sha256').update(x).digest('hex')
const labels=['Easy Setup','Advanced Setup','Restore a backup','Explore sample content','Set up later']
const report={index:hash(index),prototypeSource:'7ab8e0271da1d3ef296487cbf52a938cd35de9c6',canonical:'4b0c4b5833645abce5d2e6a6d9fcbe40a4c0bd1b',cases:[]}
async function fresh(width,height,run){
 const c=await b.newContext({viewport:{width,height},reducedMotion:'reduce',serviceWorkers:'block'})
 try {
  const errors=[],network=[]
  await c.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===origin.origin||u.protocol==='data:')return route.continue();network.push(u.origin);return route.abort()})
  const page=await c.newPage()
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(7000)
  await page.goto(origin.href)
  await page.getByRole('button',{name:'TV view',exact:true}).click()
  const shell=page.locator('.op-shell.is-tv')
  const tv=shell.locator('.op-tv-welcome')
  await tv.waitFor();await page.evaluate(()=>document.fonts.ready)
  const btns=labels.map(n=>tv.getByRole('button',{name:new RegExp('^'+n+'(?:$| )')}).first())
  const shot=async n=>{const buf=await page.screenshot({timeout:35000});await writeFile(out+'/'+width+'-'+n+'.png',buf);return hash(buf)}
  await run({page,shell,tv,btns,shot})
  assert.deepEqual(errors,[]);assert.deepEqual(network,[])
 }finally{await c.close()}
}
try{
 for(const [width,height] of [[1920,1080],[3840,2160]]){
  await fresh(width,height,async({page,shell,tv,btns,shot})=>{
   const caseReport={width,height,kind:'travel-and-resume',steps:[]}; report.cases.push(caseReport)
   try{
    await btns[0].focus();await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab')
    const focus=async i=>{assert.ok(await btns[i].evaluate(e=>e===document.activeElement&&e.matches(':focus-visible')),labels[i]);caseReport.steps.push(labels[i])}
    await focus(0)
    for(let i=1;i<5;i++){await page.keyboard.press('ArrowRight');await focus(i)}
    for(let i=3;i>=0;i--){await page.keyboard.press('ArrowLeft');await focus(i)}
    caseReport.actions=await Promise.all(btns.map(el=>el.boundingBox()))
    assert.ok(caseReport.actions.every(r=>r&&r.width>120&&r.height>50&&r.x>=0&&r.x+r.width<=width&&r.y>=0&&r.y+r.height<=height))
    caseReport.raster=await shot('directional-controls')
    await page.keyboard.press('ArrowDown')
    const options=tv.getByRole('group',{name:'Optional media interests',exact:true})
    const selected=await options.evaluate(el=>el.contains(document.activeElement))
    caseReport.down={inInterests:selected,text:await page.evaluate(()=>document.activeElement?.textContent.trim())}
    assert.ok(selected,'Directional Down should reach optional interests')
    await btns[0].focus();await page.keyboard.press('Enter');await shell.and(page.locator('[data-route="easy"]')).waitFor()
    const back=page.locator('.op-footer').getByRole('button',{name:'Back',exact:true})
    await back.focus();await page.keyboard.press('Enter');await tv.waitFor()
    const resume=tv.getByRole('button',{name:/^Resume setup/i})
    await resume.focus();await page.keyboard.press('Enter');await shell.and(page.locator('[data-route="easy"]')).waitFor()
    caseReport.resume=await shot('resumed-easy')
   }catch(e){caseReport.error=String(e);caseReport.failedRaster=await shot('failure-travel')}
  })
  for(const [i,route] of [[1,'advanced'],[2,'restore'],[3,'samples'],[4,'welcome']]){
   await fresh(width,height,async({page,shell,tv,btns,shot})=>{
    const c={width,height,kind:labels[i]};report.cases.push(c)
    try{
     await btns[i].focus();await page.keyboard.press('Enter')
     await shell.and(page.locator('[data-route="'+route+'"]')).waitFor()
     if(i===2) assert.ok(await page.getByRole('button',{name:/^Apply restore/i}).isDisabled())
     if(i===4) await page.getByText(/Setup deferred/).first().waitFor()
     c.route=route;c.raster=await shot(route)
    }catch(e){c.error=String(e);c.failedRaster=await shot('failure-'+route)}
   })
  }
 }
}finally{await b.close();await writeFile(out+'/report.json',JSON.stringify(report,null,2)+'\n')}
assert.equal(report.cases.length,10)
assert.ok(report.cases.every(x=>!x.error),report.cases.map(x=>x.error||'').join('\n'))
