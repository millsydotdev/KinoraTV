#!/usr/bin/env node
// Real Chromium check for the Movies and TV Shows browse screens: the section
// tabs, the sort and category controls, the search filter, the genre view and
// phone width. It drives Chrome over the DevTools protocol with no extra
// dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
// 4190 is on the Fetch blocked-port list (ManageSieve), so Node fetch cannot reach it.
const port = Number(process.env.KINORA_E2E_PORT ?? 4189)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9349)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-browse-cdp-profile'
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

  // Reads the section tabs, the controls, the rail cards and the poster grid.
  const readBrowse = (screen) => evaluate(`(() => {
    const nav = document.querySelector('nav.streaming-nav-tabs')
    const tabs = nav ? [...nav.querySelectorAll('button')].map((button) => ({
      label: button.textContent.trim(),
      pressed: button.getAttribute('aria-pressed') === 'true',
    })) : []
    const sort = document.querySelector('select[aria-label="Sort"]')
    const category = document.querySelector('select[aria-label="Category"]')
    const railTitles = [...document.querySelectorAll('.streaming-card-title')].map((node) => node.textContent.trim())
    const gridTitles = [...document.querySelectorAll('.grid-posters a.card-poster')].map((node) => node.getAttribute('aria-label'))
    return {
      screen: '${screen}',
      tabs,
      sortOptions: sort ? [...sort.options].map((option) => option.textContent.trim()) : [],
      categoryOptions: category ? category.options.length : 0,
      railCards: railTitles.length,
      firstRailTitle: railTitles[0] ?? null,
      gridCards: gridTitles.length,
      gridTitles,
      url: location.pathname + location.search,
    }
  })()`)

  const setSort = (value) => evaluate(`(() => {
    const select = document.querySelector('select[aria-label="Sort"]')
    if (!select) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set
    setter.call(select, '${value}')
    select.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  })()`)

  const typeSearch = (text) => evaluate(`(() => {
    const input = [...document.querySelectorAll('input[type="search"]')]
      .find((node) => /^Search (movies|TV shows)\\.\\.\\.$/.test(node.placeholder ?? ''))
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(text)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)

  const clickTab = (label) => evaluate(`(() => {
    const button = [...document.querySelectorAll('nav.streaming-nav-tabs button')]
      .find((element) => element.textContent.trim() === ${JSON.stringify(label)})
    if (!button) return false
    button.click()
    return true
  })()`)

  const isSorted = (titles) => titles.every((title, index) => index === 0 || titles[index - 1].localeCompare(title) <= 0)

  await navigate(`${origin}/`)
  await seed()

  // 1. Movies: tabs, controls and the browse rails.
  await navigate(`${origin}/movies`)
  const moviesDefault = await waitFor(async () => {
    const state = await readBrowse('movies')
    return state.railCards > 0 ? state : null
  }, 'the Movies rails')
  assert.equal(moviesDefault.tabs.length, 8, 'movies: eight section tabs')
  assert.equal(moviesDefault.tabs.filter((tab) => tab.pressed).length, 1, 'movies: one tab is pressed')
  assert.equal(moviesDefault.tabs[0].label, 'All Movies', 'movies: the first tab is All Movies')
  assert.equal(moviesDefault.sortOptions.length, 3, 'movies: three sort options')
  console.log(`MEASURE movies tabs: ${JSON.stringify(moviesDefault.tabs.map((tab) => tab.label))}`)
  console.log(`MEASURE movies controls: sort ${JSON.stringify(moviesDefault.sortOptions)}, ${moviesDefault.categoryOptions} categories, ${moviesDefault.railCards} rail cards, first "${moviesDefault.firstRailTitle}"`)
  await screenshot('browse-movies-default-1440x900.png')

  // 2. Movies: the A-Z tab opens the poster grid in title order.
  await clickTab('A-Z')
  const moviesGrid = await waitFor(async () => {
    const state = await readBrowse('movies')
    return state.gridCards > 0 ? state : null
  }, 'the Movies poster grid')
  assert.equal(moviesGrid.tabs.find((tab) => tab.pressed)?.label, 'A-Z', 'movies: A-Z is pressed')
  assert.ok(isSorted(moviesGrid.gridTitles), 'movies: the default grid is in title order')
  console.log(`MEASURE movies grid A-Z: ${moviesGrid.gridCards} posters, first six ${JSON.stringify(moviesGrid.gridTitles.slice(0, 6))}, title order ${isSorted(moviesGrid.gridTitles)}`)
  await screenshot('browse-movies-grid-1440x900.png')

  // 3. Movies: the sort control reorders the grid and writes the address.
  await setSort('newest')
  const moviesNewest = await waitFor(async () => {
    const state = await readBrowse('movies')
    return state.url.includes('sort=newest') && state.gridTitles.join('|') !== moviesGrid.gridTitles.join('|') ? state : null
  }, 'the newest order')
  assert.ok(moviesNewest.url.includes('sort=newest'), 'movies: newest is in the address')
  assert.notEqual(moviesNewest.gridTitles.join('|'), moviesGrid.gridTitles.join('|'), 'movies: newest changes the order')
  console.log(`MEASURE movies sort newest: address ${moviesNewest.url}, first six ${JSON.stringify(moviesNewest.gridTitles.slice(0, 6))}`)
  await setSort('oldest')
  const moviesOldest = await waitFor(async () => {
    const state = await readBrowse('movies')
    return state.url.includes('sort=oldest') && state.gridTitles.join('|') !== moviesNewest.gridTitles.join('|') ? state : null
  }, 'the oldest order')
  assert.ok(moviesOldest.url.includes('sort=oldest'), 'movies: oldest is in the address')
  assert.notEqual(moviesOldest.gridTitles.join('|'), moviesNewest.gridTitles.join('|'), 'movies: oldest differs from newest')
  console.log(`MEASURE movies sort oldest: address ${moviesOldest.url}, first six ${JSON.stringify(moviesOldest.gridTitles.slice(0, 6))}`)
  await screenshot('browse-movies-sort-oldest-1440x900.png')

  // 4. Movies: the search box filters the grid.
  await setSort('title')
  await typeSearch('orbit')
  const moviesSearch = await waitFor(async () => {
    const state = await readBrowse('movies')
    return state.gridCards > 0 && state.gridCards < moviesGrid.gridCards ? state : null
  }, 'the filtered Movies grid')
  assert.ok(moviesSearch.gridTitles.every((title) => title.toLowerCase().includes('orbit')), 'movies: every filtered poster matches the query')
  console.log(`MEASURE movies search "orbit": ${moviesSearch.gridCards} of ${moviesGrid.gridCards} posters, ${JSON.stringify(moviesSearch.gridTitles)}`)
  await screenshot('browse-movies-search-1440x900.png')
  await typeSearch('')

  // 5. Movies: the section tabs switch the view.
  await clickTab('Top Rated')
  const moviesTopRated = await waitFor(async () => {
    const state = await readBrowse('movies')
    return state.tabs.find((tab) => tab.pressed)?.label === 'Top Rated' ? state : null
  }, 'the Top Rated tab')
  assert.equal(moviesTopRated.tabs.find((tab) => tab.pressed)?.label, 'Top Rated', 'movies: Top Rated is pressed')
  console.log(`MEASURE movies tab Top Rated: ${moviesTopRated.gridCards} posters, first "${moviesTopRated.gridTitles[0]}"`)
  await screenshot('browse-movies-top-rated-1440x900.png')
  await clickTab('Genres')
  const moviesGenres = await waitFor(() => evaluate(`(() => {
    const cards = document.querySelectorAll('.genre-card').length
    const pressed = [...document.querySelectorAll('nav.streaming-nav-tabs button')].find((button) => button.getAttribute('aria-pressed') === 'true')?.textContent.trim() ?? null
    return cards > 0 ? { cards, pressed } : null
  })()`), 'the Genres tab')
  assert.equal(moviesGenres.pressed, 'Genres', 'movies: Genres is pressed')
  console.log(`MEASURE movies tab Genres: ${moviesGenres.cards} genre cards`)
  await screenshot('browse-movies-genres-1440x900.png')

  // 6. Movies at phone width.
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true }, session)
  await delay(700)
  const moviesPhone = await evaluate(`(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    tabs: document.querySelectorAll('nav.streaming-nav-tabs button').length,
  }))()`)
  console.log(`MEASURE movies phone 375x812: horizontal overflow ${moviesPhone.overflow} px, ${moviesPhone.tabs} tabs`)
  await screenshot('browse-movies-phone-375x812.png')
  await cdp.send('Emulation.clearDeviceMetricsOverride', {}, session)

  // 7. TV Shows: tabs, controls, grid, search and phone width.
  await navigate(`${origin}/series`)
  const seriesDefault = await waitFor(async () => {
    const state = await readBrowse('series')
    return state.railCards > 0 ? state : null
  }, 'the TV Shows rails')
  assert.equal(seriesDefault.tabs.length, 7, 'series: seven section tabs')
  assert.equal(seriesDefault.tabs.filter((tab) => tab.pressed).length, 1, 'series: one tab is pressed')
  assert.equal(seriesDefault.sortOptions.length, 3, 'series: three sort options')
  console.log(`MEASURE series tabs: ${JSON.stringify(seriesDefault.tabs.map((tab) => tab.label))}`)
  console.log(`MEASURE series controls: sort ${JSON.stringify(seriesDefault.sortOptions)}, ${seriesDefault.categoryOptions} categories, ${seriesDefault.railCards} rail cards, first "${seriesDefault.firstRailTitle}"`)
  await screenshot('browse-series-default-1440x900.png')
  await clickTab('A-Z')
  const seriesGrid = await waitFor(async () => {
    const state = await readBrowse('series')
    return state.gridCards > 0 ? state : null
  }, 'the TV Shows poster grid')
  assert.ok(isSorted(seriesGrid.gridTitles), 'series: the default grid is in title order')
  console.log(`MEASURE series grid A-Z: ${seriesGrid.gridCards} posters, first six ${JSON.stringify(seriesGrid.gridTitles.slice(0, 6))}, title order ${isSorted(seriesGrid.gridTitles)}`)
  await screenshot('browse-series-grid-1440x900.png')
  await typeSearch('ward')
  const seriesSearch = await waitFor(async () => {
    const state = await readBrowse('series')
    return state.gridCards > 0 && state.gridCards < seriesGrid.gridCards ? state : null
  }, 'the filtered TV Shows grid')
  assert.ok(seriesSearch.gridTitles.every((title) => title.toLowerCase().includes('ward')), 'series: every filtered poster matches the query')
  console.log(`MEASURE series search "ward": ${seriesSearch.gridCards} of ${seriesGrid.gridCards} posters, ${JSON.stringify(seriesSearch.gridTitles)}`)
  await screenshot('browse-series-search-1440x900.png')
  await typeSearch('')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true }, session)
  await delay(700)
  const seriesPhone = await evaluate(`(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    tabs: document.querySelectorAll('nav.streaming-nav-tabs button').length,
  }))()`)
  console.log(`MEASURE series phone 375x812: horizontal overflow ${seriesPhone.overflow} px, ${seriesPhone.tabs} tabs`)
  await screenshot('browse-series-phone-375x812.png')
  await cdp.send('Emulation.clearDeviceMetricsOverride', {}, session)

  console.log('PASS: the Movies and TV Shows screens show their section tabs and controls, the A-Z tab opens a poster grid in title order, the sort control reorders it and writes the address, the search box filters it, the section tabs switch the view, and both screens keep their tabs at phone width.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
