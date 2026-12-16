import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
assert.equal(sha, process.env.KINORA_E2E_EXPECTED_SHA)
const origin = new URL(process.env.KINORA_E2E_ORIGIN)
assert.equal(origin.hostname, '127.0.0.1')
const index = await fetch(origin)
assert.ok(index.ok)
assert.deepEqual(Buffer.from(await index.arrayBuffer()), await readFile('dist/index.html'))
const tools = path.resolve(process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')))
const bin = process.env.KINORA_CHROMIUM ? null : (await import(pathToFileURL(path.join(tools, '@sparticuz/chromium/build/esm/index.js')))).default
const browser = await chromium.launch({ headless: true, args: bin?.args.filter(arg => arg !== '--single-process'), executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath() })
try {
  for (const [width,height,desktop] of [[1440,900,'wide'],[390,844,'compact']]) {
    const touch = width === 390
    const context = await browser.newContext({ viewport: { width,height }, hasTouch: touch, serviceWorkers: 'block', reducedMotion: 'reduce' })
    try {
      await context.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort())
      await context.addInitScript(desktop => {
        if (localStorage.getItem('kinora.version.v1')) return
        localStorage.setItem('kinora.version.v1', '0.6.2')
        localStorage.setItem('kinora.onboarding.v2', JSON.stringify({version:2,status:'completed',path:'easy',step:'done',interests:[],completedSteps:[],unresolvedRequirements:[],pendingOperations:[],startedAt:1,updatedAt:2,completedAt:2,legacyConfigured:false}))
        localStorage.setItem('kinora.whats_new_seen.v2.default', JSON.stringify({versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[]}))
        localStorage.setItem('kinora.prefs.v2', JSON.stringify({viewMode:'desktop',layoutMode:desktop,accent:'violet',refreshSchedule:'manual'}))
      }, desktop)
      const page = await context.newPage()
      const errors=[]
      page.on('pageerror', error=>errors.push(error.message))
      page.setDefaultTimeout(6500)
      const route = new URL('/library?tab=collections', origin).href
      await page.goto(route)
      const before = page.locator('header.page-header')
      const toggle = before.locator('.header-view-mode-btn')
      const action = button => touch ? button.tap() : button.press('Enter')
      const preference = () => page.evaluate(() => JSON.parse(localStorage.getItem('kinora.prefs.v2')))
      const checkLayout = async (layout,mode) => {
        await page.waitForFunction(({layout,mode})=>document.documentElement.dataset.layout===layout && document.documentElement.dataset.mode===mode, {layout,mode})
        const saved=await preference()
        assert.deepEqual([saved.layoutMode,saved.viewMode,saved.accent], [layout,mode,'violet'])
        assert.equal(page.url(),route)
      }
      const assertHitbox = async () => {
        assert.ok(await toggle.evaluate(el=>{
          const r=el.getBoundingClientRect()
          const h=el.closest('header').getBoundingClientRect()
          const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
          return r.width>0 && r.height>0 && r.left>=h.left && r.right<=h.right+1 && r.top>=h.top && r.bottom<=h.bottom+1 && el.contains(hit)
        }))
      }
      await checkLayout(desktop,'desktop')
      await assertHitbox()
      assert.match(await toggle.getAttribute('aria-label'), /Switch to TV Box Mode/)
      await action(toggle)
      await checkLayout('tv','tv')
      await page.reload({waitUntil:'domcontentloaded'})
      await checkLayout('tv','tv')
      assert.match(await toggle.getAttribute('aria-label'), /Switch to Desktop Mode/)
      if (touch) await action(toggle)
      else {
        const bell = before.getByRole('button',{name:/^Notifications and reminders,/})
        await bell.press('Enter')
        const center = page.getByRole('dialog',{name:'Notification Center',exact:true})
        const close = center.getByRole('button',{name:'Close notification center',exact:true})
        await close.waitFor()
        assert.equal(await close.evaluate(button=>button===document.activeElement),true)
        const prefsBefore = await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2'))
        await page.keyboard.press('Control+Shift+T')
        if(process.env.KINORA_204_VIEW_BASELINE==='1'){
          await checkLayout(desktop,'desktop')
          assert.notEqual(await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2')),prefsBefore)
          console.log(JSON.stringify({sha,width,modalLayoutShortcutLeak:true}))
          continue
        }
        await page.evaluate(async()=>{
          for(let frame=0;frame<4;frame++) await new Promise(requestAnimationFrame)
        })
        assert.equal(await page.evaluate(()=>localStorage.getItem('kinora.prefs.v2')),prefsBefore)
        await checkLayout('tv','tv')
        assert.equal(await close.evaluate(button=>button===document.activeElement),true)
        await page.keyboard.press('Escape')
        await center.waitFor({state:'hidden'})
        assert.equal(await bell.evaluate(button=>button===document.activeElement),true)
        await page.keyboard.press('Control+Shift+T')
      }
      const red=process.env.KINORA_164_BASELINE==='1'
      await checkLayout(red?'standard':desktop,'desktop')
      if (!red) assert.equal((await preference()).desktopLayoutMode,desktop)
      await assertHitbox()
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({sha,width,touch,originalLayout:desktop,returnedLayout:red?'standard':desktop,unchangedRoute:true,unchangedAccent:true,headerHitbox:true}))
    } finally { await context.close() }
  }
} finally { await browser.close() }
