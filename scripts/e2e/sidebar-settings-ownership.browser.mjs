import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
assert.equal(sha, process.env.KINORA_E2E_EXPECTED_SHA)
const modules = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../browser-tools/node_modules')
const req = createRequire(path.join(modules, '..', 'package.json'))
const useSystem = process.env.KINORA_CHROMIUM
const packed = useSystem ? null : req('@sparticuz/chromium')
const executable = packed?.default ?? packed
const { chromium } = req('playwright-core')
const dist = await readFile(path.join(root, 'dist/index.html'))
const settingsPath = '/settings/appearance?highlight=set-navigation-customization'
const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: true } })
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
let browser
const cases = []
try {
  const served = await fetch(origin + settingsPath)
  assert.ok(served.ok)
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), dist)
  browser = await chromium.launch({ executablePath: useSystem ?? await executable.executablePath(), args: executable?.args?.filter(a => a !== '--single-process'), headless: true })
  for (const [width, height, touch] of [[1440, 900, false], [390, 844, true]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, serviceWorkers: 'block', reducedMotion: 'reduce' })
    try {
      await ctx.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      await ctx.addInitScript(origin => {
        if (location.origin !== origin || localStorage.getItem('p210-seeded')) return
        localStorage.setItem('p210-seeded', '1')
        localStorage.setItem('kinora.version.v1', '0.6.2')
        localStorage.setItem('kinora.whats_new_seen.v2.default', JSON.stringify({ versions: ['0.6.2'], features: [], pendingVersions: [], deferredVersions: [] }))
        localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version:2, status:'completed', path:'easy', step:'done', interests:[], completedSteps:[], pendingOperations:[], unresolvedRequirements:[], startedAt:1, updatedAt:2, completedAt:2, legacyConfigured:false }))
        localStorage.setItem('kinora.sidebar.customization.v1.guest', '{"density":"compact","hidden":["discover"]}')
      }, origin)
      const page = await ctx.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.setDefaultTimeout(8000)
      const hit = control => touch ? control.tap() : control.press('Enter')
      const editor = page.getByRole('group', { name: 'Navigation customization', exact: true })
      const sidebar = page.locator('aside.sidebar')
      const discover = sidebar.locator('[aria-label="Discover"]')
      const menu = page.getByRole('button', { name: 'Open menu', exact: true })
      const showChrome = async () => {
        if (touch) {
          await hit(menu)
          await page.locator('aside.sidebar.is-open').waitFor()
        }
        await sidebar.waitFor()
        assert.equal(await sidebar.getByRole('group', { name: 'Navigation customization', exact: true }).count(), 0)
      }
      const closeChrome = async () => {
        if (!touch) return
        await hit(sidebar.locator('.sidebar-mobile-close'))
        await page.locator('aside.sidebar.is-open').waitFor({ state: 'hidden' })
        assert.equal(await menu.evaluate(node => node === document.activeElement), true)
      }
      const settings = () => page.evaluate(() => {
        const storage = localStorage
        return { active: JSON.parse(storage.getItem('kinora.sidebar.customization.v1.default')), sibling: storage.getItem('kinora.sidebar.customization.v1.guest'), prefs: storage.getItem('kinora.prefs.v2') }
      })
      await page.goto(origin + settingsPath)
      await editor.waitFor()
      await showChrome()
      assert.equal(await discover.count(), 1)
      await closeChrome()
      const before = await settings()
      assert.equal(await editor.getByRole('button', { name: 'Hide Home', exact: true }).isDisabled(), true)
      await hit(editor.getByRole('button', { name: 'Hide Discover', exact: true }))
      await editor.getByRole('combobox', { name: 'Navigation density', exact: true }).selectOption('compact')
      const changed = await settings()
      assert.ok(changed.active.hidden.includes('discover'))
      assert.equal(changed.active.density, 'compact')
      assert.equal(changed.sibling, before.sibling)
      assert.equal(changed.prefs, before.prefs)
      await showChrome()
      assert.equal(await discover.count(), 0)
      assert.equal(await sidebar.getAttribute('data-density'), 'compact')
      await closeChrome()
      await page.reload()
      await editor.waitFor()
      assert.deepEqual(await settings(), changed)
      await hit(editor.getByRole('button', { name: 'Reset navigation', exact: true }))
      const reset = await settings()
      assert.deepEqual(reset.active, { order: [], favorites: [], hidden: [], density: 'comfortable' })
      assert.equal(reset.sibling, before.sibling)
      await showChrome()
      assert.equal(await discover.count(), 1)
      assert.equal(await sidebar.getAttribute('data-density'), 'comfortable')
      await closeChrome()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      assert.deepEqual(errors, [])
      cases.push({ width, touch, syncedInSession: true, savedAfterReload: true, resetAndProtectedDestination: true, siblingPreserved: true })
    } finally { await ctx.close() }
  }
  console.log(JSON.stringify({ sha, indexSha256: createHash('sha256').update(dist).digest('hex'), cases }))
} finally { try { await browser?.close() } finally { await server.close() } }
