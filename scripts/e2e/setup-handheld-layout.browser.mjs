#!/usr/bin/env node
// Independent current A06 QA. Actual app UI, native dependency isolated at the device boundary.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const root = path.resolve(process.env.REPO || '')
const origin = process.env.KINORA_ORIGIN
const out = process.env.KINORA_E2E_EVIDENCE_DIR
const expected = process.env.KINORA_E2E_EXPECTED_SHA
const tools = process.env.PW_REQUIRE
const local = origin && new URL(origin)
assert.ok(local?.protocol === 'http:' && local.hostname === '127.0.0.1' && local.pathname === '/' && out && expected && tools)
const sha = (value) => createHash('sha256').update(value).digest('hex')
const git = (args) => execFileSync('git', args, { cwd: root })
const head = git(['rev-parse','HEAD']).toString().trim()
assert.equal(head, expected)
const deltaSha = sha(git(['diff', '--binary', 'HEAD', '--', 'src', 'src-tauri/src', 'index.html', 'package.json', 'vite.config.*']))
if (process.env.KINORA_REVIEWED_DIFF_SHA) assert.equal(deltaSha, process.env.KINORA_REVIEWED_DIFF_SHA)
else assert.equal(git(['status','--porcelain','--untracked-files=no']).toString(), '', 'Verify a clean tracked checkout and its exact built dist')
const index = await readFile(path.join(root, 'dist/index.html'))
const served = new Uint8Array(await (await fetch(origin)).arrayBuffer())
assert.equal(sha(served), sha(index), 'Preview must serve the exact built index')
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
await mkdir(out, { recursive: true })
const require = createRequire(tools)
const { chromium } = require('playwright-core')
const mod = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium')
const bin = mod?.default ?? mod
const browser = await chromium.launch({ executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath(), args: bin?.args, headless: true })

const sizes = [
  { name: 'phone320', w: 320, h: 640, inset: { top: 20, left: 0, right: 0, bottom: 16 }, route: 'easy' },
  { name: 'phone390-rotates', w: 390, h: 844, inset: { top: 42, left: 0, right: 0, bottom: 28 }, route: 'easy' },
  { name: 'phone-landscape667', w: 667, h: 375, inset: { top: 0, left: 36, right: 36, bottom: 22 }, route: 'advanced' },
  { name: 'tablet-portrait834', w: 834, h: 1112, inset: { top: 24, left: 0, right: 0, bottom: 23 }, route: 'advanced', large: true },
  { name: 'tablet-landscape1112', w: 1112, h: 834, inset: { top: 24, left: 0, right: 0, bottom: 23 }, route: 'advanced', large: true },
].filter((item) => !process.env.KINORA_104_CASE || process.env.KINORA_104_CASE === item.name)
assert.ok(sizes.length)
const report = { revision: head, sourceDiffSha256: deltaSha, builtIndexSha256: sha(index), chromium: browser.version(), mode: process.env.KINORA_104_LAYOUT_RED === '1' ? 'baseline' : 'candidate', runs: [], failures: [] }
const draft = 'https://authored-source.invalid/untouched.m3u'
const oldTargets = process.env.KINORA_104_LAYOUT_RED === '1'

function boot({ large, version }) {
  localStorage.setItem('kinora.version.v1', version)
  localStorage.setItem('kinora.prefs.v2', JSON.stringify({ viewMode: 'desktop', demoMode: false, textSize: large ? 'large' : 'standard' }))
  const calls = []
  const trusted = []
  window.setup104Fixture = { calls, trusted }
  window.addEventListener('pointerdown', (event) => {
    if (event.isTrusted) trusted.push(event.pointerType)
  }, { capture: true })
  window.isTauri = true
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} }
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: () => 0, convertFileSrc: (value) => value,
    async invoke(command) {
      calls.push(command)
      switch (command) {
        case 'app_info': return { name: 'Kinora', version, profile: 'release', os: 'linux', arch: 'x86_64', tauriVersion: '2.0.0' }
        case 'load_sources': return { sources: [], guides: [], mappings: [], xtreamSources: [], notice: null }
        case 'get_downloads':
        case 'get_local_libraries':
        case 'dvr_get_recordings':
        case 'dvr_get_rules': return []
        default: return null
      }
    },
  }
}

async function setInsets(cdp, page, insets) {
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets })
  assert.deepEqual(await page.evaluate(() => {
    const el = document.createElement('div')
    el.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
    document.body.append(el)
    const style = getComputedStyle(el)
    const measured = { top: parseFloat(style.paddingTop), right: parseFloat(style.paddingRight), bottom: parseFloat(style.paddingBottom), left: parseFloat(style.paddingLeft) }
    el.remove()
    return measured
  }), insets, 'The browser must report the declared insets instead of silently treating them as zero')
}

async function noHorizontalOverflow(page, label) {
  await page.evaluate(() => document.fonts.ready)
  const span = await page.evaluate(() => ({ outer: document.documentElement.clientWidth, root: document.documentElement.scrollWidth, body: document.body.scrollWidth }))
  assert.ok(span.root <= span.outer + 1 && span.body <= span.outer + 1, label + ': unintended page-level horizontal scroll ' + JSON.stringify(span))
  return span
}

async function sized(target, insets, label, min = 44, reveal = true) {
  await target.waitFor()
  if (reveal) {
    await target.scrollIntoViewIfNeeded()
    await target.evaluate((el, safe) => {
      const r = el.getBoundingClientRect()
      if (r.y + r.height / 2 < safe.top || r.y + r.height / 2 > innerHeight - safe.bottom)
        el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    }, insets)
  }
  const measure = await target.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)
    return { x:r.x, y:r.y, w:r.width, h:r.height, r:r.right, b:r.bottom, vw:innerWidth, vh:innerHeight, hit:!!hit && el.contains(hit) }
  })
  assert.ok(measure.w >= min-.5 && measure.h >= min-.5, label + ' has an undersized touch target: ' + JSON.stringify(measure))
  assert.ok(measure.hit && measure.x >= insets.left-1 && measure.r <= measure.vw-insets.right+1 &&
    measure.y + measure.h/2 >= insets.top && measure.y + measure.h/2 <= measure.vh-insets.bottom, label + ' is obscured/outside the safe viewport: ' + JSON.stringify(measure))
  return measure
}
async function welcomeArt(page) {
  const actual = await page.locator('.setup--welcome').evaluate(async (el) => {
    const before = getComputedStyle(el, '::before')
    const url = [...before.backgroundImage.matchAll(/url\(["']?(.*?)["']?\)/g)].at(-1)?.[1]
    if (!url) return null
    const real = new Image()
    real.src = url
    await real.decode()
    const body = el.getBoundingClientRect()
    return { url, w: real.naturalWidth, h: real.naturalHeight, cssPosition: before.backgroundPosition, cssSize: before.backgroundSize,
      cropArea: { width: body.width, height: body.height }, measuredHeadingPx: parseFloat(getComputedStyle(el.querySelector('h1')).fontSize) }
  })
  assert.ok(actual && actual.w > 1000 && actual.h > 500 && actual.measuredHeadingPx >= 26)
  assert.equal(new URL(actual.url).pathname, '/onboarding/welcome-room.png')
  assert.match(actual.cssSize, /cover/)
  return actual
}

try {
  for (const scene of sizes) {
    const context = await browser.newContext({ viewport: { width: scene.w, height: scene.h },
      hasTouch: true, serviceWorkers: 'block', reducedMotion: 'reduce', locale: 'en-GB' })
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const snap = async (name) => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      const image = Buffer.from(data,'base64');
      await writeFile(path.join(out, scene.name + '-' + name + '.png'), image)
      return { name, sha256: sha(image) }
    }
    try {
      await context.route('**/*', (route) => new URL(route.request().url()).origin === local.origin || route.request().url().startsWith('data:')
        ? route.continue() : route.abort())
      await context.addInitScript(boot, { large: Boolean(scene.large), version })
      await page.goto(new URL('/setup', origin).href)
      await page.getByRole('heading', { name: 'Welcome to Kinora', level: 1, exact: true }).waitFor()
      let insets = scene.inset
      await setInsets(cdp, page, insets)
      const measurements = { screenshots: [], rectangles: {}, overflows: [] }
      measurements.overflows.push(await noHorizontalOverflow(page, 'Welcome'))
      measurements.art = await welcomeArt(page)
      if (scene.w <= 667) {
        assert.equal(await page.evaluate(() => Boolean(document.querySelector('.setup-welcome-actions').compareDocumentPosition(document.querySelector('.setup-interests')) & Node.DOCUMENT_POSITION_FOLLOWING)), true, 'compact path actions must lead the layout')
        const row = page.locator('.setup-welcome-actions')
        measurements.rectangles.welcomeEasy = await sized(row.getByRole('button', { name: 'Easy Setup', exact: true }), insets, 'Easy door in first view', 44, false)
        measurements.rectangles.welcomeAdvanced = await sized(row.getByRole('button', { name: 'Advanced Setup', exact: true }), insets, 'Advanced door in first view', 44, false)
      }
      measurements.screenshots.push(await snap('welcome'))
      const tvWelcome = page.locator('.setup-interests').getByRole('button', { name: 'Live TV', exact: true })
      if ((await tvWelcome.getAttribute('aria-pressed')) !== 'true') await tvWelcome.tap()
      assert.equal(await tvWelcome.getAttribute('aria-pressed'), 'true')
      const door = page.locator('.setup-welcome-actions').getByRole('button', { name: scene.route === 'easy' ? 'Easy Setup' : 'Advanced Setup', exact: true })
      await sized(door, insets, 'chosen Welcome door')
      await door.tap()

      if (scene.route === 'advanced') {
        await page.getByText('Spatial Configuration Studio', { exact: true }).waitFor()
        measurements.overflows.push(await noHorizontalOverflow(page, 'Studio'))
        const studio = page.locator('.setup-studio')
        const aside = studio.locator('.setup-studio-preview')
        const compact = studio.locator('.setup-studio-compact-preview > summary')
        const sectionNav = studio.getByRole('navigation', { name: 'Configuration sections', exact: true })
        const area = studio.locator('.setup-studio-interests')
        const toggle = area.locator('button[data-interest="Music & Radio"]')
        measurements.rectangles.interest = await sized(toggle, insets, 'compact Studio media response')
        const descriptions = await area.locator('button[data-interest] small').evaluateAll((nodes) => nodes.map((el) => {
          const styles = getComputedStyle(el)
          const text = document.createRange()
          text.selectNodeContents(el)
          return { label: el.parentElement.dataset.interest, width: el.getBoundingClientRect().width, lines: text.getClientRects().length, lineWrap: styles.whiteSpace }
        }))
        assert.equal(descriptions.length, 5)
        if (oldTargets && scene.name === 'tablet-landscape1112') {
          assert.ok(descriptions.some(({width, lines}) => width < 32 && lines > 12), 'baseline must reproduce vertically-broken copy')
        } else if (!oldTargets) {
          assert.ok(descriptions.every(({width, lines, lineWrap}) => width >= 120 && lines >= 1 && lines <= 6 && lineWrap === 'normal'),
            'Interest summaries must have readable real line geometry: ' + JSON.stringify(descriptions))
        }
        measurements.interestDescriptions = descriptions

        const before = await toggle.getAttribute('aria-pressed')
        await toggle.tap()
        assert.notEqual(await toggle.getAttribute('aria-pressed'), before)
        await toggle.tap()
        assert.equal(await toggle.getAttribute('aria-pressed'), before)
        if (scene.w <= 900) {
          assert.equal(await aside.isVisible(), false)
          await sized(compact, insets, 'compact preview')
          await compact.tap()
          await studio.locator('.setup-studio-compact-preview').getByRole('region', { name: 'Steps in this setup' }).getByText('Live TV sources', { exact: true }).waitFor()
        } else {
          assert.equal(await compact.isVisible(), false)
          await aside.getByRole('region', { name: 'Steps in this setup' }).getByText('Live TV sources', { exact: true }).waitFor()
          const related = await studio.evaluate((el) => {
            const nav = el.querySelector('.setup-studio-nav').getBoundingClientRect()
            const main = el.querySelector('.setup-studio-workspace').getBoundingClientRect()
            const side = el.querySelector('.setup-studio-preview').getBoundingClientRect()
            return { ordered: nav.right <= main.left + 1 && main.right <= side.left + 1, widths: [nav.width,main.width,side.width] }
          })
          assert.equal(related.ordered, true, 'Tablet landscape workspace must not overlap its side panels')
          measurements.panels = related
        }
        const nav = sectionNav.getByRole('link', { name: 'Sources & Services', exact: true })
        measurements.rectangles.sourceNav = await sized(nav, insets, 'Studio source link')
        assert.equal(await nav.getAttribute('href'), '/sources')
        measurements.screenshots.push(await snap('studio'))
        const go = studio.getByRole('button', { name: 'Continue setup', exact: true })
        measurements.rectangles.footer = await sized(go, insets, 'Studio footer Continue')
        await go.tap()
      }

      await page.getByRole('heading', { name: 'Add your channel source', exact: true }).waitFor()
      measurements.overflows.push(await noHorizontalOverflow(page, 'labelled playlist form'))
      const address = page.getByRole('textbox', { name: 'M3U / M3U8 Playlist URL', exact: true })
      measurements.rectangles.playlist = await sized(address, insets, 'playlist URL form', 44)
      await address.tap()
      await page.keyboard.type(draft)
      assert.equal(await address.inputValue(), draft)
      assert.ok(await address.evaluate((el) => document.activeElement === el), 'Actual source address must keep focus while typing')
      if (scene.name === 'phone390-rotates') {
        insets = { top: 0, left: 36, right: 36, bottom: 22 }
        await page.setViewportSize({ width: 667, height: 375 })
        await setInsets(cdp, page, insets)
        await page.waitForFunction(() => matchMedia('(orientation: landscape)').matches)
        assert.ok(await address.evaluate((el) => document.activeElement === el), 'Changing viewport composition must preserve form focus')
        assert.equal(await address.inputValue(), draft)
        measurements.overflows.push(await noHorizontalOverflow(page, 'rotated labelled playlist form'))
        measurements.rectangles.rotatedPlaylist = await sized(address, insets, 'rotated playlist URL', 44)
        measurements.screenshots.push(await snap('rotated-playlist'))
      }
      measurements.screenshots.push(await snap('playlist'))
      const skip = page.getByRole('button', { name: 'Skip this step', exact: true })
      measurements.rectangles.skip = await sized(skip, insets, 'named non-destructive playlist skip')
      await skip.tap()
      await page.getByRole('heading', { name: 'Electronic Programme Guide (EPG)', exact: true }).waitFor()
      const guide = page.getByRole('textbox', { name: 'Add Custom XMLTV Guide URL', exact: true })
      measurements.rectangles.guide = await sized(guide, insets, 'labelled guide URL form', 44)
      measurements.overflows.push(await noHorizontalOverflow(page, 'labelled Guide form'))
      measurements.screenshots.push(await snap('guide'))
      const guideSkip = page.getByRole('button', { name: 'Skip guide', exact: true })
      await sized(guideSkip, insets, 'named optional Guide skip')
      await guideSkip.tap()
      await page.getByRole('heading', { name: 'Logos & Artwork Privacy', exact: true }).waitFor()
      await page.getByText(/Privacy disclosure: When Kinora fetches an image/).waitFor()
      const artwork = page.getByRole('switch', { name: 'Show Programme Artwork', exact: true })
      measurements.rectangles.artworkSwitch = await sized(artwork, insets, 'artwork privacy toggle', oldTargets ? 26 : 44)
      if (oldTargets) {
        assert.ok(measurements.rectangles.playlist.h >= 43.5 && measurements.rectangles.guide.h >= 43.5, 'Existing URL fields must already pass; confirm that no input CSS is necessary')
        assert.ok(measurements.rectangles.artworkSwitch.h < 44)
      } else {
        const before = await artwork.getAttribute('aria-checked')
        const track = await artwork.evaluate((el) => {
          const box = el.getBoundingClientRect()
          const point = document.elementFromPoint(box.left + 23, box.top + 4)
          return { trackHeight: parseFloat(getComputedStyle(el, '::before').height), paddedEdgeHit: el.contains(point) }
        })
        assert.deepEqual(track, { trackHeight: 26, paddedEdgeHit: true })
        await artwork.tap({ position: { x: 23, y: 4 } })
        assert.notEqual(await artwork.getAttribute('aria-checked'), before, 'the enlarged transparent touch area must really activate the named switch')
      }
      measurements.overflows.push(await noHorizontalOverflow(page, 'privacy panel'))
      measurements.screenshots.push(await snap('artwork-privacy'))
      if (!oldTargets && scene.name === 'tablet-landscape1112') {
        await page.emulateMedia({ forcedColors: 'active' })
        await page.waitForFunction(() => matchMedia('(forced-colors: active)').matches)
        const contrast = await artwork.evaluate((el) => {
          const track = getComputedStyle(el, '::before')
          const thumb = getComputedStyle(el, '::after')
          return { border: track.borderTopStyle, track: track.backgroundColor, thumb: thumb.backgroundColor }
        })
        assert.equal(contrast.border, 'solid')
        assert.notEqual(contrast.track, contrast.thumb, 'forced-colour track and thumb must still be distinct')
        measurements.forcedColours = contrast
        measurements.screenshots.push(await snap('forced-colours-privacy'))
      }
      const snapProof = await page.evaluate(() => window.setup104Fixture)
      assert.ok(snapProof.trusted.includes('touch'), 'Responsive proof must contain trusted browser touch')
      assert.ok(!snapProof.calls.some((cmd) => ['fetch_playlist','fetch_source_index','fetch_guide','save_sources','open_stream','connect_stalker','connect_xtream'].includes(cmd)), 'The display/form journey may not write or contact an actual source')
      assert.deepEqual(errors, [], 'unhandled app failure')
      report.runs.push({ ...scene, ...measurements, trustedTouchEvents: snapProof.trusted.filter((type) => type === 'touch').length })
    } catch (error) {
      await snap('failure').catch(() => {})
      report.failures.push({ ...scene, error: error.stack ?? String(error), pageErrors: errors })
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
  await writeFile(path.join(out, 'receipt-104.json'), JSON.stringify(report, null, 2) + '\n')
}
assert.deepEqual(report.failures, [])
