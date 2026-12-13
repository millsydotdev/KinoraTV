#!/usr/bin/env node
// Independent A08 navigation and failure-honesty acceptance of the built app.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const root = path.resolve(process.env.REPO || '')
const origin = new URL(process.env.KINORA_ORIGIN ?? 'http://invalid.invalid')
const dir = process.env.KINORA_E2E_EVIDENCE_DIR
const expected = process.env.KINORA_E2E_EXPECTED_SHA
const pw = process.env.PW_REQUIRE
assert.ok(origin.hostname === '127.0.0.1' && origin.protocol === 'http:' && origin.pathname === '/' && dir && expected && pw)
const git = (args) => execFileSync('git', args, { cwd: root })
const sha = (body) => createHash('sha256').update(body).digest('hex')
const head = git(['rev-parse','HEAD']).toString().trim()
assert.equal(head, expected)
const delta = sha(git(['diff','--binary','HEAD','--','src','src-tauri/src','index.html','package.json','vite.config.*']))
if (process.env.KINORA_REVIEWED_DIFF_SHA) assert.equal(delta, process.env.KINORA_REVIEWED_DIFF_SHA)
else assert.equal(git(['status','--porcelain','--untracked-files=no']).toString(), '')
const index = await readFile(path.join(root, 'dist/index.html'))
const fetched = new Uint8Array(await (await fetch(origin)).arrayBuffer())
assert.equal(sha(fetched), sha(index), 'exact built frontend was not served')
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const red = process.env.KINORA_105_RED === '1'
const req = createRequire(pw)
const { chromium } = req('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : req('@sparticuz/chromium')
const binary = mod?.default ?? mod
await mkdir(dir, { recursive: true })
const report = { revision: head, sourceDelta: delta, builtIndex: sha(index), red, observations: [], failures: [] }

function boot({ version, disabled }) {
  localStorage.setItem('kinora.version.v1', version)
  localStorage.setItem('kinora.prefs.v2', JSON.stringify({ demoMode: false, viewMode: 'desktop', contextualGuidance: false }))
  if (disabled) localStorage.setItem('kinora.feature_flags.v1', JSON.stringify({ mediaServers: false }))
  window.setup105Trusted = []
  window.addEventListener('pointerdown',(event) => {
    if (event.isTrusted) window.setup105Trusted.push(event.pointerType)
  }, { capture: true })
}

const browser = await chromium.launch({ executablePath: process.env.KINORA_CHROMIUM ?? await binary.executablePath(), args: binary?.args, headless: true })
const results = [[1440, 900, false], [390, 844, false], [390, 844, true]]
const supportedSteps = [
  ['Music', 'Choose a music catalogue or archive', '/music', 'music', 'Music Discovery & Archives'],
  ['Radio', 'Browse radio stations', '/radio', 'radio', 'Internet Radio & Broadcasters'],
  ['Podcasts', 'Open Podcasts', '/podcasts', 'podcasts', 'Podcasts & Audio Series'],
  ['Books', 'Open Books', '/books', 'books', 'Books, Ebooks & Reading'],
]
const titles = ['Live TV', 'Films & Series', 'Music & Radio', 'Podcasts', 'Books']
const activeItems = ['tv', 'films', 'music', 'radio', 'podcasts', 'books', 'audiobooks']
try {
  for (const [width,height,disabled] of results) {
    const prefix = width + (disabled ? '-disabled' : '')
    if (process.env.KINORA_105_CASE && process.env.KINORA_105_CASE !== prefix) continue
    const touch = width < 600
    const context = await browser.newContext({ viewport: {width,height}, hasTouch: touch, serviceWorkers: 'block', reducedMotion: 'reduce' })
    const page = await context.newPage()
    const errors = []
    const blocked = []
    const captures = []
    page.on('pageerror',(error) => errors.push(error.message))
    const cdp = await context.newCDPSession(page)
    const capture = async (label) => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
      const png = Buffer.from(data,'base64')
      await writeFile(path.join(dir,prefix+'-'+label+'.png'), png)
      captures.push({ label, sha256: sha(png) })
    }
    try {
      await context.route('**/*',(route) => {
        const url = new URL(route.request().url())
        if (url.origin === origin.origin || url.protocol === 'data:') return route.continue()
        blocked.push({ scheme: url.protocol, host: url.hostname })
        return route.abort()
      })
      await context.addInitScript(boot, { version, disabled })
      const hit = (target) => touch ? target.tap() : target.click()
      const at = (part) => page.waitForURL((url) => url.pathname === part)
      const heading = (name, level = 1) => page.getByRole('heading',{name,level,exact:true})
      const button = (name) => page.getByRole('button',{name,exact:true})
      const link = (name) => page.getByRole('link',{name,exact:true})
      const ret = link('Return to setup')
      const expectCheckpoint = async (step, status) => {
        await page.waitForFunction(({ step,status }) => {
          const current = JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? 'null')
          return current?.step === step && current?.status === status
        }, {step,status})
        const setup = await page.evaluate(() => JSON.parse(localStorage.getItem('kinora.onboarding.v2')))
        assert.deepEqual(setup.interests, activeItems)
        assert.ok(!setup.completedSteps.includes(step), 'a route visit must not complete the setup step')
      }
      await page.goto(new URL('/setup', origin).href)
      await heading('Welcome to Kinora').waitFor()
      for (const label of titles) {
        const tile = page.locator('.setup-interests').getByRole('button',{name:label,exact:true})
        if (await tile.getAttribute('aria-pressed') !== 'true') await hit(tile)
        assert.equal(await tile.getAttribute('aria-pressed'), 'true')
      }
      await hit(button('Easy Setup'))
      await heading('Add your channel source').waitFor()
      await page.getByText('This needs the desktop app', { exact:true }).waitFor()
      assert.equal(await button('Add Playlist').count(),0)
      await capture('tv-browser-boundary')
      await hit(button('Skip this step'))
      await heading('Electronic Programme Guide (EPG)').waitFor()
      await page.getByText(/It does not add channels or play video\./).waitFor()
      assert.equal(await button('Add XMLTV Guide').isEnabled(),false)
      await capture('guide-before-source')
      await hit(button('Skip guide'))
      await heading('Logos & Artwork Privacy').waitFor()
      await hit(button('Continue setup'))

      await heading('Films and series').waitFor()
      await hit(link('Connect a local media folder'))
      await at('/library')
      assert.equal(new URL(page.url()).searchParams.get('tab'),'local')
      await page.getByText(/Local folder access requires the Kinora desktop app/).waitFor()
      await expectCheckpoint('films','paused')
      await hit(ret)
      await at('/setup')
      await heading('Films and series').waitFor()
      await expectCheckpoint('films','in_progress')
      await hit(link('Connect a media server'))
      await at('/sources')
      await heading('Sources').waitFor()
      await expectCheckpoint('films','paused')
      const servers = page.getByRole('button',{name:/^Media Servers(?: \(\d+\))?$/})
      if (disabled) {
        assert.equal(await servers.count(),0)
        if (!red) await page.getByText(/Personal media servers are turned off/).waitFor()
      } else {
        await hit(servers)
        const serverPanel = page.getByRole('dialog',{name:'Personal Media Servers (Jellyfin / Emby / Plex)',exact:true})
        await serverPanel.waitFor()
        assert.equal(await serverPanel.getByRole('button',{name:'Test Connection',exact:true}).isEnabled(),false)
        await capture('server-no-submit')
        if (touch) await hit(serverPanel.getByRole('button',{name:'Close',exact:true}).last())
        else await page.keyboard.press('Escape')
        await serverPanel.waitFor({state:'hidden'})
      }
      if (red) {
        assert.equal(new URL(page.url()).searchParams.has('onboarding'),false)
        assert.equal(await ret.count(),0)
        await capture('red-server-no-return')
        await page.goBack()
      } else {
        const toolbar = page.getByRole('toolbar',{name:'Source tools and connectors'})
        assert.equal(await toolbar.getByRole('link',{name:'Return to setup',exact:true}).count(),1)
        await hit(page.getByRole('tab',{name:'Technical & EPG',exact:true}))
        await page.waitForURL((url) => url.searchParams.get('tab') === 'technical')
        assert.equal(new URL(page.url()).searchParams.get('onboarding'),'films')
        await capture('server-return-on-technical-tab')
        await hit(ret)
      }
      await at('/setup')
      await heading('Films and series').waitFor()
      await expectCheckpoint('films','in_progress')
      if (disabled) {
        report.observations.push({prefix,captures,disabled:true,blockedHosts:[...new Set(blocked.map((p)=>p.host))]})
        assert.deepEqual(errors,[])
        continue
      }
      await hit(button('Continue without configuring'))
      for (const [stepLabel,action,pathname,step,hero] of supportedSteps) {
        await heading(stepLabel).waitFor()
        await hit(link(action))
        await at(pathname)
        assert.equal(new URL(page.url()).searchParams.get('onboarding'),step)
        await heading(hero,2).waitFor()
        await expectCheckpoint(step,'paused')
        await hit(ret)
        await at('/setup')
        await heading(stepLabel).waitFor()
        await expectCheckpoint(step,'in_progress')
        await hit(button('Continue without configuring'))
      }
      await heading('Audiobooks').waitFor()
      await hit(link('Open Audiobooks'))
      await at('/audiobooks')
      await heading('Audiobooks & Spoken Word',2).waitFor()
      await expectCheckpoint('audiobooks','paused')
      if (red) {
        assert.equal(new URL(page.url()).searchParams.has('onboarding'),false)
        assert.equal(await ret.count(),0)
        await capture('red-audiobooks-no-return')
        await page.goBack()
      } else {
        assert.equal(new URL(page.url()).searchParams.get('onboarding'),'audiobooks')
        await capture('audiobooks-explicit-return')
        await hit(ret)
      }
      await at('/setup')
      await heading('Audiobooks').waitFor()
      await expectCheckpoint('audiobooks','in_progress')
      await hit(button('Continue without configuring'))
      await heading('Make Kinora yours').waitFor()
      await hit(button('Continue without configuring'))
      await heading('Setup review').waitFor()
      await page.getByText(/No saved TV sources, podcast subscriptions or Bookshelf items/).waitFor()
      const review = await page.evaluate(() => JSON.parse(localStorage.getItem('kinora.onboarding.v2')))
      assert.deepEqual(review.completedSteps,['artwork'])
      assert.deepEqual(review.unresolvedRequirements,['channels','guide','films','music','radio','podcasts','books','audiobooks','appearance'])
      assert.ok(!(await page.locator('video,audio').evaluateAll((els) => els.some((el) => !el.paused))))
      await capture('no-false-completion')
      const actualInput = await page.evaluate(() => window.setup105Trusted)
      assert.ok(actualInput.includes(touch ? 'touch' : 'mouse'), 'the UI journey must use trusted input')
      if (!red) {
        for (const fake of ['/sources?onboarding=films','/audiobooks?onboarding=audiobooks','/sources?onboarding=films&onboarding=films']) {
          await page.goto(new URL(fake,origin).href)
          await heading(fake.startsWith('/sources') ? 'Sources' : 'Audiobooks & Spoken Word', fake.startsWith('/sources') ? 1 : 2).waitFor()
          assert.equal(await ret.count(),0,'URL alone must not invent a different profile/session’s paused step')
        }
      }
      assert.deepEqual(errors,[])
      report.observations.push({prefix,captures,review,actualInput,disabled:false,blockedHosts:[...new Set(blocked.map((p)=>p.host))]})
    } catch (error) {
      await capture('failure').catch(()=>{})
      report.failures.push({prefix,error:error.stack ?? String(error),errors,captures})
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
  await writeFile(path.join(dir,'receipt-105.json'), JSON.stringify(report,null,2)+'\n')
}
assert.ok(report.observations.length)
assert.deepEqual(report.failures,[])
