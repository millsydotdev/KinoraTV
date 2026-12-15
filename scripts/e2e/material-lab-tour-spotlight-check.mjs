import assert from 'node:assert/strict'
export async function verifyLabSpotlight(page, {origin, mode, touch}) {
  assert.equal(new URL(origin).origin, origin)
  assert.equal(new URL(origin).hostname,'127.0.0.1')
  assert(['baseline','candidate'].includes(mode))
  await page.goto(origin+'/dev/material-lab')
  const scope=page.locator('.material-lab-component-sample')
  await scope.getByRole('heading',{name:'Production components',exact:true}).waitFor()
  const hit=async l=>touch?l.tap():l.press('Enter')
  const preview=scope.getByRole('button',{name:'Preview tour spotlight',exact:true})
  if(mode==='baseline') {
    assert.equal(await preview.count(),0)
    await hit(scope.getByRole('button',{name:'Start Appearance tour',exact:true}))
    await page.waitForURL(u=>u.pathname==='/settings/appearance')
    return {leftLab:true}
  }
  const snapshot=()=>page.evaluate(()=>{
    const read=s=>Object.keys(s).sort().map(k=>[k,s.getItem(k)])
    return [read(localStorage),read(sessionStorage)]
  })
  const panel=page.locator('.guided-tour-callout[data-material-surface="tourGuidance"]')
  const target=scope.getByRole('button',{name:'Toggle resolver constraints',exact:true})
  const flag=page.getByRole('checkbox',{name:'Show resolver constraints',exact:true})
  const spotlight=page.locator('svg[data-tour-spotlight] .guided-tour-ring')
  const start=async()=>{
    await hit(preview)
    await panel.getByRole('heading',{name:'Explore the resolver constraints',exact:true}).waitFor()
    await spotlight.waitFor()
    assert.equal(new URL(page.url()).pathname,'/dev/material-lab')
    await page.waitForFunction(()=>{
      const target=document.querySelector('[data-lab-tour-target]')
      const ring=document.querySelector('svg[data-tour-spotlight] .guided-tour-ring')
      if(!target || !ring)return false
      const a=target.getBoundingClientRect(), b=ring.getBoundingClientRect()
      return a.width>0 && a.height>0 && a.x>=b.x-2 && a.y>=b.y-2 && a.right<=b.right+2 && a.bottom<=b.bottom+2
    })
  }
  // The real button admits a saved tour, not a second Lab-only controller.
  await hit(scope.getByRole('button',{name:'Start Appearance tour',exact:true}))
  await page.waitForURL(u=>u.pathname==='/settings/appearance')
  const realHeading=panel.getByRole('heading',{name:'Choose a coordinated look',exact:true})
  await realHeading.waitFor()
  await spotlight.waitFor()
  const progress=()=>page.evaluate(()=>Object.fromEntries(Object.keys(localStorage)
    .filter(k=>/tour/i.test(k)).sort().map(k=>[k,localStorage.getItem(k)])))
  const inProgress=await progress()
  assert.ok(Object.values(inProgress).some(value=>JSON.parse(value).status==='in_progress'))
  const actualStep=panel.getByRole('progressbar',{name:'Tour progress',exact:true})
  const step=await actualStep.getAttribute('aria-valuenow')
  const afterFrames=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  // Simulate the Lab's own preview signal on the wrong route, while the real tour is active.
  await page.evaluate(()=>window.dispatchEvent(new Event('kinora:preview-material-lab-tour')))
  await afterFrames()
  assert.equal(new URL(page.url()).pathname,'/settings/appearance')
  assert.equal(await realHeading.isVisible(),true)
  assert.equal(await actualStep.getAttribute('aria-valuenow'),step)
  assert.equal(await panel.getByRole('heading',{name:'Explore the resolver constraints',exact:true}).count(),0)
  assert.deepEqual(await progress(),inProgress)
  await hit(panel.getByRole('button',{name:'Pause tour',exact:true}))
  await panel.waitFor({state:'hidden'})
  const paused=await progress()
  assert.ok(Object.values(paused).some(value=>JSON.parse(value).status==='paused'))
  await page.goto(origin+'/dev/material-lab')
  await preview.waitFor()
  const initial=await snapshot()
  const prior=await flag.isChecked()
  await start()
  await hit(target)
  assert.equal(await flag.isChecked(),!prior)
  await hit(panel.getByRole('button',{name:'Finish tour',exact:true}))
  await panel.waitFor({state:'hidden'})
  if(!touch) await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='Preview tour spotlight')
  assert.deepEqual(await snapshot(),initial)
  await start()
  await hit(panel.getByRole('button',{name:'End tour',exact:true}))
  await panel.waitFor({state:'hidden'})
  assert.deepEqual(await snapshot(),initial)
  assert.deepEqual(await progress(),paused)
  return {sameLab:true,toggledRealTarget:true,persistedNothing:true,savedTourRetained:true}
}
