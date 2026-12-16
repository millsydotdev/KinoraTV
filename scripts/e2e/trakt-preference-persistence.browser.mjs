import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { access } from 'node:fs/promises'
import { preview } from 'vite'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const tools = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
await access(path.join(root, 'dist/index.html'))
const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')))
const require = createRequire(path.join(tools, '..', 'package.json'))
const packed = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium')
const bin = packed?.default ?? packed
const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: true, open: false } })
const key = 'kinora.trakt_config.v2.default'
const guestKey = 'kinora.trakt_config.v2.passive-test-guest'
const warning = 'Could not save this Trakt preference. Check local storage and try again.'
let browser
try {
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  browser = await chromium.launch({ headless: true, args: bin?.args?.filter(arg => arg !== '--single-process'), executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath() })
  for (const [width, height, touch] of [[1440, 900, false], [390, 844, true]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce', serviceWorkers: 'block' })
    const outgoing = []
    try {
      await context.route('**/*', route => {
        const url = new URL(route.request().url())
        if (url.origin === origin) return route.continue()
        if (url.hostname === 'trakt.tv' || url.hostname.endsWith('.trakt.tv')) outgoing.push(url.hostname)
        return route.abort()
      })
      await context.addInitScript(({ key, guestKey }) => {
        const seed = (id, value) => { if (localStorage.getItem(id) === null) localStorage.setItem(id, JSON.stringify(value)) }
        localStorage.setItem('kinora.version.v1', '0.6.2')
        seed('kinora.onboarding.v2', { version: 2, status: 'completed', path: 'easy', step: 'done', interests: [], completedSteps: [], unresolvedRequirements: [], pendingOperations: [], startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false })
        seed('kinora.whats_new_seen.v2.default', { versions: ['0.6.2'], features: [], pendingVersions: [], deferredVersions: [] })
        seed(key, { enabled: true, autoScrobble: true, syncOnStartup: false, clientId: 'fixture-client', user: { username: 'fixture', name: 'Disposable test profile' } })
        seed(guestKey, { enabled: false, autoScrobble: true, syncOnStartup: false, user: null })
        const trace = window.traktPreferenceTest = { refuse: false, refused: 0, providerCalls: 0 }
        const originalSet = Storage.prototype.setItem
        Storage.prototype.setItem = function (name, value) {
          if (this === localStorage && name === key && trace.refuse) {
            trace.refused++
            throw new DOMException('Fixture write refused', 'QuotaExceededError')
          }
          return originalSet.call(this, name, value)
        }
        window.isTauri = true
        window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
        window.__TAURI_INTERNALS__ = {
          metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
          transformCallback() { return 0 }, unregisterCallback() {}, convertFileSrc: value => value,
          async invoke(command, args = {}) {
            if (command === 'load_trakt_credentials' && args.profileId === 'default') return { clientSecret: '', accessToken: 'fixture-not-a-credential', refreshToken: '', expiresAt: 0 }
            if (command === 'fetch_trakt') { trace.providerCalls++; throw new Error('Provider access is not allowed in this test') }
            if (command === 'app_info') return { name: 'Kinora', version: '0.6.2', profile: 'release', os: 'linux', arch: 'x86_64', tauriVersion: '2.0.0' }
            if (command === 'load_sources') return { sources: [], guides: [], mappings: [], xtreamSources: [], notice: null }
            return null
          },
        }
      }, { key, guestKey })
      const page = await context.newPage()
      page.setDefaultTimeout(8000)
      const hit = locator => touch ? locator.tap() : locator.click()
      const open = () => hit(page.getByRole('button', { name: 'Trakt Settings', exact: true }))
      const dialog = page.getByRole('dialog').filter({ hasText: 'Disposable test profile' })
      const toggle = name => dialog.getByRole('checkbox', { name, exact: true }).or(dialog.locator('input[type=checkbox]').nth(name === 'Auto-Scrobble Playback' ? 0 : 1)).first()
      const auto = toggle('Auto-Scrobble Playback')
      const startup = toggle('Sync on Application Startup')
      const saveState = () => page.evaluate(({ key, guestKey }) => ({ owner: JSON.parse(localStorage.getItem(key)), guest: localStorage.getItem(guestKey), trace: window.traktPreferenceTest }), { key, guestKey })
      const failWrites = refuse => page.evaluate(flag => { window.traktPreferenceTest.refuse = flag }, refuse)
      await page.goto(origin + '/settings/data', { waitUntil: 'domcontentloaded' })
      await open()
      await auto.waitFor()
      const original = await saveState()
      assert.equal(await auto.isChecked(), true)
      assert.equal(await startup.isChecked(), false)
      await failWrites(true)
      for (const [control, old] of [[auto, true], [startup, false]]) {
        await hit(control)
        assert.equal(await control.isChecked(), old, 'Refused preference must not appear enabled/disabled')
        await dialog.getByText(warning, { exact: true }).waitFor()
      }
      const refused = await saveState()
      assert.equal(refused.trace.refused, 2)
      assert.deepEqual(refused.owner, original.owner)
      await failWrites(false)
      await hit(auto)
      assert.equal(await auto.isChecked(), false)
      await dialog.getByText(warning, { exact: true }).waitFor({ state: 'hidden' })
      await hit(startup)
      assert.equal(await startup.isChecked(), true)
      assert.equal((await saveState()).owner.syncOnStartup, true)
      await hit(startup)
      assert.equal(await startup.isChecked(), false)
      await hit(dialog.getByRole('button', { name: 'Close', exact: true }))
      await open()
      await auto.waitFor()
      assert.equal(await auto.isChecked(), false)
      assert.equal(await startup.isChecked(), false)
      assert.equal(await dialog.getByRole('alert').count(), 0)
      assert.equal((await saveState()).trace.providerCalls, 0)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await open()
      await auto.waitFor()
      const final = await saveState()
      assert.equal(await auto.isChecked(), false)
      assert.equal(await startup.isChecked(), false)
      assert.equal(final.owner.autoScrobble, false)
      assert.equal(final.owner.syncOnStartup, false)
      assert.equal(final.guest, original.guest)
      assert.equal(final.trace.providerCalls, 0)
      assert.equal('accessToken' in final.owner, false)
      assert.deepEqual(outgoing, [])
      console.log(`${width}px ${touch ? 'touch' : 'pointer'}: both refusals retain saved state; retry, reopen and reload pass; no provider traffic`)
    } finally {
      await context.close()
    }
  }
} finally {
  await browser?.close()
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
}
