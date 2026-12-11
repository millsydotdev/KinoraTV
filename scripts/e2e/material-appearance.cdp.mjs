#!/usr/bin/env node
// Real Chromium check for the material appearance matrix: Spatial Glass presets,
// rendering tiers, solid fallbacks and accessibility environments on the real
// Home and Settings screens, plus the dev-only Material Lab comparison.
// Drives Chrome over the DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4193)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9336)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-material-cdp-profile'
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR
  ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
  : path.join(root, '.local/v0.6.2-browser-evidence')

mkdirSync(evidenceDir, { recursive: true })

const STATES = [
  { label: 'spatial-full', preset: 'spatial', tier: 'full' },
  { label: 'spatial-balanced', preset: 'spatial', tier: 'balanced' },
  { label: 'spatial-lightweight', preset: 'spatial', tier: 'lightweight' },
  { label: 'spatial-solid', preset: 'spatial', tier: 'solid' },
  { label: 'liquid-full', preset: 'liquid', tier: 'full' },
  { label: 'matte-solid', preset: 'matte', tier: 'full' },
  { label: 'high-contrast', preset: 'highContrast', tier: 'full' },
  { label: 'reduced-transparency', preset: 'spatial', tier: 'full', reduceTransparency: true },
  { label: 'forced-colors', preset: 'spatial', tier: 'full', forcedColors: true },
  { label: 'increased-contrast', preset: 'spatial', tier: 'full', increasedContrast: true },
  { label: 'spatial-full-light', preset: 'spatial', tier: 'full', theme: 'light' },
  { label: 'spatial-solid-light', preset: 'spatial', tier: 'solid', theme: 'light' },
]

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
    await delay(250)
  }

  const screenshot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session)
    writeFileSync(path.join(evidenceDir, name), Buffer.from(data, 'base64'))
  }

  const setViewport = async (width, height, dpr) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: width < 600 }, session)
    await delay(250)
  }

  const setMedia = async (features) => {
    await cdp.send('Emulation.setEmulatedMedia', { media: 'screen', features }, session)
    await delay(150)
  }

  const resetMedia = () => setMedia([
    { name: 'prefers-reduced-transparency', value: 'no-preference' },
    { name: 'forced-colors', value: 'none' },
    { name: 'prefers-contrast', value: 'no-preference' },
    { name: 'prefers-color-scheme', value: 'dark' },
    { name: 'prefers-reduced-motion', value: 'no-preference' },
  ])

  const seed = async (state) => evaluate(`(() => {
    localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
      version: 2, status: 'completed', path: 'easy', step: 'done', interests: ['tv'],
      completedSteps: ['channels'], pendingOperations: [], unresolvedRequirements: [],
      startedAt: 1, updatedAt: 2, completedAt: 2, legacyConfigured: false,
    }))
    localStorage.setItem('kinora.prefs.v2', JSON.stringify({
      demoMode: true,
      theme: '${state.theme ?? 'slate'}',
      themeMode: '${state.theme ?? 'slate'}',
      reduceTransparency: ${Boolean(state.reduceTransparency)},
      material: { preset: '${state.preset}', values: { tier: '${state.tier}' }, surfaces: {} },
    }))
    localStorage.setItem('kinora.profiles.v1', JSON.stringify([
      { id: 'default', name: 'Robert', avatarColor: '#e50d24', avatarIcon: 'user', isKids: false, createdAt: 1 },
    ]))
    localStorage.setItem('kinora.active_profile.v1', 'default')
    localStorage.setItem('kinora.last_session.v1', '/')
    return true
  })()`)

  const measure = () => evaluate(`(() => {
    const root = document.documentElement
    const style = getComputedStyle(root)
    // Chromium serializes color-mix() as color(srgb ... / alpha), not
    // always rgba(). Sample the computed color using the browser's parser.
    const pixel = document.createElement('canvas')
    pixel.width = pixel.height = 1
    const painter = pixel.getContext('2d', { willReadFrequently: true })
    const sampleColor = (value) => {
      if (!value || !painter) return null
      painter.clearRect(0, 0, 1, 1)
      painter.fillStyle = 'transparent'
      painter.fillStyle = value
      painter.fillRect(0, 0, 1, 1)
      return [...painter.getImageData(0, 0, 1, 1).data]
    }
    const colorAlpha = (value) => (sampleColor(value)?.[3] ?? 0) / 255
    const surface = (selector) => {
      const element = document.querySelector(selector)
      if (!element) return null
      const computed = getComputedStyle(element)
      return {
        alpha: colorAlpha(computed.backgroundColor),
        filter: computed.backdropFilter || computed.webkitBackdropFilter || 'none',
        border: computed.borderTopColor,
        shadow: computed.boxShadow !== 'none',
      }
    }
    const surfaces = [...document.querySelectorAll('.material-surface[data-material-surface]')]
    const alphas = surfaces.map((element) => colorAlpha(getComputedStyle(element).backgroundColor))
    const heading = document.querySelector('h1, h2')
    const watermark = document.querySelector('.home-hero-stage-watermark')
    const flag = document.querySelector('.card-wide .card-flag')
    const dismiss = document.querySelector('.card-wide .card-dismiss-btn')
    const overlaps = (a, b) => a && b && !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom)
    const flagOverlap = overlaps(flag?.getBoundingClientRect(), dismiss?.getBoundingClientRect())
    const parseColor = (value) => sampleColor(value)?.slice(0, 3) ?? null
    const luminance = (rgb) => {
      const channel = (part) => { const v = part / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
      return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])
    }
    const contrast = (a, b) => {
      if (!a || !b) return null
      const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return Math.round(((high + 0.05) / (low + 0.05)) * 100) / 100
    }
    const heroTag = document.querySelector('.home-hero-tag')
    const heroTagContrast = contrast(parseColor(heroTag ? getComputedStyle(heroTag).color : null), [9, 11, 16])
    const heroButton = document.querySelector('.home-btn-watch')
    const heroButtonStyle = heroButton ? getComputedStyle(heroButton) : null
    const heroButtonContrast = contrast(parseColor(heroButtonStyle?.color), parseColor(heroButtonStyle?.backgroundColor))
    return {
      theme: root.dataset.themeMode ?? root.dataset.theme ?? null,
      style: root.dataset.materialStyle ?? null,
      tier: root.dataset.materialTier ?? null,
      capability: root.dataset.materialCapability ?? null,
      accessibilityFallback: root.dataset.materialAccessibilityFallback ?? null,
      transparency: root.dataset.transparency ?? null,
      opacityToken: style.getPropertyValue('--material-opacity-effective-global').trim(),
      blurToken: style.getPropertyValue('--material-blur-effective-global').trim(),
      filterToken: style.getPropertyValue('--material-filter-effective-global').trim(),
      sidebar: surface('.sidebar'),
      header: surface('.material-surface[data-material-surface="header"]'),
      surfaceCount: surfaces.length,
      opaqueSurfaces: alphas.filter((value) => value >= 0.999).length,
      translucentSurfaces: alphas.filter((value) => value > 0 && value < 0.999).length,
      unfilledSurfaces: alphas.filter((value) => value === 0).length,
      headingColor: heading ? getComputedStyle(heading).color : null,
      watermarkDisplay: watermark ? getComputedStyle(watermark).display : null,
      flagOverlap,
      heroTagContrast,
      heroButtonContrast,
      pageWidth: root.scrollWidth,
      viewportWidth: window.innerWidth,
      pageHeight: root.scrollHeight,
    }
  })()`)

  await setViewport(1440, 900, 1)
  await resetMedia()
  await navigate(`${origin}/`)
  await seed(STATES[0])
  await navigate(`${origin}/`)

  const results = {}
  for (const state of STATES) {
    await resetMedia()
    if (state.forcedColors) await setMedia([{ name: 'forced-colors', value: 'active' }])
    if (state.increasedContrast) await setMedia([{ name: 'prefers-contrast', value: 'more' }])
    await seed(state)
    await navigate(`${origin}/`)
    await waitFor(() => evaluate('!!document.querySelector(\'[data-material-surface="sidebar"]\')'), `${state.label} shell`)
    const value = await measure()
    results[state.label] = value
    await screenshot(`material-${state.label}-1440x900.png`)
    // The portalled profile menu must use the same optical and accessibility
    // policy as other context menus, not a second set of legacy glass tokens.
    if (['spatial-full', 'reduced-transparency', 'forced-colors'].includes(state.label)) {
      await evaluate('document.querySelector(".header-profile-pill").click()')
      await waitFor(() => evaluate('!!document.querySelector(".header-profile-dropdown")'), 'profile switcher')
      const menu = await evaluate(`(() => {
        const node = document.querySelector('.header-profile-dropdown')
        const style = getComputedStyle(node)
        return { surface: node.dataset.materialSurface, filter: style.backdropFilter,
          backgroundImage: style.backgroundImage, fill: style.backgroundColor }
      })()`)
      assert.equal(menu.surface, 'contextMenu', `${state.label}: profile switcher owns the context menu material`)
      if (state.label === 'spatial-full') {
        assert.ok(menu.filter.includes('blur('), 'The profile menu samples the optical backdrop')
      } else {
        assert.equal(menu.filter, 'none', `${state.label}: profile menu opts out of backdrop sampling`)
        assert.equal(menu.backgroundImage, 'none', `${state.label}: profile menu omits optical decoration`)
        assert.match(menu.fill, /^rgb\(\d+, \d+, \d+\)$/, `${state.label}: profile menu has a solid fill`)
      }
      await screenshot(`material-profile-menu-${state.label}-1440x900.png`)
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session)
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, session)
      assert.equal(await evaluate('document.activeElement.matches(".header-profile-pill")'), true, 'Escape restores the profile button')
    }
    console.log(`MEASURE ${state.label}: theme ${value.theme}, style ${value.style}, tier ${value.tier}, capability ${value.capability}, fallback ${value.accessibilityFallback}, transparency ${value.transparency}, opacity ${value.opacityToken}, blur ${value.blurToken}, filter ${value.filterToken || 'none'}, hero watermark ${value.watermarkDisplay ?? 'absent'}, sample flag overlap ${value.flagOverlap}, hero tag contrast ${value.heroTagContrast}:1, hero action contrast ${value.heroButtonContrast}:1, surfaces ${value.translucentSurfaces} translucent / ${value.opaqueSurfaces} opaque / ${value.unfilledSurfaces} unfilled, page ${value.pageWidth}/${value.viewportWidth}px`)
    assert.ok(value.pageWidth <= value.viewportWidth, `${state.label}: no horizontal overflow`)
    assert.ok(value.surfaceCount >= 3, `${state.label}: material surfaces are present`)
    assert.equal(value.flagOverlap, false, `${state.label}: the sample flag clears the card controls`)
  }

  // Optical tiers keep backdrop sampling and translucent surfaces.
  for (const label of ['spatial-full', 'liquid-full']) {
    const value = results[label]
    assert.equal(value.style, 'optical', `${label}: root reports the optical style`)
    assert.equal(value.capability, 'backdrop', `${label}: root reports backdrop capability`)
    assert.equal(value.accessibilityFallback, 'inactive', `${label}: no accessibility fallback`)
    assert.ok(value.filterToken.includes('blur('), `${label}: backdrop filter is active`)
    assert.ok(value.sidebar?.filter.includes('blur('), `${label}: the sidebar samples its backdrop`)
    assert.ok(value.translucentSurfaces > 0, `${label}: optical surfaces are visibly translucent`)
    assert.ok(value.filterToken.includes('saturate('), `${label}: saturation is part of the filter`)
    assert.notEqual(value.watermarkDisplay, 'none', `${label}: the decorative hero wordmark is present`)
  }
  assert.equal(results['spatial-full'].opacityToken, '70%', 'Spatial Glass full keeps 70 percent opacity')
  assert.equal(results['spatial-full'].blurToken, '20px', 'Spatial Glass full keeps the 20px blur')
  assert.equal(results['spatial-balanced'].tier, 'balanced', 'Balanced reports its tier')
  assert.equal(results['spatial-balanced'].blurToken, '12px', 'Balanced caps blur at 12px')
  assert.equal(results['spatial-lightweight'].tier, 'lightweight', 'Lightweight reports its tier')
  assert.equal(results['spatial-lightweight'].blurToken, '0px', 'Lightweight removes blur')
  assert.equal(results['spatial-lightweight'].filterToken, 'none', 'Lightweight removes the backdrop filter')
  assert.equal(results['liquid-full'].opacityToken, '68%', 'Liquid Glass full keeps 68 percent opacity')
  assert.equal(results['liquid-full'].blurToken, '24px', 'Liquid Glass full keeps the 24px blur')

  // Solid and accessibility states are fully opaque and stop sampling the backdrop.
  for (const label of ['spatial-solid', 'matte-solid', 'high-contrast', 'reduced-transparency', 'forced-colors', 'increased-contrast']) {
    const value = results[label]
    assert.equal(value.tier, 'solid', `${label}: resolver selects the solid tier`)
    assert.equal(value.filterToken, 'none', `${label}: no backdrop filter`)
    assert.equal(value.opacityToken, '100%', `${label}: surfaces are fully opaque`)
    assert.equal(value.sidebar?.filter, 'none', `${label}: the sidebar stops sampling its backdrop`)
    assert.ok(value.opaqueSurfaces > 0, `${label}: material surfaces paint an opaque fill`)
  }
  assert.equal(results['spatial-solid'].style, 'solid', 'Solid fallback reports the solid style')
  assert.equal(results['matte-solid'].style, 'solid', 'Matte reports the solid style')
  assert.equal(results['reduced-transparency'].transparency, 'reduced', 'the reduced transparency preference is applied')
  assert.equal(results['reduced-transparency'].accessibilityFallback, 'active', 'reduced transparency reports the fallback')
  assert.equal(results['forced-colors'].accessibilityFallback, 'active', 'forced colors reports the fallback')
  assert.equal(results['increased-contrast'].accessibilityFallback, 'active', 'increased contrast reports the fallback')
  assert.equal(results['forced-colors'].watermarkDisplay, 'none', 'forced colors hides the decorative hero wordmark')

  // The light theme keeps the same optical and solid behaviour.
  assert.equal(results['spatial-full-light'].theme, 'light', 'the light state reports the light theme')
  assert.ok(results['spatial-full-light'].filterToken.includes('blur('), 'light optical keeps the backdrop filter')
  assert.ok(results['spatial-full-light'].sidebar?.filter.includes('blur('), 'light optical: the sidebar samples its backdrop')
  assert.equal(results['spatial-solid-light'].theme, 'light', 'the light solid state reports the light theme')
  assert.equal(results['spatial-solid-light'].tier, 'solid', 'light solid reports the solid tier')
  assert.ok(results['spatial-solid-light'].opaqueSurfaces > 0, 'light solid paints opaque surfaces')
  assert.ok(results['spatial-full-light'].heroTagContrast >= 4.5, `light optical: the hero kicker keeps text contrast (${results['spatial-full-light'].heroTagContrast}:1)`)
  assert.ok(results['spatial-solid-light'].heroTagContrast >= 4.5, `light solid: the hero kicker keeps text contrast (${results['spatial-solid-light'].heroTagContrast}:1)`)
  assert.ok(results['spatial-full-light'].heroButtonContrast >= 4.5, `light optical: the hero action keeps text contrast (${results['spatial-full-light'].heroButtonContrast}:1)`)
  assert.ok(results['spatial-solid-light'].heroButtonContrast >= 4.5, `light solid: the hero action keeps text contrast (${results['spatial-solid-light'].heroButtonContrast}:1)`)
  assert.ok(results['spatial-full'].heroButtonContrast >= 4.5, `dark optical: the hero action keeps text contrast (${results['spatial-full'].heroButtonContrast}:1)`)

  // 200 percent of 1440x900 keeps the material and the layout.
  await resetMedia()
  await setViewport(720, 450, 2)
  await seed(STATES[0])
  await navigate(`${origin}/`)
  const zoomed = await measure()
  assert.ok(zoomed.pageWidth <= zoomed.viewportWidth, '200 percent: no horizontal overflow')
  assert.equal(zoomed.style, 'optical', '200 percent: the optical style stays active')
  assert.ok(zoomed.sidebar?.filter.includes('blur('), '200 percent: the sidebar still samples its backdrop')
  await screenshot('material-spatial-full-720x450-dpr2.png')
  console.log(`MEASURE 200 percent: style ${zoomed.style}, tier ${zoomed.tier}, surfaces ${zoomed.translucentSurfaces} translucent / ${zoomed.opaqueSurfaces} opaque / ${zoomed.unfilledSurfaces} unfilled, page ${zoomed.pageWidth}/${zoomed.viewportWidth}px`)

  // Settings groups clip their animated contents. The shared menu must escape
  // that clip while still exposing a visible keyboard cursor in high contrast.
  await setViewport(390, 844, 1)
  await setMedia([{ name: 'forced-colors', value: 'active' }])
  await navigate(`${origin}/settings/playback`)
  await waitFor(() => evaluate('!!document.querySelector("#quality")'), 'streaming quality control')
  await evaluate('document.querySelector("#quality").focus()')
  for (let i = 0; i < 2; i += 1) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 }, session)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 }, session)
  }
  await waitFor(() => evaluate('!!document.querySelector("#quality-listbox:popover-open")'), 'top-layer quality options')
  await delay(200)
  const quality = await evaluate(`(() => {
    const list = document.querySelector('#quality-listbox')
    const items = [...list.querySelectorAll('[role=option]')]
    const visible = items.every((option) => {
      const rect = option.getBoundingClientRect()
      return option.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    })
    const active = document.getElementById(document.activeElement.getAttribute('aria-activedescendant'))
    const idle = items.find((option) => option !== active && option.getAttribute('aria-selected') === 'false')
    return { visible, activeFill: getComputedStyle(active).backgroundColor,
      idleFill: getComputedStyle(idle).backgroundColor, focusRetained: document.activeElement.id === 'quality' }
  })()`)
  assert.equal(quality.visible, true, 'Every streaming quality option can be clicked above the accordion clip')
  assert.notEqual(quality.activeFill, quality.idleFill, 'Forced colors still show the current keyboard option')
  assert.equal(quality.focusRetained, true, 'The combobox retains DOM focus')
  await screenshot('material-quality-menu-forced-colors-390x844.png')
  await resetMedia()

  // The Settings controls expose the same preset and tier choices.
  await setViewport(1440, 900, 1)
  await navigate(`${origin}/settings/appearance`)
  await waitFor(() => evaluate('!!document.querySelector("#material-preset")'), 'material preset control')
  await evaluate(`(() => { const details = document.querySelector('details.settings-material-advanced'); if (details) details.open = true; return true })()`)
  await delay(300)
  const controls = await evaluate(`(() => {
    const preset = document.querySelector('#material-preset')
    const row = [...document.querySelectorAll('.settings-toggle-row')].find((item) => item.textContent?.includes('Performance tier'))
    const tier = row?.querySelector('select')
    return {
      presets: [...preset.options].map((option) => option.value),
      presetValue: preset.value,
      tiers: tier ? [...tier.options].map((option) => option.value) : [],
      tierValue: tier?.value ?? null,
      presetLabel: document.querySelector('label[for="material-preset"] .settings-toggle-title')?.textContent ?? null,
    }
  })()`)
  assert.ok(controls.presets.length >= 10, `the preset control lists every preset (${controls.presets.length})`)
  assert.ok(controls.presets.includes('spatial') && controls.presets.includes('liquid') && controls.presets.includes('matte'), 'the preset control includes Spatial, Liquid and Matte')
  assert.deepEqual(controls.tiers, ['full', 'balanced', 'lightweight', 'solid'], 'the tier control lists all four tiers')
  assert.equal(controls.presetValue, 'spatial', 'the saved preset is shown in the control')
  assert.equal(controls.tierValue, 'full', 'the saved tier is shown in the control')
  assert.equal(controls.presetLabel, 'Material preset', 'the preset control has a visible label')
  await screenshot('material-settings-controls-1440x900.png')
  console.log(`MEASURE settings controls: ${controls.presets.length} presets, tiers ${controls.tiers.join('/')}, saved ${controls.presetValue}/${controls.tierValue}`)

  // The dev-only Material Lab keeps the side-by-side comparison and nested surfaces.
  await navigate(`${origin}/dev/material-lab`)
  await waitFor(() => evaluate('document.body.textContent.includes("Controlled Spatial Glass comparison")'), 'Material Lab comparison')
  await evaluate('document.querySelector(".material-lab-environment").scrollIntoView({ block: "start" })')
  await delay(300)
  const lab = await evaluate(`(() => ({
    baseline: document.querySelectorAll('[data-lab-variant="baseline"]').length,
    candidate: document.querySelectorAll('[data-lab-variant="candidate"]').length,
    presets: document.querySelectorAll('[data-lab-preset]').length,
    nested: document.querySelectorAll('.material-lab-nested .material-surface').length,
  }))()`)
  assert.ok(lab.baseline >= 2 && lab.candidate >= 2, `Material Lab shows baseline and candidate pairs (${lab.baseline}/${lab.candidate})`)
  assert.ok(lab.presets >= 12, `Material Lab shows the preset samples (${lab.presets})`)
  await screenshot('material-lab-comparison-1440x900.png')
  console.log(`MEASURE Material Lab: ${lab.baseline} baseline, ${lab.candidate} candidate, ${lab.presets} preset samples`)

  await evaluate(`(() => {
    const select = [...document.querySelectorAll('.material-lab-select select')].find((item) => item.parentElement?.textContent?.includes('Test environment'))
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
    setter.call(select, 'overlap')
    select.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  })()`)
  await delay(300)
  await evaluate('document.querySelector(".material-lab-nested").scrollIntoView({ block: "center" })')
  await delay(300)
  const nested = await evaluate(`(() => ({
    surfaces: document.querySelectorAll('.material-lab-nested .material-surface').length,
    pageWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
  }))()`)
  assert.equal(nested.surfaces, 2, 'the overlapping environment shows two nested surfaces')
  assert.ok(nested.pageWidth <= nested.viewportWidth, 'the overlapping environment adds no overflow')
  await screenshot('material-lab-overlap-1440x900.png')
  console.log(`MEASURE Material Lab overlap: ${nested.surfaces} nested surfaces, page ${nested.pageWidth}/${nested.viewportWidth}px`)

  assert.deepEqual(errors, [], `Browser errors encountered: ${errors.join('; ')}`)
  console.log('PASS: material appearance matrix shows optical, balanced, lightweight, solid, presets, reduced transparency, forced colors, increased contrast, 200 percent layout, Settings controls and the Material Lab comparison without page overflow.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
