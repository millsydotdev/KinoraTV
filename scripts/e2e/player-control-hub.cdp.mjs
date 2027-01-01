#!/usr/bin/env node
// Real Chromium check for the Player Control Hub drawer: keyboard focus containment,
// focus return to the dock trigger, and collision with the playback dock and the viewport.
// Drives Chrome over the DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { resolvePlayerPreview } from './player-control-hub-preview.mjs'
import { createPlayerScreenshotEvidence } from './player-control-hub-screenshot-evidence.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const sourceStatus = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' }).trim()
assert.equal(sourceStatus, '', 'Screenshot provenance requires a clean source checkout')
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const selectedPreview = resolvePlayerPreview({
  origin: process.env.KINORA_E2E_ORIGIN,
  port: process.env.KINORA_E2E_PORT,
})
const origin = selectedPreview.origin
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9333)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-pch-cdp-profile'
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR
  ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
  : path.join(root, '.local/v0.6.2-browser-evidence')

assert.ok(existsSync(path.join(root, 'dist/index.html')), 'Run npm run build first')
mkdirSync(evidenceDir, { recursive: true })

const VIEWPORTS = [
  { label: '1440x900', width: 1440, height: 900, dpr: 1 },
  { label: '1024x768', width: 1024, height: 768, dpr: 1 },
  { label: '720x450', width: 720, height: 450, dpr: 2 },
  { label: '375x812', width: 375, height: 812, dpr: 2 },
  { label: '375x812-safe-area', width: 375, height: 812, dpr: 2, safeInsets: { top: 42, right: 18, bottom: 28, left: 12 } },
  { label: '375x812-asymmetric-safe-area', width: 375, height: 812, dpr: 2, safeInsets: { top: 42, right: 28, bottom: 28, left: 24 } },
]
const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 }

const preview = selectedPreview.owned
  ? spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(selectedPreview.port), '--strictPort'], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  : null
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
const safeAreaCases = []
let builtIndexSha256 = null
let chromiumProduct = 'unavailable'
const screenshotEvidence = []

try {
  await waitFor(async () => fetch(origin).then((response) => response.ok, () => false), 'verified production preview')
  const expectedIndexDigest = process.env.KINORA_E2E_DIST_INDEX_SHA256
  const localIndex = readFileSync(path.join(root, 'dist/index.html'))
  const localIndexDigest = createHash('sha256').update(localIndex).digest('hex')
  if (expectedIndexDigest !== undefined) assert.match(expectedIndexDigest, /^[a-f0-9]{64}$/, 'Invalid exact pre-browser index digest')
  const servedIndexResponse = await fetch(origin + '/')
  assert.equal(servedIndexResponse.status, 200, 'The selected preview must serve its built index')
  const servedIndex = Buffer.from(await servedIndexResponse.arrayBuffer())
  assert.equal(createHash('sha256').update(servedIndex).digest('hex'), expectedIndexDigest ?? localIndexDigest,
    'The Player browser must load the exact manifest-bound built index')
  assert.deepEqual(servedIndex, localIndex,
    'The selected preview index must match the verified on-disk build')
  builtIndexSha256 = expectedIndexDigest ?? localIndexDigest
  console.log(JSON.stringify({ overlayFamily: 'player', servedIndexSha256: expectedIndexDigest ?? localIndexDigest }))
  const version = await waitFor(async () => {
    const response = await fetch(`http://127.0.0.1:${chromePort}/json/version`).catch(() => null)
    return response?.ok ? response.json() : null
  }, 'Chromium DevTools endpoint')
  chromiumProduct = version.Browser ?? 'unknown'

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
  }

  const key = async (name, code, virtualKeyCode, modifiers = 0) => {
    const isEnter = name === 'Enter'
    await cdp.send('Input.dispatchKeyEvent', {
      type: isEnter ? 'keyDown' : 'rawKeyDown',
      key: name,
      code,
      windowsVirtualKeyCode: virtualKeyCode,
      nativeVirtualKeyCode: virtualKeyCode,
      modifiers,
      ...(isEnter ? { text: '\r', unmodifiedText: '\r' } : {}),
    }, session)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: virtualKeyCode, nativeVirtualKeyCode: virtualKeyCode, modifiers }, session)
    await delay(90)
  }

  const screenshot = async (name, viewport, mountedSurface) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session)
    const bytes = Buffer.from(data, 'base64')
    const record = createPlayerScreenshotEvidence({
      filename: name,
      bytes,
      sourceCommit,
      distIndexSha256: builtIndexSha256,
      runtime: { node: process.version, chromium: chromiumProduct },
      viewport: {
        label: viewport.label,
        width: viewport.width,
        height: viewport.height,
        dpr: viewport.dpr,
        safeInsets: viewport.safeInsets ?? ZERO_INSETS,
      },
      mountedSurface,
      preferences: 'demoMode=true in the scripted fixture; preference variants are not exercised by this operator',
      sourceFixture: 'scripted localStorage fixture: onboarding completed, demoMode=true, profile id default',
    })
    writeFileSync(path.join(evidenceDir, name), bytes)
    screenshotEvidence.push(record)
  }

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, session)
  await navigate(`${origin}/`)
  await evaluate(`(() => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv', 'films'],
      completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: [],
      startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
    }))
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({ demoMode: true }))
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Robert', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    return true
  })()`)
  await navigate(`${origin}/watch/movie%3Aharbour-lights`)
  await waitFor(() => evaluate('!!document.querySelector(\'[data-testid="player-control-hub-btn"]\')'), 'Control Hub dock trigger')
  await evaluate(`(() => {
    window.overlay204TrustedInput = []
    for (const type of ['keydown', 'keyup', 'click', 'pointerdown', 'pointerup', 'pointercancel']) document.addEventListener(type, event => {
      const element = event.target instanceof Element ? event.target : null
      const control = element?.closest('[data-testid]')
      window.overlay204TrustedInput.push({ type, trusted: event.isTrusted, key: event.key ?? null,
        testId: control?.getAttribute('data-testid') ?? null, inDrawer: Boolean(element?.closest('.player-drawer')) })
    }, true)
    return true
  })()`)

  const observeEntrance = async (target, panel) => {
    await evaluate(`(() => {
      window.firstPanelFocus = null
      document.addEventListener('focusin', function capture(event) {
        if (!event.target.matches(${JSON.stringify(target)})) return
        document.removeEventListener('focusin', capture, true)
        const surface = document.querySelector(${JSON.stringify(panel)})
        const rect = surface.getBoundingClientRect()
        const style = getComputedStyle(surface)
        window.firstPanelFocus = {
          inside: rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth + 0.5,
          opacity: Number(style.opacity),
          animation: style.animationName,
        }
      }, true)
    })()`)
  }
  const checkEntrance = async (label) => {
    await waitFor(() => evaluate('!!window.firstPanelFocus'), label)
    const first = await evaluate('window.firstPanelFocus')
    assert.ok(first.inside && first.opacity === 1, label + ': panel visible on first focus')
    assert.equal(first.animation, 'none', label + ': focus must not depend on an entrance animation')
  }

  for (const viewport of VIEWPORTS) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.dpr, mobile: viewport.width < 600,
    }, session)
    const requestedInsets = viewport.safeInsets ?? ZERO_INSETS
    try {
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: requestedInsets }, session)
    } catch (error) {
      console.log(JSON.stringify({ overlayFamily: 'player-safe-area', classification: 'unsupported', method: 'Emulation.setSafeAreaInsetsOverride', message: String(error) }))
      throw new Error(`Pinned Chromium cannot set a real nonzero safe-area inset: ${String(error)}`)
    }
    await delay(250)
    const measuredInsets = await evaluate(`(() => {
      const probe = document.createElement('div')
      probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
      document.body.append(probe)
      const s = getComputedStyle(probe)
      const result = { top: parseFloat(s.paddingTop), right: parseFloat(s.paddingRight), bottom: parseFloat(s.paddingBottom), left: parseFloat(s.paddingLeft) }
      probe.remove()
      return result
    })()`)
    assert.deepEqual(measuredInsets, requestedInsets, `${viewport.label}: browser env() must report requested safe-area insets`)
    if (viewport.safeInsets) safeAreaCases.push({ viewport: viewport.label, requestedInsets, measuredInsets })
    await evaluate('document.querySelector(\'[data-testid="player-control-hub-btn"]\').focus()')
    await observeEntrance('.pch-head [data-autofocus]', '.player-drawer')
    await key('Enter', 'Enter', 13)
    try {
      await waitFor(() => evaluate('!!document.querySelector(\'[data-testid="player-control-hub"]\')'), `Control Hub open at ${viewport.label}`)
    } catch (error) {
      let diagnostic = null
      let diagnosticError = null
      try {
        diagnostic = await evaluate(`(() => {
          const trigger = document.querySelector('[data-testid="player-control-hub-btn"]')
          const hub = document.querySelector('[data-testid="player-control-hub"]')
          const drawer = document.querySelector('.player-drawer')
          const active = document.activeElement
          const describe = (element) => element ? {
            tag: element.tagName,
            testId: element.getAttribute('data-testid'),
            role: element.getAttribute('role'),
            label: element.getAttribute('aria-label'),
            text: (element.innerText || element.textContent || '').trim().slice(0, 160),
            className: typeof element.className === 'string' ? element.className : '',
            connected: element.isConnected,
          } : null
          const rect = (element) => {
            if (!element) return null
            const r = element.getBoundingClientRect()
            return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }
          }
          return {
            href: location.href,
            title: document.title,
            readyState: document.readyState,
            activeElement: describe(active),
            trigger: describe(trigger),
            triggerDisabled: trigger?.disabled ?? null,
            triggerExpanded: trigger?.getAttribute('aria-expanded') ?? null,
            triggerRect: rect(trigger),
            hub: describe(hub),
            drawer: describe(drawer),
            drawerRect: rect(drawer),
            firstPanelFocus: window.firstPanelFocus ?? null,
            trustedInput: (window.overlay204TrustedInput ?? []).slice(-30),
          }
        })()`)
      } catch (captureError) {
        diagnosticError = String(captureError)
      }
      const screenshotName = `player-control-hub-open-failure-${viewport.label}.png`
      let screenshotError = null
      try {
        await screenshot(screenshotName, viewport, 'player-control-hub-open-failure')
      } catch (captureError) {
        screenshotError = String(captureError)
      }
      console.error(JSON.stringify({
        overlayFamily: 'player-control-hub-open-failure',
        viewport: viewport.label,
        waitError: String(error),
        diagnostic,
        diagnosticError,
        runtimeErrors: errors.slice(-40),
        screenshot: screenshotError ? null : screenshotName,
        screenshotError,
      }))
      throw error
    }
    const trustedOpen = await evaluate(`window.overlay204TrustedInput.some(e=>e.trusted&&e.type==='keydown'&&e.key==='Enter'&&e.testId==='player-control-hub-btn')&&window.overlay204TrustedInput.some(e=>e.trusted&&e.type==='click'&&e.testId==='player-control-hub-btn')`)
    assert.equal(trustedOpen, true, `${viewport.label}: trusted Enter must open the exact player drawer trigger`)
    await checkEntrance('Controls ' + viewport.label)
    await delay(250)

    const geometry = await evaluate(`(() => {
      const rect = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
      const drawer = document.querySelector('.player-drawer')
      const dock = document.querySelector('[data-testid="player-control-dock"]')
      const hub = document.querySelector('[data-testid="player-control-hub"]')
      const body = document.querySelector('.pch-body')
      const active = document.activeElement
      return {
        drawer: rect(drawer),
        dock: rect(dock),
        dockVisibility: getComputedStyle(dock).visibility,
        dockPointerEvents: getComputedStyle(dock).pointerEvents,
        compactDrawerPolicy: matchMedia('(max-width: 360px) and (orientation: portrait), (max-height: 500px) and (max-width: 960px)').matches,
        hub: rect(hub),
        body: { clientHeight: body.clientHeight, scrollHeight: body.scrollHeight },
        viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth },
        safeInsets: ${JSON.stringify(requestedInsets)},
        focusInsideDrawer: drawer.contains(active),
        focusLabel: active.getAttribute('aria-label'),
        drawerCount: document.querySelectorAll('.player-drawer').length,
      }
    })()`)

    assert.ok(geometry.drawerCount === 1, `${viewport.label}: exactly one context drawer`)
    assert.ok(geometry.focusInsideDrawer, `${viewport.label}: focus must move inside the open drawer`)
    assert.equal(geometry.focusLabel, 'Close Playback Control Hub', `${viewport.label}: the Control Hub close control takes focus`)
    assert.ok(geometry.drawer.left >= 0, `${viewport.label}: drawer left edge inside the viewport`)
    assert.ok(geometry.drawer.right <= geometry.viewport.width + 0.5, `${viewport.label}: drawer right edge inside the viewport`)
    assert.ok(geometry.drawer.left >= geometry.safeInsets.left - 0.5 && geometry.drawer.right <= geometry.viewport.width - geometry.safeInsets.right + 0.5,
      `${viewport.label}: drawer must remain inside actual horizontal safe area ${JSON.stringify(geometry)}`)
    assert.ok(geometry.drawer.top >= geometry.safeInsets.top - 0.5 && geometry.dock.bottom <= geometry.viewport.height - geometry.safeInsets.bottom + 0.5,
      `${viewport.label}: drawer and playback dock must clear actual top/bottom safe areas ${JSON.stringify(geometry)}`)
    assert.ok(geometry.drawer.bottom <= geometry.viewport.height - geometry.safeInsets.bottom + 0.5,
      `${viewport.label}: drawer must clear the actual bottom safe area ${JSON.stringify(geometry)}`)
    if (geometry.compactDrawerPolicy) {
      assert.equal(geometry.dockVisibility, 'hidden',
        `${viewport.label}: the compact drawer policy may use dock space only while the dock is visually hidden`)
      assert.equal(geometry.dockPointerEvents, 'none',
        `${viewport.label}: the hidden playback dock must not intercept input while the compact drawer is open`)
    } else {
      assert.equal(geometry.dockVisibility, 'visible', `${viewport.label}: playback dock remains visible outside the compact drawer policy`)
      assert.ok(geometry.drawer.bottom <= geometry.dock.top + 0.5, `${viewport.label}: drawer must not overlap the visible playback dock`)
    }
    assert.ok(geometry.drawer.height >= 150, `${viewport.label}: drawer keeps a usable height (${geometry.drawer.height})`)
    assert.ok(geometry.viewport.scrollWidth <= geometry.viewport.width, `${viewport.label}: no horizontal page overflow`)
    assert.ok(geometry.body.scrollHeight >= geometry.body.clientHeight, `${viewport.label}: hub body reports its scroll extent`)
    console.log(`MEASURE ${viewport.label}: envInsets=${JSON.stringify(measuredInsets)} drawer ${Math.round(geometry.drawer.width)}x${Math.round(geometry.drawer.height)} at (${Math.round(geometry.drawer.left)}, ${Math.round(geometry.drawer.top)}); dock ${geometry.dockVisibility} at ${Math.round(geometry.dock.top)}; clear gap ${(geometry.dock.top - geometry.drawer.bottom).toFixed(1)}px; hub body ${geometry.body.clientHeight}/${geometry.body.scrollHeight}px; page ${geometry.viewport.scrollWidth}/${geometry.viewport.width}px`)

    // Real Tab from the last drawer control must wrap to the first drawer control
    const tabProbe = await evaluate(`(() => {
      const drawer = document.querySelector('.player-drawer')
      const nodes = [...drawer.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      nodes[nodes.length - 1].focus()
      return { count: nodes.length }
    })()`)
    assert.ok(tabProbe.count > 1, `${viewport.label}: drawer exposes several focus stops`)
    await key('Tab', 'Tab', 9)
    const afterTab = await evaluate(`(() => {
      const drawer = document.querySelector('.player-drawer')
      const nodes = [...drawer.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      return { inside: drawer.contains(document.activeElement), isFirst: document.activeElement === nodes[0] }
    })()`)
    assert.ok(afterTab.inside && afterTab.isFirst, `${viewport.label}: Tab wraps to the first drawer control`)

    // Shift+Tab from the first control must wrap to the last
    await key('Tab', 'Tab', 9, 8)
    const afterShiftTab = await evaluate(`(() => {
      const drawer = document.querySelector('.player-drawer')
      const nodes = [...drawer.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      return { inside: drawer.contains(document.activeElement), isLast: document.activeElement === nodes[nodes.length - 1] }
    })()`)
    assert.ok(afterShiftTab.inside && afterShiftTab.isLast, `${viewport.label}: Shift+Tab wraps to the last drawer control`)

    await screenshot(`player-control-hub-${viewport.label}.png`, viewport, 'player-control-hub-open')

    // First Escape unwinds to the dock trigger, closes the drawer and returns focus
    await key('Escape', 'Escape', 27)
    const afterEscape = await evaluate(`(() => ({
      drawer: !!document.querySelector('.player-drawer'),
      focusLabel: document.activeElement.getAttribute('aria-label'),
      focusTestId: document.activeElement.getAttribute('data-testid'),
    }))()`)
    assert.equal(afterEscape.drawer, false, `${viewport.label}: Escape closes the Control Hub drawer`)
    assert.equal(afterEscape.focusTestId, 'player-control-hub-btn', `${viewport.label}: Escape returns focus to the Controls trigger`)
    const trustedEscape = await evaluate(`window.overlay204TrustedInput.some(e=>e.trusted&&e.type==='keydown'&&e.key==='Escape'&&e.inDrawer)`)
    assert.equal(trustedEscape, true, `${viewport.label}: trusted Escape must dismiss from inside the drawer`)
  }

  // The busiest submenu keeps its inner scroll at the narrowest viewport
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true }, session)
  await delay(250)
  await evaluate('document.querySelector(\'[data-testid="player-control-hub-btn"]\').focus()')
  await key('Enter', 'Enter', 13)
  await waitFor(() => evaluate('!!document.querySelector(\'[data-testid="pch-cat-audio"]\')'), 'Control Hub category grid')
  await observeEntrance('[data-testid="pch-back-btn"]', '[data-testid="pch-sub-audio"]')
  await evaluate('document.querySelector(\'[data-testid="pch-cat-audio"]\').focus()')
  await key('Enter', 'Enter', 13)
  await waitFor(() => evaluate('!!document.querySelector(\'[data-testid="pch-sub-audio"]\')'), 'Audio submenu')
  await checkEntrance('Audio submenu')
  const audioScroll = await evaluate(`(() => {
    const body = document.querySelector('.pch-body')
    const bodyRect = body.getBoundingClientRect()
    const panelRect = document.querySelector('[data-testid="pch-sub-audio"]').getBoundingClientRect()
    return {
      scrolls: body.scrollHeight > body.clientHeight,
      bodyBottom: bodyRect.bottom,
      panelBottom: panelRect.bottom,
      pageScrollWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    }
  })()`)
  assert.ok(audioScroll.scrolls, 'Audio submenu scrolls inside the hub body')
  assert.ok(audioScroll.panelBottom > audioScroll.bodyBottom, 'Audio submenu content extends past the visible body, so it scrolls')
  assert.ok(audioScroll.pageScrollWidth <= audioScroll.viewportWidth, 'Audio submenu adds no page overflow')
  const trustedAudio = await evaluate(`window.overlay204TrustedInput.some(e=>e.trusted&&e.type==='click'&&e.testId==='pch-cat-audio')`)
  assert.equal(trustedAudio, true, 'Trusted keyboard activation must open the real Audio submenu')
  await screenshot('player-control-hub-audio-375x812.png', VIEWPORTS.find((viewport) => viewport.label === '375x812'), 'player-control-hub-audio-submenu')

  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: ZERO_INSETS }, session)
  const clearedInsets = await evaluate(`(() => {
    const probe = document.createElement('div')
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
    document.body.append(probe)
    const s = getComputedStyle(probe)
    const result = { top: parseFloat(s.paddingTop), right: parseFloat(s.paddingRight), bottom: parseFloat(s.paddingBottom), left: parseFloat(s.paddingLeft) }
    probe.remove()
    return result
  })()`)
  assert.deepEqual(clearedInsets, ZERO_INSETS, 'Safe-area override must be cleared before the operator exits')
  console.log(JSON.stringify({ overlayFamily: 'player-safe-area', classification: 'supported', cases: safeAreaCases, clearedInsets }))

  assert.deepEqual(errors, [], `Browser errors encountered: ${errors.join('; ')}`)
  const trustedInput = await evaluate(`(()=>{
    const e=window.overlay204TrustedInput.filter(e=>e.trusted)
    return {count:e.length,
      enterOpens:e.filter(x=>x.type==='keydown'&&x.key==='Enter'&&x.testId==='player-control-hub-btn').length,
      escapeDismissals:e.filter(x=>x.type==='keydown'&&x.key==='Escape'&&x.inDrawer).length,
      audioActivation:e.some(x=>x.type==='click'&&x.testId==='pch-cat-audio')}
  })()`)
  assert.ok(trustedInput.count > 0, 'Trusted browser input receipt must be nonempty')
  assert.ok(trustedInput.enterOpens >= VIEWPORTS.length && trustedInput.escapeDismissals >= VIEWPORTS.length && trustedInput.audioActivation,
    'Trusted Enter, Escape, and Audio activation receipts must cover the Player drawer cases')
  console.log(JSON.stringify({ overlayFamily: 'player-input', ...trustedInput }))
  console.log('PASS: Player Control Hub drawer keeps focus, wraps Tab and Shift+Tab, returns focus to the Controls trigger on Escape, and clears the playback dock and viewport at 1440x900, 1024x768, 720x450 (200 percent) and 375x812.')
} finally {
  let evidenceWriteError = null
  try {
    writeFileSync(path.join(evidenceDir, 'player-control-hub-screenshot-evidence.json'), JSON.stringify({
      schemaVersion: 1,
      sourceCommit,
      distIndexSha256: builtIndexSha256,
      runtime: { node: process.version, chromium: chromiumProduct },
      screenshotCount: screenshotEvidence.length,
      screenshots: screenshotEvidence,
    }, null, 2) + '\n')
  } catch (error) {
    evidenceWriteError = error
  }
  try { if (cdp && session) await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: ZERO_INSETS }, session) } catch { /* target teardown clears the CDP override */ }
  try { cdp?.ws.close() } catch { /* ignore */ }
  try { chrome.kill('SIGTERM') } catch { /* process may have exited */ }
  try { if (preview) preview.kill('SIGTERM') } catch { /* preview may have exited */ }
  if (evidenceWriteError) {
    console.error(`Could not write Player Control Hub screenshot evidence: ${String(evidenceWriteError)}`)
    process.exitCode = 1
  }
}
