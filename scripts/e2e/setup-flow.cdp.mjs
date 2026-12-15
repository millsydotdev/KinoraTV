#!/usr/bin/env node
// Real Chromium check for the setup workflow: the Welcome choices, the Easy and
// Advanced paths, cancel, pause and resume, the deferred exits, the review screen,
// and the restored checkpoint after a reload. It drives Chrome over the DevTools
// protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4195)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9337)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-setup-flow-cdp-profile'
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
const errors = []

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
    await delay(350)
  }

  const setViewport = async (width, height, dpr = 1) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: width < 600 }, session)
    await delay(250)
  }

  const screenshot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session)
    writeFileSync(path.join(evidenceDir, name), Buffer.from(data, 'base64'))
  }

  const clickText = async (text) => {
    const clicked = await evaluate(`(() => {
      const wanted = ${JSON.stringify(text)}
      const button = [...document.querySelectorAll('button, a')].find((item) => item.textContent?.replace(/\\s+/g, ' ').trim() === wanted)
      if (!button) return false
      button.click()
      return true
    })()`)
    assert.ok(clicked, `the control "${text}" is present`)
    await delay(400)
  }

  const h1 = () => evaluate(`document.querySelector('h1')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null`)
  const waitH1 = async (text) => {
    try {
      await waitFor(async () => (await h1()) === text, `heading "${text}"`)
    } catch (error) {
      throw new Error(`${error.message}; current heading ${JSON.stringify(await h1())}`)
    }
  }

  const reset = async ({ theme } = {}) => {
    if (!(await evaluate('location.origin')).includes('127.0.0.1')) await navigate(`${origin}/setup`)
    await evaluate(`(() => {
      localStorage.clear()
      localStorage.setItem('kinora.profiles.v1', JSON.stringify([
        { id: 'default', name: 'Robert', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
      ]))
      localStorage.setItem('kinora.active_profile.v1', 'default')
      ${theme ? `localStorage.setItem('kinora.prefs.v2', JSON.stringify({ theme: '${theme}', themeMode: '${theme}' }))` : ''}
      return true
    })()`)
  }

  const setupState = () => evaluate(`(() => {
    try { return JSON.parse(localStorage.getItem('kinora.onboarding.v2') ?? 'null') } catch { return null }
  })()`)

  const prefs = () => evaluate(`(() => {
    try { return JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? 'null') } catch { return null }
  })()`)

  const page = () => evaluate(`(() => ({
    route: location.pathname + location.search,
    h1: document.querySelector('h1')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    pageWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
    pageHeight: document.documentElement.scrollHeight,
    buttons: [...document.querySelectorAll('button, a.btn')].filter((item) => !item.hasAttribute('data-interest')).map((item) => item.textContent?.replace(/\\s+/g, ' ').trim()).filter(Boolean),
    interests: [...document.querySelectorAll('[data-interest]')].map((item) => ({ label: item.getAttribute('data-interest'), pressed: item.getAttribute('aria-pressed') })),
    focused: document.activeElement?.id || document.activeElement?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 40) || null,
    banner: document.querySelector('.home-setup-banner, .setup-banner, .setup-resume')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
  }))()`)

  // 1. Welcome composition.
  await setViewport(1440, 900, 1)
  await reset()
  await navigate(`${origin}/setup`)
  await waitH1('Welcome to Kinora')
  const welcome = await page()
  assert.equal(welcome.pageWidth <= welcome.viewportWidth, true, 'welcome: no horizontal overflow')
  assert.equal(welcome.interests.length, 5, 'welcome: five interest groups are offered')
  assert.deepEqual(welcome.buttons.slice(0, 2), ['Easy Setup', 'Advanced Setup'], 'welcome: Easy Setup comes first, then Advanced Setup')
  assert.ok(welcome.buttons.includes('Set up later') && welcome.buttons.includes('Explore sample content'), 'welcome: both exits are offered')
  assert.equal(welcome.focused, 'setup-title', 'welcome: the heading takes focus')
  await screenshot('setup-welcome-1440x900.png')
  console.log(`MEASURE welcome: ${welcome.interests.length} interests, ${welcome.buttons.length} actions, focus ${welcome.focused}, page ${welcome.pageWidth}/${welcome.viewportWidth}px`)

  // 2. Easy path with a TV interest, both source steps skipped.
  await evaluate(`(() => { document.querySelector('[data-interest="Live TV"]').click(); return true })()`)
  await delay(200)
  const tvPressed = await evaluate(`document.querySelector('[data-interest="Live TV"]').getAttribute('aria-pressed')`)
  assert.equal(tvPressed, 'true', 'welcome: the Live TV interest can be selected')
  await clickText('Easy Setup')
  await waitH1('Add your channel source')
  const channels = await page()
  assert.equal(channels.pageWidth <= channels.viewportWidth, true, 'channels: no horizontal overflow')
  await screenshot('setup-channels-1440x900.png')
  await clickText('Skip this step')
  const guide = await page()
  assert.match(guide.h1 ?? '', /Electronic Programme Guide/, 'guide: the guide step follows the channel step')
  await screenshot('setup-guide-1440x900.png')
  await clickText('Skip guide')
  await waitH1('Logos & Artwork Privacy')
  await screenshot('setup-artwork-1440x900.png')
  await clickText('Continue setup')
  await waitH1('Make Kinora yours')
  assert.equal((await setupState())?.step, 'appearance', 'easy path: chosen TV interest still offers appearance and accessibility')
  await screenshot('setup-easy-appearance-1440x900.png')
  await clickText('Continue without configuring')
  await waitH1('Setup review')
  const review = await page()
  assert.match(review.buttons.join(' '), /Go to Home/, 'review: the finish action names Home when no playlist exists')
  assert.match(review.buttons.join(' '), /Quick orientation/, 'review: Quick orientation is offered')
  assert.match(review.buttons.join(' '), /Detailed guided tour/, 'review: the interests-based tour is offered')
  await screenshot('setup-review-1440x900.png')
  await clickText('Go to Home')
  await delay(600)
  const easyEnd = await page()
  const easyState = await setupState()
  assert.equal(easyEnd.route, '/', 'easy path: finishing returns to Home')
  assert.equal(easyState?.status, 'completed', 'easy path: setup is recorded as completed')
  assert.equal(easyState?.path, 'easy', 'easy path: the path is recorded as easy')
  assert.equal(easyState?.step, 'done', 'easy path: the step is recorded as done')
  assert.deepEqual(easyState?.interests, ['tv'], 'easy path: the TV interest is saved')
  assert.deepEqual(easyState?.completedSteps, ['artwork'], 'easy path: skipped source steps are not marked complete')
  assert.deepEqual((easyState?.unresolvedRequirements ?? []).sort(), ['appearance', 'channels', 'guide'], 'easy path: skipped steps stay optional')
  assert.equal(easyEnd.pageWidth <= easyEnd.viewportWidth, true, 'easy path: Home has no horizontal overflow')
  await screenshot('setup-home-after-easy-1440x900.png')
  console.log(`MEASURE easy: review "${review.h1}", end route ${easyEnd.route}, status ${easyState?.status}, path ${easyState?.path}, step ${easyState?.step}, completed ${JSON.stringify(easyState?.completedSteps)}, optional ${JSON.stringify(easyState?.unresolvedRequirements)}`)

  // 3. Advanced path through the Studio and the review screen.
  await reset()
  await navigate(`${origin}/setup`)
  await waitH1('Welcome to Kinora')
  await clickText('Advanced Setup')
  await waitFor(() => evaluate('!!document.querySelector(".setup-studio")'), 'setup studio')
  await delay(300)
  const studio = await page()
  const studioSubtitle = await evaluate('document.querySelector(".setup-studio-subtitle")?.textContent?.trim() ?? null')
  assert.equal(studioSubtitle, 'Spatial Configuration Studio', 'advanced path: the Spatial Configuration Studio opens')
  assert.ok(studio.buttons.includes('Continue setup'), 'advanced path: the Studio offers Continue setup')
  await screenshot('setup-advanced-studio-1440x900.png')
  await clickText('Finish')
  await waitH1('Setup review')
  await clickText('Go to Home')
  await delay(600)
  const advancedEnd = await page()
  const advancedState = await setupState()
  assert.equal(advancedEnd.route, '/', 'advanced path: finishing returns to Home')
  assert.equal(advancedState?.status, 'completed', 'advanced path: setup is recorded as completed')
  assert.equal(advancedState?.path, 'advanced', 'advanced path: the path is recorded as advanced')
  assert.deepEqual(advancedState?.completedSteps ?? [], [], 'advanced path: Finish from the Studio does not invent completed steps')
  console.log(`MEASURE advanced: studio "${studioSubtitle}", end route ${advancedEnd.route}, status ${advancedState?.status}, path ${advancedState?.path}, completed ${JSON.stringify(advancedState?.completedSteps ?? [])}`)

  // 4. Set up later keeps sample content off.
  await reset()
  await navigate(`${origin}/setup`)
  await waitH1('Welcome to Kinora')
  await clickText('Set up later')
  await delay(600)
  const deferred = await page()
  const deferredState = await setupState()
  const deferredPrefs = await prefs()
  assert.equal(deferred.route, '/', 'set up later: the app opens Home')
  assert.equal(deferredState?.status, 'deferred', 'set up later: setup is recorded as deferred')
  assert.notEqual(deferredPrefs?.demoMode, true, 'set up later: sample content stays off')
  assert.match(deferred.banner ?? '', /Connect|setup/i, 'set up later: Home shows the connect sources banner')
  await screenshot('setup-home-deferred-1440x900.png')
  console.log(`MEASURE deferred: route ${deferred.route}, status ${deferredState?.status}, demoMode ${deferredPrefs?.demoMode}, banner ${deferred.banner ? 'present' : 'absent'}`)

  // 5. Explore sample content turns demo mode on.
  await reset()
  await navigate(`${origin}/setup`)
  await waitH1('Welcome to Kinora')
  await clickText('Explore sample content')
  await delay(600)
  const sample = await page()
  const sampleState = await setupState()
  const samplePrefs = await prefs()
  assert.equal(sampleState?.status, 'deferred', 'sample content: setup is recorded as deferred')
  assert.equal(samplePrefs?.demoMode, true, 'sample content: demo mode is on')
  assert.match(sample.route, /^\/movies\//, 'sample content: the sample title opens')
  console.log(`MEASURE sample: route ${sample.route}, status ${sampleState?.status}, demoMode ${samplePrefs?.demoMode}`)

  // The same sample action inside Advanced Studio reaches the sample itself.
  await reset()
  await navigate(`${origin}/setup`)
  await waitH1('Welcome to Kinora')
  await clickText('Advanced Setup')
  await waitFor(() => evaluate('!!document.querySelector(".setup-studio")'), 'setup studio sample action')
  assert.ok(await evaluate(`(() => {
    const target = [...document.querySelectorAll('.setup-studio-paths button')].find((button) => button.querySelector('strong')?.textContent === 'Explore sample content')
    if (!target) return false
    target.click()
    return true
  })()`), 'Studio offers Explore sample content')
  await waitFor(() => evaluate(`location.pathname === '/movies/low-orbit'`), 'advanced setup sample film route')
  assert.equal((await setupState())?.status, 'deferred', 'Studio sample defers setup')
  assert.equal((await prefs())?.demoMode, true, 'Studio sample enables demo mode')
  console.log('MEASURE advanced Studio sample: opened Low Orbit, setup deferred, demo mode on')

  // 6. Cancel setup leaves no half-finished record.
  await reset()
  await navigate(`${origin}/setup`)
  await waitH1('Welcome to Kinora')
  await evaluate(`(() => { document.querySelector('[data-interest="Live TV"]').click(); return true })()`)
  await delay(200)
  await clickText('Easy Setup')
  await waitH1('Add your channel source')
  await clickText('Cancel setup')
  await delay(600)
  const cancelled = await page()
  const cancelledState = await setupState()
  assert.equal(cancelled.route, '/', 'cancel: the app opens Home')
  assert.equal(cancelledState?.status, 'cancelled', 'cancel: setup is recorded as cancelled')
  assert.deepEqual(cancelledState?.pendingOperations ?? [], [], 'cancel: no operation is left pending')
  console.log(`MEASURE cancel: route ${cancelled.route}, status ${cancelledState?.status}`)

  // 7. Save and leave, reload, and resume on the same step.
  await reset()
  await navigate(`${origin}/setup`)
  await waitH1('Welcome to Kinora')
  await evaluate(`(() => { document.querySelector('[data-interest="Live TV"]').click(); return true })()`)
  await delay(200)
  await clickText('Easy Setup')
  await waitH1('Add your channel source')
  await clickText('Save and leave')
  await delay(600)
  const paused = await setupState()
  assert.equal(paused?.status, 'paused', 'save and leave: setup is recorded as paused')
  const pausedRoute = (await page()).route
  assert.equal(pausedRoute, '/', 'save and leave: the app opens Home')
  await navigate(`${origin}/setup`)
  await waitH1('Add your channel source')
  const resumed = await page()
  const resumedState = await setupState()
  assert.equal(resumedState?.status, 'in_progress', 'resume: opening setup resumes the paused record')
  assert.equal(resumedState?.step, 'channels', 'resume: the same step is restored')
  assert.ok(resumed.buttons.includes('Save and leave'), 'resume: the in-progress header is shown')
  await screenshot('setup-resumed-channels-1440x900.png')
  console.log(`MEASURE pause and resume: status ${resumedState?.status}, step ${resumedState?.step}, route ${resumed.route}`)

  // 8. Phone width on the welcome and channel steps.
  await setViewport(375, 812, 2)
  await reset()
  await navigate(`${origin}/setup`)
  await waitH1('Welcome to Kinora')
  const phoneWelcome = await page()
  assert.equal(phoneWelcome.pageWidth <= phoneWelcome.viewportWidth, true, 'phone welcome: no horizontal overflow')
  await screenshot('setup-welcome-375x812.png')
  await evaluate(`(() => { document.querySelector('[data-interest="Live TV"]').click(); return true })()`)
  await delay(200)
  await clickText('Easy Setup')
  await waitH1('Add your channel source')
  const phoneChannels = await page()
  assert.equal(phoneChannels.pageWidth <= phoneChannels.viewportWidth, true, 'phone channels: no horizontal overflow')
  await screenshot('setup-channels-375x812.png')
  console.log(`MEASURE phone: welcome ${phoneWelcome.pageWidth}/${phoneWelcome.viewportWidth}px, channels ${phoneChannels.pageWidth}/${phoneChannels.viewportWidth}px`)

  // Short landscape keeps the active step visible without removing progress choices.
  await setViewport(667, 375, 1)
  await reset()
  await navigate(`${origin}/setup`)
  await waitH1('Welcome to Kinora')
  for (let index = 0; index < 5; index += 1) {
    await evaluate(`document.querySelectorAll('.setup-interest')[${index}].click()`)
  }
  await clickText('Easy Setup')
  await waitH1('Add your channel source')
  const landscape = await evaluate(`(() => {
    const strip = document.querySelector('.setup-checklist--header ol')
    const heading = document.querySelector('#setup-title').getBoundingClientRect()
    return {
      width: innerWidth, pageWidth: document.documentElement.scrollWidth,
      viewportHeight: innerHeight, headingBottom: heading.bottom,
      mastheadHeight: document.querySelector('.setup-head').getBoundingClientRect().height,
      stripOverflow: strip.scrollWidth > strip.clientWidth,
      visibleSteps: strip.querySelectorAll('button').length,
    }
  })()`)
  assert.equal(landscape.pageWidth, landscape.width, 'landscape flow: only the checklist scrolls horizontally')
  assert.ok(landscape.headingBottom <= landscape.viewportHeight && landscape.mastheadHeight <= 180, 'landscape flow: the masthead leaves room for the active step')
  assert.ok(landscape.stripOverflow && landscape.visibleSteps === 11, 'landscape flow: all selected steps are retained in the bounded strip')
  await screenshot('setup-channels-landscape-667x375.png')
  const landscapeTab = async () => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }, session)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }, session)
  }
  await evaluate(`[...document.querySelectorAll('.setup-head button')].find((button) => button.textContent.trim() === 'Save and leave').focus()`)
  await landscapeTab()
  assert.equal(await evaluate('document.activeElement.textContent.trim()'), 'Cancel setup', 'landscape flow: keyboard visits both utilities before the checklist')
  for (let index = 0; index < landscape.visibleSteps; index += 1) {
    await landscapeTab()
    assert.ok(await evaluate(`document.activeElement === document.querySelectorAll('.setup-checklist--header ol button')[${index}]`), 'landscape flow: the keyboard reaches each checklist step in order')
  }
  assert.ok(await evaluate("document.querySelector('.setup-checklist--header ol').scrollLeft > 0"), 'landscape flow: focus brings off-screen steps into view')
  assert.equal((await setupState())?.step, 'channels', 'landscape flow: inspecting progress does not change the saved checkpoint')
  console.log(`MEASURE landscape flow: masthead ${Math.round(landscape.mastheadHeight)}px, heading in ${landscape.viewportHeight}px viewport, ${landscape.visibleSteps} keyboard-reachable steps`)

  // 9. The Welcome keeps readable text over its artwork in the light theme.
  await setViewport(1440, 900, 1)
  await reset({ theme: 'light' })
  await navigate(`${origin}/setup`)
  await waitH1('Welcome to Kinora')
  const light = await evaluate(`(() => {
    const heading = document.querySelector('h1')
    const sub = document.querySelector('.setup-welcome-subtitle')
    const parse = (value) => {
      const match = value?.match(/rgba?\\(([^)]+)\\)/)
      return match ? match[1].split(',').slice(0, 3).map((part) => Number.parseFloat(part)) : null
    }
    const luminance = (rgb) => {
      const channel = (part) => { const v = part / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
      return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])
    }
    const contrast = (a, b) => {
      if (!a || !b) return null
      const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return Math.round(((high + 0.05) / (low + 0.05)) * 100) / 100
    }
    return {
      forceDark: document.querySelector('.setup')?.classList.contains('force-dark'),
      theme: JSON.parse(localStorage.getItem('kinora.prefs.v2') ?? '{}').themeMode,
      headingContrast: contrast(parse(heading ? getComputedStyle(heading).color : null), [9, 11, 16]),
      subContrast: contrast(parse(sub ? getComputedStyle(sub).color : null), [9, 11, 16]),
    }
  })()`)
  assert.equal(light.forceDark, true, 'light theme: Welcome keeps the dark artwork text tokens')
  assert.equal(light.theme, 'light', 'light theme: the saved theme is unchanged')
  assert.ok(light.headingContrast >= 4.5, `light theme: the Welcome heading keeps contrast (${light.headingContrast}:1)`)
  assert.ok(light.subContrast >= 4.5, `light theme: the Welcome subtitle keeps contrast (${light.subContrast}:1)`)
  console.log(`MEASURE light welcome: theme ${light.theme}, force-dark ${light.forceDark}, heading ${light.headingContrast}:1, subtitle ${light.subContrast}:1`)

  assert.deepEqual(errors, [], `Browser errors encountered: ${errors.join('; ')}`)
  console.log('PASS: setup runs end to end from Welcome through Easy and Advanced to the review screen; cancel, pause, resume, set up later and sample content record the right state; the phone layout and the light theme keep their contrast and width.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
