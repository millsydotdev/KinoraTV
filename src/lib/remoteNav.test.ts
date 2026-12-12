// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { playNavTickSound } from './soundEffects'
import {
  calculateSpatialScore,
  focusAndReveal,
  getFocusableCandidates,
  initGlobalRemoteNav,
  isTypingActive,
  navigateSpatial,
  restoreRouteFocus,
  saveRouteFocus,
} from './remoteNav'
import { getEffectiveInputProfile, getLastInputSource, loadInputConfig, reportInputActivity, resetInputModality } from './inputManager'

vi.mock('./soundEffects', () => ({ playNavTickSound: vi.fn() }))

describe('Kinora Universal Spatial Navigation', () => {
  let container: HTMLDivElement

  beforeEach(() => {
    reportInputActivity({ action: null, source: 'keyboard', profile: 'keyboard', deviceLabel: 'Keyboard', rawInput: 'test-reset' })
    container = document.createElement('div')
    container.id = 'main'
    document.body.appendChild(container)
  })

  afterEach(() => {
    container.remove()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('detects when the user is actively typing in text fields', () => {
    const input = document.createElement('input')
    input.type = 'text'
    container.appendChild(input)

    input.focus()
    expect(isTypingActive()).toBe(true)

    const textarea = document.createElement('textarea')
    container.appendChild(textarea)
    textarea.focus()
    expect(isTypingActive()).toBe(true)

    const button = document.createElement('button')
    container.appendChild(button)
    button.focus()
    expect(isTypingActive()).toBe(false)
  })

  it('calculates spatial scores correctly for directional alignment', () => {
    const fromRect = {
      left: 100,
      right: 200,
      top: 100,
      bottom: 150,
      width: 100,
      height: 50,
    } as DOMRect

    // Target directly to the right
    const rightTarget = {
      left: 220,
      right: 320,
      top: 100,
      bottom: 150,
      width: 100,
      height: 50,
    } as DOMRect

    const rightScore = calculateSpatialScore(fromRect, rightTarget, 'right')
    expect(rightScore).not.toBeNull()
    expect(rightScore).toBeGreaterThan(0)

    // Target to the left should return null when navigating right
    const leftTarget = {
      left: 10,
      right: 90,
      top: 100,
      bottom: 150,
      width: 80,
      height: 50,
    } as DOMRect

    expect(calculateSpatialScore(fromRect, leftTarget, 'right')).toBeNull()

    // Target directly below
    const downTarget = {
      left: 100,
      right: 200,
      top: 170,
      bottom: 220,
      width: 100,
      height: 50,
    } as DOMRect

    const downScore = calculateSpatialScore(fromRect, downTarget, 'down')
    expect(downScore).not.toBeNull()
    expect(calculateSpatialScore(fromRect, downTarget, 'up')).toBeNull()
  })

  it('identifies focusable candidates within the container', () => {
    const btn1 = document.createElement('button')
    btn1.textContent = 'Button 1'
    const btn2 = document.createElement('button')
    btn2.disabled = true
    const link = document.createElement('a')
    link.href = '#test'
    link.textContent = 'Link'

    container.appendChild(btn1)
    container.appendChild(btn2)
    container.appendChild(link)

    // Mock bounding client rects for testing
    vi.spyOn(btn1, 'getBoundingClientRect').mockReturnValue({
      width: 100,
      height: 40,
      left: 10,
      right: 110,
      top: 10,
      bottom: 50,
    } as DOMRect)
    vi.spyOn(link, 'getBoundingClientRect').mockReturnValue({
      width: 80,
      height: 30,
      left: 130,
      right: 210,
      top: 10,
      bottom: 40,
    } as DOMRect)

    const candidates = getFocusableCandidates(container)
    expect(candidates).toContain(btn1)
    expect(candidates).toContain(link)
    expect(candidates).not.toContain(btn2)
  })

  it('excludes controls hidden by ancestors, inert, computed styles, or disabled fieldsets', () => {
    const visible = document.createElement('button')
    const hiddenParent = document.createElement('div')
    hiddenParent.style.display = 'none'
    const hiddenChild = document.createElement('button')
    hiddenParent.append(hiddenChild)
    const inertParent = document.createElement('div')
    inertParent.setAttribute('inert', '')
    const inertChild = document.createElement('button')
    inertParent.append(inertChild)
    const ariaHiddenParent = document.createElement('div')
    ariaHiddenParent.setAttribute('aria-hidden', 'true')
    const ariaHiddenChild = document.createElement('button')
    ariaHiddenParent.append(ariaHiddenChild)
    const visibilityParent = document.createElement('div')
    visibilityParent.style.visibility = 'hidden'
    const visibilityChild = document.createElement('button')
    visibilityParent.append(visibilityChild)
    const fieldset = document.createElement('fieldset')
    fieldset.disabled = true
    const disabledChild = document.createElement('button')
    fieldset.append(disabledChild)
    const unfocusableRole = document.createElement('div')
    unfocusableRole.setAttribute('role', 'button')

    container.append(visible, hiddenParent, inertParent, ariaHiddenParent, visibilityParent, fieldset, unfocusableRole)
    vi.spyOn(visible, 'getBoundingClientRect').mockReturnValue({ width: 20, height: 20 } as DOMRect)

    expect(getFocusableCandidates(container)).toEqual([visible])
  })

  it('moves focus spatially between adjacent cards', () => {
    const card1 = document.createElement('button')
    card1.id = 'card-1'
    const card2 = document.createElement('button')
    card2.id = 'card-2'

    container.appendChild(card1)
    container.appendChild(card2)

    vi.spyOn(card1, 'getBoundingClientRect').mockReturnValue({
      left: 50,
      right: 150,
      top: 100,
      bottom: 200,
      width: 100,
      height: 100,
    } as DOMRect)

    vi.spyOn(card2, 'getBoundingClientRect').mockReturnValue({
      left: 180,
      right: 280,
      top: 100,
      bottom: 200,
      width: 100,
      height: 100,
    } as DOMRect)

    card1.focus()
    expect(document.activeElement).toBe(card1)

    const moved = navigateSpatial('right')
    expect(moved).toBe(true)
    expect(document.activeElement).toBe(card2)
  })

  it('confines spatial focus inside active modal dialogs', () => {
    const bgButton = document.createElement('button')
    bgButton.id = 'bg-btn'
    container.appendChild(bgButton)

    const dialog = document.createElement('dialog')
    dialog.open = true
    const modalBtn1 = document.createElement('button')
    modalBtn1.id = 'modal-btn-1'
    const modalBtn2 = document.createElement('button')
    modalBtn2.id = 'modal-btn-2'

    dialog.appendChild(modalBtn1)
    dialog.appendChild(modalBtn2)
    document.body.appendChild(dialog)

    vi.spyOn(modalBtn1, 'getBoundingClientRect').mockReturnValue({
      left: 200,
      right: 300,
      top: 200,
      bottom: 240,
      width: 100,
      height: 40,
    } as DOMRect)

    vi.spyOn(modalBtn2, 'getBoundingClientRect').mockReturnValue({
      left: 200,
      right: 300,
      top: 260,
      bottom: 300,
      width: 100,
      height: 40,
    } as DOMRect)

    modalBtn1.focus()
    const moved = navigateSpatial('down')
    expect(moved).toBe(true)
    expect(document.activeElement).toBe(modalBtn2)

    dialog.remove()
  })

  it('saves and restores focus across route paths', () => {
    const homeBtn = document.createElement('button')
    homeBtn.id = 'home-hero-btn'
    container.appendChild(homeBtn)
    vi.spyOn(homeBtn, 'getBoundingClientRect').mockReturnValue({ width: 20, height: 20 } as DOMRect)

    homeBtn.focus()
    saveRouteFocus('/')

    document.body.focus()

    const restored = restoreRouteFocus('/')
    expect(restored).toBe(true)
    expect(document.activeElement).toBe(homeBtn)
  })

  it('does not play TV navigation feedback when restoring route focus', () => {
    const previousMode = document.documentElement.dataset.mode
    document.documentElement.dataset.mode = 'tv'
    const target = document.createElement('button')
    target.setAttribute('data-nav-default', 'true')
    container.appendChild(target)
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ width: 20, height: 20 } as DOMRect)
    vi.mocked(playNavTickSound).mockClear()
    reportInputActivity({ action: 'right', source: 'remote', profile: 'pc-remote', deviceLabel: 'Remote', rawInput: 'Right' })

    expect(restoreRouteFocus('/tv-route-startup-focus')).toBe(true)
    expect(document.activeElement).toBe(target)
    expect(playNavTickSound).not.toHaveBeenCalled()

    const saved = document.createElement('button')
    saved.id = 'saved-route-focus'
    container.appendChild(saved)
    vi.spyOn(saved, 'getBoundingClientRect').mockReturnValue({ width: 20, height: 20 } as DOMRect)
    saved.focus()
    saveRouteFocus('/tv-route-return-focus')
    const other = document.createElement('button')
    container.appendChild(other)
    other.focus()
    expect(document.activeElement).toBe(other)
    expect(restoreRouteFocus('/tv-route-return-focus')).toBe(true)
    expect(document.activeElement).toBe(saved)
    expect(playNavTickSound).not.toHaveBeenCalled()

    if (previousMode === undefined) delete document.documentElement.dataset.mode
    else document.documentElement.dataset.mode = previousMode
  })

  it('keeps TV navigation feedback for directional user movement', () => {
    const previousMode = document.documentElement.dataset.mode
    document.documentElement.dataset.mode = 'tv'
    const first = document.createElement('button')
    const second = document.createElement('button')
    container.append(first, second)
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 20, top: 0, bottom: 20, width: 20, height: 20 } as DOMRect)
    vi.spyOn(second, 'getBoundingClientRect').mockReturnValue({ left: 30, right: 50, top: 0, bottom: 20, width: 20, height: 20 } as DOMRect)
    first.focus()
    vi.mocked(playNavTickSound).mockClear()

    expect(navigateSpatial('right')).toBe(true)
    expect(document.activeElement).toBe(second)
    expect(playNavTickSound).toHaveBeenCalledOnce()

    if (previousMode === undefined) delete document.documentElement.dataset.mode
    else document.documentElement.dataset.mode = previousMode
  })

  it('ignores synthetic pointer events for modality and remote focus', () => {
    const target = document.createElement('button')
    container.appendChild(target)
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ width: 20, height: 20 } as DOMRect)
    reportInputActivity({ action: 'right', source: 'remote', profile: 'pc-remote', deviceLabel: 'Remote', rawInput: 'Right' })
    focusAndReveal(target, false, 'remote')
    expect(target.getAttribute('data-tv-focused')).toBe('true')

    const cleanup = initGlobalRemoteNav()
    window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: 100 }))
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: 500 }))
    expect(getLastInputSource()).toBe('remote')

    expect(document.activeElement).toBe(target)
    expect(target.getAttribute('data-tv-focused')).toBe('true')
    expect(getLastInputSource()).toBe('remote')
    cleanup()
  })

  it.each(['mouse', 'touch'])('changes stale Auto controller prompts on trusted %s input without overriding manual styles', (pointerType) => {
    const previousPlatform = document.documentElement.dataset.platform
    delete document.documentElement.dataset.platform
    const subscribe = vi.spyOn(window, 'addEventListener')
    const cleanup = initGlobalRemoteNav()
    try {
      const onPointerDown = subscribe.mock.calls.find(([name]) => name === 'pointerdown')?.[1] as EventListener
      expect(onPointerDown).toBeTypeOf('function')
      const config = { ...loadInputConfig(), profile: 'auto' as const }
      reportInputActivity({ action: 'down', source: 'gamepad', profile: 'xbox', deviceLabel: 'Xbox', rawInput: 'D-Pad Down' })
      expect(getEffectiveInputProfile(config)).toBe('xbox')

      // Unit-drive the registered handler; real trusted browser input is verified separately.
      onPointerDown({ isTrusted: true, pointerType, type: 'pointerdown' } as PointerEvent)
      expect(getLastInputSource()).toBe(pointerType === 'touch' ? 'touch' : 'pointer')
      expect(getEffectiveInputProfile(config)).toBe('keyboard')
      expect(getEffectiveInputProfile({ ...config, profile: 'xbox' })).toBe('xbox')
      document.documentElement.dataset.platform = 'android-tv'
      expect(getEffectiveInputProfile(config)).toBe('firestick')
    } finally {
      if (previousPlatform === undefined) delete document.documentElement.dataset.platform
      else document.documentElement.dataset.platform = previousPlatform
      cleanup()
    }
  })

  it('restores route focus without a stale remote marker after pointer takeover', () => {
    const target = document.createElement('button')
    target.id = 'route-focus-pointer-takeover'
    container.appendChild(target)
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ width: 20, height: 20 } as DOMRect)
    focusAndReveal(target, false, 'remote')
    saveRouteFocus('/route-focus-pointer-takeover')
    reportInputActivity({ action: null, source: 'pointer', profile: 'keyboard', deviceLabel: 'Pointer', rawInput: 'pointerdown' })
    target.blur()

    expect(restoreRouteFocus('/route-focus-pointer-takeover')).toBe(false)
    expect(document.activeElement).not.toBe(target)
    expect(target.hasAttribute('data-tv-focused')).toBe(false)
  })

  it('clears remote focus when the active gamepad disconnects', () => {
    const target = document.createElement('button')
    container.appendChild(target)
    reportInputActivity({ action: 'right', source: 'gamepad', profile: 'generic-gamepad', deviceLabel: 'Pad A', rawInput: 'Right' })
    focusAndReveal(target, false, 'gamepad')
    const cleanup = initGlobalRemoteNav()

    resetInputModality()
    expect(getLastInputSource()).toBe('keyboard')
    expect(target.hasAttribute('data-tv-focused')).toBe(false)
    cleanup()
  })

  it('uses the route heading instead of the PageHeader history arrow for fallback focus', () => {
    const back = document.createElement('button')
    back.setAttribute('aria-label', 'Go back')
    const heading = document.createElement('h1')
    heading.className = 'page-title'
    heading.tabIndex = -1
    container.append(back, heading)
    vi.spyOn(back, 'getBoundingClientRect').mockReturnValue({ width: 20, height: 20 } as DOMRect)
    reportInputActivity({ action: null, source: 'keyboard', profile: 'keyboard', deviceLabel: 'Keyboard', rawInput: 'Tab' })

    expect(restoreRouteFocus('/route-heading-fallback')).toBe(true)
    expect(document.activeElement).toBe(heading)
    expect(back.hasAttribute('data-tv-focused')).toBe(false)
  })

  it('leaves focus to an open guided tour after a route change', () => {
    const fallback = document.createElement('button')
    fallback.setAttribute('data-nav-default', 'true')
    const target = document.createElement('a')
    target.href = '/sources'
    container.append(fallback, target)
    vi.spyOn(fallback, 'getBoundingClientRect').mockReturnValue({ width: 20, height: 20 } as DOMRect)
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ width: 20, height: 20 } as DOMRect)
    reportInputActivity({ action: null, source: 'keyboard', profile: 'keyboard', deviceLabel: 'Keyboard', rawInput: 'Tab' })
    const tour = document.createElement('aside')
    tour.setAttribute('data-material-surface', 'tourGuidance')
    document.body.appendChild(tour)
    target.focus()

    expect(restoreRouteFocus('/route-guided-tour')).toBe(false)
    expect(document.activeElement).toBe(target)
    expect(fallback.hasAttribute('data-tv-focused')).toBe(false)
  })

  it('skips invalid default and stale restored focus targets', () => {
    const stale = document.createElement('button')
    stale.id = 'stale-target'
    const fallback = document.createElement('button')
    fallback.setAttribute('data-nav-default', 'true')
    container.append(stale, fallback)
    vi.spyOn(stale, 'getBoundingClientRect').mockReturnValue({ width: 20, height: 20 } as DOMRect)
    vi.spyOn(fallback, 'getBoundingClientRect').mockReturnValue({ width: 20, height: 20 } as DOMRect)

    stale.focus()
    saveRouteFocus('/invalid-target-test')
    stale.disabled = true
    document.body.focus()
    reportInputActivity({ action: null, source: 'keyboard', profile: 'keyboard', deviceLabel: 'Keyboard', rawInput: 'Tab' })

    expect(navigateSpatial('down')).toBe(true)
    expect(document.activeElement).toBe(fallback)

    stale.focus()
    stale.disabled = true
    expect(restoreRouteFocus('/invalid-target-test')).toBe(true)
    expect(document.activeElement).toBe(fallback)
  })

  it('listens to keyboard events and does not crash when unmounted', () => {
    const cleanup = initGlobalRemoteNav()
    expect(typeof cleanup).toBe('function')

    const keyEvent = new KeyboardEvent('keydown', { key: 'ArrowRight' })
    expect(() => window.dispatchEvent(keyEvent)).not.toThrow()

    cleanup()
  })

  it('dispatches kinora:remote-color on TV remote color keys (Red, Green, Yellow, Blue)', () => {
    const cleanup = initGlobalRemoteNav()
    const receivedColors: string[] = []
    const onColor = (e: Event) => {
      receivedColors.push((e as CustomEvent<{ color: string }>).detail.color)
    }
    window.addEventListener('kinora:remote-color', onColor)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ColorF0Red', bubbles: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ColorF1Green', bubbles: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ColorF2Yellow', bubbles: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ColorF3Blue', bubbles: true }))

    expect(receivedColors).toEqual(['red', 'green', 'yellow', 'blue'])

    window.removeEventListener('kinora:remote-color', onColor)
    cleanup()
  })

  it('does not navigate back on Escape when defaultPrevented or when a modal/drawer is open', () => {
    const navSpy = vi.fn()
    ;(window as unknown as { __kinora_navigate?: (to: string | number) => void }).__kinora_navigate = navSpy
    window.history.pushState({}, '', '/movies')

    const cleanup = initGlobalRemoteNav()

    // 1. defaultPrevented Escape must not trigger nav(-1)
    const prevented = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    prevented.preventDefault()
    window.dispatchEvent(prevented)
    expect(navSpy).not.toHaveBeenCalled()

    // 2. Open [role="dialog"] overlay without a close button must NOT fall through to nav(-1)
    const drawer = document.createElement('div')
    drawer.setAttribute('role', 'dialog')
    document.body.appendChild(drawer)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(navSpy).not.toHaveBeenCalled()
    drawer.remove()

    // 3. On /watch/:ref, Escape yields to Player's own layered handler
    window.history.pushState({}, '', '/watch/channel%3Aone')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(navSpy).not.toHaveBeenCalled()

    // 4. On a normal non-watch screen with no overlay, Escape navigates back once
    window.history.pushState({}, '', '/movies')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(navSpy).toHaveBeenCalledWith(-1)

    delete (window as unknown as { __kinora_navigate?: (to: string | number) => void }).__kinora_navigate
    cleanup()
  })

  it('sends Back to the topmost visible overlay before a lower dialog', () => {
    const lower = document.createElement('div')
    lower.setAttribute('role', 'dialog')
    lower.style.zIndex = '100'
    const top = document.createElement('div')
    top.setAttribute('role', 'dialog')
    top.style.zIndex = '200'
    const lowerClose = document.createElement('button')
    const topClose = document.createElement('button')
    lowerClose.setAttribute('aria-label', 'Close')
    topClose.setAttribute('aria-label', 'Close')
    const closeLower = vi.fn()
    const closeTop = vi.fn()
    lowerClose.onclick = closeLower
    topClose.onclick = closeTop
    lower.append(lowerClose)
    top.append(topClose)
    document.body.append(top, lower)
    const cleanup = initGlobalRemoteNav()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(closeTop).toHaveBeenCalledOnce()
    expect(closeLower).not.toHaveBeenCalled()
    cleanup()
    top.remove()
    lower.remove()
  })

  it('allows spatial navigation between main content and sidebar inside .shell and blocks Back on ambient screensaver backdrop', () => {
    container.remove()
    const shell = document.createElement('div')
    shell.className = 'shell'
    const sidebar = document.createElement('aside')
    sidebar.className = 'sidebar'
    const navBtn = document.createElement('button')
    navBtn.id = 'sidebar-home'
    sidebar.appendChild(navBtn)

    const main = document.createElement('main')
    main.id = 'main'
    const cardBtn = document.createElement('button')
    cardBtn.id = 'main-card'
    main.appendChild(cardBtn)

    shell.append(sidebar, main)
    document.body.appendChild(shell)

    vi.spyOn(navBtn, 'getBoundingClientRect').mockReturnValue({
      left: 16, right: 200, top: 100, bottom: 144, width: 184, height: 44,
    } as DOMRect)
    vi.spyOn(cardBtn, 'getBoundingClientRect').mockReturnValue({
      left: 260, right: 460, top: 100, bottom: 144, width: 200, height: 44,
    } as DOMRect)

    cardBtn.focus()
    expect(navigateSpatial('left')).toBe(true)
    expect(document.activeElement).toBe(navBtn)

    expect(navigateSpatial('right')).toBe(true)
    expect(document.activeElement).toBe(cardBtn)

    const navSpy = vi.fn()
    ;(window as unknown as { __kinora_navigate?: (to: string | number) => void }).__kinora_navigate = navSpy
    window.history.pushState({}, '', '/movies')
    const cleanup = initGlobalRemoteNav()

    const screensaver = document.createElement('div')
    screensaver.className = 'ambient-screensaver-backdrop'
    document.body.appendChild(screensaver)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(navSpy).not.toHaveBeenCalled()

    screensaver.remove()
    delete (window as unknown as { __kinora_navigate?: (to: string | number) => void }).__kinora_navigate
    cleanup()
    shell.remove()
  })

  it('jumps vertically to the aligned column in a 2D card grid and moves from column 0 to the active sidebar item on ArrowLeft', () => {
    container.remove()
    const shell = document.createElement('div')
    shell.className = 'shell'
    const sidebar = document.createElement('aside')
    sidebar.className = 'sidebar'
    const sideHome = document.createElement('button')
    sideHome.id = 'side-home'
    const sideMovies = document.createElement('button')
    sideMovies.id = 'side-movies'
    sideMovies.className = 'is-active'
    const sideLive = document.createElement('button')
    sideLive.id = 'side-live'
    sidebar.append(sideHome, sideMovies, sideLive)

    const main = document.createElement('main')
    main.id = 'main'
    const r0c0 = document.createElement('button')
    const r0c1 = document.createElement('button')
    const r1c0 = document.createElement('button')
    const r1c1 = document.createElement('button')
    main.append(r0c0, r0c1, r1c0, r1c1)

    shell.append(sidebar, main)
    document.body.appendChild(shell)

    vi.spyOn(sideHome, 'getBoundingClientRect').mockReturnValue({ left: 16, right: 200, top: 60, bottom: 104, width: 184, height: 44 } as DOMRect)
    vi.spyOn(sideMovies, 'getBoundingClientRect').mockReturnValue({ left: 16, right: 200, top: 120, bottom: 164, width: 184, height: 44 } as DOMRect)
    vi.spyOn(sideLive, 'getBoundingClientRect').mockReturnValue({ left: 16, right: 200, top: 420, bottom: 464, width: 184, height: 44 } as DOMRect)

    vi.spyOn(r0c0, 'getBoundingClientRect').mockReturnValue({ left: 260, right: 440, top: 180, bottom: 380, width: 180, height: 200 } as DOMRect)
    vi.spyOn(r0c1, 'getBoundingClientRect').mockReturnValue({ left: 460, right: 640, top: 180, bottom: 380, width: 180, height: 200 } as DOMRect)
    vi.spyOn(r1c0, 'getBoundingClientRect').mockReturnValue({ left: 260, right: 440, top: 400, bottom: 600, width: 180, height: 200 } as DOMRect)
    vi.spyOn(r1c1, 'getBoundingClientRect').mockReturnValue({ left: 460, right: 640, top: 400, bottom: 600, width: 180, height: 200 } as DOMRect)

    // 2D vertical jump: row 0 col 1 -> row 1 col 1 -> row 0 col 1
    r0c1.focus()
    expect(navigateSpatial('down')).toBe(true)
    expect(document.activeElement).toBe(r1c1)
    expect(navigateSpatial('up')).toBe(true)
    expect(document.activeElement).toBe(r0c1)

    // Left from column 1 moves to column 0 in main (not sidebar)
    expect(navigateSpatial('left')).toBe(true)
    expect(document.activeElement).toBe(r0c0)

    // Left from column 0 on row 1 moves to the active sidebar item (sideMovies), even though sideLive is vertically closer
    r1c0.focus()
    expect(navigateSpatial('left')).toBe(true)
    expect(document.activeElement).toBe(sideMovies)

    shell.remove()
  })

  it('handles Firestick, Android TV, and PC remote transport, menu, and back keys cleanly', () => {
    const cleanup = initGlobalRemoteNav()
    const seekDeltas: number[] = []
    let paletteOpened = 0
    let stopped = 0

    const onSeek = (e: Event) => seekDeltas.push((e as CustomEvent<{ deltaSec: number }>).detail.deltaSec)
    const onPalette = () => { paletteOpened += 1 }
    const onStop = () => { stopped += 1 }

    window.addEventListener('kinora:remote_seek_delta', onSeek)
    window.addEventListener('kinora:command-palette', onPalette)
    window.addEventListener('kinora:remote_stop', onStop)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'MediaRewind', bubbles: true, cancelable: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'MediaFastForward', bubbles: true, cancelable: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'MediaStop', bubbles: true, cancelable: true }))

    expect(seekDeltas).toEqual([-10, 10])
    expect(paletteOpened).toBe(1)
    expect(stopped).toBe(1)

    window.removeEventListener('kinora:remote_seek_delta', onSeek)
    window.removeEventListener('kinora:command-palette', onPalette)
    window.removeEventListener('kinora:remote_stop', onStop)
    cleanup()
  })
})
