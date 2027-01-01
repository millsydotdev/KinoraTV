import { uiScrollBehavior } from './motion'
import { getTopOverlay } from './overlayFocus'
// Reusable universal spatial navigation and remote control manager for Kinora.
// Supports keyboards, Firestick / Android TV / PC remotes (IR, RF, MCE, CEC, AirMouse),
// and game controllers (Xbox, PlayStation PS4/PS5, Nintendo Switch, generic HID).
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import {
  kinoraChangeChannel,
  kinoraNavigate,
  kinoraToggleMute,
  kinoraTogglePlayback,
} from './commands'
import {
  dispatchUnifiedInputAction,
  getEffectiveInputProfile,
  getLastInputActivity,
  getLastInputSource,
  isInputCaptureMode,
  loadInputConfig,
  reportInputActivity,
  resetInputModality,
  resolveKeyboardAction,
  type InputAction,
  type InputSourceKind,
  type ResolvedInputProfile,
} from './inputManager'
import { playNavTickSound } from './soundEffects'

export type NavDirection = 'up' | 'down' | 'left' | 'right'

export interface RemoteNavOptions {
  enabled?: boolean
  debug?: boolean
  onNavigateBack?: () => void
  onNavigateHome?: () => void
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
  '[role="button"]:not([disabled])',
  '[role="tab"]:not([disabled])',
  '[role="radio"]:not([disabled])',
  '[role="menuitem"]:not([disabled])',
  '.card[role="button"]:not([disabled])',
  '.tile:not([disabled])',
  '.rail-card:not([disabled])',
  '.btn:not([disabled])',
  '.chip:not([disabled])',
  '[data-nav-item="true"]:not([disabled])',
].join(', ')

// Memory storage for restoring focus when navigating between routes
const routeFocusMemory = new Map<string, string>()

/** Determines whether the user is currently editing text or in an input field. */
export function isTypingActive(): boolean {
  if (typeof document === 'undefined') return false
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  if (tag === 'INPUT') {
    const inputType = (el as HTMLInputElement).type?.toLowerCase()
    // Range and checkbox controls can still accept remote navigation
    return !['checkbox', 'radio', 'range', 'button', 'submit'].includes(inputType)
  }
  return (
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    el.isContentEditable ||
    Boolean(el.closest('[contenteditable="true"]'))
  )
}

/** Finds the active containment boundary (e.g. open modal dialog, drawer, app shell including sidebar, or main window). */
export function getActiveContainer(): HTMLElement {
  if (typeof document === 'undefined') return {} as HTMLElement
  const openModal = getTopOverlay()

  if (openModal) {
    return openModal
  }

  const shell = document.querySelector('.shell') as HTMLElement | null
  if (shell) {
    return shell
  }

  const main = document.getElementById('main')
  return main || document.body
}

/** Collects all currently visible, focusable elements within the active container. */
export function getFocusableCandidates(container: HTMLElement = getActiveContainer()): HTMLElement[] {
  if (!container || typeof container.querySelectorAll !== 'function') return []
  const elements = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))

  return elements.filter((el) => {
    if (el.tabIndex < 0 || el.matches(':disabled')) return false
    for (let parent: HTMLElement | null = el; parent; parent = parent.parentElement) {
      const styles = window.getComputedStyle(parent)
      if (parent.hidden || parent.inert || parent.getAttribute('aria-hidden') === 'true' ||
          styles.display === 'none' || styles.visibility === 'hidden' || styles.visibility === 'collapse' || styles.opacity === '0') {
        return false
      }
      if (parent === container) break
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  })
}

/**
 * Calculates a directional score between two bounding boxes.
 * Lower scores represent closer and better-aligned spatial targets.
 */
export function calculateSpatialScore(
  fromRect: DOMRect,
  toRect: DOMRect,
  direction: NavDirection
): number | null {
  const fromCenter = {
    x: fromRect.left + fromRect.width / 2,
    y: fromRect.top + fromRect.height / 2,
  }
  const toCenter = {
    x: toRect.left + toRect.width / 2,
    y: toRect.top + toRect.height / 2,
  }

  let primaryDist = 0
  let orthogonalDist = 0
  let isAligned = false

  switch (direction) {
    case 'right':
      if (toRect.left < fromRect.right - 6) return null
      primaryDist = toRect.left - fromRect.right
      orthogonalDist = Math.abs(toCenter.y - fromCenter.y)
      isAligned = Math.max(fromRect.top, toRect.top) < Math.min(fromRect.bottom, toRect.bottom)
      break

    case 'left':
      if (toRect.right > fromRect.left + 6) return null
      primaryDist = fromRect.left - toRect.right
      orthogonalDist = Math.abs(toCenter.y - fromCenter.y)
      isAligned = Math.max(fromRect.top, toRect.top) < Math.min(fromRect.bottom, toRect.bottom)
      break

    case 'down':
      if (toRect.top < fromRect.bottom - 6) return null
      primaryDist = toRect.top - fromRect.bottom
      orthogonalDist = Math.abs(toCenter.x - fromCenter.x)
      isAligned = Math.max(fromRect.left, toRect.left) < Math.min(fromRect.right, toRect.right)
      break

    case 'up':
      if (toRect.bottom > fromRect.top + 6) return null
      primaryDist = fromRect.top - toRect.bottom
      orthogonalDist = Math.abs(toCenter.x - fromCenter.x)
      isAligned = Math.max(fromRect.left, toRect.left) < Math.min(fromRect.right, toRect.right)
      break
  }

  // Orthogonal distance penalty: prefer items directly aligned with movement axis
  const alignmentBonus = isAligned ? 0.6 : 2.2
  return Math.max(0, primaryDist) + orthogonalDist * alignmentBonus
}

/** Navigates spatially from the currently focused element in the given direction. */
export function navigateSpatial(direction: NavDirection, source: InputSourceKind = getLastInputSource()): boolean {
  if (isTypingActive()) return false

  const container = getActiveContainer()
  const candidates = getFocusableCandidates(container)
  if (candidates.length === 0) return false

  const current = document.activeElement as HTMLElement | null

  // If no element or an out-of-scope element is focused, pick the first sensible default
  if (!current || !container.contains(current) || current === document.body) {
    const defaultItem = candidates.find((candidate) => candidate.matches('[data-nav-default="true"]')) || candidates[0]
    if (defaultItem) {
      focusAndReveal(defaultItem, true, source)
      return true
    }
    return false
  }

  const fromRect = current.getBoundingClientRect()
  const mainEl = document.getElementById('main')
  const sidebarEl = document.querySelector<HTMLElement>('.sidebar')
  const inMain = Boolean(mainEl && mainEl.contains(current))
  const inSidebar = Boolean(sidebarEl && sidebarEl.contains(current))
  const sidebarInContainer = Boolean(sidebarEl && container.contains(sidebarEl))

  const pickBest = (pool: HTMLElement[]): HTMLElement | null => {
    let bestCandidate: HTMLElement | null = null
    let bestScore = Infinity
    for (const candidate of pool) {
      if (candidate === current) continue
      const toRect = candidate.getBoundingClientRect()
      const score = calculateSpatialScore(fromRect, toRect, direction)
      if (score !== null && score < bestScore) {
        bestScore = score
        bestCandidate = candidate
      }
    }
    return bestCandidate
  }

  // Pressing Left from column 0 of main content smoothly jumps to the active sidebar item.
  if (direction === 'left' && inMain && mainEl && sidebarEl && sidebarInContainer) {
    const mainCandidates = candidates.filter((c) => mainEl.contains(c))
    const bestInMain = pickBest(mainCandidates)
    if (bestInMain) {
      focusAndReveal(bestInMain, true, source)
      return true
    }
    const sidebarCandidates = candidates.filter((c) => sidebarEl.contains(c))
    const activeSidebarItem = sidebarCandidates.find((c) => c.matches('[aria-current="page"], .is-active'))
    const sidebarTarget = activeSidebarItem || pickBest(sidebarCandidates) || sidebarCandidates[0] || null
    if (sidebarTarget) {
      focusAndReveal(sidebarTarget, true, source)
      return true
    }
    return false
  }

  // Vertical navigation inside the sidebar stays within the sidebar list when another item exists.
  if ((direction === 'up' || direction === 'down') && inSidebar && sidebarEl && sidebarInContainer) {
    const sidebarCandidates = candidates.filter((c) => sidebarEl.contains(c))
    const bestInSidebar = pickBest(sidebarCandidates)
    if (bestInSidebar) {
      focusAndReveal(bestInSidebar, true, source)
      return true
    }
  }

  const bestCandidate = pickBest(candidates)
  if (bestCandidate) {
    focusAndReveal(bestCandidate, true, source)
    return true
  }

  return false
}

/** Sets focus on an element and ensures it is scrolled smoothly into view. */
export function focusAndReveal(element: HTMLElement, playFeedback = true, source: InputSourceKind = getLastInputSource()) {
  if (!element || typeof element.focus !== 'function') return
  element.focus()
  if (playFeedback && typeof document !== 'undefined' && document.documentElement.dataset.mode === 'tv') {
    playNavTickSound()
  }
  if (source === 'remote' || source === 'gamepad') element.setAttribute('data-tv-focused', 'true')
  else element.removeAttribute('data-tv-focused')
  element.addEventListener(
    'blur',
    () => {
      element.removeAttribute('data-tv-focused')
    },
    { once: true },
  )

  try {
    element.scrollIntoView({
      behavior: uiScrollBehavior(),
      block: 'nearest',
      inline: 'nearest',
    })
  } catch {
    // Fallback for test environments without layout engine
  }
}

/** Remembers the focused element for the current pathname. */
export function saveRouteFocus(pathname: string) {
  if (typeof document === 'undefined') return
  const active = document.activeElement as HTMLElement | null
  if (!active || active === document.body) return

  const id = active.id ? `#${active.id}` : null
  const role = active.getAttribute('role')
  const navTag = active.getAttribute('data-nav-id')
  const selector = navTag
    ? `[data-nav-id="${navTag}"]`
    : id || (role ? `[role="${role}"]` : null)

  if (selector) {
    routeFocusMemory.set(pathname, selector)
  }
}

/** Restores previous focus when returning to a pathname. */
export function restoreRouteFocus(pathname: string, options: { revealFallback?: boolean } = {}): boolean {
  const revealFallback = options.revealFallback ?? true
  if (typeof document === 'undefined') return false
  // An open guided tour owns focus: its spotlight target must keep it after a route change.
  if (document.querySelector('[data-material-surface="tourGuidance"]')) return false
  const source = getLastInputSource()
  if (source === 'pointer' || source === 'touch') return false
  const selector = routeFocusMemory.get(pathname)
  const openModal = document.querySelector(
    'dialog[open], [role="dialog"][aria-modal="true"], .modal-backdrop, .ds-command-backdrop'
  ) as HTMLElement | null
  const container = openModal || document.getElementById('main') || getActiveContainer()
  const candidates = getFocusableCandidates(container)
  if (selector) {
    let target: HTMLElement | null = null
    try {
      target = container.querySelector<HTMLElement>(selector)
    } catch {
      // A stale or malformed selector falls back to a validated focus target.
    }
    if (target && candidates.includes(target)) {
      focusAndReveal(target, false)
      return true
    }
  }

  if (!getLastInputActivity()) return false

  // Fallback to default focusable element on this screen
  const defaultTarget = candidates.find((candidate) => candidate.matches('[data-nav-default="true"]'))
  const routeHeading = container.querySelector<HTMLElement>('.page-title, h1[tabindex="-1"]')
  const fallbackTarget = defaultTarget || routeHeading || candidates[0]

  if (fallbackTarget) {
    if (revealFallback) {
      focusAndReveal(fallbackTarget, false, source)
    } else if (typeof fallbackTarget.focus === 'function') {
      fallbackTarget.focus({ preventScroll: true })
      if (source === 'remote' || source === 'gamepad') fallbackTarget.setAttribute('data-tv-focused', 'true')
    }
    return true
  }
  return false
}

/** Schedules route focus after layout settles without overriding newer focus ownership. */
export function scheduleRouteFocusRestore(
  pathname: string,
  options: { revealFallback?: boolean; delay?: number } = {},
  restore: typeof restoreRouteFocus = restoreRouteFocus,
): () => void {
  if (typeof document === 'undefined') return () => {}
  const activeAtSchedule = document.activeElement
  const main = document.getElementById('main')
  let focusOwned = activeAtSchedule instanceof HTMLElement && activeAtSchedule !== document.body && activeAtSchedule.isConnected && (
    Boolean(main?.contains(activeAtSchedule)) || Boolean(activeAtSchedule.closest('[data-preserve-route-focus]'))
  )
  const onFocusIn = (event: FocusEvent) => {
    const target = event.target
    if (target instanceof HTMLElement && target !== activeAtSchedule) focusOwned = true
  }
  document.addEventListener('focusin', onFocusIn)
  const timer = window.setTimeout(() => {
    document.removeEventListener('focusin', onFocusIn)
    if (focusOwned || document.activeElement?.closest('[data-preserve-route-focus]')) return
    restore(pathname, { revealFallback: options.revealFallback })
  }, options.delay ?? 80)
  return () => {
    window.clearTimeout(timer)
    document.removeEventListener('focusin', onFocusIn)
  }
}

function activateFocusedElement(): boolean {
  if (typeof document === 'undefined') return false
  const active = document.activeElement as HTMLElement | null
  if (active && active !== document.body && getActiveContainer().contains(active) && typeof active.click === 'function') {
    active.click()
    return true
  }
  const container = getActiveContainer()
  const candidates = getFocusableCandidates(container)
  const fallback = candidates.find((c) => c.matches('[data-nav-default="true"]')) || candidates[0]
  if (fallback) {
    focusAndReveal(fallback)
    return true
  }
  return false
}

let forwardingOverlayEscape = false

export function handleRemoteBack(): boolean {
  if (forwardingOverlayEscape) return true
  // If an overlay, modal, drawer, screensaver, or search popover is open, dismiss it
  // and never fall through to router back navigation.
  const openOverlay = getTopOverlay()
  if (openOverlay) {
    const closeBtn = openOverlay.querySelector<HTMLElement>(
      'button[aria-label="Close"], button[aria-label^="Close "], button.close-btn, .dialog-close'
    )
    if (closeBtn) closeBtn.click()
    else if (openOverlay instanceof HTMLDialogElement && typeof openOverlay.requestClose === 'function') openOverlay.requestClose()
    else {
      forwardingOverlayEscape = true
      try {
        const target = openOverlay.contains(document.activeElement) ? document.activeElement! : openOverlay
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
      } finally {
        forwardingOverlayEscape = false
      }
    }
    return true
  }

  // Otherwise perform navigation back (if not already at home)
  if (typeof window !== 'undefined') {
    if (window.location.pathname === '/' || window.location.pathname === '') {
      return false
    }
    const nav = (window as unknown as { __kinora_navigate?: (to: string | number) => void }).__kinora_navigate
    if (nav) {
      nav(-1)
    } else {
      window.history.back()
    }
    return true
  }
  return false
}

function handleRemoteHome() {
  kinoraNavigate('/')
}

function hasOpenOverlayOrDrawer(): boolean {
  if (typeof document === 'undefined') return false
  return Boolean(getTopOverlay())
}

/**
 * Executes a canonical InputAction from any device (keyboard, Firestick remote,
 * PC IR/RF/CEC remote, Xbox, PlayStation, Nintendo, or generic gamepad).
 * Returns true if the action was handled.
 */
export function executeInputAction(
  action: InputAction,
  meta: {
    source: InputSourceKind
    profile?: ResolvedInputProfile
    deviceLabel?: string
    rawInput?: string
    fromKeyboard?: boolean
    trusted?: boolean
  },
): boolean {
  if (typeof window === 'undefined') return false

  const profile = meta.profile ?? getEffectiveInputProfile()
  const deviceLabel = meta.deviceLabel ?? (meta.source === 'gamepad' ? 'Controller' : meta.source === 'remote' ? 'Remote' : 'Keyboard')
  const rawInput = meta.rawInput ?? action

  // 1. Give screen-local handlers (Player, LiveTV, modals) first chance via cancelable event
  const consumedByScreen = dispatchUnifiedInputAction(action, {
    source: meta.source,
    profile,
    deviceLabel,
    rawInput,
    recordActivity: meta.trusted !== false,
  })
  if (consumedByScreen) return true

  const onWatchRoute = window.location.pathname.startsWith('/watch/')
  const overlayOpen = hasOpenOverlayOrDrawer()

  switch (action) {
    case 'up':
    case 'down': {
      if (onWatchRoute && !overlayOpen) return false
      return navigateSpatial(action, meta.trusted === false ? getLastInputSource() : meta.source)
    }
    case 'left':
    case 'right': {
      if (onWatchRoute && !overlayOpen) return false
      const active = document.activeElement
      if (active?.closest('.guide-grid')) {
        if (!meta.fromKeyboard) {
          const syntheticKey = action === 'left' ? 'ArrowLeft' : 'ArrowRight'
          active.dispatchEvent(new KeyboardEvent('keydown', { key: syntheticKey, bubbles: true, cancelable: true }))
          return true
        }
        return false
      }
      return navigateSpatial(action, meta.trusted === false ? getLastInputSource() : meta.source)
    }
    case 'select': {
      if (meta.fromKeyboard) return false
      return activateFocusedElement()
    }
    case 'back': {
      if (onWatchRoute && meta.fromKeyboard && rawInput === 'Escape') {
        return false
      }
      return handleRemoteBack()
    }
    case 'home': {
      handleRemoteHome()
      return true
    }
    case 'guide': {
      kinoraNavigate('/live')
      return true
    }
    case 'search':
    case 'menu': {
      window.dispatchEvent(new CustomEvent('kinora:command-palette'))
      return true
    }
    case 'recall': {
      window.dispatchEvent(new CustomEvent('kinora:recall-channel'))
      return true
    }
    case 'playPause': {
      kinoraTogglePlayback()
      return true
    }
    case 'stop': {
      window.dispatchEvent(new Event('kinora:remote_stop'))
      return true
    }
    case 'seekBack': {
      window.dispatchEvent(new CustomEvent('kinora:remote_seek_delta', { detail: { deltaSec: -10 } }))
      return true
    }
    case 'seekForward': {
      window.dispatchEvent(new CustomEvent('kinora:remote_seek_delta', { detail: { deltaSec: 10 } }))
      return true
    }
    case 'volumeUp': {
      window.dispatchEvent(new CustomEvent('kinora:remote_volume_delta', { detail: { delta: 0.08 } }))
      return true
    }
    case 'volumeDown': {
      window.dispatchEvent(new CustomEvent('kinora:remote_volume_delta', { detail: { delta: -0.08 } }))
      return true
    }
    case 'mute': {
      kinoraToggleMute()
      return true
    }
    case 'channelUp': {
      if (window.location.pathname.startsWith('/live') || document.querySelector('.pip-dock-container')) {
        kinoraChangeChannel('up')
        return true
      }
      return false
    }
    case 'channelDown': {
      if (window.location.pathname.startsWith('/live') || document.querySelector('.pip-dock-container')) {
        kinoraChangeChannel('down')
        return true
      }
      return false
    }
    case 'pageUp':
    case 'pageDown': {
      const setupMain = document.querySelector<HTMLElement>('.shell.is-setup > main')
      let setupScrollport = setupMain
      if (setupMain) {
        // Desktop Studio has independent scroll columns; mobile Setup scrolls
        // its main region beneath the inline network status banner.
        for (let node = document.activeElement?.parentElement; node && node !== setupMain && setupMain.contains(node); node = node.parentElement) {
          if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) { setupScrollport = node; break }
        }
      }
      const direction = action === 'pageUp' ? -1 : 1
      const top = direction * Math.round((setupScrollport?.clientHeight ?? window.innerHeight) * 0.7)
      if (setupScrollport) setupScrollport.scrollBy({ top, behavior: uiScrollBehavior() })
      else window.scrollBy({ top, behavior: uiScrollBehavior() })
      return true
    }
    case 'colorRed': {
      window.dispatchEvent(new CustomEvent('kinora:remote-color', { detail: { color: 'red' } }))
      return true
    }
    case 'colorGreen': {
      window.dispatchEvent(new CustomEvent('kinora:remote-color', { detail: { color: 'green' } }))
      return true
    }
    case 'colorYellow': {
      window.dispatchEvent(new CustomEvent('kinora:remote-color', { detail: { color: 'yellow' } }))
      return true
    }
    case 'colorBlue': {
      window.dispatchEvent(new CustomEvent('kinora:remote-color', { detail: { color: 'blue' } }))
      return true
    }
    case 'info':
    case 'subtitles':
    case 'fullscreen':
    case 'channelsDrawer':
      return false
  }
}

/**
 * Initializes global remote navigation listeners for keyboards and hardware remotes.
 * Returns an unregister cleanup function.
 */
export function initGlobalRemoteNav(_options: RemoteNavOptions = {}): () => void {
  if (typeof window === 'undefined') return () => {}
  const clearRemoteFocus = () => {
    document.querySelectorAll<HTMLElement>('[data-tv-focused="true"]').forEach((element) => {
      element.removeAttribute('data-tv-focused')
    })
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isTrusted) {
      reportInputActivity({
        action: null,
        source: 'keyboard',
        profile: 'keyboard',
        deviceLabel: 'Keyboard',
        rawInput: 'keyboard-input',
      })
      clearRemoteFocus()
    }

    if (e.defaultPrevented || isInputCaptureMode()) return
    // This control needs native range adjustment, but still reports genuine
    // keyboard activity above so a prior remote highlight clears normally.
    if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey &&
        e.target instanceof HTMLInputElement && e.target.type === 'range' &&
        e.target.dataset.nativeRangeKeys === 'true' &&
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) return

    const typing = isTypingActive()
    if (typing) return

    const onWatchRoute = window.location.pathname.startsWith('/watch/')
    const tvMode = typeof document !== 'undefined' && document.documentElement.dataset.mode === 'tv'
    const config = loadInputConfig()

    // Non-native clickable cards/tiles activated by Enter / NumpadEnter
    if ((e.key === 'Enter' || e.key === 'NumpadEnter') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const active = document.activeElement as HTMLElement | null
      if (
        active &&
        active !== document.body &&
        !['BUTTON', 'A', 'INPUT', 'TEXTAREA', 'SELECT', 'SUMMARY'].includes(active.tagName) &&
        active.matches('[role="button"], [role="tab"], [role="menuitem"], .tile, .card, .rail-card, .chip, [data-nav-item="true"]')
      ) {
        e.preventDefault()
        if (e.isTrusted) reportInputActivity({
          action: 'select',
          source: 'keyboard',
          profile: getEffectiveInputProfile(config),
          deviceLabel: 'Keyboard / Remote',
          rawInput: e.key,
        })
        active.click()
        return
      }
    }

    const resolved = resolveKeyboardAction(e, config, { tvMode, onWatchRoute, typing })
    if (!resolved) return

    const profile: ResolvedInputProfile =
      resolved.inferredProfile ?? (resolved.source === 'remote' ? 'pc-remote' : getEffectiveInputProfile(config))

    // For Select / Accept / GamepadSelect hardware keys, allow activation immediately
    const fromKeyboard = resolved.action === 'select' && resolved.source === 'remote' ? false : true

    const handled = executeInputAction(resolved.action, {
      source: resolved.source,
      profile,
      deviceLabel: resolved.source === 'remote' ? 'Hardware Remote' : 'Keyboard',
      rawInput: e.key || e.code || String(e.keyCode),
      fromKeyboard,
      trusted: e.isTrusted,
    })

    if (handled && resolved.action !== 'back') {
      e.preventDefault()
    } else if (handled && resolved.action === 'back' && resolved.source === 'remote') {
      e.preventDefault()
    }
  }

  window.addEventListener('keydown', onKeyDown, { capture: false })
  const reportPointer = (event: PointerEvent) => {
    const touch = event.pointerType === 'touch'
    reportInputActivity({
      action: null,
      source: touch ? 'touch' : 'pointer',
      // Pointer and touch have no own button glyphs. Do not carry old hardware prompts into Auto.
      profile: 'keyboard',
      deviceLabel: touch ? 'Touch' : 'Pointer',
      rawInput: event.type,
    })
    clearRemoteFocus()
  }
  const onPointerDown = (event: PointerEvent) => {
    if (event.isTrusted) reportPointer(event)
  }
  // A real mouse/pen movement can dismiss hardware-only decoration without a click or focus loss.
  // Ignore hover jitter and avoid reporting every pixel after the pointer has already taken over.
  let hoverOrigin: { x: number; y: number } | undefined
  const onPointerMove = (event: PointerEvent) => {
    if (!event.isTrusted || (event.pointerType !== 'mouse' && event.pointerType !== 'pen')) return
    const source = getLastInputSource()
    if (source !== 'remote' && source !== 'gamepad') return
    const { clientX: x, clientY: y } = event
    hoverOrigin ??= { x, y }
    if (Math.hypot(x - hoverOrigin.x, y - hoverOrigin.y) < 4 && Math.hypot(event.movementX, event.movementY) < 4) return
    reportPointer(event)
  }
  window.addEventListener('pointerdown', onPointerDown, { capture: true })
  window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true })
  const onInputDeviceChanged = (event: Event) => {
    hoverOrigin = undefined
    const source = (event as CustomEvent<{ source?: InputSourceKind }>).detail?.source
    if (source !== 'remote' && source !== 'gamepad') clearRemoteFocus()
  }
  window.addEventListener('kinora:input-device-changed', onInputDeviceChanged)
  const onBlur = (event: FocusEvent) => {
    if (!event.isTrusted) return
    resetInputModality()
    clearRemoteFocus()
  }
  window.addEventListener('blur', onBlur)

  return () => {
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('pointerdown', onPointerDown, { capture: true })
    window.removeEventListener('pointermove', onPointerMove, { capture: true })
    window.removeEventListener('kinora:input-device-changed', onInputDeviceChanged)
    window.removeEventListener('blur', onBlur)
  }
}
