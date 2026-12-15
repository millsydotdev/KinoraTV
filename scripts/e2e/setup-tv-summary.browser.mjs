// Exact built Setup route and keyboard input. No native or physical hardware claim.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const git = (...args) => execFileSync('git', args, { cwd: root })
const sha = git('rev-parse', 'HEAD').toString().trim()
assert.equal(sha, process.env.KINORA_E2E_EXPECTED_SHA)
const req = createRequire(path.resolve(root, process.env.KINORA_BROWSER_PACKAGE ?? '../browser-tools/package.json'))
const { chromium } = req('playwright-core')
const loaded = req('@sparticuz/chromium')
const bin = loaded.default ?? loaded
const baseline = process.env.KINORA_E2E_EXPECT_BASELINE === '1'
const requireGuidanceClear = process.env.KINORA_E2E_EXPECT_GUIDANCE_CLEAR === '1'
const evidence = process.env.KINORA_E2E_EVIDENCE_DIR
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const diff = git('diff', 'HEAD', '--binary', '--', 'src/screens/Setup.css', 'src/screens/Setup.tsx')
if (process.env.KINORA_E2E_EXPECTED_DIFF_SHA) assert.equal(digest(diff), process.env.KINORA_E2E_EXPECTED_DIFF_SHA)
else assert.equal(diff.length, 0, 'Supply the expected diff SHA when testing a candidate')
const indexBytes = await readFile(path.join(root, 'dist/index.html'))
const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: true } })
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const report = { sha, diffSha256: digest(diff), indexSha256: digest(indexBytes), baseline, requireGuidanceClear, cases: [] }
let browser
try {
  assert.deepEqual(Buffer.from(await (await fetch(origin + '/setup')).arrayBuffer()), indexBytes)
  if (evidence) await mkdir(evidence, { recursive: true })
  browser = await chromium.launch({ executablePath: await bin.executablePath(), args: bin.args.filter(arg => arg !== '--single-process'), headless: true })
  report.browser = browser.version()
  for (const [label, width, height, mode] of [['tv-4k', 3840, 2160, 'tv'], ['tv-1080', 1920, 1080, 'tv'], ['desktop-4k', 3840, 2160, 'desktop']]) {
    const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce' })
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await context.addInitScript(({ origin, mode }) => {
      if (location.origin !== origin || localStorage.getItem('summary-proof-seeded')) return
      localStorage.setItem('summary-proof-seeded', '1')
      localStorage.setItem('kinora.prefs.v2', JSON.stringify({ viewMode: mode, soundFeedback: false, contextualGuidance: false, reduceMotion: true }))
      localStorage.setItem('kinora.version.v1', '0.6.2')
    }, { origin, mode })
    try {
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.setDefaultTimeout(6000)
      const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? 'null'))
      const card = page.locator('.setup-body .setup-card[aria-labelledby="setup-title"]')
      const observations = []
      const scaled = !baseline && label === 'tv-4k'
      const capture = async step => {
        await page.evaluate(() => document.fonts.ready)
        const proof = await card.evaluate(element => {
          const rect = el => {
            const r = el.getBoundingClientRect()
            return { top: r.top, right: r.right, bottom: r.bottom, left: r.left, width: r.width, height: r.height }
          }
          const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
          const rows = [...element.querySelectorAll('.setup-option-card')].map(row => {
            const text = row.querySelector('.set-text')
            const action = row.querySelector('.setup-device-mode-toggle, a.btn')
            return Boolean(text && action && overlaps(rect(text), rect(action)))
          })
          const title = element.querySelector('h1')
          return {
            title: title.textContent, titleFontPx: parseFloat(getComputedStyle(title).fontSize),
            card: rect(element), scrollWidth: document.documentElement.scrollWidth, rows,
            actions: [...element.querySelectorAll('.setup-actions button')].map(rect),
          }
        })
        assert.equal(proof.scrollWidth, width, label + ' document overflow')
        assert.ok(proof.card.left >= 0 && proof.card.right <= width)
        assert.ok(Math.abs(proof.card.left - (width - proof.card.right)) <= 3, label + ' card is off center')
        assert.ok(!proof.rows.some(Boolean), label + ' copy collides with a control')
        assert.ok(proof.actions.length > 0 && proof.actions.every(r => r.left >= proof.card.left && r.right <= proof.card.right), label + ' action clipped horizontally')
        if (scaled) {
          assert.ok(proof.card.width >= 1450 && proof.card.width <= 1540, label + ' ' + step + ': bounded 10-foot reading column expected')
          assert.ok(proof.titleFontPx >= 52, label + ' ' + step + ': heading is still desktop size')
          assert.ok(proof.actions.every(r => r.height >= 64 && r.top >= 0 && r.bottom <= height), label + ' ' + step + ': controls do not fit safely')
        } else {
          assert.ok(proof.card.width <= 760 && proof.titleFontPx < 52, label + ' ' + step + ': standard sizing changed')
        }
        if (evidence) {
          const filename = label + '-' + step + '.png'
          proof.image = { filename, sha256: digest(await page.screenshot({ path: path.join(evidence, filename), animations: 'disabled' })) }
        }
        observations.push(proof)
      }
      await page.goto(origin + '/setup')
      await page.getByRole('button', { name: /^Advanced Setup/ }).press('Enter')
      await page.locator('.setup-checklist--studio').getByRole('button', { name: /^Devices and controls:/ }).press('Enter')
      await page.getByRole('heading', { name: 'Devices and controls', level: 1, exact: true }).waitFor()
      // Selecting through the Studio starts teaching on purpose. Use the
      // product's dismissal input before measuring underlying task layout.
      const tour = page.locator('.guided-tour-callout')
      await tour.waitFor({ state: 'visible' })
      await page.evaluate(() => document.fonts.ready)
      const guidance = await tour.evaluate(async el => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const box = el.getBoundingClientRect()
        const intersects = other => Math.min(box.right, other.right) - Math.max(box.left, other.left) > 2 &&
          Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 2
        const isVisible = other => other.width > 0 && other.height > 0 && other.bottom > 0 && other.top < innerHeight
        const overlaps = selector => [...document.querySelectorAll(selector)].flatMap(node => {
          if (el.contains(node)) return [] // Inline guidance owns its own controls, not the task below it.
          const frame = node.getBoundingClientRect()
          return isVisible(frame) && intersects(frame) ? [(node.textContent ?? '').trim().replace(/\s+/g, ' ')] : []
        })
        const visibleCopy = [...document.querySelectorAll('.setup-devices-step h1, .setup-devices-step > p, .setup-devices-step .set-text :is(strong, span)')]
          .flatMap(node => {
            const text = document.createRange()
            text.selectNodeContents(node)
            return [...text.getClientRects()].some(frame => isVisible(frame) && intersects(frame))
              ? [(node.textContent ?? '').trim().replace(/\s+/g, ' ')] : []
          })
        return {
          placement: el.dataset.placement,
          box: [box.left, box.top, box.right, box.bottom],
          viewportSafe: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
          controls: overlaps('.setup-devices-step button, .setup-devices-step a'),
          copy: overlaps('.setup-devices-step h1, .setup-devices-step > p, .setup-devices-step .set-text'),
          visibleCopy,
        }
      })
      if (evidence) {
        const filename = label + '-active-guidance.png'
        guidance.image = { filename, sha256: digest(await page.screenshot({ path: path.join(evidence, filename), animations: 'disabled' })) }
      }
      assert.ok(guidance.viewportSafe, label + ' active guidance leaves the viewport')
      if (requireGuidanceClear) {
        assert.deepEqual(guidance.controls, [], label + ' active guidance covers a task action')
        assert.deepEqual(guidance.visibleCopy, [], label + ' active guidance covers actual rendered text')
      }
      await page.keyboard.press('Escape')
      await tour.waitFor({ state: 'hidden' })
      await page.getByText(/Browser preview cannot scan your local network/).waitFor()
      assert.ok(!(await state()).completedSteps.includes('devices'))
      await capture('devices')
      await card.getByRole('button', { name: 'I have reviewed devices & controls', exact: true }).focus()
      await page.keyboard.press('Tab')
      const defer = card.getByRole('button', { name: 'Continue without configuring', exact: true })
      assert.equal(await defer.evaluate(el => el === document.activeElement && el.matches(':focus-visible')), true, label + ' defer lacks visible focus')
      await page.keyboard.press('Enter')
      await page.getByRole('heading', { name: 'Setup review', level: 1, exact: true }).waitFor()
      assert.ok((await state()).unresolvedRequirements.includes('devices'))
      assert.ok(!(await state()).completedSteps.includes('devices'))
      await capture('review')
      assert.deepEqual(errors, [])
      report.cases.push({ label, width, height, mode, observations, guidance, keyboardDeferPreserved: true })
    } finally {
      await context.close()
    }
  }
  report.passed = true
} finally {
  await browser?.close()
  await server.close()
  if (evidence) await writeFile(path.join(evidence, 'receipt.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report))
}
