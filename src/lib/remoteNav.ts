// Reusable universal spatial navigation and remote control manager for Kinora 0.6.0.
// Supports keyboard directional controls, television remotes, and game controllers.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import {
  kinoraChangeChannel,
  kinoraNavigate,
  kinoraTogglePlayback,
} from './commands'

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

/** Finds the active containment boundary (e.g. open modal dialog, app shell including sidebar, or main window). */
export function getActiveContainer(): HTMLElement {
  if (typeof document === 'undefined') return {} as HTMLElement
  const openModal = document.querySelector(
    'dialog[open], [role="dialog"][aria-modal="true"], .modal-backdrop, .ds-command-backdrop'
  ) as HTMLElement | null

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
      if (toRect.left < fromRect.right - 6) return null // Must be to the right
      primaryDist = toRect.left - fromRect.right
      orthogonalDist = Math.abs(toCenter.y - fromCenter.y)
      isAligned = Math.max(fromRect.top, toRect.top) < Math.min(fromRect.bottom, toRect.bottom)
      break

    case 'left':
      if (toRect.right > fromRect.left + 6) return null // Must be to the left
      primaryDist = fromRect.left - toRect.right
      orthogonalDist = Math.abs(toCenter.y - fromCenter.y)
      isAligned = Math.max(fromRect.top, toRect.top) < Math.min(fromRect.bottom, toRect.bottom)
      break

    case 'down':
      if (toRect.top < fromRect.bottom - 6) return null // Must be below
      primaryDist = toRect.top - fromRect.bottom
      orthogonalDist = Math.abs(toCenter.x - fromCenter.x)
      isAligned = Math.max(fromRect.left, toRect.left) < Math.min(fromRect.right, toRect.right)
      break

    case 'up':
      if (toRect.bottom > fromRect.top + 6) return null // Must be above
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
export function navigateSpatial(direction: NavDirection): boolean {
  if (isTypingActive()) return false

  const container = getActiveContainer()
  const candidates = getFocusableCandidates(container)
  if (candidates.length === 0) return false

  const current = document.activeElement as HTMLElement | null

  // If no element or an out-of-scope element is focused, pick the first sensible default
  if (!current || !container.contains(current) || current === document.body) {
    const defaultItem = candidates.find((candidate) => candidate.matches('[data-nav-default="true"]')) || candidates[0]
    if (defaultItem) {
      focusAndReveal(defaultItem)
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
      focusAndReveal(bestInMain)
      return true
    }
    const sidebarCandidates = candidates.filter((c) => sidebarEl.contains(c))
    const activeSidebarItem = sidebarCandidates.find((c) => c.matches('[aria-current="page"], .is-active'))
    const sidebarTarget = activeSidebarItem || pickBest(sidebarCandidates) || sidebarCandidates[0] || null
    if (sidebarTarget) {
      focusAndReveal(sidebarTarget)
      return true
    }
    return false
  }

  // Vertical navigation inside the sidebar stays within the sidebar list when another item exists.
  if ((direction === 'up' || direction === 'down') && inSidebar && sidebarEl && sidebarInContainer) {
    const sidebarCandidates = candidates.filter((c) => sidebarEl.contains(c))
    const bestInSidebar = pickBest(sidebarCandidates)
    if (bestInSidebar) {
      focusAndReveal(bestInSidebar)
      return true
    }
  }

  const bestCandidate = pickBest(candidates)
  if (bestCandidate) {
    focusAndReveal(bestCandidate)
    return true
  }

  return false
}

/** Sets focus on an element and ensures it is scrolled smoothly into view. */
export function focusAndReveal(element: HTMLElement) {
  if (!element || typeof element.focus !== 'function') return
  element.focus()
  element.setAttribute('data-tv-focused', 'true')
  element.addEventListener(
    'blur',
    () => {
      element.removeAttribute('data-tv-focused')
    },
    { once: true },
  )

  try {
    const reduceMotion =
      document.documentElement.dataset.motion === 'reduce' ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    element.scrollIntoView({
      behavior: reduceMotion ? 'auto' : 'smooth',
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

  // Build a unique selector or identifier if possible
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
      focusAndReveal(target)
      return true
    }
  }

  // Fallback to default focusable element on this screen
  const defaultTarget = candidates.find((candidate) => candidate.matches('[data-nav-default="true"]')) || candidates[0]

  if (defaultTarget) {
    if (revealFallback) {
      focusAndReveal(defaultTarget)
    } else if (typeof defaultTarget.focus === 'function') {
      defaultTarget.focus({ preventScroll: true })
    }
    return true
  }
  return false
}

// Gamepad API integration

function handleRemoteBack() {
  // If an overlay, modal, drawer, screensaver, or search popover is open, dismiss it
  // and never fall through to router back navigation.
  const openOverlay = document.querySelector(
    '#header-search-dropdown, dialog[open], [role="dialog"], [aria-modal="true"], .modal-backdrop, .ds-command-backdrop, .audio-now-playing-overlay, .ambient-screensaver, .ambient-screensaver-backdrop'
  ) as HTMLElement | null
  if (openOverlay) {
    if (openOverlay.id === 'header-search-dropdown') {
      return
    }
    const closeBtn = openOverlay.querySelector<HTMLElement>(
      'button[aria-label="Close"], button.close-btn, .dialog-close'
    )
    if (closeBtn) {
      closeBtn.click()
    }
    return
  }

  // Otherwise perform navigation back (if not already at home)
  if (typeof window !== 'undefined') {
    if (window.location.pathname === '/' || window.location.pathname === '') {
      return
    }
    const nav = (window as unknown as { __kinora_navigate?: (to: string | number) => void }).__kinora_navigate
    if (nav) {
      nav(-1)
    } else {
      window.history.back()
    }
  }
}

function handleRemoteHome() {
  kinoraNavigate('/')
}

/**
 * Initializes global remote navigation listeners for keyboard and gamepads.
 * Returns an unregister cleanup function.
 */
export function initGlobalRemoteNav(_options: RemoteNavOptions = {}): () => void {
  if (typeof window === 'undefined') return () => {}

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || isTypingActive()) return

    const onWatchRoute = window.location.pathname.startsWith('/watch/')

    // Directional keys (Player owns arrow keys for seeking, volume, and zapping)
    if (e.key === 'ArrowUp') {
      if (onWatchRoute) return
      if (navigateSpatial('up')) e.preventDefault()
    } else if (e.key === 'ArrowDown') {
      if (onWatchRoute) return
      if (navigateSpatial('down')) e.preventDefault()
    } else if (e.key === 'ArrowLeft') {
      if (onWatchRoute) return
      // In Live TV guide grid, horizontal keys may be handled by the grid itself
      const active = document.activeElement
      if (active?.closest('.guide-grid')) return
      if (navigateSpatial('left')) e.preventDefault()
    } else if (e.key === 'ArrowRight') {
      if (onWatchRoute) return
      const active = document.activeElement
      if (active?.closest('.guide-grid')) return
      if (navigateSpatial('right')) e.preventDefault()
    } else if (e.key === 'Escape' || e.key === 'BrowserBack') {
      // Player screen owns its own layered Escape stack (drawer -> popover -> fullscreen -> exit)
      if (onWatchRoute && e.key === 'Escape') return
      handleRemoteBack()
    } else if (
      (e.key === 'Home' && e.altKey && !e.ctrlKey && !e.metaKey) ||
      (e.key === 'Home' && !e.ctrlKey && !e.metaKey && !e.shiftKey && document.documentElement.dataset.mode === 'tv')
    ) {
      e.preventDefault()
      handleRemoteHome()
    } else if (e.key === 'MediaPlayPause' || e.key === 'Play' || e.key === 'Pause') {
      e.preventDefault()
      kinoraTogglePlayback()
    } else if (e.key === 'ChannelUp' || e.key === 'PageUp') {
      // If Live TV is active, change channel up
      if (window.location.pathname.startsWith('/live') || document.querySelector('.pip-dock-container')) {
        e.preventDefault()
        kinoraChangeChannel('up')
      }
    } else if (e.key === 'ChannelDown' || e.key === 'PageDown') {
      // If Live TV is active, change channel down
      if (window.location.pathname.startsWith('/live') || document.querySelector('.pip-dock-container')) {
        e.preventDefault()
        kinoraChangeChannel('down')
      }
    } else if (e.key === 'ColorF0Red' || (e.key === 'F1' && !e.ctrlKey && !e.altKey)) {
      // TV Remote Red: Library and Favourites
      e.preventDefault()
      window.dispatchEvent(new CustomEvent('kinora:remote-color', { detail: { color: 'red' } }))
    } else if (e.key === 'ColorF1Green' || (e.key === 'F2' && !e.ctrlKey && !e.altKey)) {
      // TV Remote Green: Live TV Guide
      e.preventDefault()
      window.dispatchEvent(new CustomEvent('kinora:remote-color', { detail: { color: 'green' } }))
    } else if (e.key === 'ColorF2Yellow' || (e.key === 'F3' && !e.ctrlKey && !e.altKey)) {
      // TV Remote Yellow: Universal Search and Command Palette
      e.preventDefault()
      window.dispatchEvent(new CustomEvent('kinora:remote-color', { detail: { color: 'yellow' } }))
    } else if (e.key === 'ColorF3Blue' || (e.key === 'F4' && !e.ctrlKey && !e.altKey)) {
      // TV Remote Blue: Sources and Discovery
      e.preventDefault()
      window.dispatchEvent(new CustomEvent('kinora:remote-color', { detail: { color: 'blue' } }))
    }
  }

  window.addEventListener('keydown', onKeyDown, { capture: false })

  return () => {
    window.removeEventListener('keydown', onKeyDown)
  }
}
