#!/usr/bin/env node
// Real Chromium check for the Kinora Reader surface: opening a local text book,
// chapter navigation, the appearance controls (measure, margins, flow), in-book
// search, a paragraph bookmark, saved progress across a reload, the bookshelf
// entry, and hostile HTML text extraction. It drives Chrome over the DevTools
// protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4198)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9341)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-reader-cdp-profile'
const fixtureDir = process.env.KINORA_READER_FIXTURES ?? '/tmp/kinora-reader-fixtures'
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR
  ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
  : path.join(root, '.local/v0.6.2-browser-evidence')

mkdirSync(evidenceDir, { recursive: true })
mkdirSync(fixtureDir, { recursive: true })

const paragraph = (id, text) => `${id}: ${text} This paragraph is synthetic fixture text for the reader proof, and it has no publisher rights attached. It is long enough to fill a line and to make a scroll position meaningful at a desktop measure.`
const chapterBody = (name, marker) => {
  const lines = [`Chapter ${name}`, '']
  for (let index = 1; index <= 12; index += 1) {
    lines.push(paragraph(`${marker}-${index}`, `Sentence one for chapter ${name} paragraph ${index}.`), '')
  }
  return lines
}
const bookText = [
  ...chapterBody('1', 'ALPHA'),
  ...chapterBody('2', 'BRAVO'),
  ...chapterBody('3', 'CHARLIE'),
].join('\n').replace('CHARLIE-5: Sentence one for chapter 3 paragraph 5.', 'CHARLIE-5: Sentence one for chapter 3 paragraph 5. SENTINEL-LANTERN sits in this paragraph.')
const textPath = path.join(fixtureDir, 'Reader Proof Book.txt')
writeFileSync(textPath, bookText)

const hostilePath = path.join(fixtureDir, 'Hostile Sample.html')
writeFileSync(hostilePath, `<!doctype html>
<html><head><title>Hostile Sample</title></head>
<body>
<h1>Hostile Sample</h1>
<p>VISIBLE-PROSE opens the document.</p>
<iframe src="about:blank">HIDDEN-IFRAME</iframe>
<svg><text>HIDDEN-SVG</text></svg>
<canvas>HIDDEN-CANVAS</canvas>
<script>document.body.dataset.injected = 'yes'</script>
<p>SECOND-VISIBLE closes the document.</p>
</body></html>`)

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

const TOC = '[aria-label="Table of contents and bookmarks"]'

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
    await delay(600)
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

  const pressKey = async (key) => {
    const keyCode = key === 'Tab' ? 9 : key === 'Escape' ? 27 : undefined
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }, session)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }, session)
  }

  const readerState = () => evaluate(`(() => {
    const dialog = document.querySelector('dialog.book-reader-overlay')
    if (!dialog || !dialog.open) return null
    const article = dialog.querySelector('article[aria-current="page"]')
    const content = dialog.querySelector('.book-reader-content-wrap')
    return {
      title: dialog.querySelector('.book-reader-book-title')?.textContent?.trim() ?? null,
      author: dialog.querySelector('.book-reader-author')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
      chapter: article?.querySelector('h2')?.textContent?.trim() ?? null,
      paragraphs: article?.querySelectorAll('[data-reader-paragraph-index]').length ?? 0,
      wrapClass: content?.className ?? null,
      measureWidth: article ? getComputedStyle(article).maxWidth : null,
      contentsLabel: [...dialog.querySelectorAll('.book-reader-controls button')].map((button) => button.textContent.trim()).find((label) => label.startsWith('Contents')) ?? null,
      status: dialog.querySelector('.book-reader-status')?.textContent?.trim() ?? null,
    }
  })()`)

  const sentinelVisible = () => evaluate(`(() => {
    const dialog = document.querySelector('dialog.book-reader-overlay')
    const content = dialog?.querySelector('.book-reader-content-wrap')
    const target = [...(dialog?.querySelectorAll('[data-reader-paragraph-index]') ?? [])].find((element) => element.textContent.includes('SENTINEL-LANTERN'))
    if (!content || !target) return null
    const outer = content.getBoundingClientRect()
    const inner = target.getBoundingClientRect()
    return { top: Math.round(inner.top - outer.top), inView: inner.bottom > outer.top && inner.top < outer.bottom }
  })()`)

  const storedPrefs = () => evaluate(`(() => { try { return JSON.parse(localStorage.getItem('kinora.reader_prefs.v1.default') ?? 'null') } catch { return null } })()`)
  const storedProgress = () => evaluate(`(() => { try { return JSON.parse(localStorage.getItem('kinora.reading_progress.v1') ?? 'null') } catch { return null } })()`)
  const pressedInGroup = (group) => evaluate(`document.querySelector('[aria-label="${group}"] button[aria-pressed="true"]')?.textContent?.trim() ?? null`)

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

  await navigate(`${origin}/`)
  await seed()
  await navigate(`${origin}/books`)
  await waitFor(() => evaluate('!!document.querySelector(".books-hero input[type=file]")'), 'the Books hero file input')

  // 1. A local text book opens in the Reader with its three chapters.
  await setFile('.books-hero input[type=file]', textPath)
  await waitFor(() => evaluate('document.querySelector("dialog.book-reader-overlay")?.open === true'), 'the reader dialog')
  const opened = await readerState()
  assert.equal(opened.title, 'Reader Proof Book', 'reader: the book title is shown')
  assert.match(opened.author ?? '', /TXT/, 'reader: the format is named')
  assert.equal(opened.chapter, 'Chapter 1', 'reader: the first chapter opens')
  assert.match(opened.contentsLabel ?? '', /Contents \(3\)/, 'reader: the chapter count is 3')
  console.log(`MEASURE open: title "${opened.title}", chapter "${opened.chapter}", ${opened.paragraphs} paragraphs, "${opened.contentsLabel}"`)
  await screenshot('reader-open-1440x900.png')

  // 2. Appearance controls change the measure, margins and flow, and are saved.
  assert.ok(await clickByText('.book-reader-controls button', 'Appearance'), 'reader: the Appearance control opens')
  await waitFor(() => evaluate(`!!document.querySelector('[aria-label="Reading measure"]')`), 'the reading measure group')
  assert.ok(await clickByText('[aria-label="Reading measure"] button', 'Wide'), 'reader: the wide measure is selectable')
  assert.ok(await clickByText('[aria-label="Page margins"] button', 'Wide'), 'reader: the wide margin is selectable')
  assert.ok(await clickByText('[aria-label="Reading flow"] button', 'Continuous'), 'reader: continuous flow is selectable')
  await delay(400)
  const styled = await readerState()
  assert.match(styled.wrapClass ?? '', /margins-wide/, 'reader: the margin class is applied')
  assert.match(styled.wrapClass ?? '', /is-continuous/, 'reader: the continuous flow is applied')
  assert.equal(styled.measureWidth, '840px', 'reader: the wide measure sets an 840 px column')
  assert.equal(await pressedInGroup('Reading measure'), 'Wide', 'reader: the measure control reports its state')
  const savedPrefs = await storedPrefs()
  assert.deepEqual(
    { measure: savedPrefs?.measure, margins: savedPrefs?.margins, readingMode: savedPrefs?.readingMode },
    { measure: 'wide', margins: 'wide', readingMode: 'continuous' },
    'reader: appearance preferences are saved',
  )
  console.log(`MEASURE appearance: wrap "${styled.wrapClass}", column ${styled.measureWidth}, saved ${savedPrefs.measure}/${savedPrefs.margins}/${savedPrefs.readingMode}`)
  await screenshot('reader-appearance-wide-1440x900.png')

  // 3. Contents navigation moves to another chapter.
  assert.ok(await clickByText('.book-reader-controls button', 'Contents'), 'reader: the Contents control opens')
  await waitFor(() => evaluate(`!!document.querySelector('${TOC}')`), 'the contents panel')
  assert.ok(await clickByText(`${TOC} button`, '2. Chapter 2'), 'reader: chapter 2 is in the contents')
  await delay(500)
  const second = await readerState()
  assert.equal(second.chapter, 'Chapter 2', 'reader: contents navigation changes the chapter')
  console.log(`MEASURE contents: chapter "${second.chapter}" after a contents jump`)

  // 4. In-book search finds a paragraph in another chapter and opens it.
  assert.ok(await clickByText('.book-reader-controls button', 'Contents'), 'reader: the Contents control reopens')
  await waitFor(() => evaluate(`!!document.querySelector('${TOC}')`), 'the contents panel before a search')
  const searchInputFound = await evaluate(`(() => {
    const input = document.querySelector('input[aria-label="Search this book"]')
    if (!input) return false
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, 'SENTINEL-LANTERN')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  assert.equal(searchInputFound, true, 'reader: the in-book search field is present')
  await waitFor(() => evaluate(`[...document.querySelectorAll('${TOC} button')].some((button) => button.textContent.includes('Chapter 3'))`), 'the search result for chapter 3')
  const resultLabels = await evaluate(`[...document.querySelectorAll('${TOC} button')].map((button) => button.textContent.trim())`)
  assert.ok(await clickByText(`${TOC} button`, 'Chapter 3'), 'reader: the search result opens')
  await delay(600)
  const searched = await readerState()
  assert.equal(searched.chapter, 'Chapter 3', 'reader: the search jumps to the matching chapter')
  const sentinel = await waitFor(sentinelVisible, 'the sentinel paragraph')
  assert.equal(sentinel.inView, true, 'reader: the matching paragraph is in view')
  console.log(`MEASURE search: ${resultLabels.length} result(s) ${JSON.stringify(resultLabels)}, chapter "${searched.chapter}", sentinel ${sentinel.top} px below the content top`)

  // 5. A bookmark saves the paragraph and returns to it.
  assert.ok(await clickByText('.book-reader-controls button', 'Bookmark'), 'reader: the bookmark control works')
  await delay(300)
  const bookmarked = await readerState()
  assert.match(bookmarked.status ?? '', /Bookmarked Section 3, paragraph 5/, 'reader: the bookmark names its section and paragraph')
  assert.ok(await clickByText('.book-reader-controls button', 'Contents'), 'reader: contents reopens')
  await waitFor(() => evaluate(`!!document.querySelector('${TOC} button[aria-label^="Remove bookmark"]')`), 'the saved bookmark chip')
  const bookmarkLabel = await evaluate(`document.querySelector('${TOC} button[aria-label^="Remove bookmark"]')?.getAttribute('aria-label')`)
  await evaluate(`(() => {
    const input = document.querySelector('input[aria-label="Search this book"]')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, '')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await waitFor(() => evaluate(`[...document.querySelectorAll('${TOC} button')].some((button) => button.textContent.includes('1. Chapter 1'))`), 'the full contents again')
  assert.ok(await clickByText(`${TOC} button`, '1. Chapter 1'), 'reader: chapter 1 is reachable again')
  await delay(400)
  assert.equal((await readerState()).chapter, 'Chapter 1', 'reader: the reader moved away from the bookmark')
  assert.ok(await clickByText('.book-reader-controls button', 'Contents'), 'reader: contents reopens for the bookmark')
  await waitFor(() => evaluate(`!!document.querySelector('${TOC} button[aria-label^="Remove bookmark"]')`), 'the bookmark chip after navigation')
  assert.ok(await clickByText(`${TOC} button`, 'Section 3, paragraph 5'), 'reader: the bookmark chip is clickable')
  await delay(600)
  const returned = await readerState()
  assert.equal(returned.chapter, 'Chapter 3', 'reader: the bookmark returns to its chapter')
  const returnedSentinel = await waitFor(sentinelVisible, 'the bookmarked paragraph')
  assert.equal(returnedSentinel.inView, true, 'reader: the bookmark returns to its paragraph')
  console.log(`MEASURE bookmark: "${bookmarkLabel}", returned chapter "${returned.chapter}", paragraph ${returnedSentinel.top} px below the content top`)
  await screenshot('reader-bookmark-return-1440x900.png')

  // 6. Saved progress and appearance survive a reload.
  await evaluate(`document.querySelector('dialog.book-reader-overlay button[aria-label="Close reader"]').click()`)
  await waitFor(() => evaluate('document.querySelector("dialog.book-reader-overlay")?.open !== true'), 'the reader to close')
  const progressMap = await storedProgress()
  const progressEntry = Object.values(progressMap ?? {}).find((entry) => entry?.title === 'Reader Proof Book')
  assert.ok(progressEntry, 'reader: progress is saved for the book')
  assert.equal(progressEntry.chapterIndex, 2, 'reader: saved progress names the third chapter')
  assert.equal(progressEntry.paragraphIndex, 4, 'reader: saved progress names the fifth paragraph')
  await navigate(`${origin}/books`)
  await waitFor(() => evaluate('!!document.querySelector(".books-hero")'), 'the Books screen after reload')
  const shelfLabel = await evaluate(`[...document.querySelectorAll('.books-hero button')].map((button) => button.textContent.trim()).find((label) => label.includes('Reader Proof Book')) ?? null`)
  assert.ok(shelfLabel, 'bookshelf: the book is listed after a reload')
  console.log(`MEASURE bookshelf: "${shelfLabel}"`)
  const openedFromShelf = await evaluate(`(() => {
    const opener = [...document.querySelectorAll('.books-hero button')].find((button) => button.textContent.includes('Reader Proof Book'))
    if (!opener) return false
    opener.id = 'reader-focus-test-opener'
    opener.focus()
    const openerFocused = document.activeElement === opener
    opener.click()
    return openerFocused
  })()`)
  assert.equal(openedFromShelf, true, 'reader focus: the bookshelf opener is focused before opening')
  await waitFor(() => evaluate('document.querySelector("dialog.book-reader-overlay")?.open === true'), 'the reopened reader')
  assert.equal(await evaluate('document.activeElement?.getAttribute("aria-label")'), 'Reading content', 'reader focus: opening moves focus into the native dialog')
  const tabStops = await evaluate(`(() => {
    const dialog = document.querySelector('dialog.book-reader-overlay')
    return [...dialog.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex]')]
      .filter((node) => !node.matches(':disabled') && node.tabIndex >= 0 && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible')
      .length
  })()`)
  assert.ok(tabStops > 1, 'reader focus: visible controls are available for keyboard traversal')
  await evaluate(`(() => {
    const dialog = document.querySelector('dialog.book-reader-overlay')
    const last = [...dialog.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex]')]
      .filter((node) => !node.matches(':disabled') && node.tabIndex >= 0 && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible').at(-1)
    last?.focus()
  })()`)
  await pressKey('Tab')
  assert.equal(await evaluate('document.activeElement?.title'), 'Open a local CBZ, EPUB, PDF, TXT, Markdown, or HTML file', 'reader focus: Tab wraps from the last visible control to the first')
  await pressKey('Escape')
  await waitFor(() => evaluate('document.querySelector("dialog.book-reader-overlay")?.open !== true'), 'the Reader to close from Escape')
  assert.equal(await evaluate('document.activeElement?.id'), 'reader-focus-test-opener', 'reader focus: Escape restores the exact bookshelf opener')
  console.log('PASS browser focus: native dialog entry, last-to-first Tab wrap, Escape close, and exact opener restoration')
  await evaluate(`document.querySelector('#reader-focus-test-opener')?.click()`)
  await waitFor(() => evaluate('document.querySelector("dialog.book-reader-overlay")?.open === true'), 'the Reader reopened from its bookshelf opener')
  await delay(800)
  const resumed = await readerState()
  assert.equal(resumed.chapter, 'Chapter 3', 'resume: the saved chapter is restored')
  const resumedSentinel = await waitFor(sentinelVisible, 'the restored paragraph')
  assert.equal(resumedSentinel.inView, true, 'resume: the saved paragraph is restored')
  assert.ok(await clickByText('.book-reader-controls button', 'Appearance'), 'reader: appearance reopens after a reload')
  await waitFor(() => evaluate(`!!document.querySelector('[aria-label="Reading flow"] button[aria-pressed="true"]')`), 'the restored flow control')
  const restoredFlow = await pressedInGroup('Reading flow')
  const restoredMeasure = await pressedInGroup('Reading measure')
  assert.equal(restoredFlow, 'Continuous', 'resume: the continuous flow is restored')
  assert.equal(restoredMeasure, 'Wide', 'resume: the wide measure is restored')
  console.log(`MEASURE resume: chapter "${resumed.chapter}", paragraph ${resumedSentinel.top} px below the content top, flow ${restoredFlow}, measure ${restoredMeasure}`)
  await screenshot('reader-resume-1440x900.png')

  // 7. A hostile HTML book keeps its prose and drops iframe, SVG and canvas text.
  await setFile('dialog.book-reader-overlay input[type=file]', hostilePath)
  await waitFor(async () => (await evaluate('document.querySelector(".book-reader-book-title")?.textContent')) === 'Hostile Sample', 'the hostile book to open')
  await delay(400)
  const hostile = await evaluate(`(() => {
    const body = document.querySelector('dialog.book-reader-overlay .book-reader-text')
    if (!body) return null
    return {
      text: body.textContent.replace(/\\s+/g, ' ').trim(),
      embedded: body.querySelectorAll('iframe, svg, canvas, script, object, embed').length,
      injected: document.body.dataset.injected ?? null,
    }
  })()`)
  assert.match(hostile.text, /VISIBLE-PROSE/, 'hostile: the visible prose is kept')
  assert.match(hostile.text, /SECOND-VISIBLE/, 'hostile: the second visible paragraph is kept')
  assert.doesNotMatch(hostile.text, /HIDDEN-IFRAME|HIDDEN-SVG|HIDDEN-CANVAS/, 'hostile: embedded fallback text is dropped')
  assert.equal(hostile.embedded, 0, 'hostile: no embedded element is rendered in the reading text')
  console.log(`MEASURE hostile html: ${hostile.text.length} characters of prose, ${hostile.embedded} embedded elements, injected dataset ${hostile.injected}`)
  await screenshot('reader-hostile-html-1440x900.png')

  // 8. The reader fits a phone viewport without horizontal page overflow.
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true }, session)
  await delay(600)
  const phone = await evaluate(`(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    readerWidth: Math.round(document.querySelector('dialog.book-reader-overlay .book-reader-content-wrap')?.getBoundingClientRect().width ?? 0),
  }))()`)
  assert.ok(phone.overflow <= 0, 'phone: the reader has no horizontal page overflow')
  console.log(`MEASURE phone 375x812: horizontal overflow ${phone.overflow} px, reader width ${phone.readerWidth} px`)
  await screenshot('reader-hostile-html-375x812.png')
  await cdp.send('Emulation.clearDeviceMetricsOverride', {}, session)

  console.log('PASS: a local text book opens with three chapters, appearance settings and continuous flow are saved, contents and in-book search reach a paragraph, a bookmark returns to it, progress and appearance survive a reload, and hostile HTML keeps its prose without its embedded text.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
