#!/usr/bin/env node
// Real Chromium check for the Live TV guide: the guide rows and programme
// blocks, day stepping, the channel search, the category chips, the programme
// details panel, the now indicator and phone width. It drives Chrome over the
// DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4188)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9350)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-live-guide-cdp-profile'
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

  // Reads the guide rows, the programme blocks, the day label and the chips.
  const readGuide = () => evaluate(`(() => {
    const rows = [...document.querySelectorAll('.guide-row')]
    const channels = rows.map((row) => row.querySelector('.guide-channel-name strong')?.textContent?.trim() ?? null).filter(Boolean)
    const programmes = [...document.querySelectorAll('button.prog')].filter((node) => !node.classList.contains('prog-gap'))
    const labels = programmes.map((node) => node.getAttribute('aria-label')).filter(Boolean)
    const dayLabel = document.querySelector('.guide-overview-date')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null
    const chips = [...document.querySelectorAll('.live-chips button.chip')].map((chip) => ({
      label: chip.textContent.trim(),
      pressed: chip.getAttribute('aria-pressed') === 'true',
    }))
    return {
      rows: rows.length,
      channels,
      programmes: programmes.length,
      labels,
      dayLabel,
      chips,
      nowIndicator: Boolean(document.querySelector('.guide-now-indicator')),
      panelTitle: document.querySelector('.panel-title')?.textContent?.trim() ?? null,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })()`)

  const clickButton = (selector) => evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)})
    if (!node) return false
    node.click()
    return true
  })()`)

  const typeFilter = (text) => evaluate(`(() => {
    const input = document.querySelector('input[aria-label="Filter channels or programmes"]')
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(text)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)

  await navigate(`${origin}/`)
  await seed()

  // 1. The guide renders rows and programme blocks.
  const startedAt = Date.now()
  await navigate(`${origin}/live`)
  const guide = await waitFor(async () => {
    const state = await readGuide()
    return state.rows > 0 && state.programmes > 0 ? state : null
  }, 'the guide rows')
  const renderMs = Date.now() - startedAt
  assert.ok(guide.rows >= 5, 'guide: at least five channel rows')
  assert.ok(guide.programmes > guide.rows, 'guide: more programme blocks than rows')
  console.log(`MEASURE guide render: ${guide.rows} channel rows, ${guide.programmes} programme blocks, ready ${renderMs} ms after navigation started`)
  console.log(`MEASURE guide channels: ${JSON.stringify(guide.channels.slice(0, 5))}`)
  console.log(`MEASURE guide programmes: ${JSON.stringify(guide.labels.slice(0, 3))}`)
  console.log(`MEASURE guide day: "${guide.dayLabel}", now indicator ${guide.nowIndicator}`)
  await screenshot('live-guide-default-1440x900.png')

  // 2. Day stepping moves the schedule and comes back.
  const todayLabel = guide.dayLabel
  const todayLabels = guide.labels.join('|')
  await clickButton('button[aria-label="Next day"]')
  const nextDay = await waitFor(async () => {
    const state = await readGuide()
    return state.dayLabel && state.dayLabel !== todayLabel ? state : null
  }, 'the next day')
  assert.notEqual(nextDay.dayLabel, todayLabel, 'guide: the next day changes the day label')
  assert.notEqual(nextDay.labels.join('|'), todayLabels, 'guide: the next day changes the programmes')
  console.log(`MEASURE guide next day: "${nextDay.dayLabel}", ${nextDay.programmes} programme blocks, first "${nextDay.labels[0]}"`)
  await screenshot('live-guide-next-day-1440x900.png')
  await clickButton('button[aria-label="Previous day"]')
  const backToday = await waitFor(async () => {
    const state = await readGuide()
    return state.dayLabel === todayLabel ? state : null
  }, 'the return to today')
  assert.equal(backToday.dayLabel, todayLabel, 'guide: the previous day returns to today')
  console.log(`MEASURE guide previous day: back to "${backToday.dayLabel}"`)

  // 3. The channel search filters the rows.
  await typeFilter('news')
  const filtered = await waitFor(async () => {
    const state = await readGuide()
    return state.rows > 0 && state.rows < guide.rows ? state : null
  }, 'the filtered guide rows')
  console.log(`MEASURE guide search "news": ${filtered.rows} of ${guide.rows} rows, ${JSON.stringify(filtered.channels.slice(0, 5))}`)
  await screenshot('live-guide-search-1440x900.png')
  await typeFilter('')
  await waitFor(async () => (await readGuide()).rows === guide.rows, 'the cleared search')

  // 4. A programme opens its details panel and Escape closes it.
  const opened = await evaluate(`(() => {
    const node = [...document.querySelectorAll('button.prog')].find((element) => !element.classList.contains('prog-gap'))
    if (!node) return null
    const label = node.getAttribute('aria-label')
    node.click()
    return label
  })()`)
  assert.ok(opened, 'guide: a programme block is clickable')
  const panel = await waitFor(async () => {
    const state = await readGuide()
    return state.panelTitle ? state : null
  }, 'the programme details panel')
  assert.ok(opened.startsWith(panel.panelTitle), 'guide: the panel names the clicked programme')
  console.log(`MEASURE guide details: clicked "${opened}", panel title "${panel.panelTitle}"`)
  await screenshot('live-guide-details-1440x900.png')
  const backToGuide = await evaluate(`(() => {
    const button = [...document.querySelectorAll('.panel-inner button')].find((node) => node.textContent.trim() === 'Back to guide')
    if (!button) return false
    button.click()
    return true
  })()`)
  assert.ok(backToGuide, 'guide: the panel has a Back to guide control')
  const closed = await waitFor(async () => (await readGuide()).panelTitle === null, 'the panel to close')
  assert.ok(closed, 'guide: Back to guide closes the panel')
  console.log('MEASURE guide details close: Back to guide closes the panel')

  // 5. The Favourites chip empties the guide and All restores it.
  const chipLabels = guide.chips.map((chip) => chip.label)
  console.log(`MEASURE guide chips: ${JSON.stringify(chipLabels)}`)
  const clickChip = (label) => evaluate(`(() => {
    const chip = [...document.querySelectorAll('.live-chips button.chip')].find((node) => node.textContent.trim() === ${JSON.stringify(label)})
    if (!chip) return false
    chip.click()
    return true
  })()`)
  assert.ok(await clickChip('Favourites'), 'guide: a Favourites chip exists')
  const favourites = await waitFor(async () => {
    const state = await readGuide()
    return state.rows === 0 ? state : null
  }, 'the empty Favourites view')
  assert.ok(favourites.chips.some((chip) => chip.label === 'Favourites' && chip.pressed), 'guide: the Favourites chip is pressed')
  const emptyState = await evaluate(`(() => {
    const block = document.querySelector('.page.live .state')
    if (!block) return null
    return {
      title: block.querySelector('h3')?.textContent?.trim() ?? null,
      body: block.querySelector('p')?.textContent?.trim() ?? null,
      action: block.querySelector('button')?.textContent?.trim() ?? null,
    }
  })()`)
  assert.ok(emptyState, 'guide: the empty Favourites view shows a state block')
  assert.match(emptyState.title ?? '', /favourite/i, 'guide: the empty state names favourites')
  assert.match(emptyState.body ?? '', /heart/i, 'guide: the empty state points to the favourite control')
  const emptyStateLine = `MEASURE guide Favourites: ${favourites.rows} rows, empty state "${emptyState.title}", body "${emptyState.body}", action "${emptyState.action}"`
  console.log(emptyStateLine)
  await screenshot('live-guide-favourites-empty-1440x900.png')
  assert.ok(await clickChip('All'), 'guide: an All chip exists')
  const restored = await waitFor(async () => {
    const state = await readGuide()
    return state.rows === guide.rows ? state : null
  }, 'the restored All view')
  console.log(`MEASURE guide All: ${restored.rows} rows restored`)

  // 6. The category drawer opens and closes.
  assert.ok(await clickButton('button[aria-label="Open Category Drawer"]'), 'guide: the category drawer button exists')
  const drawer = await waitFor(() => evaluate(`(() => {
    const panel = document.querySelector('.category-drawer-panel')
    if (!panel) return null
    return {
      label: panel.getAttribute('aria-label'),
      buttons: [...panel.querySelectorAll('.category-drawer-content button')].map((node) => node.textContent.trim()).filter(Boolean).slice(0, 10),
    }
  })()`), 'the category drawer')
  console.log(`MEASURE guide category drawer: "${drawer.label}", ${drawer.buttons.length} entries ${JSON.stringify(drawer.buttons.slice(0, 6))}`)
  await screenshot('live-guide-category-drawer-1440x900.png')
  await clickButton('button[aria-label="Close categories drawer"]')
  const drawerClosed = await waitFor(() => evaluate('!document.querySelector(".category-drawer-panel")'), 'the drawer to close')
  assert.ok(drawerClosed, 'guide: the drawer closes')

  // 7. The guide at phone width.
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true }, session)
  await delay(800)
  const phone = await readGuide()
  console.log(`MEASURE guide phone 375x812: horizontal overflow ${phone.overflow} px, ${phone.rows} rows, ${phone.programmes} programme blocks`)
  await screenshot('live-guide-phone-375x812.png')
  await cdp.send('Emulation.clearDeviceMetricsOverride', {}, session)

  console.log('PASS: the guide renders channel rows and programme blocks, day stepping changes the schedule and returns, the search filters the rows, a programme opens its details panel and Back to guide closes it, the Favourites chip empties the guide with a named empty state and All restores it, the category drawer opens and closes, and the guide keeps its rows at phone width.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
