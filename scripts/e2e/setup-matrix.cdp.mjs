#!/usr/bin/env node
// Real Chromium matrix for the setup Welcome and Spatial Configuration Studio.
// Measures layout at desktop, tablet, phone, landscape phone, Full HD TV and 4K TV.
// Drives Chrome over the DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4196)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9334)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-setup-matrix-profile'
const evidenceDir = process.env.KINORA_E2E_EVIDENCE_DIR
  ? path.resolve(process.env.KINORA_E2E_EVIDENCE_DIR)
  : path.join(root, '.local/v0.6.2-browser-evidence')
const materialTierWitness = process.env.KINORA_191_SETUP_MATERIAL_TIER ?? ''
assert.ok(['', 'full', 'lightweight', 'solid'].includes(materialTierWitness), 'Choose one exact Setup material tier')

assert.ok(existsSync(path.join(root, 'dist/index.html')), 'Run npm run build first')
mkdirSync(evidenceDir, { recursive: true })

const VIEWPORTS = [
  { label: '320x568', width: 320, height: 568, dpr: 1, mode: 'desktop', compactWelcome: true },
  { label: '375x812', width: 375, height: 812, dpr: 2, mode: 'desktop', compactWelcome: true },
  { label: '768x1024', width: 768, height: 1024, dpr: 1, mode: 'desktop' },
  { label: '844x390', width: 844, height: 390, dpr: 1, mode: 'desktop', compactWelcome: true },
  { label: '1024x768', width: 1024, height: 768, dpr: 1, mode: 'desktop' },
  { label: '1440x900', width: 1440, height: 900, dpr: 1, mode: 'desktop' },
  { label: '1920x1080-tv', width: 1920, height: 1080, dpr: 1, mode: 'tv' },
  { label: '3840x2160-tv', width: 3840, height: 2160, dpr: 1, mode: 'tv' },
]
const matrixViewports = materialTierWitness ? VIEWPORTS.filter((viewport) => viewport.mode === 'tv') : VIEWPORTS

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
    if (result.exceptionDetails) throw new Error(`Evaluate failed: ${result.exceptionDetails.text} ${result.exceptionDetails.exception?.description ?? ''}`)
    return result.result.value
  }

  const navigate = async (url) => {
    await cdp.send('Page.navigate', { url }, session)
    await waitFor(() => evaluate('document.readyState === "complete"'), `load of ${url}`)
    await evaluate('document.fonts.ready.then(() => true)')
  }

  const screenshot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session)
    writeFileSync(path.join(evidenceDir, name), Buffer.from(data, 'base64'))
  }

  await navigate(`${origin}/`)

  for (const viewport of matrixViewports) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.dpr, mobile: viewport.width < 600,
    }, session)
    const prefsSeed = { viewMode: viewport.mode }
    if (materialTierWitness) prefsSeed.material = { preset: 'spatial', values: { tier: materialTierWitness }, surfaces: {} }
    await evaluate(`(() => {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('kinora.onboarding') || key === 'kinora.last_session.v1') localStorage.removeItem(key)
      }
      localStorage.setItem('kinora.prefs.v2', ${JSON.stringify(JSON.stringify(prefsSeed))})
      localStorage.setItem('kinora.active_profile.v1', 'default')
      return true
    })()`)
    await navigate(`${origin}/setup`)
    const welcomeHeading = viewport.mode === 'tv' ? 'Your personal media center, your way' : 'Welcome to Kinora'
    await waitFor(() => evaluate(`!!document.querySelector('h1') && document.querySelector('h1').textContent === ${JSON.stringify(welcomeHeading)}`), `Welcome heading at ${viewport.label}`)
    await delay(250)

    const welcome = await evaluate(`(() => {
      const rect = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
      const h1 = document.querySelector('h1')
      const actions = [...document.querySelectorAll('.setup-welcome-actions > *, .setup-tv-actions > *')]
      const secondary = [...document.querySelectorAll('.setup-secondary-actions > *')]
      const subtitle = document.querySelector('.setup-welcome-subtitle')
      return {
        h1: rect(h1),
        subtitle: subtitle ? rect(subtitle) : null,
        actionCount: actions.length,
        secondaryCount: secondary.length,
        actionHeights: actions.map((action) => Math.round(action.getBoundingClientRect().height)),
        actionBottoms: actions.map((action) => action.getBoundingClientRect().bottom),
        actionDetails: actions.map((action) => {
          const icons = [...action.querySelectorAll(':scope > svg')]
          const bounds = (icon) => { const r = icon?.getBoundingClientRect(); return r ? { width: r.width, height: r.height } : null }
          return { label: action.querySelector('strong')?.textContent?.trim() ?? '',
            copy: action.querySelector(':scope > span')?.textContent?.trim() ?? '',
            icons: icons.length, iconNamesHidden: icons.every((icon) => icon.getAttribute('aria-hidden') === 'true'),
            leadingIcon: bounds(icons[0]), directionIcon: bounds(icons.at(-1)) }
        }),
        actionsBeforeInterests: !!(document.querySelector(".setup-welcome-actions")?.compareDocumentPosition(document.querySelector(".setup-interests")) & Node.DOCUMENT_POSITION_FOLLOWING),
        firstAction: actions[0] ? rect(actions[0]) : null,
        viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight },
      }
    })()`)

    assert.equal(welcome.actionCount, viewport.mode === 'tv' ? 5 : 2, `${viewport.label}: Welcome keeps its path actions (${welcome.actionCount})`)
    assert.equal(welcome.secondaryCount, viewport.mode === 'tv' ? 0 : 3, `${viewport.label}: Welcome keeps its secondary actions (${welcome.secondaryCount})`)
    assert.ok(welcome.h1.left >= 0 && welcome.h1.right <= welcome.viewport.width + 0.5, `${viewport.label}: Welcome heading stays inside the viewport`)
    assert.ok(welcome.viewport.scrollWidth <= welcome.viewport.width, `${viewport.label}: Welcome has no horizontal overflow`)
    if (welcome.subtitle) {
      assert.ok(welcome.h1.bottom <= welcome.subtitle.top + 0.5, `${viewport.label}: Welcome heading and subtitle do not overlap`)
    }
    const minActionHeight = viewport.mode === 'tv' ? 72 : 36
    assert.ok(Math.min(...welcome.actionHeights) >= minActionHeight, `${viewport.label}: Welcome actions keep a usable height (${welcome.actionHeights.join(', ')})`)
    console.log(`WELCOME ${viewport.label} ${viewport.mode}: h1 ${Math.round(welcome.h1.width)}x${Math.round(welcome.h1.height)} at (${Math.round(welcome.h1.left)}, ${Math.round(welcome.h1.top)}); ${welcome.actionCount} actions, heights ${welcome.actionHeights.join('/')}; page ${welcome.viewport.scrollWidth}x${welcome.viewport.scrollHeight} in ${welcome.viewport.width}x${welcome.viewport.height}`)
    await screenshot(`setup-welcome-${viewport.label}.png`)

    if (viewport.compactWelcome) {
      assert.ok(welcome.actionsBeforeInterests, `${viewport.label}: primary choices precede optional interests in focus order`)
      assert.ok(welcome.actionBottoms.every((bottom) => bottom + 4 <= viewport.height), `${viewport.label}: both setup paths are visible without scrolling`)
    }
    if (viewport.mode === 'tv') {
      if (materialTierWitness) {
        const materials = await evaluate(`(() => {
          const root = document.documentElement
          const filter = (element) => getComputedStyle(element).backdropFilter || getComputedStyle(element).webkitBackdropFilter
          return { tier: root.dataset.materialTier,
            globalFilter: getComputedStyle(root).getPropertyValue('--material-filter-effective-global').trim(),
            actions: [...document.querySelectorAll('.setup-tv-actions > *')].map(filter),
            interests: [...document.querySelectorAll('.setup-tv-interests .setup-interest')].map(filter) }
        })()`)
        assert.equal(materials.tier, materialTierWitness, `${viewport.label}: material resolver publishes the seeded effective tier (${JSON.stringify(materials)})`)
        assert.ok(materials.actions.length === 5 && materials.interests.length > 0, `${viewport.label}: measure mounted actions and optional interests (${JSON.stringify(materials)})`)
        assert.ok([...materials.actions, ...materials.interests].every((filter) => filter === materials.globalFilter),
          `${viewport.label}: Setup action and interest cards consume the resolved global filter (${JSON.stringify(materials)})`)
        assert.equal(materials.globalFilter === 'none', materialTierWitness !== 'full',
          `${viewport.label}: Lightweight/Solid opt out of backdrop sampling; Full retains it (${JSON.stringify(materials)})`)
        console.log(`MATERIAL ${viewport.label}: ${materialTierWitness} filter ${materials.globalFilter}; ${materials.actions.length} actions and ${materials.interests.length} interests use the resolved token`)
      }
      assert.deepEqual(welcome.actionDetails.map((action) => action.label), ['Easy Setup', 'Advanced Setup', 'Restore a backup', 'Explore sample content', 'Set up later'], `${viewport.label}: TV setup keeps its five named choices in the requested order`)
      assert.ok(welcome.actionDetails.every((action) => action.copy.length > 0 && action.icons === 2 && action.iconNamesHidden), `${viewport.label}: each TV choice has explanatory copy and two decorative icons (${JSON.stringify(welcome.actionDetails)})`)
      assert.ok(welcome.actionDetails.every((action) => action.leadingIcon?.width >= 30 && action.leadingIcon.height >= 30 && action.directionIcon?.width >= 18 && action.directionIcon.height >= 18), `${viewport.label}: leading and directional indicators remain visible at TV size (${JSON.stringify(welcome.actionDetails)})`)
      assert.ok(welcome.actionBottoms.every((bottom) => bottom + 7 <= viewport.height), `${viewport.label}: every setup choice and its focus ring are visible without scrolling`)
      assert.ok(await evaluate(`getComputedStyle(document.querySelector('.setup--tv'), '::before').backgroundImage.includes('/onboarding/low-orbit.jpg')`), `${viewport.label}: approved artwork is still used`)
      const focusStep = (index) => evaluate(`document.activeElement === document.querySelectorAll('.setup-tv-actions > *')[${index}]`)
      const press = async (key, windowsVirtualKeyCode) => {
        await cdp.send('Input.dispatchKeyEvent', { type: key === 'Enter' ? 'keyDown' : 'rawKeyDown', key, code: key, windowsVirtualKeyCode, ...(key === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}) }, session)
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode }, session)
      }
      await evaluate(`document.querySelector('.setup-tv-actions > *').focus()`)
      for (let i = 1; i < 5; i += 1) {
        await press('ArrowDown', 40)
        await waitFor(() => focusStep(i), `${viewport.label}: Down to choice ${i + 1}`)
        const focusRing = await evaluate(`(() => { const s=getComputedStyle(document.activeElement); return {visible:document.activeElement.matches(':focus-visible'), width:parseFloat(s.outlineWidth), style:s.outlineStyle} })()`)
        assert.ok(focusRing.visible && focusRing.width >= 4 && focusRing.style === 'solid', `${viewport.label}: remote-direction navigation keeps a visible focus ring on choice ${i + 1} (${JSON.stringify(focusRing)})`)
      }
      await press('ArrowUp', 38)
      await waitFor(() => focusStep(3), `${viewport.label}: Up returns to sample content`)
      await press('ArrowDown', 40)
      await waitFor(() => focusStep(4), `${viewport.label}: Down returns to Set up later`)
      await press('Enter', 13)
      await waitFor(() => evaluate(`location.pathname === '/' && JSON.parse(localStorage.getItem('kinora.onboarding.v2'))?.status === 'deferred'`), `${viewport.label}: remote confirm defers setup and opens Home`)
      await evaluate(`Object.keys(localStorage).filter((key) => key.startsWith('kinora.onboarding')).forEach((key) => localStorage.removeItem(key))`)
      await navigate(`${origin}/setup`)
      await waitFor(() => evaluate(`!!document.querySelector('.setup-tv-actions')`), `fresh TV Welcome at ${viewport.label}`)

      await evaluate(`localStorage.setItem('kinora.onboarding.v2', JSON.stringify({
        version: 2, status: 'in_progress', path: 'advanced', step: 'welcome', interests: [],
        completedSteps: [], pendingOperations: ['guide-previous-session'], unresolvedRequirements: [],
        startedAt: 1, updatedAt: 1, completedAt: null, legacyConfigured: false,
        recoveryIssue: null, recoveryResumeStatus: null
      }))`)
      await navigate(`${origin}/setup`)
      await waitFor(() => evaluate(`!!document.querySelector('.setup-storage-notice')`), `${viewport.label}: interrupted operation notice`)
      const interruptedWelcome = await evaluate(`(() => {
        const rect = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
        const notice = document.querySelector('.setup-storage-notice')
        const actions = [...document.querySelectorAll('.setup-tv-actions > *')]
        return { notice: rect(notice), text: notice.textContent.trim(),
          labels: actions.map((action) => action.querySelector('strong')?.textContent?.trim()),
          bounds: actions.map(rect), viewport: { width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth } }
      })()`)
      assert.match(interruptedWelcome.text, /A source request was interrupted before its result could be confirmed/)
      assert.deepEqual(interruptedWelcome.labels, ['Easy Setup', 'Advanced Setup', 'Restore a backup', 'Explore sample content', 'Set up later'], `${viewport.label}: interrupted-state TV actions retain their intended order`)
      assert.ok(interruptedWelcome.notice.left >= 0 && interruptedWelcome.notice.right <= viewport.width + 0.5 &&
        interruptedWelcome.notice.top >= 0 && interruptedWelcome.notice.bottom <= viewport.height, `${viewport.label}: interrupted notice stays within the viewport`)
      assert.ok(interruptedWelcome.bounds.every((box) => box.left >= 0 && box.right <= viewport.width + 0.5 && box.top >= interruptedWelcome.notice.bottom && box.bottom + 7 <= viewport.height),
        `${viewport.label}: all five action targets and their focus rings remain visible after the notice (${JSON.stringify(interruptedWelcome)})`)
      assert.ok(interruptedWelcome.viewport.scrollWidth <= viewport.width, `${viewport.label}: interrupted-state TV Welcome has no horizontal overflow`)
      await screenshot(`setup-welcome-${viewport.label}-interrupted.png`)
      await evaluate(`localStorage.removeItem('kinora.onboarding.v2')`)
      await navigate(`${origin}/setup`)
      await waitFor(() => evaluate(`!!document.querySelector('.setup-tv-actions') && !document.querySelector('.setup-storage-notice')`), `clean TV Welcome after interrupted-state witness at ${viewport.label}`)
    }


    await evaluate(`(() => {
      const button = [...document.querySelectorAll('.setup-welcome-actions button, .setup-tv-actions button')]
        .find((element) => element.textContent.includes('Advanced Setup'))
      button.click()
      return true
    })()`)
    await waitFor(() => evaluate('!!document.querySelector(".setup-studio")'), `Studio at ${viewport.label}`)
    await delay(300)

    const studio = await evaluate(`(() => {
      const rect = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
      const nav = document.querySelector('.setup-studio-nav')
      const workspace = document.querySelector('.setup-studio-workspace')
      const preview = document.querySelector('.setup-studio-preview')
      const compact = document.querySelector('.setup-studio-compact-preview')
      const footerPrimary = document.querySelector('.setup-studio-footer .btn-primary')
      const footer = document.querySelector('.setup-studio-footer')
      const footerChildren = footer ? [...footer.querySelectorAll('.btn')].map(rect) : []
      const links = document.querySelector('.setup-studio-nav-links')
      const primaryLabel = footerPrimary ? { scrollWidth: footerPrimary.scrollWidth, clientWidth: footerPrimary.clientWidth } : null
      return {
        nav: rect(nav),
        workspace: rect(workspace),
        previewVisible: preview ? preview.getBoundingClientRect().width > 0 : false,
        preview: preview ? rect(preview) : null,
        compactVisible: compact ? compact.getBoundingClientRect().width > 0 : false,
        compactSummary: compact ? rect(compact.querySelector('summary')) : null,
        footerPrimary: footerPrimary ? rect(footerPrimary) : null,
        footer: footer ? rect(footer) : null,
        footerChildren,
        primaryLabel,
        links: { scrollWidth: links.scrollWidth, clientWidth: links.clientWidth },
        viewport: { width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth },
      }
    })()`)

    assert.ok(studio.viewport.scrollWidth <= studio.viewport.width, `${viewport.label}: Studio has no horizontal overflow`)
    if (viewport.width <= 600) {
      assert.ok(studio.nav.bottom <= studio.workspace.top + 0.5, `${viewport.label}: Studio navigation sits above the workspace`)
    } else {
      assert.ok(studio.nav.right <= studio.workspace.left + 0.5, `${viewport.label}: Studio navigation does not overlap the workspace`)
    }
    if (studio.previewVisible) {
      assert.ok(studio.workspace.right <= studio.preview.left + 0.5, `${viewport.label}: Studio workspace does not overlap the preview`)
      assert.equal(studio.compactVisible, false, `${viewport.label}: the wide layout must not also show the compact preview`)
    } else {
      assert.equal(studio.compactVisible, true, `${viewport.label}: the narrow layout keeps the compact setup preview`)
      assert.ok(studio.compactSummary.height >= 44, `${viewport.label}: compact preview summary is a full tap target`)
    }
    assert.ok(studio.footerPrimary, `${viewport.label}: Studio keeps its primary footer action`)
    assert.ok(studio.footerPrimary.left >= 0 && studio.footerPrimary.right <= studio.viewport.width + 0.5, `${viewport.label}: Studio primary action stays inside the viewport`)
    assert.ok(studio.footerPrimary.height >= 44, `${viewport.label}: Studio primary action is a full tap target`)
    assert.ok(studio.primaryLabel.scrollWidth <= studio.primaryLabel.clientWidth + 1, `${viewport.label}: Studio primary action label is not clipped`)
    for (const child of studio.footerChildren) {
      assert.ok(child.left >= studio.workspace.left + 0.5, `${viewport.label}: every Studio footer action starts inside the workspace (${Math.round(child.left)} >= ${Math.round(studio.workspace.left)})`)
      assert.ok(child.right <= studio.workspace.right - 0.5, `${viewport.label}: every Studio footer action ends inside the workspace (${Math.round(child.right)} <= ${Math.round(studio.workspace.right)})`)
    }
    console.log(`STUDIO ${viewport.label} ${viewport.mode}: nav ${Math.round(studio.nav.width)}px, workspace ${Math.round(studio.workspace.width)}px, preview ${studio.previewVisible ? `${Math.round(studio.preview.width)}px` : 'hidden'}, compact preview ${studio.compactVisible ? 'visible' : 'hidden'}, primary action ${Math.round(studio.footerPrimary.width)}x${Math.round(studio.footerPrimary.height)}, nav links ${studio.links.scrollWidth}/${studio.links.clientWidth}px, page ${studio.viewport.scrollWidth}/${studio.viewport.width}px`)
    await screenshot(`setup-studio-${viewport.label}.png`)
    if (viewport.label === '375x812') {
      await evaluate(`document.querySelector('.setup-studio-nav-links > :last-child').focus()`)
      const order = []
      for (const label of ['Save and leave', 'Settings', 'Cancel setup']) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }, session)
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }, session)
        const focused = await evaluate(`(() => {
          const el = document.activeElement
          const { top, left } = el.getBoundingClientRect()
          return { label: el.textContent.trim(), utility: !!el.closest('.setup-studio-nav-footer'), top, left }
        })()`)
        assert.equal(focused.utility, true, `${viewport.label}: Tab reaches a Studio utility action`)
        assert.equal(focused.label, label, `${viewport.label}: Tab reaches ${label} in visual order`)
        order.push(focused)
      }
      assert.ok(order[0].top < order[1].top && order[1].top === order[2].top && order[1].left < order[2].left,
        `${viewport.label}: Studio keyboard and visual utility order agree`)
      await screenshot(`setup-studio-keyboard-utilities-${viewport.label}.png`)
    }
  }

  assert.deepEqual(errors, [], `Browser errors encountered: ${errors.join('; ')}`)
  const viewportScope = materialTierWitness ? 'both tested TV viewports for the selected material tier' : 'all eight tested viewports, including compact portrait, landscape, 1080p TV and 4K TV'
  console.log(`PASS: setup Welcome and Studio keep their actions, headings, preview columns and footer inside the viewport with no horizontal overflow at ${viewportScope}.`)
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
