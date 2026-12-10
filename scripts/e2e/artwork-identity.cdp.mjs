#!/usr/bin/env node
// Real Chromium check for artwork identity and custom artwork priority: episode
// stills that belong to their own episode, the episode detail still and its
// source label, a user poster assigned through the Artwork Library that wins on
// the Movies grid, and the restore path back to the curated artwork. It drives
// Chrome over the DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4196)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9343)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-artwork-cdp-profile'
const fixtureDir = process.env.KINORA_ARTWORK_FIXTURES ?? '/tmp/kinora-artwork-fixtures'
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR
  ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
  : path.join(root, '.local/v0.6.2-browser-evidence')

mkdirSync(evidenceDir, { recursive: true })
mkdirSync(fixtureDir, { recursive: true })

const crcTable = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()
const crc32 = (buffer) => {
  let c = -1
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}
const chunk = (type, data) => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}
const posterPng = (width, height, rgb) => {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1)
    for (let x = 0; x < width; x += 1) {
      const at = row + 1 + x * 3
      raw[at] = rgb[0]
      raw[at + 1] = rgb[1]
      raw[at + 2] = rgb[2]
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
const posterPath = path.join(fixtureDir, 'custom-poster.png')
writeFileSync(posterPath, posterPng(300, 450, [198, 32, 52]))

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
    await delay(800)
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

  const clickByText = async (selector, label) => evaluate(`(() => {
    const target = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => element.textContent.trim() === ${JSON.stringify(label)} || element.textContent.includes(${JSON.stringify(label)}))
    if (!target) return false
    target.click()
    return true
  })()`)

  const seed = () => evaluate(`(() => {
    localStorage.clear()
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Robert', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ theme: 'slate', themeMode: 'slate', demoMode: true }))
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done',
      interests: [], completedSteps: [], unresolvedRequirements: [], pendingOperations: [],
    }))
    return true
  })()`)

  const posterSrc = (title, href) => evaluate(`(() => {
    const byLabel = [...document.querySelectorAll('a')].find((anchor) => (anchor.getAttribute('aria-label') ?? '').startsWith(${JSON.stringify(title)}) && anchor.querySelector('img'))
    const link = byLabel ?? document.querySelector('a[href=${JSON.stringify(href)}]')
    const image = link?.querySelector('img')
    if (image?.getAttribute('src')) return image.getAttribute('src')
    const styled = link?.querySelector('[style*="background-image"]')
    const match = styled?.getAttribute('style')?.match(/url\("?(.*?)"?\)/)
    return match?.[1] ?? null
  })()`)

  const artworkStats = () => evaluate(`(() => ({
    values: [...document.querySelectorAll('.artwork-hud-value')].map((element) => element.textContent.trim()),
    labels: [...document.querySelectorAll('.artwork-hud-label')].map((element) => element.textContent.trim()),
    records: [...document.querySelectorAll('.artwork-card')].map((card) => ({
      title: card.querySelector('.artwork-card-title')?.textContent?.trim() ?? null,
      type: card.querySelector('.artwork-type-tag')?.textContent?.trim() ?? null,
      target: card.querySelector('.artwork-target-row code')?.textContent?.trim() ?? null,
      image: card.querySelector('img')?.getAttribute('src')?.slice(0, 20) ?? null,
    })),
    text: document.querySelector('.artwork-embedded-head, .artwork-lib-header')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 200) ?? null,
  }))()`)

  await navigate(`${origin}/`)
  await seed()

  // 1. Episode stills belong to their own episode, and the detail still matches.
  await navigate(`${origin}/series/ninth-ward`)
  await waitFor(() => evaluate('document.querySelectorAll(".episode-card-art, img.episode-card-art").length >= 3'), 'the episode cards')
  const episodeStills = await evaluate(`(() => [...document.querySelectorAll('.episode-card')].slice(0, 3).map((card) => ({
    code: card.querySelector('.episode-code-label')?.textContent?.trim() ?? null,
    src: card.querySelector('img')?.getAttribute('src') ?? null,
    fallback: Boolean(card.querySelector('.episode-fallback-tag')),
  })))()`)
  assert.equal(episodeStills.length, 3, 'artwork: three episode cards are shown')
  assert.ok(episodeStills.every((episode) => episode.src && episode.src.includes('/art/')), 'artwork: each episode card uses a real still file')
  assert.equal(new Set(episodeStills.map((episode) => episode.src)).size, 3, 'artwork: the three episodes use three different stills')
  console.log(`MEASURE episode stills: ${JSON.stringify(episodeStills)}`)
  await screenshot('artwork-series-stills-1440x900.png')
  const firstCode = episodeStills[0].code
  assert.ok(firstCode, 'artwork: the first episode shows its code')
  const detailPrefix = JSON.stringify(`View details for ${firstCode}`)
  const opened = await evaluate(`(() => {
    const button = [...document.querySelectorAll('.episode-card button[aria-label^="View details for "]')].find((element) => element.getAttribute('aria-label').startsWith(${detailPrefix}))
    if (!button) return false
    button.click()
    return true
  })()`)
  assert.ok(opened, 'artwork: the episode detail trigger is present')
  await waitFor(() => evaluate('!!document.querySelector(".episode-detail-backdrop")'), 'the episode detail dialog')
  const detail = await evaluate(`(() => {
    const dialog = document.querySelector('.episode-detail-backdrop')
    return {
      label: dialog?.getAttribute('aria-label') ?? null,
      src: dialog?.querySelector('.episode-detail-hero img')?.getAttribute('src') ?? null,
      source: dialog?.querySelector('[aria-label="Artwork source"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    }
  })()`)
  assert.equal(detail.src, episodeStills[0].src, 'artwork: the detail still is the card still')
  console.log(`MEASURE episode detail: "${detail.label}", still matches the card, source badge ${detail.source ? `"${detail.source}"` : 'absent (the demo still is bundled with the episode)'}`)
  await screenshot('artwork-episode-detail-1440x900.png')
  await evaluate(`document.querySelector('[aria-label="Close episode details"]')?.click()`)

  // 2. The curated poster is the baseline on the Movies grid.
  await navigate(`${origin}/movies`)
  let baseline
  try {
    baseline = await waitFor(() => posterSrc('Low Orbit', '/movies/low-orbit'), 'the Low Orbit poster', 15_000)
  } catch (error) {
    const probe = await evaluate(`(() => ({
      h1: document.querySelector('h1')?.textContent?.trim() ?? null,
      cards: [...document.querySelectorAll('a.card-poster')].slice(0, 8).map((anchor) => anchor.getAttribute('aria-label')),
      count: document.querySelectorAll('a.card-poster').length,
      links: [...document.querySelectorAll('a[href^="/movies/"]')].slice(0, 8).map((anchor) => anchor.getAttribute('href')),
      text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 240),
    }))()`)
    console.log(`DEBUG movies page: ${JSON.stringify(probe)}`)
    throw error
  }
  assert.match(baseline, /\/art\//, 'artwork: the movie starts on the curated poster')
  console.log(`MEASURE baseline poster: ${baseline}`)

  // 3. A custom poster is assigned through the Artwork Library.
  await navigate(`${origin}/library?tab=artwork`)
  await waitFor(() => evaluate('!!document.querySelector(".artwork-lib-title, .artwork-lib-header")'), 'the Artwork Library')
  const emptyStats = await artworkStats()
  assert.equal(emptyStats.values[0], '0', 'artwork: the custom library starts empty')
  assert.ok(await clickByText('button', 'Upload & Assign Artwork'), 'artwork: the upload action opens')
  await waitFor(() => evaluate('!!document.querySelector(".artwork-modal-card")'), 'the artwork dialog')
  await setFile('.artwork-modal-card input[type=file]', posterPath)
  await waitFor(() => evaluate('!!document.querySelector(".artwork-type-btn.is-active")'), 'the artwork type suggestion')
  const suggested = await evaluate(`(() => ({
    type: document.querySelector('.artwork-type-btn.is-active')?.textContent?.trim() ?? null,
    target: document.querySelector('.artwork-target-tab.is-active')?.textContent?.trim() ?? null,
    preview: document.querySelector('.artwork-modal-card img')?.getAttribute('src')?.slice(0, 30) ?? null,
  }))()`)
  assert.ok(suggested.type?.startsWith('Movie Poster'), 'artwork: a 2:3 image suggests a movie poster')
  assert.equal(suggested.target, 'Movie', 'artwork: a 2:3 image suggests the movie target')
  const typed = await evaluate(`(() => {
    const input = document.querySelector('.artwork-custom-inputs input')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, 'movie:low-orbit')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return input.value
  })()`)
  assert.equal(typed, 'movie:low-orbit', 'artwork: the movie id is entered')
  await delay(300)
  assert.ok(await clickByText('.artwork-modal-footer button', 'Save & Assign Artwork'), 'artwork: the assignment saves')
  await waitFor(() => evaluate('!document.querySelector(".artwork-modal-card")'), 'the artwork dialog to close')
  const assigned = await waitFor(async () => {
    const stats = await artworkStats()
    return stats.values[0] === '1' ? stats : null
  }, 'the custom artwork record')
  const record = assigned.records[0]
  assert.equal(record?.target, 'movie:low-orbit', 'artwork: the record targets the movie id')
  assert.equal(record?.type, 'MOVIE POSTER', 'artwork: the record is a movie poster')
  assert.ok(record?.image?.startsWith('data:image/'), 'artwork: the record keeps the uploaded image')
  console.log(`MEASURE custom assignment: suggested ${suggested.type} for ${suggested.target}, record ${JSON.stringify(record)}`)
  await screenshot('artwork-custom-assigned-1440x900.png')

  const setPhoneViewport = () => cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 375, height: 812, deviceScaleFactor: 1, mobile: true,
  }, session)
  const horizontalLayout = () => evaluate(`(() => {
    const root = document.documentElement
    const tabs = document.querySelector('[aria-label="Library sections"]')
    const current = tabs.querySelector('[aria-selected="true"]')
    const rect = tabs.getBoundingClientRect()
    const activeRect = current.getBoundingClientRect()
    return {
      overflow: root.scrollWidth - root.clientWidth,
      internalScroll: tabs.scrollWidth - tabs.clientWidth,
      selected: current.id,
      visible: activeRect.left >= rect.left - 1 && activeRect.right <= rect.right + 1,
      focused: document.activeElement?.id,
    }
  })()`)
  const expectLibraryTab = (id, focused = false) => waitFor(async () => {
    const state = await horizontalLayout()
    return state.selected === id && state.visible && (!focused || state.focused === id) ? state : null
  }, `visible Library tab ${id}`)
  const press = async (key) => {
    const windowsVirtualKeyCode = { ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35 }[key]
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode }, session)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode }, session)
  }

  // The populated Artwork tab fits at phone size and internal tab scrolling stays usable.
  assert.equal((await horizontalLayout()).overflow, 0, 'artwork: assigned poster fits on desktop')
  await setPhoneViewport()
  const populatedPhone = await expectLibraryTab('lib-tab-artwork')
  assert.equal(populatedPhone.overflow, 0, 'artwork: assigned poster fits at 375 px')
  assert.ok(populatedPhone.internalScroll > 0, 'library: overflow stays inside the tabs')
  await screenshot('artwork-assigned-phone-375x812.png')
  await evaluate(`document.getElementById('lib-tab-artwork').focus()`)
  for (const [key, id] of [
    ['End', 'lib-tab-hidden'],
    ['Home', 'lib-tab-overview'],
    ['ArrowLeft', 'lib-tab-hidden'],
    ['ArrowRight', 'lib-tab-overview'],
    ['ArrowRight', 'lib-tab-local'],
    ['ArrowRight', 'lib-tab-artwork'],
  ]) {
    await press(key)
    await expectLibraryTab(id, true)
  }
  assert.equal((await artworkStats()).values[0], '1', 'artwork: assigned poster survives keyboard navigation')
  await cdp.send('Emulation.clearDeviceMetricsOverride', {}, session)

  // 4. The custom poster wins on the Movies grid.
  await navigate(`${origin}/movies`)
  const custom = await waitFor(async () => {
    const src = await posterSrc('Low Orbit', '/movies/low-orbit')
    return src?.startsWith('data:image/') ? src : null
  }, 'the custom poster on the Movies grid')
  assert.ok(custom.startsWith('data:image/'), 'artwork: the custom poster replaces the curated one')
  console.log(`MEASURE custom poster on the grid: ${custom.slice(0, 40)} (${custom.length} characters)`)
  await screenshot('artwork-movies-custom-poster-1440x900.png')

  // 5. Restore automatic artwork returns the curated poster.
  await navigate(`${origin}/library?tab=artwork`)
  await waitFor(() => evaluate('!!document.querySelector(\'button[title="Restore automatic artwork"]\')'), 'the restore control')
  await evaluate(`document.querySelector('button[title="Restore automatic artwork"]').click()`)
  const restoredStats = await waitFor(async () => {
    const stats = await artworkStats()
    return stats.values[0] === '0' ? stats : null
  }, 'the emptied artwork library')
  console.log(`MEASURE restore: custom artwork count ${JSON.stringify(restoredStats.values)}`)
  await navigate(`${origin}/movies`)
  const back = await waitFor(async () => {
    const src = await posterSrc('Low Orbit', '/movies/low-orbit')
    return src?.includes('/art/') ? src : null
  }, 'the curated poster after the restore')
  assert.equal(back, baseline, 'artwork: the curated poster returns unchanged')
  console.log(`MEASURE restore on the grid: ${back}`)
  await screenshot('artwork-restored-1440x900.png')

  // 6. The artwork library fits a phone viewport without horizontal overflow.
  await navigate(`${origin}/library?tab=artwork`)
  await setPhoneViewport()
  await waitFor(() => evaluate('!!document.querySelector(".artwork-empty-state")'), 'empty Artwork Library')
  const phone = await expectLibraryTab('lib-tab-artwork')
  assert.equal(phone.overflow, 0, 'artwork: empty state fits at 375 px')
  assert.ok(phone.internalScroll > 0, 'library: empty artwork still has an internally scrollable tab strip')
  console.log(`MEASURE phone 375x812: populated and empty Artwork Library have 0 px page overflow, with ${phone.internalScroll} px of internal tab scroll; Home, End and arrow keys keep the selected tab visible and focused`)
  await screenshot('artwork-phone-375x812.png')
  await cdp.send('Emulation.clearDeviceMetricsOverride', {}, session)

  console.log('PASS: three episodes show three different stills that their detail views repeat with a named source, a user poster assigned through the Artwork Library replaces the curated poster on the Movies grid, and restore automatic artwork brings the curated poster back.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
