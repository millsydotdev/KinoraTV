#!/usr/bin/env node
// Real Chromium check for the Search surface: the idle state, a query with its
// grouped results and type counts, a type filter, the library scope with an empty
// library, a saved search, a recent search, the no-results state and phone width.
// It drives Chrome over the DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4194)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9345)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-search-cdp-profile'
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

  const typeQuery = async (value) => evaluate(`(() => {
    const input = document.querySelector('input.search-input')
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return input.value
  })()`)

  const pressEnter = async () => evaluate(`(() => {
    const input = document.querySelector('input.search-input')
    if (!input) return false
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }))
    return true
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

  const chips = () => evaluate(`(() => [...document.querySelectorAll('.search-filters .chip')].map((chip) => ({
    label: chip.textContent.replace(/\\s+/g, ' ').trim(),
    pressed: chip.getAttribute('aria-pressed'),
  })))()`)

  const results = () => evaluate(`(() => ({
    groups: [...document.querySelectorAll('.result-group h2')].map((heading) => heading.textContent.replace(/\\s+/g, ' ').trim()),
    cards: [...document.querySelectorAll('a.result')].map((card) => card.querySelector('strong')?.textContent?.trim() ?? null),
    total: document.querySelector('.search-filters .chip')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
  }))()`)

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

  // 1. The idle state.
  await navigate(`${origin}/search`)
  await waitFor(() => evaluate('!!document.querySelector("input.search-input")'), 'the search input')
  const idle = await evaluate(`(() => ({
    hint: [...document.querySelectorAll('.search-idle p.faint')].map((element) => element.textContent.trim())[0] ?? null,
    headings: [...document.querySelectorAll('.search-idle h2')].map((heading) => heading.textContent.trim()),
    genres: document.querySelectorAll('.genre-links a').length,
    scope: [...document.querySelectorAll('.search-scope-bar .chip')].map((chip) => chip.textContent.trim()),
  }))()`)
  assert.ok(idle.headings.includes('Recent Searches'), 'search: the idle state offers recent searches')
  assert.ok(idle.headings.includes('Browse by Genre'), 'search: the idle state offers genres')
  assert.equal(idle.genres, 16, 'search: sixteen genre links are shown')
  assert.deepEqual(idle.scope, ['All Content', 'My Library Only', 'Live Guide Only', 'Unwatched'], 'search: the scope chips are named')
  console.log(`MEASURE idle: headings ${JSON.stringify(idle.headings)}, ${idle.genres} genre links, hint "${idle.hint}"`)
  await screenshot('search-idle-1440x900.png')

  // 2. A query with grouped results and type counts.
  assert.equal(await typeQuery('orbit'), 'orbit', 'search: the query is typed')
  const found = await waitFor(async () => {
    const state = await results()
    return state.cards.length > 0 ? state : null
  }, 'search results for orbit')
  const foundChips = await chips()
  console.log(`MEASURE chips: ${JSON.stringify(foundChips)}`)
  const filmsChip = foundChips.find((chip) => chip.label.startsWith('Movies'))
  assert.ok(filmsChip, 'search: the movies type chip is present')
  const filmsCount = Number(filmsChip.label.replace(/[^0-9]/g, ''))
  assert.ok(filmsCount > 0, 'search: the films count is positive')
  assert.ok(found.cards.some((title) => title === 'Low Orbit'), 'search: Low Orbit is in the results')
  console.log(`MEASURE query orbit: total "${found.total}", groups ${JSON.stringify(found.groups)}, films ${filmsCount}, first ${JSON.stringify(found.cards.slice(0, 3))}`)
  await screenshot('search-results-1440x900.png')

  // 3. The films filter narrows the results to that group.
  await clickContains('.search-filters .chip', 'Movies')
  const filtered = await waitFor(async () => {
    const state = await results()
    return state.groups.length === 1 && state.groups[0].startsWith('Movies') ? state : null
  }, 'the movies-only result set')
  assert.equal(filtered.cards.length, filmsCount, 'search: the movies filter shows every movie hit')
  console.log(`MEASURE movies filter: ${filtered.cards.length} cards, groups ${JSON.stringify(filtered.groups)}`)
  await screenshot('search-movies-filter-1440x900.png')

  // 4. The library scope with an empty library reports the scope and no hits.
  await clickContains('.search-scope-bar .chip', 'My Library Only')
  const scoped = await waitFor(() => evaluate(`(() => {
    const notice = document.querySelector('.search-scope-notice')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null
    const empty = [...document.querySelectorAll('h3')].find((heading) => heading.textContent.includes('Nothing found'))?.textContent?.trim() ?? null
    return notice ? { notice, empty } : null
  })()`), 'the library scope notice')
  assert.match(scoped.notice ?? '', /filtered to My Library only/, 'search: the scope notice names the library')
  assert.ok(scoped.empty, 'search: an empty library scope reports no hits')
  console.log(`MEASURE library scope: notice "${scoped.notice}", empty state "${scoped.empty}"`)
  await screenshot('search-library-scope-1440x900.png')
  await clickContains('.search-scope-bar .chip', 'All Content')

  // 5. A saved search survives a cleared query and can be removed.
  await clickContains('button', 'Save search')
  const savedLabel = await waitFor(() => evaluate(`[...document.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Saved search') ? 'Saved search' : null`), 'the saved search label')
  await typeQuery('')
  const saved = await waitFor(() => evaluate(`(() => {
    const heading = [...document.querySelectorAll('.search-idle h2')].find((element) => element.textContent.includes('Saved Searches'))
    if (!heading) return null
    return [...document.querySelectorAll('.saved-search-item')].map((chip) => chip.textContent.replace(/\\s+/g, ' ').trim())
  })()`), 'the saved searches list')
  assert.ok(saved.some((entry) => entry.includes('orbit')), 'search: the saved search is listed')
  await evaluate(`document.querySelector('button[aria-label="Remove saved search orbit, Movies"]')?.click()`)
  const savedGone = await waitFor(() => evaluate(`![...document.querySelectorAll('.saved-search-item')].some((chip) => chip.textContent.includes('orbit'))`), 'the saved search to be removed')
  assert.ok(savedGone, 'search: the saved search is removed')
  console.log(`MEASURE saved search: label "${savedLabel}", listed ${JSON.stringify(saved)}, removed`)

  // 6. Enter keeps a recent search, and it can be removed.
  await typeQuery('orbit')
  await waitFor(async () => (await results()).cards.length > 0, 'the results to return')
  assert.ok(await pressEnter(), 'search: Enter is pressed in the field')
  await typeQuery('')
  const recent = await waitFor(() => evaluate(`(() => {
    const items = [...document.querySelectorAll('.search-idle ul.recent li')]
    return items.length > 0 ? items.map((item) => item.textContent.replace(/\\s+/g, ' ').trim()) : null
  })()`), 'the recent searches list')
  assert.ok(recent.some((entry) => entry.includes('orbit')), 'search: the recent search is listed')
  await evaluate(`document.querySelector('button[aria-label="Remove orbit from recent searches"]')?.click()`)
  const recentGone = await waitFor(() => evaluate(`![...document.querySelectorAll('.search-idle ul.recent li')].some((item) => item.textContent.includes('orbit'))`), 'the recent search to be removed')
  assert.ok(recentGone, 'search: the recent search is removed')
  console.log(`MEASURE recent search: listed ${JSON.stringify(recent)}, removed`)

  // 7. A query with no hits names the query.
  await typeQuery('zzzz')
  const nothing = await waitFor(() => evaluate(`[...document.querySelectorAll('h3')].find((heading) => heading.textContent.includes('Nothing found'))?.textContent?.trim() ?? null`), 'the no-results state')
  assert.match(nothing ?? '', /Nothing found for “zzzz”/, 'search: the empty state names the query')
  console.log(`MEASURE no results: "${nothing}"`)
  await screenshot('search-no-results-1440x900.png')

  // 8. The results at phone width.
  await navigate(`${origin}/search?q=orbit`)
  await waitFor(async () => (await results()).cards.length > 0, 'the results after a direct link')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true }, session)
  await delay(700)
  const phone = await evaluate(`(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    cards: document.querySelectorAll('a.result').length,
  }))()`)
  assert.ok(phone.overflow <= 0, 'phone: the results page has no horizontal overflow')
  console.log(`MEASURE phone 375x812: horizontal overflow ${phone.overflow} px, ${phone.cards} result cards`)
  await screenshot('search-phone-375x812.png')
  await cdp.send('Emulation.clearDeviceMetricsOverride', {}, session)

  console.log('PASS: the idle state, a grouped query with type counts, the films filter, the library scope with an empty library, a saved search, a recent search, the no-results state and phone width all behave as declared.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
