import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const restoredFocus=process.env.KINORA_004_RESTORED_FOCUS
assert.ok(!restoredFocus||['baseline','candidate'].includes(restoredFocus))
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
if(restoredFocus)assert.equal(revision,process.env.KINORA_E2E_EXPECTED_SHA)
const origin = new URL(process.env.KINORA_ORIGIN).origin
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname))
if(restoredFocus){
 const html=await fetch(origin+'/settings/about')
 assert.ok(html.ok)
 assert.deepEqual(Buffer.from(await html.arrayBuffer()),await readFile(resolve(process.env.KINORA_APP_DIST??'dist','index.html')))
}
const modules = createRequire(process.env.PW_REQUIRE)
const { chromium } = modules('playwright-core')
const pack = modules('@sparticuz/chromium')
const binary = pack.default ?? pack
const browser = await chromium.launch({ executablePath: process.env.KINORA_CHROMIUM ?? await binary.executablePath(), args: binary.args.filter(arg => arg !== '--single-process'), headless: true })
const cases = [
  { route:'/settings/about', text:'About Kinora', width:1440, height:900, touch:false, completed:true },
  { route:'/setup', text:'Spatial Configuration Studio', width:390, height:844, touch:true, completed:false },
  ...[
    { width:1440,height:900,touch:false },
    { width:390,height:844,touch:true },
    { width:844,height:390,touch:true },
    { width:320,height:568,touch:true },
  ].map(c=>({...c,route:'/books',text:'Books, Ebooks & Reading',completed:true,books:true})),
  ...[{width:390,height:844},{width:740,height:390},{width:320,height:568}].map(c=>({...c,touch:true,route:'/podcasts',text:'Podcasts & Audio Series',completed:true,podcasts:true})),
]
try {
  for (const c of cases) {
    const ctx = await browser.newContext({ viewport:{ width:c.width,height:c.height },hasTouch:c.touch,serviceWorkers:'block',reducedMotion:'reduce' })
    try {
      await ctx.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort())
      const page = await ctx.newPage()
      page.setDefaultTimeout(6500)
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      await page.addInitScript(({ completed }) => {
        if (!localStorage.getItem('kinora.onboarding.v2')) {
          localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
            version:2,status:completed?'completed':'in_progress',path:'advanced',step:'advanced',
            interests:['tv'],completedSteps:[],unresolvedRequirements:['guide'],pendingOperations:[],
            startedAt:1,updatedAt:1,completedAt:completed?1:null,legacyConfigured:false,
          }))
          localStorage.setItem('kinora.version.v1','0.6.2')
          localStorage.setItem('kinora.prefs.v2',JSON.stringify({ refreshSchedule:'manual',keepHistory:false,...(completed&&location.pathname==='/podcasts'?{textSize:'large'}:{}) }))
        }
      }, c)
      await page.goto(origin+c.route)
      const content = page.getByRole('heading', { name:c.text, exact:true })
      await content.waitFor()
      const alert = page.locator('.offline-banner[role="alert"]')
      const restored = page.locator('.offline-banner[role="status"]')
      const dismiss = l => c.touch ? l.tap() : l.click()
      await alert.waitFor({ state:'hidden' })
      async function online(value) {
        await ctx.setOffline(!value)
        await page.waitForFunction(wanted => navigator.onLine === wanted,value)
      }
      await online(false)
      await alert.waitFor()
      const box = await alert.boundingBox()
      assert(box && box.x >= -1 && box.x + box.width <= c.width + 1)
      if(c.books){
        const profile=page.getByRole('button',{name:/^Profile:/})
        const checkBookNotice=async notice=>{
          const profileBox=await profile.boundingBox()
          const noticeBox=await notice.boundingBox()
          const dismissBox=await notice.getByRole('button').boundingBox()
          assert(profileBox&&noticeBox&&dismissBox)
          assert(noticeBox.y+noticeBox.height<=profileBox.y+1,'Notice overlaps the profile control')
          assert(dismissBox.width>=44&&dismissBox.height>=44,'Dismiss action smaller than 44px')
          const hit=await profile.evaluate(el=>{
            const b=el.getBoundingClientRect()
            return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
          })
          assert(hit,'Profile control must receive its own pointer hit')
          assert(await page.evaluate(()=>document.documentElement.scrollWidth)<=c.width+1)
        }
        await checkBookNotice(alert)
        await dismiss(profile)
        const menu=page.getByRole('menu',{name:'Profile Switcher'})
        await menu.waitFor()
        await page.keyboard.press('Escape')
        await menu.waitFor({state:'hidden'})
        await checkBookNotice(alert)
      }
      if(c.podcasts){
        const menu=page.getByRole('button',{name:'Open menu',exact:true})
        const checkPodcastNotice=async notice=>{
          await page.evaluate(()=>{document.querySelector('#main[data-podcast-dock-scroll]')?.scrollTo({top:0,left:0,behavior:'instant'});window.scrollTo({top:0,left:0,behavior:'instant'})})
          const menuBox=await menu.boundingBox(),noticeBox=await notice.boundingBox(),dismissBox=await notice.getByRole('button').boundingBox()
          assert(menuBox&&noticeBox&&dismissBox)
          assert(noticeBox.y>=-1&&noticeBox.y+noticeBox.height<=menuBox.y+1,'Offline notice overlaps the open-menu control')
          assert(menuBox.width>=44&&menuBox.height>=44&&dismissBox.width>=44&&dismissBox.height>=44)
          assert(await notice.evaluate(el=>getComputedStyle(el).position==='relative'),'Notice must occupy document flow')
          assert(await menu.evaluate(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))}),'Open menu must own its actual hit')
          assert(await page.evaluate(()=>document.documentElement.scrollWidth)<=c.width+1)
        }
        await checkPodcastNotice(alert)
        await menu.tap()
        const nav=page.getByRole('navigation',{name:'Primary navigation',exact:true})
        await nav.waitFor()
        await page.getByRole('button',{name:'Close navigation menu',exact:true}).tap()
        await nav.waitFor({state:'hidden'})
        assert.equal(await page.evaluate(()=>navigator.onLine),false)
        await checkPodcastNotice(alert)
      }
      await dismiss(alert.getByRole('button',{name:'Dismiss offline notice'}))
      await alert.waitFor({ state:'hidden' })
      assert.equal(await page.evaluate(() => navigator.onLine),false)
      await online(true)
      await restored.waitFor()
      await online(false)
      await restored.waitFor({ state:'hidden' })
      await alert.waitFor()
      await online(true)
      await restored.waitFor()
      await restored.waitFor({ state:'hidden' })
      if(restoredFocus&&!c.touch){
        await online(false)
        await alert.waitFor()
        await online(true)
        await restored.waitFor()
        const dismissRestored=restored.getByRole('button',{name:'Dismiss banner',exact:true})
        for(let i=0;i<120;i++){
          if(await dismissRestored.evaluate(el=>document.activeElement===el).catch(()=>false))break
          await page.keyboard.press('Tab')
        }
        assert.ok(await dismissRestored.evaluate(el=>document.activeElement===el))
        // Wait beyond the actual application timeout; observationally no synthetic timer.
        await new Promise(resolve=>setTimeout(resolve,3800))
        if(restoredFocus==='baseline'){
          assert.equal(await dismissRestored.count(),0)
        }else{
          assert.ok(await dismissRestored.evaluate(el=>document.activeElement===el))
          await page.keyboard.press('Tab')
          await restored.waitFor({state:'hidden'})
          assert.ok(await page.evaluate(()=>document.activeElement instanceof HTMLElement&&document.activeElement!==document.body))
        }
      }
      await content.waitFor()
      assert.equal(new URL(page.url()).pathname,c.route)
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({route:c.route,width:c.width,touch:c.touch,
        actualBrowserOffline:true,dismissDoesNotRestore:true,reLossClearsNotice:true,
        latestRestoreExpires:true,noExternalRequestsAllowed:true,restoredFocus:!c.touch?(restoredFocus??null):null,revision}))
    } finally { await ctx.unrouteAll({behavior:'wait'}); await ctx.close() }
  }
} finally { await browser.close() }
