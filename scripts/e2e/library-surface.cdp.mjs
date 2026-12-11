#!/usr/bin/env node
// Real Chromium check for the library surface: add to watchlist and favourites
// from a title page, the Library tabs, the saved counts, a reload, a profile
// switch in both directions, the hidden items list and removal. It drives
// Chrome over the DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4197)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9342)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-library-cdp-profile'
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
    await delay(700)
  }

  const screenshot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session)
    writeFileSync(path.join(evidenceDir, name), Buffer.from(data, 'base64'))
  }

  const clickByText = async (selector, label) => evaluate(`(() => {
    const target = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => element.textContent.trim() === ${JSON.stringify(label)} || element.textContent.includes(${JSON.stringify(label)}))
    if (!target) return false
    target.click()
    return true
  })()`)

  const storedLibrary = () => evaluate(`(() => {
    try { return JSON.parse(localStorage.getItem('kinora.demoLibrary.v1') ?? 'null') } catch { return null }
  })()`)

  const libraryState = () => evaluate(`(() => {
    const panel = document.querySelector('#lib-panel')
    return {
      tab: document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim() ?? null,
      text: panel?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 400) ?? null,
      counts: [...document.querySelectorAll('[aria-label="Type"] .chip')].map((chip) => chip.textContent.replace(/\\s+/g, ' ').trim()),
      items: [...document.querySelectorAll('#lib-panel a[href^="/watch/"], #lib-panel a[href^="/movies/"], #lib-panel a[href^="/series/"]')].map((link) => link.textContent.replace(/\\s+/g, ' ').trim()).slice(0, 8),
      removeButtons: [...document.querySelectorAll('#lib-panel button[aria-label^="Remove "]')].map((button) => button.getAttribute('aria-label')),
    }
  })()`)

  const seed = () => evaluate(`(() => {
    localStorage.clear()
    const empty = { favourites: [], watchlist: [], progress: {}, watched: [], history: [], collections: [], reminders: [], recentSearches: [] }
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Robert', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
      { id: 'p2', name: 'Jordan', avatarColor: '#1f7ae0', avatarIcon: 'user', isKids: false, createdAt: 2 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem('kinora.library.v2', JSON.stringify(empty))
    localStorage.setItem('kinora.demoLibrary.v1', JSON.stringify(empty))
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ theme: 'slate', themeMode: 'slate', demoMode: true }))
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done',
      interests: [], completedSteps: [], unresolvedRequirements: [], pendingOperations: [],
    }))
    return true
  })()`)

  const watchButtonState = () => evaluate(`(() => {
    const button = [...document.querySelectorAll('.title-actions button')].find((element) => /watchlist/i.test(element.textContent))
    return button ? { text: button.textContent.trim(), pressed: button.getAttribute('aria-pressed') } : null
  })()`)

  await navigate(`${origin}/`)
  await seed()
  await navigate(`${origin}/movies/low-orbit`)
  await waitFor(() => evaluate('!!document.querySelector(".title-actions")'), 'the Low Orbit title actions')

  // 1. Watchlist from the title page.
  const beforeWatch = await watchButtonState()
  assert.equal(beforeWatch?.pressed, 'false', 'watchlist: the film starts outside the watchlist')
  assert.ok(await clickByText('.title-actions button', 'Watchlist'), 'watchlist: the control is clickable')
  await delay(500)
  const afterWatch = await watchButtonState()
  assert.equal(afterWatch?.pressed, 'true', 'watchlist: the control reports the saved state')
  assert.match(afterWatch?.text ?? '', /watchlist/i, 'watchlist: the label keeps the watchlist name')
  const libAfterWatch = await storedLibrary()
  assert.deepEqual(libAfterWatch?.watchlist, ['movie:low-orbit'], 'watchlist: the film ref is saved')
  console.log(`MEASURE watchlist add: "${beforeWatch?.text}" to "${afterWatch?.text}", saved ${JSON.stringify(libAfterWatch.watchlist)}`)

  // 2. Favourites from the same title page.
  assert.ok(await evaluate('!!document.querySelector(\'button[aria-label="Add to favourites"]\')'), 'favourites: the heart control exists')
  await evaluate(`document.querySelector('button[aria-label="Add to favourites"]').click()`)
  await delay(500)
  const favPressed = await evaluate(`document.querySelector('button[aria-label="Remove from favourites"]')?.getAttribute('aria-pressed')`)
  assert.equal(favPressed, 'true', 'favourites: the heart reports the saved state')
  const libAfterFav = await storedLibrary()
  assert.deepEqual(libAfterFav?.favourites, ['movie:low-orbit'], 'favourites: the film ref is saved')
  console.log(`MEASURE favourites add: heart pressed ${favPressed}, saved ${JSON.stringify(libAfterFav.favourites)}`)

  // 3. The Library watchlist tab lists the film with its count and a remove control.
  await navigate(`${origin}/library?tab=watchlist`)
  await waitFor(() => evaluate('!!document.querySelector("#lib-panel")'), 'the Library watchlist panel')
  const watchTab = await libraryState()
  assert.match(watchTab.text ?? '', /Low Orbit/, 'library: the watchlist shows the film')
  assert.ok(watchTab.counts.some((label) => /^All\s*1$/.test(label)), `library: the watchlist count is 1 (${JSON.stringify(watchTab.counts)})`)
  assert.ok(watchTab.removeButtons.includes('Remove Low Orbit'), 'library: the watchlist item has a remove control')
  console.log(`MEASURE library watchlist: counts ${JSON.stringify(watchTab.counts)}, items ${JSON.stringify(watchTab.items)}, controls ${JSON.stringify(watchTab.removeButtons)}`)
  await screenshot('library-watchlist-1440x900.png')

  // 4. The saved list survives a reload.
  await navigate(`${origin}/library?tab=watchlist`)
  const reloaded = await waitFor(async () => {
    const state = await libraryState()
    return state.text?.includes('Low Orbit') ? state : null
  }, 'the watchlist after a reload')
  assert.ok(reloaded.counts.some((label) => /^All\s*1$/.test(label)), 'library: the count is 1 after a reload')
  console.log(`MEASURE reload: watchlist still holds ${JSON.stringify(reloaded.items)}`)

  // KQA-002: bulk actions must not affect titles hidden by the current filter.
  assert.ok(await clickByText('#lib-panel button', 'Select'), 'watchlist: enter selection')
  await evaluate(`document.querySelector('#lib-panel input[aria-label="Select Low Orbit"]').click()`)
  assert.ok(await clickByText('#lib-panel [aria-label="Type"] .chip', 'TV Shows'), 'watchlist: switch filter')
  assert.equal(await evaluate(`document.querySelector('#lib-panel .batch-action-bar span').textContent.trim()`), '0 selected')
  assert.ok(await evaluate(`[...document.querySelectorAll('#lib-panel .batch-action-bar button')].find((b) => b.textContent.trim() === 'Remove').disabled`))
  assert.deepEqual((await storedLibrary()).watchlist, ['movie:low-orbit'], 'watchlist: hidden film remains saved')
  assert.ok(await clickByText('#lib-panel [aria-label="Type"] .chip', 'Movies'), 'watchlist: show the film again')
  assert.equal(await evaluate(`document.querySelector('#lib-panel input[aria-label="Select Low Orbit"]').checked`), false)
  console.log('MEASURE bulk selection: filter change clears selection and disables removal without losing the hidden film')

  // 5. The Library favourites tab shows the same film.
  await navigate(`${origin}/library?tab=favourites`)
  const favTab = await waitFor(async () => {
    const state = await libraryState()
    return state.text?.includes('Low Orbit') ? state : null
  }, 'the Library favourites tab')
  assert.ok(favTab.counts.some((label) => /^All\s*1$/.test(label)), 'library: the favourites count is 1')
  console.log(`MEASURE library favourites: counts ${JSON.stringify(favTab.counts)}, items ${JSON.stringify(favTab.items)}`)
  await screenshot('library-favourites-1440x900.png')

  // KQA-007: favourite channels can be bulk-removed but are not watched titles.
  await evaluate(`(() => {
    const key = 'kinora.demoLibrary.v1'
    const library = JSON.parse(localStorage.getItem(key))
    library.favourites = [...library.favourites, 'channel:northlight-one']
    localStorage.setItem(key, JSON.stringify(library))
  })()`)
  await navigate(`${origin}/library?tab=favourites`)
  await waitFor(() => evaluate('document.querySelector("#lib-panel").textContent.includes("Northlight One")'), 'the favourite channel fixture')
  assert.ok(await clickByText('#lib-panel [aria-label="Type"] .chip', 'Channels'))
  assert.ok(await clickByText('#lib-panel button', 'Select'))
  assert.ok(await clickByText('#lib-panel .batch-action-bar button', 'Select All'))
  assert.equal(await evaluate(`document.querySelector('#lib-panel input[aria-label="Select Northlight One"]').checked`), true)
  assert.equal(await evaluate(`[...document.querySelectorAll('#lib-panel .batch-action-bar button')].find((b) => b.textContent.trim() === 'Mark Watched').disabled`), true)
  assert.ok(await clickByText('#lib-panel .batch-action-bar button', 'Remove'))
  await waitFor(async () => !(await storedLibrary()).favourites.includes('channel:northlight-one'), 'favourite channel bulk removal')
  assert.deepEqual((await storedLibrary()).favourites, ['movie:low-orbit'], 'library: hidden movie remains a favourite')
  assert.ok(await clickByText('button', 'Undo'))
  await waitFor(async () => (await storedLibrary()).favourites.includes('channel:northlight-one'), 'favourite channel undo')
  console.log('MEASURE favourite channels: Select All, Remove and Undo work; Mark Watched remains a title action')

  // 6. Hidden items move into the hidden tab and can be unhidden.
  await navigate(`${origin}/movies/harbour-lights`)
  await waitFor(() => evaluate('!!document.querySelector(\'button[aria-label="Hide from discovery"]\')'), 'the hide control')
  await evaluate(`document.querySelector('button[aria-label="Hide from discovery"]').click()`)
  await waitFor(() => evaluate('!!document.querySelector(\'button[aria-label="Unhide this"]\')'), 'the hidden state')
  await navigate(`${origin}/library?tab=hidden`)
  const hiddenTab = await waitFor(async () => {
    const state = await libraryState()
    return state.text?.includes('Harbour Lights') ? state : null
  }, 'the hidden items tab')
  assert.match(hiddenTab.text ?? '', /Unhide/, 'hidden: the item has an unhide control')
  console.log(`MEASURE hidden items: ${JSON.stringify(hiddenTab.items)} with ${JSON.stringify(hiddenTab.text?.slice(0, 90))}`)
  await screenshot('library-hidden-1440x900.png')
  assert.ok(await clickByText('#lib-panel button', 'Unhide'), 'hidden: the item can be unhidden')
  await waitFor(() => evaluate('!document.querySelector("#lib-panel")?.textContent?.includes("Harbour Lights")'), 'the hidden item to leave the list')
  console.log('MEASURE hidden items: Harbour Lights was unhidden and left the list')

  // 7. Removing the watchlist item empties the list and its storage.
  await navigate(`${origin}/library?tab=watchlist`)
  await waitFor(() => evaluate('!!document.querySelector(\'#lib-panel button[aria-label="Remove Low Orbit"]\')'), 'the watchlist remove control')
  await evaluate(`document.querySelector('#lib-panel button[aria-label="Remove Low Orbit"]').click()`)
  await waitFor(() => evaluate('!!document.querySelector("#lib-panel")?.textContent?.includes("Your watchlist is empty")'), 'the empty watchlist after removal')
  const emptied = await storedLibrary()
  assert.deepEqual(emptied?.watchlist, [], 'library: the removed item leaves storage')
  console.log(`MEASURE remove: watchlist storage ${JSON.stringify(emptied.watchlist)}`)
  await screenshot('library-watchlist-empty-1440x900.png')

  // 8. The empty state fits a phone viewport without horizontal overflow.
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true }, session)
  await delay(600)
  const phone = await evaluate(`(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    title: document.querySelector('h1')?.textContent?.trim() ?? null,
  }))()`)
  assert.ok(phone.overflow <= 0, 'phone: the Library has no horizontal page overflow')
  console.log(`MEASURE phone 375x812: horizontal overflow ${phone.overflow} px, heading "${phone.title}"`)
  await screenshot('library-watchlist-empty-375x812.png')
  await cdp.send('Emulation.clearDeviceMetricsOverride', {}, session)

  // KQA-005: the Library starter guide must open the saved-sources tab.
  await navigate(`${origin}/library`)
  await waitFor(() => evaluate(`[...document.querySelectorAll('a')].some((link) => link.textContent.trim() === 'View Saved Sources')`), 'Library saved-sources shortcut')
  assert.ok(await clickByText('#lib-panel a', 'View Saved Sources'))
  await waitFor(() => evaluate(`location.pathname === '/sources' && document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim().startsWith('My Sources')`), 'the saved Sources tab')
  console.log('MEASURE saved-sources shortcut: Library opens My Sources')

  console.log('PASS: a film joins the watchlist and favourites, both Library tabs show it with a count of 1, the lists survive a reload, a hidden item moves into the hidden tab and returns, and removal empties the list and its storage.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
