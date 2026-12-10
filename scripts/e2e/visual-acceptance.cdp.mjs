#!/usr/bin/env node
// Real Chromium visual acceptance matrix: Welcome and Studio across desktop, TV,
// phone and light theme, Home at 4K, and the motion preference trace (default,
// minimal, application opt-out and the system reduce preference).
// Drives Chrome over the DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4197)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9338)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-visual-acceptance-profile'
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

  const setReducedMotion = async (reduce) => {
    await cdp.send('Emulation.setEmulatedMedia', {
      media: 'screen',
      features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }],
    }, session)
    await delay(250)
  }

  const screenshot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session)
    writeFileSync(path.join(evidenceDir, name), Buffer.from(data, 'base64'))
  }

  const seed = async ({ viewMode = 'desktop', theme = 'slate', motion, reduceMotion = false, animatedTransitions = true, onboarding = true } = {}) => {
    if (!(await evaluate('location.origin')).includes('127.0.0.1')) await navigate(`${origin}/`)
    await evaluate(`(() => {
      localStorage.clear()
      if (${Boolean(onboarding)}) {
        localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
          version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv'],
          completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: [],
          startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
        }))
      } else {
        localStorage.removeItem('kinora.onboarding.v2')
      }
      localStorage.setItem('kinora.prefs.v2', JSON.stringify({
        demoMode: true,
        viewMode: '${viewMode}',
        theme: '${theme}',
        themeMode: '${theme}',
        reduceMotion: ${Boolean(reduceMotion)},
        animatedTransitions: ${Boolean(animatedTransitions)},
        material: { preset: 'spatial', values: { tier: 'full' }, surfaces: {} },
        ${motion ? `motion: { version: 1, intensity: '${motion}' },` : ''}
      }))
      localStorage.setItem('kinora.profiles.v1', JSON.stringify([
        { id: 'default', name: 'Robert', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
      ]))
      localStorage.setItem('kinora.active_profile.v1', 'default')
      localStorage.setItem('kinora.last_session.v1', '/')
      return true
    })()`)
  }

  const page = () => evaluate(`(() => {
    const root = document.documentElement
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
    const heading = document.querySelector('h1')
    return {
      route: location.pathname + location.search,
      h1: heading?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
      mode: root.dataset.mode ?? null,
      theme: root.dataset.themeMode ?? root.dataset.theme ?? null,
      motion: root.dataset.motion ?? null,
      motionSource: root.dataset.motionSource ?? null,
      pageWidth: root.scrollWidth,
      viewportWidth: window.innerWidth,
      pageHeight: root.scrollHeight,
      viewportHeight: window.innerHeight,
      horizontalOverflow: root.scrollWidth > window.innerWidth,
      welcomeTv: Boolean(document.querySelector('.setup-tv-welcome')),
      forceDark: Boolean(document.querySelector('.setup')?.classList.contains('force-dark')),
      headingContrast: contrast(parse(heading ? getComputedStyle(heading).color : null), [9, 11, 16]),
      actions: [...document.querySelectorAll('.setup-tv-actions > *, .setup-welcome-actions > *, .setup-secondary-actions > *')]
        .map((item) => (item.querySelector('strong')?.textContent ?? item.textContent)?.replace(/\\s+/g, ' ').trim()).filter(Boolean),
      studio: Boolean(document.querySelector('.setup-studio')),
      studioColumns: getComputedStyle(document.querySelector('.setup-studio') ?? document.body).gridTemplateColumns,
      studioSubtitle: document.querySelector('.setup-studio-subtitle')?.textContent?.trim() ?? null,
      homeRails: document.querySelectorAll('.content-rail').length,
      homeHero: Boolean(document.querySelector('.home-hero-cinematic')),
      transition: (() => {
        const element = document.querySelector('.card-play, .btn, .sidebar-root-btn, .setup-appearance-card')
        return element ? getComputedStyle(element).transitionDuration : null
      })(),
    }
  })()`)

  const measure = async (label, name, { maxHeight = null } = {}) => {
    const value = await page()
    assert.equal(value.horizontalOverflow, false, `${label}: no horizontal overflow (${value.pageWidth}/${value.viewportWidth}px)`)
    if (maxHeight !== null) assert.ok(value.pageHeight <= maxHeight, `${label}: page height ${value.pageHeight} is at most ${maxHeight}`)
    await screenshot(name)
    console.log(`MEASURE ${label}: mode ${value.mode}, theme ${value.theme}, heading ${JSON.stringify(value.h1)}, page ${value.pageWidth}/${value.viewportWidth}px, height ${value.pageHeight}/${value.viewportHeight}px, overflow ${value.horizontalOverflow}`)
    return value
  }

  // 1. Welcome at desktop, light, phone and both TV sizes.
  await setViewport(1440, 900, 1)
  await seed({ onboarding: false })
  await navigate(`${origin}/setup`)
  await waitFor(() => evaluate('!!document.querySelector(".setup-welcome")'), 'welcome')
  const desktop = await measure('welcome desktop', 'visual-welcome-1440x900.png')
  assert.equal(desktop.welcomeTv, false, 'welcome desktop: the desktop composition is used')
  assert.deepEqual(desktop.actions.slice(0, 2), ['Easy Setup', 'Advanced Setup'], 'welcome desktop: Easy Setup comes first')
  assert.ok(desktop.actions.includes('Set up later') && desktop.actions.includes('Explore sample content'), 'welcome desktop: both exits are present')

  await seed({ theme: 'light', onboarding: false })
  await navigate(`${origin}/setup`)
  await waitFor(() => evaluate('!!document.querySelector(".setup-welcome")'), 'light welcome')
  const light = await measure('welcome light', 'visual-welcome-light-1440x900.png')
  assert.equal(light.theme, 'light', 'welcome light: the light theme is active')
  assert.equal(light.forceDark, true, 'welcome light: the artwork text tokens stay dark')
  assert.ok(light.headingContrast >= 4.5, `welcome light: heading contrast ${light.headingContrast}:1`)

  await setViewport(375, 812, 2)
  await seed({ onboarding: false })
  await navigate(`${origin}/setup`)
  await waitFor(() => evaluate('!!document.querySelector(".setup-welcome")'), 'phone welcome')
  await measure('welcome phone', 'visual-welcome-375x812.png')

  await setViewport(1920, 1080, 1)
  await seed({ viewMode: 'tv', onboarding: false })
  await navigate(`${origin}/setup`)
  await waitFor(() => evaluate('!!document.querySelector(".setup-tv-welcome")'), 'TV welcome')
  const tv = await measure('welcome TV 1080p', 'visual-welcome-tv-1920x1080.png')
  assert.equal(tv.mode, 'tv', 'welcome TV 1080p: TV mode is active')
  assert.deepEqual(tv.actions.slice(0, 5), ['Easy Setup', 'Advanced Setup', 'Restore a backup', 'Explore sample content', 'Set up later'], 'welcome TV 1080p: the five actions keep the reference order')

  await setViewport(3840, 2160, 1)
  await navigate(`${origin}/setup`)
  await waitFor(() => evaluate('!!document.querySelector(".setup-tv-welcome")'), '4K TV welcome')
  const tv4k = await measure('welcome TV 4K', 'visual-welcome-tv-3840x2160.png')
  assert.ok(tv4k.pageHeight <= 2160, 'welcome TV 4K: the page fits one screen')
  console.log(`MEASURE TV welcome heights: 1080p ${tv.pageHeight}px, 4K ${tv4k.pageHeight}px`)

  // 2. Studio at desktop, tablet and phone.
  for (const [label, width, height, dpr, name] of [
    ['studio desktop', 1440, 900, 1, 'visual-studio-1440x900.png'],
    ['studio tablet', 1024, 768, 1, 'visual-studio-1024x768.png'],
    ['studio phone', 375, 812, 2, 'visual-studio-375x812.png'],
  ]) {
    await setViewport(width, height, dpr)
    await seed({ onboarding: false })
    await navigate(`${origin}/setup`)
    await waitFor(() => evaluate('!!document.querySelector(".setup-welcome")'), 'welcome before studio')
    await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Advanced Setup'); button.click(); return true })()`)
    await waitFor(() => evaluate('!!document.querySelector(".setup-studio")'), 'studio')
    const value = await measure(label, name)
    assert.equal(value.studio, true, `${label}: the Studio is open`)
    assert.equal(value.studioSubtitle, 'Spatial Configuration Studio', `${label}: the Studio subtitle is present`)
  }

  // 3. Home at 4K, with the Home-only sections.
  await setViewport(3840, 2160, 1)
  await seed()
  await navigate(`${origin}/`)
  await waitFor(() => evaluate('!!document.querySelector(".home-hero-cinematic")'), 'Home hero')
  const home4k = await measure('home 4K', 'visual-home-3840x2160.png')
  assert.equal(home4k.route, '/', 'home 4K: the route is Home')
  assert.ok(home4k.homeHero, 'home 4K: the Home hero is present')
  assert.ok(home4k.homeRails >= 3, `home 4K: the Home rails are present (${home4k.homeRails})`)
  assert.ok(!/settings/i.test(home4k.h1 ?? ''), 'home 4K: the page is not Settings')

  // 4. Motion trace: default, minimal, application opt-out and the system preference.
  await setViewport(1440, 900, 1)
  await setReducedMotion(false)
  await seed()
  await navigate(`${origin}/`)
  await waitFor(() => evaluate('!!document.querySelector(".home-hero-cinematic")'), 'Home for motion')
  const motionDefault = await page()
  assert.equal(motionDefault.motion, 'refined', 'motion default: the saved intensity is applied')
  assert.equal(motionDefault.motionSource, 'preference', 'motion default: the preference is the source')
  assert.ok(parseFloat(motionDefault.transition) > 0, `motion default: a transition runs (${motionDefault.transition})`)

  await seed({ motion: 'minimal' })
  await navigate(`${origin}/`)
  await waitFor(() => evaluate('!!document.querySelector(".home-hero-cinematic")'), 'Home minimal motion')
  const motionMinimal = await page()
  assert.equal(motionMinimal.motion, 'minimal', 'motion minimal: the minimal intensity is applied')
  assert.ok(parseFloat(motionMinimal.transition) > 0, 'motion minimal: transitions stay short, not zero')
  assert.ok(parseFloat(motionMinimal.transition) < parseFloat(motionDefault.transition), 'motion minimal: transitions are shorter than the default')

  await seed({ reduceMotion: true })
  await navigate(`${origin}/`)
  await waitFor(() => evaluate('!!document.querySelector(".home-hero-cinematic")'), 'Home reduced motion')
  const motionApp = await page()
  assert.equal(motionApp.motion, 'reduce', 'motion app opt-out: the reduce mode is applied')
  assert.equal(motionApp.motionSource, 'application', 'motion app opt-out: the application is the source')
  assert.equal(parseFloat(motionApp.transition), 0, 'motion app opt-out: transitions stop')

  await seed()
  await setReducedMotion(true)
  await navigate(`${origin}/`)
  await waitFor(() => evaluate('!!document.querySelector(".home-hero-cinematic")'), 'Home system reduced motion')
  const motionSystem = await page()
  assert.equal(motionSystem.motion, 'reduce', 'motion system preference: the reduce mode is applied')
  assert.equal(motionSystem.motionSource, 'system', 'motion system preference: the system is the source')
  assert.equal(parseFloat(motionSystem.transition), 0, 'motion system preference: transitions stop')
  await screenshot('visual-motion-reduced-system-1440x900.png')
  console.log(`MEASURE motion: default ${motionDefault.motion}/${motionDefault.motionSource} ${motionDefault.transition}, minimal ${motionMinimal.motion} ${motionMinimal.transition}, app reduce ${motionApp.motion}/${motionApp.motionSource} ${motionApp.transition}, system reduce ${motionSystem.motion}/${motionSystem.motionSource} ${motionSystem.transition}`)

  assert.deepEqual(errors, [], `Browser errors encountered: ${errors.join('; ')}`)
  console.log('PASS: Welcome and Studio stay inside desktop, tablet, phone, 1080p TV and 4K TV; the light theme keeps its contrast; Home at 4K shows the Home hero and rails; the motion preference, the application opt-out and the system reduce preference all change the transition trace.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
