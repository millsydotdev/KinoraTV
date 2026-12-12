#!/usr/bin/env node
// Real Chromium check for the application shell and Settings architecture:
// navigation customization lives in Settings only, the sidebar updates from it,
// the compact flyout and the phone drawer keep focus and close on Escape, and
// Settings keeps a grouped category navigation at every viewport, including 200%.
// It drives Chrome over the DevTools protocol with no extra dependency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const port = Number(process.env.KINORA_E2E_PORT ?? 4198)
const origin = `http://127.0.0.1:${port}`
const chromePort = Number(process.env.KINORA_CDP_PORT ?? 9339)
const chromeBin = process.env.KINORA_CHROMIUM ?? '/usr/bin/google-chrome'
const profileDir = process.env.KINORA_CDP_PROFILE ?? '/tmp/kinora-shell-settings-cdp-profile'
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
  await cdp.send('Page.bringToFront', {}, session)

  const pressEscape = async () => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, session)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }, session)
  }

  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session)
    if (result.exceptionDetails) throw new Error(`Evaluate failed: ${result.exceptionDetails.text} ${JSON.stringify(result.exceptionDetails.exception?.description ?? '')}`)
    return result.result.value
  }

  const navigate = async (url) => {
    await cdp.send('Page.navigate', { url }, session)
    await waitFor(() => evaluate('document.readyState === "complete"'), `load of ${url}`)
    await delay(400)
  }

  const setViewport = async (width, height, dpr = 1) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: width < 600 }, session)
    await delay(300)
  }

  const screenshot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session)
    writeFileSync(path.join(evidenceDir, name), Buffer.from(data, 'base64'))
  }

  const seed = async () => {
    if (!(await evaluate('location.origin')).includes('127.0.0.1')) await navigate(`${origin}/`)
    await evaluate(`(() => {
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
  }

  const shell = () => evaluate(`(() => {
    const visible = (el) => Boolean(el && (el.offsetWidth || el.offsetHeight))
    const sidebar = document.querySelector('.sidebar')
    const sidebarLinks = [...document.querySelectorAll('.sidebar a[href]')].map((a) => a.getAttribute('href'))
    const drawerCustomize = sidebar
      ? [...sidebar.querySelectorAll('button, a')].filter((el) => /customi[sz]e|reorder|navigation density/i.test(el.textContent ?? ''))
      : []
    return {
      route: location.pathname + location.search,
      pageWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      sidebarVisible: visible(sidebar),
      sidebarOpen: sidebar?.classList.contains('is-open') ?? false,
      sidebarCollapsed: document.documentElement.dataset.sidebar ?? null,
      sidebarLinks,
      uniqueSidebarLinks: new Set(sidebarLinks).size,
      customizeInSidebar: drawerCustomize.length,
      menuVisible: visible(document.querySelector('.menu-btn')),
      focused: document.activeElement?.className || document.activeElement?.tagName || null,
      focusedLabel: document.activeElement?.getAttribute('aria-label') || document.activeElement?.id || null,
      drawerCloseVisible: visible(document.querySelector('.sidebar-mobile-close')),
      note: document.querySelector('.settings-navigation-customization')?.closest('.settings-nav-group')?.querySelector('h3')?.textContent ?? null,
    }
  })()`)

  const settingsMap = () => evaluate(`(() => {
    const visible = (el) => Boolean(el && (el.offsetWidth || el.offsetHeight))
    const select = document.querySelector('.settings-mobile-section-select')
    const groups = select ? [...select.querySelectorAll('optgroup')].map((g) => ({ label: g.label, count: g.querySelectorAll('option').length })) : []
    return {
      route: location.pathname + location.search,
      pageWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      pageHeight: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
      listVisible: visible(document.querySelector('.settings-nav-col')),
      mobileNavVisible: visible(document.querySelector('.settings-mobile-nav')),
      selectVisible: visible(select),
      selectGroups: groups,
      selectOptions: select ? select.querySelectorAll('option').length : 0,
      groupsInList: [...document.querySelectorAll('.settings-nav-col .settings-nav-group h3')].map((h) => h.textContent?.trim()),
      customizeRows: document.querySelectorAll('.settings-navigation-row').length,
      customizeGroupVisible: visible(document.querySelector('.settings-navigation-customization')),
    }
  })()`)

  const openSettings = async () => {
    await navigate(`${origin}/settings/appearance`)
    await waitFor(() => evaluate('!!document.querySelector(".settings-navigation-customization")'), 'the Settings navigation group')
    await delay(300)
  }

  // 1. Navigation customization lives in Settings, not in the sidebar.
  await setViewport(1440, 900, 1)
  await seed()
  await navigate(`${origin}/`)
  await waitFor(() => evaluate('!!document.querySelector(".sidebar")'), 'the sidebar')
  const homeShell = await shell()
  assert.equal(homeShell.customizeInSidebar, 0, 'shell: the sidebar has no customization control')
  await openSettings()
  const settingsShell = await settingsMap()
  assert.ok(settingsShell.customizeGroupVisible, 'settings: the Navigation group is shown')
  assert.ok(settingsShell.customizeRows >= 8, `settings: navigation rows are listed (${settingsShell.customizeRows})`)
  assert.deepEqual(settingsShell.groupsInList.slice(0, 2), ['Experience & Controls', 'Content & Libraries'], 'settings: categories are grouped, not flat')
  console.log(`MEASURE navigation placement: sidebar customize controls ${homeShell.customizeInSidebar}, Settings rows ${settingsShell.customizeRows}, groups ${settingsShell.groupsInList.length}`)

  // 2. Hiding a destination in Settings updates the sidebar and persists.
  const hidden = await evaluate(`(() => {
    const row = [...document.querySelectorAll('.settings-navigation-row')]
      .find((item) => item.querySelector('span')?.textContent?.trim() === 'Movies & Series')
    const button = row?.querySelector('button[aria-label^="Hide"]')
    if (!button) return null
    button.click()
    return true
  })()`)
  assert.equal(hidden, true, 'settings: the Movies and Series row has a Hide control')
  await delay(400)
  const afterHide = await shell()
  assert.equal(afterHide.sidebarLinks.includes('/movies'), false, 'settings: hiding a destination removes it from the sidebar')
  const saved = await evaluate(`(() => {
    try { return JSON.parse(localStorage.getItem('kinora.sidebar.customization.v1.default') ?? 'null') } catch { return null }
  })()`)
  assert.ok((saved?.hidden ?? []).includes('movies-series'), 'settings: the hidden destination is saved for the profile')
  await screenshot('shell-settings-hidden-movies-1440x900.png')
  const restored = await evaluate(`(() => {
    const row = [...document.querySelectorAll('.settings-navigation-row')]
      .find((item) => item.querySelector('span')?.textContent?.trim() === 'Movies & Series')
    const button = row?.querySelector('button[aria-label^="Show"]')
    if (!button) return false
    button.click()
    return true
  })()`)
  assert.equal(restored, true, 'settings: the destination can be shown again')
  await delay(400)
  const afterShow = await shell()
  assert.equal(afterShow.sidebarLinks.includes('/movies'), true, 'settings: showing the destination returns it to the sidebar')
  console.log(`MEASURE customization: hidden saved ${JSON.stringify((saved?.hidden ?? []).slice(0, 3))}, sidebar /movies after hide ${afterHide.sidebarLinks.includes('/movies')}, after show ${afterShow.sidebarLinks.includes('/movies')}`)

  // 3. The compact icon dock opens a grouped flyout, Escape closes it and focus returns.
  await setViewport(1024, 768, 1)
  // This fixture just visited Settings; don't restore it on the new Home load.
  await evaluate("localStorage.removeItem('kinora.last_session.v1')")
  await navigate(`${origin}/`)
  await waitFor(() => evaluate(`location.pathname === '/' && !!document.querySelector('.sidebar') && !!document.querySelector('.home-hero-cinematic') && !document.querySelector('.route-skeleton')`), 'the settled Home screen and sidebar at 1024')
  const compactState = await shell()
  if (!compactState.sidebarCollapsed || compactState.sidebarCollapsed === 'expanded') {
    await evaluate(`document.querySelector('.sidebar-collapse-btn')?.click()`)
    await delay(400)
  }
  const opened = await evaluate(`(() => {
    const button = [...document.querySelectorAll('.sidebar-section-wrap button[aria-label="Live TV"]')][0]
    if (!button) return null
    button.focus()
    button.click()
    return true
  })()`)
  assert.equal(opened, true, 'compact: the Live TV group has a flyout trigger')
  await waitFor(() => evaluate('!!document.querySelector("#sidebar-flyout-live")'), 'the compact flyout')
  const flyout = await evaluate(`(() => {
    const el = document.querySelector('#sidebar-flyout-live')
    const links = [...el.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'))
    const panel = el.getBoundingClientRect()
    const active = el.querySelector('.sidebar-flyout-link.is-active')
    const box = active?.getBoundingClientRect()
    return {
      links, unique: new Set(links).size, labelled: el.getAttribute('aria-label'),
      panel: [Math.round(panel.left), Math.round(panel.right)],
      active: box ? [Math.round(box.left), Math.round(box.right)] : null,
      activeStyle: active ? { background: getComputedStyle(active).backgroundImage, margin: getComputedStyle(active).margin, padding: getComputedStyle(active).padding, shadow: getComputedStyle(active).boxShadow } : null,
      hitSpill: (() => { const e = document.elementFromPoint(panel.right + 9, panel.top + 45); return e ? e.tagName + '.' + e.className + '|' + (e.textContent ?? '').trim().slice(0, 24) : null })(),
      hitInside: (() => { const e = document.elementFromPoint(panel.left + 40, panel.top + 45); return e ? e.tagName + '.' + e.className + '|' + (e.textContent ?? '').trim().slice(0, 24) : null })(),
    }
  })()`)
  console.log(`MEASURE compact flyout hit test: spill ${JSON.stringify(flyout.hitSpill)}, inside ${JSON.stringify(flyout.hitInside)}`)
  if (flyout.active) {
    assert.ok(flyout.active[1] <= flyout.panel[1], `compact: the active row stays inside the flyout (active ${flyout.active[1]}, panel ${flyout.panel[1]})`)
  }
  console.log(`MEASURE compact flyout rows: panel ${JSON.stringify(flyout.panel)}, active ${JSON.stringify(flyout.active)}, style ${JSON.stringify(flyout.activeStyle)}`)
  assert.ok(flyout.links.length >= 2, 'compact: the flyout lists the group destinations')
  assert.equal(flyout.unique, flyout.links.length, 'compact: the flyout has no duplicate destinations')
  await screenshot('shell-compact-flyout-1024x768.png')
  const compactLink = 'document.querySelector("#sidebar-flyout-live a[href]")'
  await waitFor(() => evaluate(`!!${compactLink}`), 'the first Live TV flyout link')
  await evaluate(`${compactLink}.focus()`)
  await waitFor(() => evaluate(`document.activeElement === ${compactLink}`), 'keyboard focus inside the Live TV flyout')
  await pressEscape()
  await waitFor(() => evaluate(`!document.querySelector('#sidebar-flyout-live')`), 'Escape closes the Live TV flyout')
  const closed = await waitFor(() => evaluate(`(() => {
    const trigger = document.querySelector('.sidebar-section-wrap button[aria-label="Live TV"]')
    return trigger && document.activeElement === trigger ? { focus: trigger.title } : false
  })()`), 'Escape returns focus to the Live TV trigger')
  console.log(`MEASURE compact flyout: ${flyout.links.length} destinations, unique ${flyout.unique}, Escape focus ${JSON.stringify(closed.focus)}`)

  // 4. The phone drawer opens, closes on Escape and returns focus to the menu.
  await setViewport(375, 812, 2)
  await navigate(`${origin}/`)
  await waitFor(() => evaluate('!!document.querySelector(".menu-btn")'), 'the menu button')
  const phoneShell = await shell()
  assert.equal(phoneShell.menuVisible, true, 'phone: the menu button is shown')
  assert.equal(phoneShell.sidebarOpen, false, 'phone: the drawer starts closed')
  await evaluate(`(() => { const b = document.querySelector('.menu-btn'); b.focus(); b.click(); return true })()`)
  await waitFor(() => evaluate('document.querySelector(".sidebar")?.classList.contains("is-open")'), 'the open drawer')
  const drawer = await shell()
  assert.equal(drawer.drawerCloseVisible, true, 'phone: the drawer offers a close control')
  assert.equal(drawer.customizeInSidebar, 0, 'phone: the drawer has no customization control')
  await screenshot('shell-phone-drawer-375x812.png')
  const desktopRoutes = [...homeShell.sidebarLinks].sort()
  const drawerRoutes = [...drawer.sidebarLinks].sort()
  assert.deepEqual(drawerRoutes, desktopRoutes, 'phone: the drawer offers the same destinations as the desktop sidebar')
  await pressEscape()
  const focusTrace = []
  let afterEscape = await shell()
  for (let i = 0; i < 15 && afterEscape.focusedLabel !== 'Open menu'; i += 1) {
    await delay(200)
    afterEscape = await shell()
    focusTrace.push(afterEscape.focusedLabel ?? afterEscape.focused)
  }
  assert.equal(afterEscape.sidebarOpen, false, 'phone: Escape closes the drawer')
  assert.equal(afterEscape.focusedLabel, 'Open menu', `phone: Escape returns focus to the menu button (focus trace ${JSON.stringify(focusTrace)})`)
  console.log(`MEASURE phone focus trace: ${JSON.stringify(focusTrace)}`)
  console.log(`MEASURE phone drawer: ${drawerRoutes.length} destinations, same as desktop ${drawerRoutes.length === desktopRoutes.length}, Escape focus ${JSON.stringify(afterEscape.focusedLabel)}`)

  // 5. Settings keeps a grouped category navigation at each viewport.
  const states = []
  for (const [label, width, height, dpr] of [
    ['desktop', 1440, 900, 1],
    ['tablet', 1024, 768, 1],
    ['phone', 375, 812, 2],
    ['tv', 1920, 1080, 1],
    ['4k', 3840, 2160, 1],
    ['zoom200', 720, 450, 2],
  ]) {
    await setViewport(width, height, dpr)
    await openSettings()
    const map = await settingsMap()
    assert.ok(map.pageWidth <= map.viewportWidth, `settings ${label}: no horizontal overflow`)
    assert.ok(map.listVisible || map.selectVisible, `settings ${label}: a category navigation is shown`)
    if (map.selectVisible) {
      assert.ok(map.selectGroups.length >= 4, `settings ${label}: the mobile select keeps ${map.selectGroups.length} groups`)
      assert.ok(map.selectOptions >= 18, `settings ${label}: the mobile select keeps every category (${map.selectOptions})`)
      assert.equal(map.listVisible, false, `settings ${label}: the long list is replaced, not stacked`)
    } else {
      assert.ok(map.groupsInList.length >= 4, `settings ${label}: the list keeps ${map.groupsInList.length} groups`)
    }
    states.push({ label, ...map })
    await screenshot(`shell-settings-${label}-${width}x${height}.png`)
  }
  const mapLine = states.map((s) => {
    const mode = s.selectVisible ? 'select' : 'list'
    const groups = s.selectVisible ? s.selectGroups.map((g) => `${g.label} ${g.count}`).join(', ') : s.groupsInList.join(', ')
    return `${s.label} ${s.viewportWidth}px ${mode} [${groups}] ${s.pageWidth}/${s.viewportWidth}px`
  }).join('; ')
  console.log(`MEASURE settings map: ${mapLine}`)

  // Search stays reachable in the short 200% viewport and opens its actual row.
  const keyPress = async (key, keyCode) => {
    await cdp.send('Input.dispatchKeyEvent', {
      type: key === 'Enter' ? 'keyDown' : 'rawKeyDown', key, code: key, windowsVirtualKeyCode: keyCode,
      ...(key === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}),
    }, session)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: keyCode }, session)
  }
  const setSettingsSearch = async (value) => evaluate(`(() => {
    const search = document.querySelector('.settings-mobile-nav input[aria-label="Find a setting"]')
    search.focus()
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setValue.call(search, ${JSON.stringify(value)})
    search.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  await evaluate("localStorage.setItem('kinora.settings.group.local-media-libraries', 'false')")
  await setSettingsSearch('a')
  await waitFor(() => evaluate("document.querySelectorAll('.settings-mobile-nav .settings-search-result').length > 5"), 'settings search results at 200%')
  const searchScroll = await evaluate('window.scrollY')
  await keyPress('ArrowUp', 38)
  const searchPlacement = await waitFor(() => evaluate(`(() => {
    const popup = document.querySelector('.settings-mobile-nav .settings-search-results')
    const active = popup?.querySelector('[aria-selected="true"]')
    if (!active) return null
    const bounds = popup.getBoundingClientRect()
    const result = active.getBoundingClientRect()
    return { scroll: popup.scrollTop, top: bounds.top, bottom: bounds.bottom, activeTop: result.top, activeBottom: result.bottom, viewport: innerHeight, headerBottom: document.querySelector('.page-header').getBoundingClientRect().bottom }
  })()`), 'keyboard result at 200%')
  assert.ok(searchPlacement.scroll > 0, 'ArrowUp brings the last match into the list scrollport')
  assert.ok(searchPlacement.top >= searchPlacement.headerBottom && searchPlacement.bottom <= searchPlacement.viewport, 'the whole popup remains inside the viewport at 200%')
  assert.ok(searchPlacement.activeTop >= searchPlacement.top && searchPlacement.activeBottom <= searchPlacement.bottom + 1, 'the selected result is visible')
  assert.equal(await evaluate('window.scrollY'), searchScroll, 'moving in search results does not scroll the app')
  await screenshot('shell-settings-zoom200-keyboard-search.png')
  await setSettingsSearch('local media folders')
  await waitFor(() => evaluate("document.querySelectorAll('.settings-mobile-nav .settings-search-result').length === 1"), 'local media folder result')
  await keyPress('Enter', 13)
  await waitFor(() => evaluate(`
    document.activeElement.id === 'set-local-folders' &&
    document.querySelector('#collapsible-settings-group-local-media-libraries .collapsible-trigger')?.getAttribute('aria-expanded') === 'true'
  `), 'settings search opens its saved collapsed group and focuses its row')
  await keyPress('Tab', 9)
  assert.equal(await evaluate("document.activeElement.dataset.testid"), 'settings-add-media-folder', 'Tab reaches the destination control')
  console.log(`MEASURE settings keyboard search at 200%: ${JSON.stringify(searchPlacement)}, collapsed match revealed, focused, Tab enters its control`)

  // 6. Settings in TV mode keeps the grouped navigation and the Navigation group.
  await setViewport(1920, 1080, 1)
  await openSettings()
  const tv = await settingsMap()
  assert.ok(tv.groupsInList.length >= 4 || tv.selectGroups.length >= 4, 'TV settings: categories stay grouped')
  assert.ok(tv.customizeGroupVisible, 'TV settings: the Navigation group is reachable at 10 feet')
  console.log(`MEASURE TV settings: groups ${tv.groupsInList.length}, list ${tv.listVisible}, select ${tv.selectVisible}, customize ${tv.customizeGroupVisible}`)

  assert.deepEqual(errors, [], `Browser errors encountered: ${errors.join('; ')}`)
  console.log('PASS: navigation customization lives in Settings and drives the sidebar; the sidebar, compact flyout and phone drawer carry no duplicate customization and keep focus on Escape; Settings keeps a grouped category navigation from phone to 4K and at 200%.')
} finally {
  try { cdp?.ws.close() } catch { /* ignore */ }
  chrome.kill('SIGTERM')
  preview.kill('SIGTERM')
}
