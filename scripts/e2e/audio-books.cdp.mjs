#!/usr/bin/env node
// Real Chromium check for the audio screens and the Books shelf: the four audio
// hubs, opening a local text book, the bookshelf entry, reopening it from the
// shelf, removing it, and phone width. It drives Chrome over the DevTools
// protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4191)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9348)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-audio-books-cdp-profile'
const fixtureDir = process.env.KINORA_AUDIO_FIXTURES ?? '/tmp/kinora-audio-fixtures'
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR
  ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
  : path.join(root, '.local/v0.6.2-browser-evidence')

mkdirSync(evidenceDir, { recursive: true })
mkdirSync(fixtureDir, { recursive: true })

const paragraph = (id) => `${id}: This paragraph is synthetic fixture text for the bookshelf proof, and it has no publisher rights attached. It is long enough to fill a line at a desktop measure.`
const bookText = [
  'Chapter 1', '',
  ...[1, 2, 3, 4, 5].flatMap((index) => [paragraph(`SHELF-A-${index}`), '']),
  'Chapter 2', '',
  ...[1, 2, 3, 4, 5].flatMap((index) => [paragraph(`SHELF-B-${index}`), '']),
].join('\n')
const bookPath = path.join(fixtureDir, 'Shelf Proof Book.txt')
writeFileSync(bookPath, bookText)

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
  await cdp.send('DOM.enable', {}, session)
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

  const setFile = async (selector, filePath) => {
    const { root: documentNode } = await cdp.send('DOM.getDocument', { depth: -1 }, session)
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: documentNode.nodeId, selector }, session)
    assert.ok(nodeId, `the page has a file input matching ${selector}`)
    await cdp.send('DOM.setFileInputFiles', { nodeId, files: [filePath] }, session)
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

  await navigate(`${origin}/`)
  await seed()

  // 1. The four audio hubs.
  const hubs = []
  for (const route of ['music', 'radio', 'podcasts', 'audiobooks']) {
    await navigate(`${origin}/${route}`)
    const hub = await waitFor(() => evaluate(`(() => {
      const title = document.querySelector('.media-hero-title')?.textContent?.trim() ?? null
      const kicker = document.querySelector('.media-hero-kicker')?.textContent?.trim() ?? null
      const cards = document.querySelectorAll('.card').length
      const headings = [...document.querySelectorAll('h2, h3')].map((heading) => heading.textContent.trim()).filter(Boolean).slice(0, 4)
      return title ? { route: '${route}', title, kicker, cards, headings } : null
    })()`), `the ${route} hub`)
    hubs.push(hub)
    await screenshot(`audio-${route}-1440x900.png`)
  }
  for (const hub of hubs) {
    const sourceHeading = hub.headings.find((heading) => heading.startsWith('Discovery sources'))
    const match = sourceHeading?.match(/\((\d+)\)/)
    hub.sources = match ? Number(match[1]) : 0
  }
  console.log(`MEASURE audio hubs: ${JSON.stringify(hubs.map((hub) => ({ route: hub.route, title: hub.title, sources: hub.sources, cards: hub.cards })))}`)
  assert.ok(hubs.every((hub) => hub.title && hub.title.length > 3), 'audio: every hub names itself')
  assert.ok(hubs.every((hub) => hub.sources > 0), 'audio: every hub lists discovery sources')

  // 2. The Books shelf starts empty and takes a local text book.
  await navigate(`${origin}/books`)
  await waitFor(() => evaluate('!!document.querySelector(".books-hero input[type=file]")'), 'the Books file input')
  const before = await evaluate(`document.body.innerText.includes('My Bookshelf')`)
  assert.equal(before, false, 'books: the shelf starts empty')
  await setFile('.books-hero input[type=file]', bookPath)
  await waitFor(() => evaluate('document.querySelector("dialog.book-reader-overlay")?.open === true'), 'the reader to open')
  const opened = await evaluate(`(() => ({
    title: document.querySelector('dialog.book-reader-overlay [class*="title"]')?.textContent?.trim() ?? null,
    body: document.querySelector('dialog.book-reader-overlay')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 120) ?? null,
  }))()`)
  assert.match(opened.title ?? '', /Shelf Proof Book/, 'books: the reader names the opened book')
  console.log(`MEASURE open book: title "${opened.title}", text "${opened.body}"`)
  await evaluate(`document.querySelector('dialog.book-reader-overlay button[aria-label="Close reader"]').click()`)
  await waitFor(() => evaluate('document.querySelector("dialog.book-reader-overlay")?.open !== true'), 'the reader to close')

  // 3. The shelf lists the book and reopens it.
  const shelf = await waitFor(() => evaluate(`(() => {
    const text = document.body.innerText.match(/My Bookshelf \\((\\d+)\\)/)
    return text ? { count: Number(text[1]), text: document.body.innerText.split('My Bookshelf')[1]?.slice(0, 80) ?? null } : null
  })()`), 'the bookshelf entry')
  assert.equal(shelf.count, 1, 'books: the shelf holds one book')
  console.log(`MEASURE bookshelf: count ${shelf.count}, text "${shelf.text}"`)
  await screenshot('audio-books-shelf-1440x900.png')
  const reopened = await evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find((element) => element.textContent.trim().startsWith('Shelf Proof Book'))
    if (!button) return false
    button.click()
    return true
  })()`)
  assert.ok(reopened, 'books: the shelf entry is a button')
  await waitFor(() => evaluate('document.querySelector("dialog.book-reader-overlay")?.open === true'), 'the reader to reopen from the shelf')
  console.log('MEASURE reopen: the shelf entry opens the reader again')
  await evaluate(`document.querySelector('dialog.book-reader-overlay button[aria-label="Close reader"]').click()`)
  await waitFor(() => evaluate('document.querySelector("dialog.book-reader-overlay")?.open !== true'), 'the reader to close again')

  // 4. Removing the book clears the shelf.
  await evaluate(`document.querySelector('button[aria-label="Remove Shelf Proof Book from bookshelf"]')?.click()`)
  const removed = await waitFor(() => evaluate(`!document.body.innerText.includes('My Bookshelf')`), 'the shelf to empty')
  assert.ok(removed, 'books: removing the book clears the shelf')
  console.log('MEASURE remove: the shelf is empty again')
  await screenshot('audio-books-shelf-empty-1440x900.png')

  // 5. The Books screen at phone width.
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true }, session)
  await delay(700)
  const phone = await evaluate(`(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    hero: document.querySelector('.books-hero')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 80) ?? null,
  }))()`)
  assert.ok(phone.overflow <= 0, 'phone: the Books screen has no horizontal overflow')
  console.log(`MEASURE phone 375x812: horizontal overflow ${phone.overflow} px, hero "${phone.hero}"`)
  await screenshot('audio-books-phone-375x812.png')
  await cdp.send('Emulation.clearDeviceMetricsOverride', {}, session)

  console.log('PASS: the four audio hubs name themselves and list their discovery sources, a local text book opens in the reader, the shelf holds it, the shelf entry reopens it, and removing it clears the shelf.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
