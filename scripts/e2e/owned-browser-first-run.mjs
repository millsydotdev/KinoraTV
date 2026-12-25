import assert from 'node:assert/strict'
export async function freshSidebarProfile(page,origin,{mode='desktop'}={}){
  // Entirely fresh disposable context; app creates own admitted registry.
  await page.goto(origin+'/setup')
  const owner=await page.waitForFunction(()=>{
    const rows=JSON.parse(localStorage.getItem('kinora.profiles.v1')||'[]')
    return localStorage.getItem('kinora.active_profile.v1')==='default'
      &&rows.length===1&&rows[0].id==='default'&&rows[0].name==='Primary User'
      &&!rows[0].isKids&&Number.isFinite(rows[0].createdAt)
  })
  assert.equal(await owner.jsonValue(),true)
  await page.getByRole('heading',{name:'Welcome to Kinora',exact:true,level:1}).waitFor()
  await page.getByRole('button',{name:'Set up later',exact:true}).press('Enter')
  await page.waitForURL(u=>u.pathname==='/')
  const setup=await page.evaluate(()=>JSON.parse(localStorage.getItem('kinora.onboarding.v2')||'null'))
  assert.equal(setup.status,'deferred')
  // Choose TV using the actual header control, not seeded preferences.
  await page.goto(origin+'/settings')
  await page.locator('header.page-header').waitFor()
  if(mode==='tv'){
    await page.getByRole('button',{name:/^Switch to TV Box Mode/}).press('Enter')
    await page.waitForFunction(()=>document.documentElement.dataset.mode==='tv'&&document.documentElement.dataset.layout==='tv')
  }else await page.waitForFunction(()=>document.documentElement.dataset.mode==='desktop')
  return {registry:'actual default profile',setup:'deferred via user action',mode}
}
