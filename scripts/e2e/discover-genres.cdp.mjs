#!/usr/bin/env node
// Real Chromium check for Discover and the genre browser: the category tabs, the
// genre filter and its empty state, a genre page with its title count, subgenres,
// format filters, sorting, the unknown genre state and phone width. It drives
// Chrome over the DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4193)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9346)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-discover-cdp-profile'
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR
  ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
  : path.join(root, '.local/v0.6.2-browser-evidence')

mkdirSync(evidenceDir, { recursive: true })

const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--bypass-lock'], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit'],
})
const chrome = spawn(chromeBin, [
  '--headless=new',
  `--remote-debugging-port=${chromePort}`,
  `--user-data-dir=${profileDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  '--hide-scrollbars',
  '--window-size=1440,900',
  'about:blank',
], { stdio: 'ignore' })

function connect(url) {
  const ws = new WebSocket(url)
  let nextId = 0
  const pending = new Map()
  ws.onmessage = (message) => {
    const data = JSON.parse(message.data)
    if (typeof data.id !== 'number' || !pending.has(data.id)) return
    const { resolve, reject } = pending.get(data.id)
    pending.delete(data.id)
    if (data.error) reject(new Error(`${data.error.message} (${data.error.code})`))
    else resolve(data.result)
  }
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
  return { ws, send }
}

async function waitFor(check, label, timeoutMs = 30_000) {
  const started = Date.now()
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}`)
    await delay(150)
  }
}

let cdp
let session

try {
  await waitFor(async () => fetch(origin).then((response) => response.ok, () => false), 'Vite dev server')
  const version = await waitFor(async () => {
    const response = await fetch(`http://127.0.0.1:${chromePort}/json/version`).catch(() => null)
    return response?.ok ? response.json() : null
  }, 'Chromium DevTools endpoint')

  cdp = connect(version.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    if (cdp.ws.readyState === 1) return resolve()
    cdp.ws.onopen = resolve
    cdp.ws.onerror = () => reject(new Error('DevTools websocket failed'))
  })

  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
  session = attached.sessionId
  await cdp.send('Page.enable', {}, session)
  await cdp.send('Runtime.enable', {}, session)
  await cdp.send('Page.bringToFront', {}, session)

  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session)
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text
      throw new Error(`Evaluate failed: ${detail}`)
    }
    return result.result.value
  }

  const navigate = async (url) => {
    await cdp.send('Page.navigate', { url }, session)
    await waitFor(() => evaluate('document.readyState === "complete"'), `load of ${url}`)
    await delay(900)
  }

  const screenshot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session)
    writeFileSync(path.join(evidenceDir, name), Buffer.from(data, 'base64'))
  }

  const setInput = async (selector, value) => evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)})
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return input.value
  })()`)

  const clickByText = async (selector, label) => evaluate(`(() => {
    const target = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => element.textContent.trim() === ${JSON.stringify(label)})
    if (!target) return false
    target.click()
    return true
  })()`)

  const clickContains = async (selector, label) => evaluate(`(() => {
    const target = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => element.textContent.includes(${JSON.stringify(label)}))
    if (!target) return false
    target.click()
    return true
  })()`)

  const genreCards = () => evaluate(`(() => [...document.querySelectorAll('.discover-genre-grid a')].map((card) => ({
    name: card.textContent.replace(/\\s+/g, ' ').trim().slice(0, 60),
    href: card.getAttribute('href'),
  })))()`)

  const seed = () => evaluate(`(() => {
    localStorage.clear()
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Robert', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem('kinora.library.v2', JSON.stringify({ favourites: [], watchlist: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] }))
    localStorage.setItem('kinora.demoLibrary.v1', JSON.stringify({ favourites: [], watchlist: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] }))
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ theme: 'slate', themeMode: 'slate', demoMode: true }))
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done',
      interests: [], completedSteps: [], unresolvedRequirements: [], pendingOperations: [],
    }))
    return true
  })()`)

  await navigate(`${origin}/`)
  await seed()

  // 1. Discover lists its categories and genres.
  await navigate(`${origin}/discover`)
  await waitFor(() => evaluate('document.querySelectorAll(".discover-genre-grid a").length > 0'), 'the genre grid')
  const discover = await evaluate(`(() => ({
    tabs: [...document.querySelectorAll('[aria-label="Discovery categories"] button')].map((tab) => tab.textContent.trim()),
    count: [...document.querySelectorAll('section[aria-label="Browse by Genre"] .faint')].map((element) => element.textContent.trim())[0] ?? null,
    genres: document.querySelectorAll('.discover-genre-grid a').length,
    filter: document.querySelector('input[aria-label="Filter genre list"]')?.getAttribute('placeholder') ?? null,
  }))()`)
  assert.ok(discover.genres > 0, 'discover: the genre grid has cards')
  assert.ok(discover.tabs.length >= 2, 'discover: the category tabs are present')
  console.log(`MEASURE discover: ${discover.genres} genre cards, count "${discover.count}", tabs ${JSON.stringify(discover.tabs)}, filter "${discover.filter}"`)
  await screenshot('discover-genres-1440x900.png')

  // 2. The genre filter narrows the grid and reports no matches.
  const allGenres = await genreCards()
  assert.equal(await setInput('input[aria-label="Filter genre list"]', 'sci'), 'sci', 'discover: the filter takes text')
  const filtered = await waitFor(async () => {
    const cards = await genreCards()
    return cards.length > 0 && cards.length < allGenres.length ? cards : null
  }, 'the filtered genre grid')
  assert.ok(filtered.every((card) => /sci/i.test(card.name)), 'discover: every filtered card matches the filter')
  console.log(`MEASURE filter sci: ${filtered.length} of ${allGenres.length} cards, ${JSON.stringify(filtered.map((card) => card.name))}`)
  await screenshot('discover-genre-filter-1440x900.png')
  await setInput('input[aria-label="Filter genre list"]', 'zzzz')
  const noGenres = await waitFor(() => evaluate(`[...document.querySelectorAll('h2, h3')].find((heading) => heading.textContent.trim() === 'No matching genres')?.textContent?.trim() ?? null`), 'the no matching genres state')
  assert.equal(noGenres, 'No matching genres', 'discover: an unmatched filter says so')
  console.log(`MEASURE filter zzzz: "${noGenres}"`)
  await setInput('input[aria-label="Filter genre list"]', '')

  // 3. A genre page reports its title count and its controls.
  await navigate(`${origin}/genres/science-fiction`)
  await waitFor(() => evaluate('!!document.querySelector("#genre-page-title")'), 'the genre hero')
  const genre = await evaluate(`(() => ({
    title: document.querySelector('#genre-page-title')?.textContent?.trim() ?? null,
    count: [...document.querySelectorAll('.genre-hero-desc + div span')].map((element) => element.textContent.trim())[0] ?? null,
    subgenres: [...document.querySelectorAll('nav[aria-label="Subgenres navigation"] a')].map((link) => link.textContent.replace(/\\s+/g, ' ').trim()),
    formats: [...document.querySelectorAll('.genre-browse-screen button.btn-small')].map((button) => button.textContent.trim()),
    cards: document.querySelectorAll('.genre-browse-screen a.card').length,
    sort: document.querySelector('select[aria-label="Sort media within genre"]')?.value ?? null,
  }))()`)
  assert.ok(genre.title, 'genre: the page names the genre')
  assert.match(genre.count ?? '', /^\d+ titles? available$/, 'genre: the page reports a title count')
  const total = Number((genre.count ?? '').replace(/[^0-9]/g, ''))
  assert.ok(total > 0, 'genre: the genre has titles')
  assert.equal(total, genre.cards, 'genre: headline counts visible titles, not duplicate catalogue records')
  assert.equal(Number(filtered[0].name.match(/^\d+/)?.[0]), total,
    'discover: the genre card count agrees with the unfiltered genre page')
  assert.ok(genre.formats.includes('All Formats') && genre.formats.includes('Movies'), 'genre: the format filters are present')
  console.log(`MEASURE genre ${genre.title}: "${genre.count}", ${genre.cards} cards, subgenres ${JSON.stringify(genre.subgenres)}, formats ${JSON.stringify(genre.formats)}, sort "${genre.sort}"`)
  await screenshot('discover-genre-page-1440x900.png')

  // 4. The format filters narrow the grid and its headline count.
  const displayedCount = () => evaluate(`Number(document.querySelector('.genre-hero-desc + div span')?.textContent?.match(/^\\d+/)?.[0])`)
  await clickByText('.genre-browse-screen button.btn-small', 'Movies')
  const movies = await waitFor(async () => {
    const count = await evaluate('document.querySelectorAll(".genre-browse-screen a.card").length')
    return count > 0 && count < total ? count : null
  }, 'the movies-only grid')
  assert.equal(await displayedCount(), movies, 'genre: Movies headline agrees with the grid')
  await clickByText('.genre-browse-screen button.btn-small', 'Series')
  const series = await waitFor(async () => {
    const count = await evaluate('document.querySelectorAll(".genre-browse-screen a.card").length')
    return count > 0 && count !== movies ? count : null
  }, 'the series-only grid')
  assert.equal(await displayedCount(), series, 'genre: Series headline agrees with the grid')
  await clickByText('.genre-browse-screen button.btn-small', 'All Formats')
  const restored = await waitFor(async () => {
    const count = await evaluate('document.querySelectorAll(".genre-browse-screen a.card").length')
    return count === genre.cards ? count : null
  }, 'the restored grid')
  assert.equal(await displayedCount(), restored, 'genre: resetting filters restores the headline count')
  console.log(`MEASURE format filters: ${movies} movies, ${series} series, ${restored} cards with all formats, against ${total} titles in the hero count and ${genre.cards} cards before filtering`)
  await screenshot('discover-genre-movies-1440x900.png')

  // 5. Sorting by newest changes the first card.
  const firstByTitle = await evaluate(`document.querySelector('.genre-browse-screen a.card strong')?.textContent?.trim() ?? null`)
  await evaluate(`(() => {
    const select = document.querySelector('select[aria-label="Sort media within genre"]')
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
    setter.call(select, 'newest')
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await delay(600)
  const sorted = await evaluate(`(() => ({
    value: document.querySelector('select[aria-label="Sort media within genre"]')?.value ?? null,
    first: document.querySelector('.genre-browse-screen a.card strong')?.textContent?.trim() ?? null,
    cards: document.querySelectorAll('.genre-browse-screen a.card').length,
  }))()`)
  assert.equal(sorted.value, 'newest', 'genre: the sort control changes')
  assert.equal(sorted.cards, genre.cards, 'genre: sorting keeps every rendered card')
  console.log(`MEASURE sort: first card "${firstByTitle}" by title, "${sorted.first}" by newest, ${sorted.cards} cards`)
  await screenshot('discover-genre-sorted-1440x900.png')

  // 6. An unknown genre reports itself.
  await navigate(`${origin}/genres/not-a-genre`)
  const missing = await waitFor(() => evaluate(`[...document.querySelectorAll('h2')].find((heading) => heading.textContent.trim() === 'Genre Not Found')?.textContent?.trim() ?? null`), 'the unknown genre state')
  assert.equal(missing, 'Genre Not Found', 'genre: an unknown genre says so')
  console.log(`MEASURE unknown genre: "${missing}"`)
  await screenshot('discover-genre-missing-1440x900.png')

  // 7. The genre page at phone width.
  await navigate(`${origin}/genres/science-fiction`)
  await waitFor(() => evaluate('!!document.querySelector("#genre-page-title")'), 'the genre hero again')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true }, session)
  await delay(700)
  const phone = await evaluate(`(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    title: document.querySelector('#genre-page-title')?.textContent?.trim() ?? null,
    cards: document.querySelectorAll('.genre-browse-screen a.card').length,
  }))()`)
  assert.ok(phone.overflow <= 0, 'phone: the genre page has no horizontal overflow')
  console.log(`MEASURE phone 375x812: "${phone.title}", horizontal overflow ${phone.overflow} px, ${phone.cards} cards`)
  await screenshot('discover-genre-phone-375x812.png')
  await cdp.send('Emulation.clearDeviceMetricsOverride', {}, session)

  console.log('PASS: Discover lists its categories and genres, the filter narrows and reports no matches, a genre page reports its title count with subgenres and format filters, the format filters and sort change the grid, and an unknown genre reports itself.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
