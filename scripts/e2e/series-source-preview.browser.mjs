import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const requireBrowser = createRequire(process.env.PW_REQUIRE)
const { chromium } = requireBrowser('playwright-core')
const packageModule = requireBrowser('@sparticuz/chromium')
const binary = packageModule.default ?? packageModule
const origin = new URL(process.env.KINORA_ORIGIN).origin
assert.equal(new URL(origin).hostname, '127.0.0.1')
const out = process.env.OUT
assert.ok(out)
await mkdir(out, { recursive: true })
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const index = digest(await readFile('dist/index.html'))
assert.equal(digest(Buffer.from(await (await fetch(origin + '/series')).arrayBuffer())), index)
const stock = process.env.STOCK === '1'
const source = 'authored-series-archive-preview'
const peer = 'authored-series-archive-no-preview'
const title = 'Authored Series Archive'
const preview = 'https://archive.org/details/authored-series-preview-owner'
const browser = await chromium.launch({ headless: true, chromiumSandbox: true, executablePath: await binary.executablePath() })
const records = []
try {
  for (const width of [1440, 390]) {
    const touch = width === 390
    const context = await browser.newContext({ viewport: { width, height: touch ? 844 : 900 }, hasTouch: touch, serviceWorkers: 'block' })
    const outside = [], errors = []
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue()
      outside.push({ host: url.hostname, type: route.request().resourceType() })
      return route.abort()
    })
    await context.addInitScript(({ source, peer, title, preview }) => {
      window.previewOpened = []
      window.open = (...args) => { window.previewOpened.push(args); return null }
      if (localStorage.getItem('kinora.version.v1')) return
      const put = (key, value) => localStorage.setItem(key, JSON.stringify(value))
      localStorage.setItem('kinora.version.v1', '0.6.2')
      localStorage.setItem('kinora.active_profile.v1', 'default')
      put('kinora.profiles.v1', [{ id: 'default', name: 'Preview owner', avatarColor: '#e50914', avatarIcon: 'user', isKids: false, createdAt: 1 }])
      put('kinora.prefs.v2', { demoMode: false, keepHistory: true, contextualGuidance: false, soundFeedback: false, refreshSchedule: 'manual' })
      put('kinora.onboarding.v2', { version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['library'], completedSteps: [], unresolvedRequirements: [], pendingOperations: [], startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false })
      put('kinora.whats_new_seen.v2.default', { versions: ['0.6.2'], features: [], pendingVersions: [], deferredVersions: [] })
      put('kinora.library.v2', { favourites: [], watchlist: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] })
      const entry = id => ({ id, name: title, description: 'Authored archive directory, not a television catalogue.', category: 'series', subcategory: 'series-archives', provider: 'Authored Fixture', resourceType: 'archive', url: 'https://fixture.invalid/' + id, discoveryUrl: 'https://fixture.invalid/' + id, dateDiscovered: '2026-12-22', lastVerified: '2026-12-22', verificationStatus: 'discovered', provides: 'Archive reference', supportedByKinora: true, tags: [] })
      put('kinora.personalMediaLibrary.v1', { version: 1, items: { [source]: { resourceId: source, addedAt: 1, isFavourite: false }, [peer]: { resourceId: peer, addedAt: 2, isFavourite: false } }, customResources: { [source]: { ...entry(source), trailerUrl: preview }, [peer]: entry(peer) }, lastUpdated: 1 })
    }, { source, peer, title, preview })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', error => errors.push(error.message))
    const hit = locator => touch ? locator.tap() : locator.press('Enter')
    try {
      await page.goto(origin + '/series/' + source)
      await page.getByRole('heading', { name: title, level: 1, exact: true }).waitFor()
      const library = await page.evaluate(() => localStorage.getItem('kinora.library.v2'))
      const own = page.getByRole('button', { name: stock ? 'Preview Trailer' : 'Preview Source', exact: true })
      await hit(own)
      const modal = page.getByRole('dialog', { name: `${stock ? 'Official Trailer' : 'Source preview'}: ${title}`, exact: true })
      await modal.waitFor()
      assert.equal(await modal.getByText(stock ? 'Official Preview' : 'Source preview', { exact: true }).count(), 1)
      assert.equal(await modal.getByRole('link', { name: /Watch Full Feature/i }).count(), 0)
      assert.equal(await page.getByRole('region', { name: 'Episodes', exact: true }).count(), 0)
      assert.deepEqual(await page.evaluate(() => window.previewOpened), [])
      assert.deepEqual(outside.filter(x => x.type !== 'image'), [])
      await page.screenshot({ path: `${out}/${width}-source-preview.png` })
      if (!stock) {
        await hit(modal.getByRole('button', { name: 'Open Preview in Browser', exact: true }))
        const cancel = page.getByRole('button', { name: 'Cancel', exact: true })
        await cancel.waitFor()
        await hit(cancel)
        assert.deepEqual(await page.evaluate(() => window.previewOpened), [])
        await hit(modal.getByRole('button', { name: 'Open Preview in Browser', exact: true }))
        await hit(page.getByRole('button', { name: 'Open in Browser', exact: true }))
        assert.deepEqual(await page.evaluate(() => window.previewOpened), [[preview, '_blank', 'noopener,noreferrer']])
      }
      await hit(modal.getByRole('button', { name: stock ? 'Close trailer' : 'Close preview', exact: true }))
      await modal.waitFor({ state: 'hidden' })
      const peerLink = page.locator(`a[href="/series/${peer}"]`).first()
      if (await peerLink.count()) await peerLink.click()
      else await page.goto(origin+'/series/'+peer)
      await page.waitForURL('**/series/' + peer)
      await page.getByRole('heading', { name: title, level: 1, exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: /Preview (Trailer|Source)/i }).count(), 0)
      assert.equal(await page.getByRole('region', { name: 'Episodes', exact: true }).count(), 0)
      assert.equal(await page.evaluate(() => localStorage.getItem('kinora.library.v2')), library)
      assert.deepEqual(errors, [])
      assert.deepEqual(outside.filter(x => x.type !== 'image'), [])
      records.push({ width, stock, sourceOwnedPreview: !stock, stockMislabeled: stock, noBorrowedEpisodes: true, noFullWatch: true, noExternalSend: true, sameTitlePeerNoPreview: true, historyUnchanged: true })
    } catch (error) {
      records.push({ width, error: error.message, errors, outside })
      await page.screenshot({ path: `${out}/${width}-error.png` }).catch(() => {})
    } finally { await context.close() }
  }
} finally {
  await browser.close()
  await writeFile(out + '/results.json', JSON.stringify({ index, records }, null, 2))
}
assert.ok(records.length === 2 && records.every(r => !r.error), JSON.stringify(records))
