import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { access, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { preview } from 'vite'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const tools = path.resolve(root, process.env.KINORA_BROWSER_TOOLS ?? '../.kinora-browser-tools/node_modules')
const distIndex = path.join(root, 'dist/index.html')
await access(distIndex)
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const indexHash = digest(await readFile(distIndex))
const { chromium } = await import(pathToFileURL(path.join(tools, 'playwright-core/index.mjs')))
const require = createRequire(path.join(tools, '..', 'package.json'))
const packed = process.env.KINORA_CHROMIUM ? null : require('@sparticuz/chromium')
const bin = packed?.default ?? packed
const server = await preview({ root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: true, open: false } })
const configKey = 'kinora.trakt_config.v2.default'
const libraryKey = 'kinora.library.v2'
const guestKey = 'kinora.library.v2.passive-test-guest'
const oldStamp = '2026-11-21T10:00:00Z'
const watchedAt = '2026-11-20T10:00:00Z'
const errorText = 'Trakt history sync did not complete. Some changes may have reached Trakt; previous sync time is unchanged. Retry after checking the connection.'
let browser
try {
  const address = server.httpServer.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  assert.equal(digest(Buffer.from(await (await fetch(origin + '/settings/data')).arrayBuffer())), indexHash)
  browser = await chromium.launch({ headless: true, args: bin?.args?.filter(arg => arg !== '--single-process') ?? ['--no-sandbox','--disable-dev-shm-usage'], executablePath: process.env.KINORA_CHROMIUM ?? await bin.executablePath() })
  for (const [width, height, touch] of [[1440, 900, false], [390, 844, true]]) {
    if (process.env.KINORA_E2E_WIDTH && Number(process.env.KINORA_E2E_WIDTH) !== width) continue
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce', serviceWorkers: 'block' })
    const providerTraffic = []
    try {
      await context.route('**/*', route => {
        const url = new URL(route.request().url())
        if (url.origin === origin) return route.continue()
        if (url.hostname === 'trakt.tv' || url.hostname.endsWith('.trakt.tv')) providerTraffic.push(url.pathname)
        return route.abort()
      })
      await context.addInitScript(({ configKey, libraryKey, guestKey, oldStamp, watchedAt }) => {
        const seed = (key, value) => { if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(value)) }
        localStorage.setItem('kinora.version.v1', '0.6.2')
        seed('kinora.prefs.v2', { demoMode: false, soundFeedback: false, keepHistory: true })
        seed('kinora.onboarding.v2', { version: 2, status: 'completed', path: 'easy', step: 'done', interests: [], completedSteps: [], unresolvedRequirements: [], pendingOperations: [], startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false })
        seed('kinora.whats_new_seen.v2.default', { versions: ['0.6.2'], features: [], pendingVersions: [], deferredVersions: [] })
        seed(configKey, { enabled: true, autoScrobble: false, syncOnStartup: false, clientId: 'fixture-only', user: { username: 'fixture', name: 'Disposable sync profile' }, lastSyncAt: oldStamp })
        const empty = { favourites: [], watchlist: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] }
        seed(libraryKey, { ...empty, watched: ['movie:tears-of-steel','movie:tmdb:1001'], history:[{ref:'movie:tears-of-steel',at:Date.parse(watchedAt)}] })
        seed(guestKey, { ...empty, watched: ['movie:tmdb:9876'] })
        const trace = window.traktReceipt = { mode: 'read-refused', requests: [], refuseStorage: false, refusedWrites: 0 }
        const originalSet = Storage.prototype.setItem
        Storage.prototype.setItem = function (name, value) {
          if (this === localStorage && name === libraryKey && trace.refuseStorage) {
            trace.refusedWrites++
            throw new DOMException('Fixture storage refusal', 'QuotaExceededError')
          }
          return originalSet.call(this, name, value)
        }
        window.isTauri = true
        window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
        window.__TAURI_INTERNALS__ = {
          metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
          transformCallback() { return 0 }, unregisterCallback() {}, convertFileSrc: value => value,
          async invoke(command, args = {}) {
            if (command === 'load_trakt_credentials' && args.profileId === 'default') return { clientSecret: '', accessToken: 'not-a-real-token', refreshToken: '', expiresAt: 0 }
            if (command === 'fetch_trakt') {
              const pathname = new URL(args.url).pathname
              trace.requests.push({ pathname, method: args.method })
              if (pathname === '/sync/watched/movies') {
                if (trace.mode === 'read-refused') throw Error('unsafe provider string must never reach UI')
                return JSON.stringify([
                  { plays: 1, last_watched_at: watchedAt, movie: { title: 'Sintel', year: 2010, ids: { imdb: 'tt1727587' } } },
                  { plays: 1, last_watched_at: watchedAt, movie: { title: 'Sintel', year: 2026, ids: { imdb: 'tt9999999' } } },
                ])
              }
              if (pathname === '/sync/watched/shows') return '[]'
              if (pathname === '/sync/history') {
                const payload = JSON.parse(args.body)
                if (payload.movies.length !== 1 || payload.movies[0].ids.imdb !== 'tt2285752') throw Error('Wrong catalogue export identity')
                if (trace.mode === 'write-unconfirmed') return '{}'
                return JSON.stringify({ added: { movies: 1, episodes: 0 }, not_found: { movies: [], shows: [], episodes: [] } })
              }
              throw Error('Unexpected synthetic endpoint')
            }
            if (command === 'app_info') return { name: 'Kinora', version: '0.6.2', profile: 'release', os: 'linux', arch: 'x86_64', tauriVersion: '2.0.0' }
            if (command === 'load_sources') return { sources: [], guides: [], mappings: [], xtreamSources: [], notice: null }
            if (command === 'get_platform_mode') return { mode: 'standalone', serverUrl: null, isServerActive: false, trustedDevicesCount: 0, activeConnections: 0 }
            if (['get_local_libraries','dvr_get_recordings','dvr_get_rules','get_downloads'].includes(command)) return []
            return null
          },
        }
      }, { configKey, libraryKey, guestKey, oldStamp, watchedAt })
      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      const hit = locator => touch ? locator.tap() : locator.click()
      const open = () => hit(page.getByRole('button', { name: 'Trakt Settings', exact: true }))
      const dialog = page.getByRole('dialog').filter({ hasText: 'Disposable sync profile' })
      const sync = dialog.getByRole('button', { name: 'Sync History Now', exact: true })
      const persisted = () => page.evaluate(({ configKey, libraryKey, guestKey }) => ({
        config: JSON.parse(localStorage.getItem(configKey)),
        library: JSON.parse(localStorage.getItem(libraryKey)),
        guest: localStorage.getItem(guestKey),
        trace: window.traktReceipt,
      }), { configKey, libraryKey, guestKey })
      const setMode = (mode, refuseStorage = false) => page.evaluate(({ mode, refuseStorage }) => {
        window.traktReceipt.mode = mode
        window.traktReceipt.refuseStorage = refuseStorage
        window.traktReceipt.requests = []
      }, { mode, refuseStorage })
      await page.goto(origin + '/settings/data', { waitUntil: 'domcontentloaded' })
      await open()
      await sync.waitFor()
      const before = await persisted()
      assert.ok(before.library.watched.includes('movie:tmdb:1001'))
      const assertUnchanged = async (expectedPost) => {
        await dialog.getByRole('alert').filter({ hasText: errorText }).waitFor()
        await sync.waitFor()
        const state = await persisted()
        assert.equal(state.config.lastSyncAt, oldStamp)
        assert.deepEqual(state.library, before.library)
        assert.equal(state.guest, before.guest)
        assert.equal(state.trace.requests.filter(r => r.method === 'POST').length, expectedPost)
        assert.equal(await dialog.getByText(/Sync complete:/).count(), 0)
        assert.equal(await dialog.getByText(/unsafe provider string/).count(), 0)
      }
      await hit(sync)
      await assertUnchanged(0)
      await setMode('write-unconfirmed')
      await hit(sync)
      await assertUnchanged(1)
      await setMode('confirmed', true)
      await hit(sync)
      await assertUnchanged(1)
      assert.ok((await persisted()).trace.refusedWrites > 0)
      await setMode('confirmed')
      await hit(sync)
      await dialog.getByRole('status').filter({ hasText: 'Matched history sync complete: 1 movies and 0 episodes synchronized' }).waitFor()
      const final = await persisted()
      assert.notEqual(final.config.lastSyncAt, oldStamp)
      assert.equal('accessToken' in final.config, false)
      assert.ok(final.library.watched.includes('movie:sintel'))
      assert.ok(final.library.watched.includes('movie:tmdb:1001'))
      assert.ok(final.library.watched.includes('movie:tears-of-steel'))
      assert.equal(final.library.watched.some(ref=>ref.includes('9999999')),false)
      assert.deepEqual(final.config.lastSyncUnmatched,{movies:1,episodes:0,local:1})
      assert.deepEqual(final.library.history.find(row=>row.ref==='movie:sintel'),{ref:'movie:sintel',at:Date.parse(watchedAt)})
      assert.equal(final.guest, before.guest)
      assert.equal(final.trace.requests.filter(r => r.method === 'POST').length, 1)
      assert.deepEqual(providerTraffic, [])
      await hit(dialog.getByRole('button', { name: 'Close', exact: true }))
      await page.reload({ waitUntil: 'domcontentloaded' })
      await open()
      await dialog.getByText('Last synchronized:', { exact: false }).waitFor()
      const reopened = await persisted()
      assert.equal(reopened.config.lastSyncAt, final.config.lastSyncAt)
      await dialog.getByText('1 remote movies, 0 remote episodes and 1 local video entries were unmatched.').waitFor()
      assert.ok(reopened.library.watched.includes('movie:sintel'))
      assert.equal(reopened.guest, before.guest)
      assert.deepEqual(providerTraffic, [])
      await hit(dialog.getByRole('button',{name:'Close',exact:true}))
      await page.goto(origin+'/library?tab=history',{waitUntil:'domcontentloaded'})
      await page.locator('.history-row strong').filter({hasText:/^Sintel$/}).waitFor()
      assert.equal(await page.locator('.history-row strong').filter({hasText:/^Sintel$/}).count(),1)
      assert.deepEqual(providerTraffic, [])
      console.log(JSON.stringify({ width, height, indexHash, readRefusal: 'no write', unconfirmedWrite: 'not acknowledged', storageRefusal: 'unchanged', retry: 'durable imported history and full-sync timestamp', coldReopen: true, canonicalLibraryHistory: true, providerTraffic: 0, nativeBridge: 'authored synthetic responses only' }))
    } finally { await context.close() }
  }
} finally {
  await browser?.close()
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
}
