#!/usr/bin/env node
// Real Chromium check for the Library tabs that continue the watchlist work:
// ratings and their filters, recently watched with removal and clear, viewing
// habits, and the saved sources tab. It drives Chrome over the DevTools protocol
// with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4192)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9347)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-library-tabs-cdp-profile'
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
    if (data.method === 'Page.javascriptDialogOpening' && data.sessionId) {
      ws.send(JSON.stringify({ id: ++nextId, method: 'Page.handleJavaScriptDialog', params: { accept: true }, sessionId: data.sessionId }))
      return
    }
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

  const clickByText = async (selector, label) => evaluate(`(() => {
    const target = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => element.textContent.trim().startsWith(${JSON.stringify(label)}))
    if (!target) return false
    target.click()
    return true
  })()`)

  const ratingFilters = () => evaluate(`(() => [...document.querySelectorAll('.lib-ratings-tab .lib-filters .chip')].map((chip) => ({
    label: chip.childNodes[0]?.textContent?.trim() ?? null,
    count: chip.querySelector('.chip-count')?.textContent?.trim() ?? null,
    pressed: chip.getAttribute('aria-pressed'),
  })))()`)

  const ratingRows = () => evaluate(`(() => [...document.querySelectorAll('.lib-rating-row')].map((row) => ({
    title: row.querySelector('strong')?.textContent?.trim() ?? null,
    badge: row.querySelector('.badge, [class*="badge"]')?.textContent?.trim() ?? null,
  })))()`)

  const historyRows = () => evaluate(`(() => [...document.querySelectorAll('.history-row')].map((row) => ({
    title: row.querySelector('strong')?.textContent?.trim() ?? null,
    when: row.querySelector('.history-when')?.textContent?.trim() ?? null,
  })))()`)

  const seed = () => evaluate(`(() => {
    const now = Date.now()
    const empty = { favourites: [], watchlist: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] }
    localStorage.clear()
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Robert', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem('kinora.library.v2', JSON.stringify(empty))
    localStorage.setItem('kinora.demoLibrary.v1', JSON.stringify({
      ...empty,
      history: [
        { ref: 'movie:low-orbit', at: now - 30 * 60 * 1000 },
        { ref: 'movie:glasshouse', at: now - 3 * 60 * 60 * 1000 },
      ],
    }))
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ theme: 'slate', themeMode: 'slate', demoMode: true }))
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done',
      interests: [], completedSteps: [], unresolvedRequirements: [], pendingOperations: [],
    }))
    return true
  })()`)

  await navigate(`${origin}/`)
  await seed()

  // 1. Rate a film from its title page.
  await navigate(`${origin}/movies/low-orbit`)
  await waitFor(() => evaluate('!!document.querySelector(\'button[aria-label="Love this"]\')'), 'the love control')
  await evaluate(`document.querySelector('button[aria-label="Love this"]').click()`)
  const loved = await waitFor(() => evaluate('!!document.querySelector(\'button[aria-label="Remove love"]\')'), 'the loved state')
  assert.ok(loved, 'ratings: the love control records the rating')
  const starGroup = await evaluate('!!document.querySelector(\'[aria-label="1 to 5 star rating"]\')')
  console.log(`MEASURE rate: love recorded, star group ${starGroup ? 'present' : 'not rendered on this page'}`)
  await screenshot('library-rating-title-1440x900.png')

  // 2. The Ratings tab lists it with its filter counts.
  await navigate(`${origin}/library?tab=ratings`)
  await waitFor(() => evaluate('!!document.querySelector(".lib-ratings-tab")'), 'the ratings tab')
  const filters = await ratingFilters()
  const rows = await waitFor(async () => {
    const list = await ratingRows()
    return list.length > 0 ? list : null
  }, 'the rating row')
  assert.equal(filters[0].label, 'All ratings', 'ratings: the all filter is named')
  assert.equal(filters[0].count, '1', 'ratings: the all filter counts one')
  assert.equal(filters[1].label, 'Loved', 'ratings: the loved filter is named')
  assert.equal(filters[1].count, '1', 'ratings: the loved filter counts one')
  assert.equal(rows[0].title, 'Low Orbit', 'ratings: the row names the film')
  console.log(`MEASURE ratings tab: filters ${JSON.stringify(filters)}, row ${JSON.stringify(rows[0])}`)
  await screenshot('library-ratings-1440x900.png')

  // 3. The liked filter has nothing, and clearing the rating empties the tab.
  await clickByText('.lib-ratings-tab .lib-filters .chip', 'Liked')
  const likedEmpty = await waitFor(() => evaluate(`[...document.querySelectorAll('h3')].find((heading) => heading.textContent.trim() === 'No ratings in this category')?.textContent?.trim() ?? null`), 'the empty liked filter')
  assert.equal(likedEmpty, 'No ratings in this category', 'ratings: an empty filter says so')
  await clickByText('.lib-ratings-tab .lib-filters .chip', 'All ratings')
  await waitFor(() => evaluate('!!document.querySelector(\'button[aria-label="Clear rating for Low Orbit"]\')'), 'the clear rating control')
  await evaluate(`document.querySelector('button[aria-label="Clear rating for Low Orbit"]').click()`)
  const cleared = await waitFor(async () => {
    const list = await ratingFilters()
    return list[0].count === '0' ? list : null
  }, 'the cleared ratings')
  console.log(`MEASURE clear rating: ${JSON.stringify(cleared.map((entry) => `${entry.label} ${entry.count}`))}`)
  await screenshot('library-ratings-empty-1440x900.png')

  // 4. Recently watched lists the seeded history and removes one entry.
  await navigate(`${origin}/library?tab=history`)
  const history = await waitFor(async () => {
    const list = await historyRows()
    return list.length === 2 ? list : null
  }, 'the history rows')
  assert.deepEqual(history.map((row) => row.title), ['Low Orbit', 'Glasshouse'], 'history: the newest entry is first')
  console.log(`MEASURE history: ${JSON.stringify(history)}`)
  await screenshot('library-history-1440x900.png')
  await evaluate(`document.querySelector('button[aria-label="Remove Low Orbit from history"]').click()`)
  const oneLeft = await waitFor(async () => {
    const list = await historyRows()
    return list.length === 1 ? list : null
  }, 'one history row')
  assert.equal(oneLeft[0].title, 'Glasshouse', 'history: the removed entry leaves the list')
  console.log(`MEASURE history remove: ${JSON.stringify(oneLeft)}`)

  // 5. Viewing habits renders its stats.
  await navigate(`${origin}/library?tab=insights`)
  await waitFor(() => evaluate('!!document.querySelector("[data-testid=\\"viewing-habits-dashboard\\"]")'), 'the viewing habits dashboard')
  const habits = await evaluate(`(() => ({
    title: document.querySelector('.vh-header-title')?.textContent?.trim() ?? null,
    stats: [...document.querySelectorAll('.vh-stat-card')].map((card) => ({
      label: card.querySelector('.vh-stat-label')?.textContent?.trim() ?? null,
      value: card.querySelector('.vh-stat-value')?.textContent?.trim() ?? null,
    })),
  }))()`)
  assert.equal(habits.title, 'Viewing Habits & Analytics', 'habits: the dashboard names itself')
  assert.ok(habits.stats.length >= 3, 'habits: the stat cards are present')
  console.log(`MEASURE viewing habits: "${habits.title}", stats ${JSON.stringify(habits.stats)}`)
  await screenshot('library-viewing-habits-1440x900.png')

  // 6. Clearing history empties the history tab.
  await navigate(`${origin}/library?tab=history`)
  await waitFor(async () => (await historyRows()).length === 1, 'the remaining history row')
  await clickByText('.lib-toolbar button', 'Clear history')
  const confirm = await waitFor(() => evaluate(`[...document.querySelectorAll('dialog[open]')].some((dialog) => dialog.textContent.includes('Clear')) ? [...document.querySelectorAll('dialog[open]')].map((dialog) => dialog.textContent.replace(/\\s+/g, ' ').trim().slice(0, 120)) : null`), 'the clear history dialog')
  await clickByText('dialog[open] button', 'Clear history')
  const historyEmpty = await waitFor(() => evaluate(`[...document.querySelectorAll('h3')].find((heading) => heading.textContent.trim() === 'Nothing watched yet')?.textContent?.trim() ?? null`), 'the empty history state')
  assert.equal(historyEmpty, 'Nothing watched yet', 'history: clearing leaves the empty state')
  console.log(`MEASURE clear history: dialog ${JSON.stringify(confirm)}, empty state "${historyEmpty}"`)
  await screenshot('library-history-empty-1440x900.png')

  // 7. The Saved Sources tab reports its own state.
  await navigate(`${origin}/library?tab=sources`)
  const sources = await waitFor(() => evaluate(`(() => {
    const heading = [...document.querySelectorAll('h3')].map((element) => element.textContent.trim()).find((text) => text.includes('personal media library'))
    const body = heading?.parentElement?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 200) ?? null
    return heading ? { heading, body } : null
  })()`), 'the saved sources tab')
  assert.match(sources.heading ?? '', /Your personal media library is empty/, 'sources: the empty personal library says so')
  console.log(`MEASURE saved sources: "${sources.heading}", text "${sources.body}"`)
  await screenshot('library-saved-sources-1440x900.png')

  // 8. The ratings tab at phone width.
  await navigate(`${origin}/library?tab=ratings`)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true }, session)
  await delay(700)
  const phone = await evaluate(`(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    filters: document.querySelectorAll('.lib-ratings-tab .lib-filters .chip').length,
  }))()`)
  assert.ok(phone.overflow <= 0, 'phone: the ratings tab has no horizontal overflow')
  console.log(`MEASURE phone 375x812: horizontal overflow ${phone.overflow} px, ${phone.filters} rating filters`)
  await screenshot('library-ratings-phone-375x812.png')
  await cdp.send('Emulation.clearDeviceMetricsOverride', {}, session)

  console.log('PASS: a love rating saves from the title page, the Ratings tab counts and filters it and clears cleanly, the seeded history lists and removes entries and clears to its empty state, viewing habits renders its stats, and the Saved Sources tab reports its empty personal library.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
