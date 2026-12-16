// Actual browser Home rail timing; not a native compositor or hardware benchmark.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const origin = new URL(process.env.KINORA_ORIGIN).origin
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
assert.equal(sha, process.env.KINORA_E2E_EXPECTED_SHA)
const index = Buffer.from(await (await fetch(origin + '/', { redirect: 'error' })).arrayBuffer())
assert.deepEqual(index, await readFile('dist/index.html'), 'Preview must serve this compiled production build')
const indexSha256 = createHash('sha256').update(index).digest('hex')
const out = path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
await mkdir(out, { recursive: true })
const req = createRequire(process.env.PW_REQUIRE)
const { chromium } = req('playwright-core')
const packaged = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const bin = packaged?.default ?? packaged
const browser = await chromium.launch({ headless: true, executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath(), args: bin?.args })
const scenarios = [['refined','no-preference'], ['minimal','no-preference'], ['reduced','no-preference'], ['full','reduce']]
const records = []
try {
  for (const [choice, os] of scenarios) {
    if (process.env.KINORA_158_SCROLL_CHOICE && choice !== process.env.KINORA_158_SCROLL_CHOICE) continue
    const ctx = await browser.newContext({ viewport: { width: 900, height: 768 }, reducedMotion: os, serviceWorkers: 'block' })
    try {
      await ctx.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      await ctx.addInitScript(() => {
        if (localStorage.getItem('kinora.p158-scroll-fixture')) return
        localStorage.setItem('kinora.p158-scroll-fixture', '1')
        localStorage.setItem('kinora.version.v1', '0.6.2')
        localStorage.setItem('kinora.prefs.v2', JSON.stringify({ demoMode:false, viewMode:'desktop', layoutMode:'standard', contextualGuidance:false, animatedTransitions:true, reduceMotion:false, soundFeedback:false }))
        // Local authored library rows make the existing production rail overflow without
        // forcing CSS dimensions or contacting an account/service.
        const id='owned-motion-158'
        localStorage.setItem('kinora.media_servers.v1',JSON.stringify([{id,serverType:'jellyfin',name:'Owned Motion Studio',url:location.origin+'/__unused_motion_fixture',userId:'fixture',authToken:'',lastConnected:new Date().toISOString(),libraries:[{id:'motion-films',name:'Motion Films',kind:'movies',enabled:true}]}]))
        localStorage.setItem('kinora.media_server_items.v1',JSON.stringify({[id]:Array.from({length:16},(_,i)=>({id:'motion-film-'+i,serverId:id,serverType:'jellyfin',libraryId:'motion-films',kind:'movie',title:'Motion Film '+(i+1),year:2020+i%6,durationMs:600000,width:640,height:360,streamUrl:location.origin+'/__unused_motion_fixture/film-'+i}))}))
        localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version:2,status:'completed',path:'easy',step:'done' }))
        localStorage.setItem('kinora.whats_new_seen.v2.default', JSON.stringify({ versions:['0.6.2'],features:[],pendingVersions:[],deferredVersions:[] }))
      })
      const page = await ctx.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.setDefaultTimeout(8000)
      await page.goto(origin + '/settings/appearance')
      const fine = page.locator('details.appearance-customize')
      const summary = fine.locator(':scope > summary[data-tour="appearance-fine-tune"]')
      await summary.waitFor()
      if (!await fine.evaluate(el => el.open)) await summary.click()
      const control = page.getByRole('combobox', { name:'Motion intensity', exact:true })
      if (await control.inputValue() !== choice) {
        await control.selectOption(choice)
        await page.getByRole('button', { name:'Apply changes', exact:true }).click()
        await page.waitForFunction(choice => JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').motion?.intensity === choice, choice)
      }
      // Navigate within the running app; a full reload of / intentionally resumes
      // the previous Settings route for a returning session.
      await page.locator('.sidebar a[href="/"]').first().press('Enter')
      await page.waitForURL(url=>url.pathname==='/')
      const resolved = os === 'reduce' || choice === 'reduced' ? 'reduce' : choice
      await page.waitForFunction(mode => document.documentElement.dataset.motion === mode, resolved)
      const first = page.locator('.content-rail').filter({ has:page.locator('.content-rail-control-next.is-active') }).first()
      try { await first.waitFor() } catch (error) {
        const diagnostic=await page.evaluate(()=>({location:location.pathname,title:document.querySelector('h1')?.textContent,rails:[...document.querySelectorAll('.content-rail-track')].map(x=>({name:x.getAttribute('aria-label'),size:[x.clientWidth,x.scrollWidth],cards:x.children.length})),body:document.body.innerText.slice(0,800)}))
        await page.screenshot({path:path.join(out,'158-no-rail.png'),animations:'disabled'})
        throw new Error(JSON.stringify(diagnostic),{cause:error})
      }
      const next = first.locator('.content-rail-control-next')
      const track = first.locator('.content-rail-track')
      const railName = await first.locator('.content-rail-title').textContent()
      const cssScroll = await track.evaluate(el => getComputedStyle(el).scrollBehavior)
      // Record the real application call and native positions; do not simulate movement.
      await track.evaluate(el => {
        const original = el.scrollBy
        window.p158Scroll = new Promise(resolve => {
          el.scrollBy = function (options) {
            const start = performance.now(), before = this.scrollLeft
            const result = Reflect.apply(original, this, [options])
            const synchronous = this.scrollLeft, frames = []
            const sample = now => {
              const left = this.scrollLeft
              frames.push({ elapsed: now - start, left })
              if (now - start < 750) return requestAnimationFrame(sample)
              resolve({ options, before, synchronous, frames, end:left })
            }
            requestAnimationFrame(sample)
            return result
          }
        })
      })
      await first.locator('.content-rail-viewport').hover()
      await next.click()
      const result = await page.evaluate(() => Promise.race([
        window.p158Scroll,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Actual rail did not invoke native scrollBy')), 2500)),
      ]))
      assert.ok(Math.abs(result.end - result.before) >= 100, 'Rail must actually reveal more titles')
      const intermediate = new Set(result.frames.map(frame => frame.left).filter(left => left > result.before + 1 && left < result.end - 1))
      const delta = result.frames.slice(1).map((frame, i) => frame.elapsed - result.frames[i].elapsed).sort((a,b) => a-b)
      const reported = { choice,os,resolved,railName,cssScroll,focusRetained:await next.evaluate(el => el === document.activeElement),intermediates:intermediate.size,firstFrameMs:result.frames[0].elapsed,frameGapP95Ms:delta[Math.floor(delta.length*.95)],result }
      records.push(reported)
      assert.equal(reported.focusRetained, true)
      if (choice === 'refined' && os === 'no-preference') {
        assert.equal(result.options.behavior, 'smooth')
        assert.ok(intermediate.size >= 2, 'Ordinary motion uses real intermediate positions')
      } else if (process.env.KINORA_158_SCROLL_BASELINE === '1' && os === 'no-preference') {
        assert.equal(result.options.behavior, 'smooth')
        assert.ok(intermediate.size >= 2, 'Baseline CSS preference did not prevent explicit animated scrolling')
      } else {
        assert.equal(result.options.behavior, 'instant')
        assert.equal(cssScroll, 'auto')
        assert.equal(result.synchronous, result.end)
        assert.equal(intermediate.size, 0)
      }
      assert.equal(new URL(page.url()).pathname, '/')
      assert.deepEqual(errors, [])
      await page.screenshot({ path:path.join(out, `158-${choice}-${os}.png`), animations:'disabled' })
    } finally { await ctx.close() }
  }
} finally {
  await browser.close()
  await writeFile(path.join(out, '158-motion-scroll.json'), JSON.stringify({ sha,indexSha256,records },null,2)+'\n')
}
assert.ok(records.length)
