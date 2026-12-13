import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const origin = new URL(process.env.KINORA_ORIGIN).origin
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname))
const modules = createRequire(process.env.PW_REQUIRE)
const { chromium } = modules('playwright-core')
const pack = modules('@sparticuz/chromium')
const binary = pack.default ?? pack
const browser = await chromium.launch({ executablePath: process.env.KINORA_CHROMIUM ?? await binary.executablePath(), args: binary.args, headless: true })
const cases = [
  { route:'/settings/about', text:'About Kinora', width:1440, height:900, touch:false, completed:true },
  { route:'/setup', text:'Spatial Configuration Studio', width:390, height:844, touch:true, completed:false },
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
          localStorage.setItem('kinora.prefs.v2',JSON.stringify({ refreshSchedule:'manual',keepHistory:false }))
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
      await content.waitFor()
      assert.equal(new URL(page.url()).pathname,c.route)
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({route:c.route,width:c.width,touch:c.touch,
        actualBrowserOffline:true,dismissDoesNotRestore:true,reLossClearsNotice:true,
        latestRestoreExpires:true,noExternalRequestsAllowed:true}))
    } finally { await ctx.close() }
  }
} finally { await browser.close() }
