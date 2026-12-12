#!/usr/bin/env node
// Real Chromium check for the Help and Learning Centre and the guided tour support flow.
// It searches Help, opens guidance, starts and resumes a tour from Help, pauses it with
// Escape, ends it, checks focus return, and reads the diagnostic report payload.
// Drives Chrome over the DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4195)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9335)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-help-cdp-profile'
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR
  ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
  : path.join(root, '.local/v0.6.2-browser-evidence')
const progressKey = 'kinora.guided_tour.v2.default.getting-started'

assert.ok(existsSync(path.join(root, 'dist/index.html')), 'Run npm run build first')
mkdirSync(evidenceDir, { recursive: true })

const VIEWPORTS = [
  { label: '1440x900', width: 1440, height: 900, dpr: 1 },
  { label: '1024x768', width: 1024, height: 768, dpr: 1 },
  { label: '720x450', width: 720, height: 450, dpr: 2 },
  { label: '375x812', width: 375, height: 812, dpr: 2 },
]

const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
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
  const eventHandlers = new Map()
  ws.onmessage = (message) => {
    const data = JSON.parse(message.data)
    if (typeof data.id === 'number' && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id)
      pending.delete(data.id)
      if (data.error) reject(new Error(`${data.error.message} (${data.error.code})`))
      else resolve(data.result)
      return
    }
    const handlers = eventHandlers.get(data.method) ?? []
    for (const handler of handlers) handler(data.params)
  }
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
  const on = (method, handler) => {
    eventHandlers.set(method, [...(eventHandlers.get(method) ?? []), handler])
  }
  return { ws, send, on }
}

async function waitFor(check, label, timeoutMs = 20_000) {
  const started = Date.now()
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}`)
    await delay(120)
  }
}

let cdp
let session
const errors = []

try {
  await waitFor(async () => fetch(origin).then((response) => response.ok, () => false), 'production preview')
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

  cdp.on('Runtime.exceptionThrown', (params) => errors.push(`exception: ${params.exceptionDetails?.text ?? 'unknown'}`))
  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error') errors.push(`console.error: ${params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`)
  })

  await cdp.send('Page.enable', {}, session)
  await cdp.send('Runtime.enable', {}, session)

  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session)
    if (result.exceptionDetails) throw new Error(`Evaluate failed: ${result.exceptionDetails.text} ${JSON.stringify(result.exceptionDetails.exception?.description ?? '')}`)
    return result.result.value
  }

  const navigate = async (url) => {
    await cdp.send('Page.navigate', { url }, session)
    await waitFor(() => evaluate('document.readyState === "complete"'), `load of ${url}`)
    await delay(200)
  }

  const key = async (name, code, virtualKeyCode, modifiers = 0) => {
    const base = { key: name, code, windowsVirtualKeyCode: virtualKeyCode, nativeVirtualKeyCode: virtualKeyCode, modifiers }
    await cdp.send('Input.dispatchKeyEvent', { type: name === 'Enter' ? 'keyDown' : 'rawKeyDown', ...base, ...(name === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}) }, session)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, session)
    await delay(90)
  }

  const type = async (text) => {
    await cdp.send('Input.insertText', { text }, session)
    await delay(180)
  }

  const screenshot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session)
    writeFileSync(path.join(evidenceDir, name), Buffer.from(data, 'base64'))
  }

  const setViewport = async ({ width, height, dpr }) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: width < 600 }, session)
    await delay(250)
  }

  const seed = async () => {
    await evaluate(`(() => {
      localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
        version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv'],
        completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: [],
        startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
      }))
      localStorage.setItem('kinora.prefs.v2', JSON.stringify({ demoMode: true }))
      localStorage.setItem('kinora.profiles.v1', JSON.stringify([
        { id: 'default', name: 'Robert', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
      ]))
      localStorage.setItem('kinora.active_profile.v1', 'default')
      localStorage.removeItem('${progressKey}')
      return true
    })()`)
  }

  const helpState = () => evaluate(`(() => {
    const articles = [...document.querySelectorAll('.help-article')]
    const input = document.querySelector('#help-centre-search')
    const label = input ? document.querySelector('label[for="help-centre-search"]') : null
    return {
      articleCount: articles.length,
      groups: [...document.querySelectorAll('.help-centre-section-title')].map((item) => item.textContent?.trim()),
      status: document.querySelector('.help-centre-result-count')?.textContent?.trim(),
      statusLive: document.querySelector('.help-centre-result-count')?.getAttribute('aria-live'),
      empty: document.querySelector('.help-centre-empty')?.textContent?.trim() ?? null,
      clear: [...document.querySelectorAll('button')].some((button) => button.textContent?.trim() === 'Clear search'),
      searchLabel: label?.textContent?.trim(),
      searchValue: input?.value ?? null,
      pageWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      clippedArticles: articles.filter((article) => article.getBoundingClientRect().right > window.innerWidth + 0.5).length,
      tourButtons: [...document.querySelectorAll('button')].filter((button) => button.textContent?.trim() === 'Start or resume the tour').length,
      prerequisite: document.querySelector('.help-tour-prerequisite')?.textContent?.trim() ?? null,
    }
  })()`)

  const tourState = () => evaluate(`(() => {
    const callout = document.querySelector('[data-material-surface="tourGuidance"]')
    const active = document.activeElement
    const rect = callout?.getBoundingClientRect()
    const targetRect = active?.getBoundingClientRect()
    const hit = targetRect ? document.elementFromPoint(targetRect.left + targetRect.width / 2, targetRect.top + targetRect.height / 2) : null
    return {
      present: Boolean(callout),
      progress: document.querySelector('[aria-label="Tour progress"]')?.getAttribute('aria-valuenow') ?? null,
      text: callout?.textContent ?? '',
      label: callout?.getAttribute('aria-label') ?? null,
      withinViewport: rect ? rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight : false,
      spotlight: Boolean(document.querySelector('[data-tour-spotlight]')),
      focusTag: active?.tagName ?? null,
      focusId: active?.id ?? null,
      focusTour: active?.getAttribute?.('data-tour') ?? null,
      targetVisible: targetRect ? targetRect.width > 0 && targetRect.height > 0 && targetRect.top >= 0 && targetRect.bottom <= window.innerHeight : false,
      targetClickable: Boolean(hit && active?.contains(hit)),
      pageWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      bodyOverflow: document.body.style.overflow,
    }
  })()`)

  const startTour = async () => {
    const started = await evaluate(`(() => {
      const article = [...document.querySelectorAll('.help-article')].find((item) => item.querySelector('h3')?.textContent === 'Guided tour: getting started')
      const button = article ? [...article.querySelectorAll('button')].find((item) => item.textContent?.includes('Start or resume the tour')) : null
      if (!button) return false
      button.focus()
      return document.activeElement === button
    })()`)
    assert.ok(started, 'the getting started tour action takes keyboard focus')
    await key('Enter', 'Enter', 13)
    await waitFor(() => evaluate('!!document.querySelector(\'[data-material-surface="tourGuidance"]\')'), 'guided tour callout')
    await delay(300)
  }

  const openHelp = async () => {
    await navigate(`${origin}/help`)
    await waitFor(() => evaluate('!!document.querySelector(".help-article")'), 'Help articles')
  }

  await setViewport(VIEWPORTS[0])
  await navigate(`${origin}/`)
  await seed()
  await openHelp()

  // Baseline Help content
  const baseline = await helpState()
  assert.ok(baseline.articleCount === 23, `Help lists 23 articles (found ${baseline.articleCount})`)
  assert.deepEqual(baseline.groups, ['Basics', 'Media', 'Personalisation', 'Discover', 'Data and privacy'], `Help groups follow article order (${baseline.groups.join(', ')})`)
  assert.equal(baseline.status, '23 guides found', 'Help announces the full result count')
  assert.equal(baseline.statusLive, 'polite', 'the result count is a live region')
  assert.equal(baseline.searchLabel, 'Search Help and Learning', 'the search field has a visible label')
  assert.equal(baseline.tourButtons, 4, 'completed setup offers all four tours')
  assert.equal(baseline.prerequisite, null, 'a completed setup shows no tour prerequisite')
  assert.ok(baseline.pageWidth <= baseline.viewportWidth, 'Help does not overflow the page')
  console.log(`MEASURE 1440x900 Help: ${baseline.articleCount} articles, ${baseline.groups.length} groups, status "${baseline.status}", page ${baseline.pageWidth}/${baseline.viewportWidth}px`)

  // Real typing into the search field
  await evaluate('document.querySelector("#help-centre-search").focus()')
  await type('xmltv guide')
  const filtered = await helpState()
  assert.equal(filtered.status, '1 guide found', 'a search narrows the count')
  assert.equal(filtered.articleCount, 1, 'a search narrows the article list')
  assert.ok((await evaluate('document.querySelector(".help-article h3")?.textContent')) === 'Live TV and guides', 'the matching guide is the Live TV article')
  assert.ok(filtered.clear, 'the Clear search control appears with a query')
  await key('Tab', 'Tab', 9)
  assert.ok(await evaluate('document.activeElement.textContent?.includes("Clear search")'), 'Tab moves from search to Clear search')

  await evaluate('document.querySelector("#help-centre-search").focus()')
  await type(' nothing')
  const empty = await helpState()
  assert.equal(empty.articleCount, 0, 'an unmatched search shows no article')
  assert.equal(empty.status, '0 guides found', 'an unmatched search announces zero guides')
  assert.ok(empty.empty?.startsWith('No guides match that search'), 'an unmatched search explains the empty state')

  await evaluate('(() => { const button = [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Clear search"); button.click(); return true })()')
  await waitFor(() => evaluate('document.querySelector(".help-centre-result-count")?.textContent?.includes("23 guides found")'), 'Clear search to restore every article')
  const cleared = await helpState()
  assert.equal(cleared.articleCount, 23, 'Clear search restores every article')
  assert.equal(cleared.searchValue, '', 'Clear search empties the field')
  await screenshot('help-tour-1440x900.png')

  // Start the getting started tour from Help
  await startTour()
  await waitFor(() => evaluate('location.pathname === "/"'), 'tour route to Home')
  await waitFor(() => evaluate('["nav-sources", "nav-toggle"].includes(document.activeElement?.getAttribute("data-tour"))'), 'tour focus on a navigation control')
  const atHome = await tourState()
  assert.equal(atHome.progress, '1', 'the tour starts at step 1')
  assert.ok(atHome.present && atHome.spotlight, 'the tour shows guidance and a spotlight')
  assert.ok(atHome.withinViewport, 'the guidance panel stays inside the viewport')
  assert.ok(atHome.pageWidth <= atHome.viewportWidth, 'the tour adds no page overflow')
  assert.ok(['nav-sources', 'nav-toggle'].includes(atHome.focusTour), `the tour focuses a real Sources navigation control (${atHome.focusTour})`)
  assert.ok(atHome.targetClickable, 'the guidance panel does not cover the tour target')

  // Activating the highlighted control advances to the real Add Source step
  await key('Enter', 'Enter', 13)
  if (atHome.focusTour === 'nav-toggle') {
    await waitFor(() => evaluate('document.activeElement?.getAttribute("data-tour") === "nav-sources"'), 'tour focus on Sources in the open drawer')
    await key('Enter', 'Enter', 13)
  }
  await waitFor(() => evaluate('location.pathname === "/sources"'), 'tour route to Sources')
  await delay(300)
  const atSources = await tourState()
  assert.equal(atSources.progress, '2', 'activating the target advances one step')
  assert.equal(atSources.focusTour, 'source-add', 'the tour focuses the Add Source control')
  assert.ok(atSources.withinViewport && atSources.targetClickable, 'the Add Source step keeps its guidance clear of the target')
  console.log(`MEASURE tour: step 1 at Home focus ${atHome.focusTour}, step ${atSources.progress} at Sources focus ${atSources.focusTour}, callout inside ${atSources.withinViewport}, page ${atSources.pageWidth}/${atSources.viewportWidth}px`)

  await key('Escape', 'Escape', 27)
  await waitFor(() => evaluate('!document.querySelector(\'[data-material-surface="tourGuidance"]\')'), 'tour callout to close')
  await delay(250)
  const paused = await evaluate(`JSON.parse(localStorage.getItem('${progressKey}') ?? 'null')`)
  assert.equal(paused?.status, 'paused', 'Escape saves a paused tour')
  assert.equal(paused?.stepId, 'add-source', 'Escape saves the current step id')
  assert.equal(await evaluate('document.activeElement.id'), 'main', 'Escape returns keyboard focus to the main region')

  // Resume from Help after a page reload, then end the tour
  await openHelp()
  await startTour()
  await waitFor(() => evaluate('location.pathname === "/sources"'), 'resumed tour route to Sources')
  const resumed = await tourState()
  assert.equal(resumed.progress, '2', 'Help resumes the saved step after reload')
  await evaluate('(() => { const button = [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === "End tour"); button.click(); return true })()')
  await waitFor(() => evaluate('!document.querySelector(\'[data-material-surface="tourGuidance"]\')'), 'tour to end')
  await delay(250)
  const dismissed = await evaluate(`JSON.parse(localStorage.getItem('${progressKey}') ?? 'null')`)
  assert.equal(dismissed?.status, 'dismissed', 'End tour saves a dismissed status')
  assert.equal(await evaluate('document.activeElement.id'), 'main', 'End tour returns keyboard focus to the main region')

  // Without completed setup, Help states the tour prerequisite instead of a dead action
  await evaluate('localStorage.removeItem("kinora.onboarding.v2")')
  await openHelp()
  const gate = await helpState()
  assert.ok(gate.prerequisite?.startsWith('Complete or defer setup before starting this tour'), 'Help explains the setup prerequisite')
  assert.equal(gate.tourButtons, 0, 'Help does not offer a tour before setup is complete')
  await evaluate(`(() => { const heading = [...document.querySelectorAll('.help-centre-section-title')].find((item) => item.textContent === 'Discover'); heading.scrollIntoView({ block: 'start' }); return true })()`)
  await delay(300)
  await screenshot('help-tour-prerequisite-1440x900.png')

  // Each viewport keeps Help readable and the tour anchored
  await evaluate(`localStorage.setItem('kinora.onboarding.v2', JSON.stringify({ version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv'], completedSteps: [], pendingOperations: [], unresolvedRequirements: [], startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false }))`)
  for (const viewport of VIEWPORTS.slice(1)) {
    await setViewport(viewport)
    await openHelp()
    const state = await helpState()
    assert.equal(state.articleCount, 23, `${viewport.label}: Help keeps every article`)
    assert.ok(state.pageWidth <= state.viewportWidth, `${viewport.label}: Help adds no horizontal overflow`)
    assert.equal(state.clippedArticles, 0, `${viewport.label}: no Help article is clipped`)
    await screenshot(`help-centre-${viewport.label}.png`)

    await startTour()
    const tour = await tourState()
    assert.ok(tour.present, `${viewport.label}: the tour opens from Help`)
    assert.ok(tour.withinViewport, `${viewport.label}: the guidance panel stays inside the viewport`)
    assert.ok(tour.targetVisible, `${viewport.label}: the tour target stays visible`)
    assert.ok(tour.pageWidth <= tour.viewportWidth, `${viewport.label}: the tour adds no horizontal overflow`)
    await screenshot(`guided-tour-${viewport.label}.png`)
    console.log(`MEASURE ${viewport.label}: Help ${state.articleCount} articles, page ${state.pageWidth}/${state.viewportWidth}px, clipped ${state.clippedArticles}; tour callout inside ${tour.withinViewport}, target visible ${tour.targetVisible}`)
    await key('Escape', 'Escape', 27)
    await waitFor(() => evaluate('!document.querySelector(\'[data-material-surface="tourGuidance"]\')'), `${viewport.label}: tour to close`)
    await evaluate(`localStorage.removeItem('${progressKey}')`)
  }

  // The troubleshooting article opens the real diagnostic export
  await setViewport(VIEWPORTS[0])
  await openHelp()
  await evaluate('document.querySelector("#help-centre-search").focus()')
  await type('diagnostics')
  const diagnosticsSearch = await helpState()
  assert.equal(diagnosticsSearch.articleCount, 1, 'the diagnostics search finds the troubleshooting guide')
  await evaluate('(() => { const link = [...document.querySelectorAll(".help-article a")].find((item) => item.textContent?.includes("Open Troubleshooting")); link.click(); return true })()')
  await waitFor(() => evaluate('location.pathname === "/settings/data"'), 'troubleshooting route')
  await evaluate(`(() => {
    window.__kinoraDiagnosticReport = null
    const original = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (blob) => {
      blob.text().then((text) => { window.__kinoraDiagnosticReport = text })
      return original(blob)
    }
    return true
  })()`)
  await waitFor(() => evaluate('[...document.querySelectorAll("button")].some((item) => item.textContent?.trim() === "Review report")'), 'Settings diagnostic report button')
  const exportFound = await evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Review report')
    if (!button) return false
    button.click()
    return true
  })()`)
  assert.ok(exportFound, 'Settings Data offers the diagnostic report')
  await waitFor(() => evaluate(`!!document.querySelector('dialog[open] [aria-label="Exact diagnostic report contents"]')`), 'review dialog')
  const reviewed = await evaluate(`document.querySelector('dialog[open] [aria-label="Exact diagnostic report contents"]').textContent`)
  assert.equal(await evaluate('window.__kinoraDiagnosticReport'), null, 'review does not save a file')
  await evaluate(`[...document.querySelectorAll('dialog[open] button')].find((item) => item.textContent.trim() === 'Download report').click()`)
  await waitFor(() => evaluate('!!window.__kinoraDiagnosticReport'), 'diagnostic report payload')
  const reportText = await evaluate('window.__kinoraDiagnosticReport')
  const report = JSON.parse(reportText)
  assert.deepEqual(Object.keys(report).sort(), ['app', 'display', 'generatedAt', 'sourceCounts'])
  assert.equal(reportText, reviewed, 'download bytes match the review')
  assert.ok(!/"(password|token|streamUrl|credential|credentials|dataDir|userAgent|historyCount|librarySummary)"/i.test(reportText), 'the diagnostic report carries no credential fields')
  await waitFor(() => evaluate('document.body.textContent.includes("Diagnostic report downloaded")'), 'diagnostic download toast')
  console.log(`MEASURE diagnostic report: ${Object.keys(report).join(', ')}; ${reportText.length} bytes; no credential fields`)

  assert.deepEqual(errors, [], `Browser errors encountered: ${errors.join('; ')}`)
  console.log('PASS: Help searches, clears and explains its empty state; the guided tour starts from Help, pauses with Escape, resumes after reload, ends with focus return, stays inside 1440x900, 1024x768, 720x450 at 200 percent and 375x812; the troubleshooting guide opens the diagnostic report with no credential fields.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
