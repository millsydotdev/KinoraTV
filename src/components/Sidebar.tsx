import { useState, useEffect, useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../state/store'
import { useProfiles } from '../state/profiles'
import { mediaServerManager } from '../lib/mediaServer'
import { loadSavedStalkerPortals } from '../lib/stalker'
import { focusAndReveal } from '../lib/remoteNav'
import { Icon, type IconName } from './Icon'
import { KPlayMark } from './KPlayMark'
import { Tooltip } from './design-system/Tooltip'
import './Sidebar.css'

export function Logo() {
  return (
    <span className="logo">
      <KPlayMark size={26} className="logo-mark" idPrefix="sb-logo" />
      <span className="logo-text">
        <span className="logo-word">KINORA</span>
        <span className="logo-badge logo-tv">TV</span>
      </span>
    </span>
  )
}

interface NavLeaf {
  to: string
  label: string
  icon: IconName
  exact?: boolean
}

interface NavSection {
  id: string
  label: string
  icon: IconName
  to?: string
  children?: NavLeaf[]
}

interface NavGroup {
  id: string
  title?: string
  sections: NavSection[]
}

interface SidebarFlyout {
  sectionId: string
  top: number
  left: number
  railScrollTop: number
  keepsCompactReveal: boolean
}

const navGroups: NavGroup[] = [
  {
    id: 'primary',
    sections: [
      {
        id: 'home',
        label: 'Home',
        icon: 'home',
        to: '/',
      },
      {
        id: 'live',
        label: 'Live TV',
        icon: 'live',
        to: '/live',
        children: [
          { to: '/live', label: 'TV Guide', icon: 'calendar', exact: true },
          { to: '/live?view=channels', label: 'Channels', icon: 'grid' },
          { to: '/live?tab=catchup', label: 'Catch-Up', icon: 'rotateCw' },
          { to: '/recordings', label: 'Recordings', icon: 'record' },
        ],
      },
      {
        id: 'movies-series',
        label: 'Movies & Series',
        icon: 'film',
        to: '/movies',
        children: [
          { to: '/movies', label: 'Movies', icon: 'film' },
          { to: '/series', label: 'TV Shows', icon: 'series' },
        ],
      },
      {
        id: 'library',
        label: 'Media Library',
        icon: 'library',
        to: '/library',
      },
      {
        id: 'sources',
        label: 'Sources',
        icon: 'sources',
        to: '/sources',
      },
      {
        id: 'help',
        label: 'Help & Learning',
        icon: 'info',
        to: '/help',
      },
    ],
  },
  {
    id: 'audio-reading',
    title: 'Audio & Books',
    sections: [
      {
        id: 'audio',
        label: 'Audio',
        icon: 'audio',
        to: '/radio',
        children: [
          { to: '/radio', label: 'Radio', icon: 'radio' },
          { to: '/music', label: 'Music', icon: 'music' },
          { to: '/podcasts', label: 'Podcasts', icon: 'podcast' },
          { to: '/audiobooks', label: 'Audiobooks', icon: 'book' },
        ],
      },
      {
        id: 'reading',
        label: 'Books',
        icon: 'book',
        to: '/books',
      },
    ],
  },
  {
    id: 'explore-group',
    title: 'Discover',
    sections: [
      {
        id: 'genres',
        label: 'Browse Genres',
        icon: 'tag',
        to: '/discover',
      },
      {
        id: 'discover',
        label: 'Discover',
        icon: 'compass',
        to: '/documentaries',
        children: [
          { to: '/documentaries', label: 'Documentaries', icon: 'documentary' },
          { to: '/news', label: 'News', icon: 'news' },
          { to: '/sports', label: 'Sports', icon: 'sports' },
          { to: '/education', label: 'Education', icon: 'education' },
          { to: '/culture', label: 'Culture & Arts', icon: 'palette' },
          { to: '/nature-science', label: 'Nature & Space', icon: 'nature' },
          { to: '/gaming', label: 'Gaming', icon: 'gaming' },
          { to: '/language', label: 'Languages', icon: 'globe' },
          { to: '/archives', label: 'Media Archives', icon: 'archive' },
        ],
      },
    ],
  },
]

const STORAGE_KEY = 'kinora.sidebar.sections.v2'
const COMPACT_PINNED_KEY = 'kinora.sidebar.pinned.v1.'
const WIDTH_KEY = 'kinora.sidebar.width.v1.'
const CUSTOMIZATION_KEY = 'kinora.sidebar.customization.v1.'
const PROTECTED_ROOT_DESTINATIONS = new Set(['home', 'sources', 'help'])
const MIN_SIDEBAR_WIDTH = 244
const MAX_SIDEBAR_WIDTH = 360
const childId = (section: NavSection, leaf: NavLeaf) => `${section.id}:${leaf.to}`
const SIDEBAR_ITEM_IDS = navGroups.flatMap((group) => group.sections.flatMap((section) => [section.id, ...(section.children ?? []).map((leaf) => childId(section, leaf))]))

interface SidebarCustomization {
  order: string[]
  favorites: string[]
  hidden: string[]
  density: 'comfortable' | 'compact'
}

const defaultCustomization: SidebarCustomization = { order: [], favorites: [], hidden: [], density: 'comfortable' }

function sidebarOrderRank(customization: SidebarCustomization, id: string): number {
  const index = customization.order.indexOf(id)
  return index < 0 ? customization.order.length + SIDEBAR_ITEM_IDS.indexOf(id) : index
}

function orderSidebarItems<T>(items: readonly T[], getId: (item: T) => string, customization: SidebarCustomization): T[] {
  return [...items].sort((a, b) => {
    const aId = getId(a)
    const bId = getId(b)
    const favoriteDelta = Number(customization.favorites.includes(bId)) - Number(customization.favorites.includes(aId))
    return favoriteDelta || sidebarOrderRank(customization, aId) - sidebarOrderRank(customization, bId)
  })
}

function loadCustomization(profileId: string): SidebarCustomization {
  try {
    const saved = JSON.parse(localStorage.getItem(CUSTOMIZATION_KEY + profileId) ?? '{}')
    const valid = (value: unknown) => Array.isArray(value) ? [...new Set(value.filter((id): id is string => SIDEBAR_ITEM_IDS.includes(id)))] : []
    return {
      order: valid(saved.order),
      favorites: valid(saved.favorites),
      hidden: valid(saved.hidden).filter((id) => !PROTECTED_ROOT_DESTINATIONS.has(id)),
      density: saved.density === 'compact' ? 'compact' : 'comfortable',
    }
  } catch {
    return defaultCustomization
  }
}

function saveCustomization(profileId: string, value: SidebarCustomization) {
  try { localStorage.setItem(CUSTOMIZATION_KEY + profileId, JSON.stringify(value)) } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('kinora:sidebar-customization', { detail: { profileId, value } }))
  }
}

export function SidebarCustomizationSettings() {
  const { activeProfile } = useProfiles()
  const profileId = activeProfile?.id ?? 'default'
  const [state, setState] = useState(() => ({ profileId, value: loadCustomization(profileId) }))
  const customization = state.profileId === profileId ? state.value : loadCustomization(profileId)

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{ profileId: string; value: SidebarCustomization }>).detail
      if (detail?.profileId === profileId) setState({ profileId, value: detail.value })
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === CUSTOMIZATION_KEY + profileId) {
        setState({ profileId, value: loadCustomization(profileId) })
      }
    }
    window.addEventListener('kinora:sidebar-customization', sync)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('kinora:sidebar-customization', sync)
      window.removeEventListener('storage', onStorage)
    }
  }, [profileId])

  const update = (next: SidebarCustomization) => {
    setState({ profileId, value: next })
    saveCustomization(profileId, next)
  }

  const editor = useRef<HTMLDivElement>(null)
  const pendingFocus = useRef<{ profileId: string; id: string; action: 'up' | 'down' | 'favourite' } | null>(null)
  useLayoutEffect(() => {
    const next = pendingFocus.current
    pendingFocus.current = null
    if (!next || next.profileId !== profileId || !editor.current) return
    const row = [...editor.current.querySelectorAll<HTMLElement>('[data-navigation-item]')]
      .find((item) => item.dataset.navigationItem === next.id)
    const preferred = row?.querySelector<HTMLButtonElement>(`[data-navigation-action="${next.action}"]`)
    const reverse = next.action === 'up' ? 'down' : 'up'
    const target = preferred?.disabled ? row?.querySelector<HTMLButtonElement>(`[data-navigation-action="${reverse}"]`) : preferred
    if (target && !target.disabled) target.focus()
  }, [customization, profileId])

  const retainFocus = (button: HTMLButtonElement, id: string, action: 'up' | 'down' | 'favourite') => {
    if (document.activeElement === button) pendingFocus.current = { profileId, id, action }
  }

  const move = (id: string, direction: -1 | 1, siblings: string[], button: HTMLButtonElement) => {
    const index = siblings.indexOf(id)
    const neighbour = siblings[index + direction]
    if (index < 0 || !neighbour) return
    const order = [...SIDEBAR_ITEM_IDS].sort((a, b) => sidebarOrderRank(customization, a) - sidebarOrderRank(customization, b))
    const from = order.indexOf(id)
    const to = order.indexOf(neighbour)
    ;[order[from], order[to]] = [order[to]!, order[from]!]
    retainFocus(button, id, direction === -1 ? 'up' : 'down')
    update({ ...customization, order })
  }

  const row = (label: string, id: string, siblings: string[], child = false) => (
    <div className={`settings-navigation-row${child ? ' is-child' : ''}`} key={id} data-navigation-item={id}>
      <span>{label}</span>
      <div className="settings-navigation-actions">
        <button
          type="button"
          aria-label={`${customization.favorites.includes(id) ? 'Remove' : 'Add'} ${label} ${customization.favorites.includes(id) ? 'from' : 'to'} favourites`}
          aria-pressed={customization.favorites.includes(id)}
          data-navigation-action="favourite"
          onClick={(event) => {
            retainFocus(event.currentTarget, id, 'favourite')
            update({
              ...customization,
              favorites: customization.favorites.includes(id)
                ? customization.favorites.filter((item) => item !== id)
                : [...customization.favorites, id],
            })
          }}
        >
          <Icon name="star" size={14} />
        </button>
        <button
          type="button"
          aria-label={`${customization.hidden.includes(id) ? 'Show' : 'Hide'} ${label}`}
          aria-pressed={customization.hidden.includes(id)}
          disabled={PROTECTED_ROOT_DESTINATIONS.has(id)}
          onClick={() => update({
            ...customization,
            hidden: customization.hidden.includes(id)
              ? customization.hidden.filter((item) => item !== id)
              : [...customization.hidden, id],
          })}
        >
          {customization.hidden.includes(id) ? 'Show' : 'Hide'}
        </button>
        <button
          type="button"
          aria-label={`Move ${label} up`}
          disabled={siblings.indexOf(id) === 0}
          data-navigation-action="up"
          onClick={(event) => move(id, -1, siblings, event.currentTarget)}
        >
          ↑
        </button>
        <button
          type="button"
          aria-label={`Move ${label} down`}
          disabled={siblings.indexOf(id) === siblings.length - 1}
          data-navigation-action="down"
          onClick={(event) => move(id, 1, siblings, event.currentTarget)}
        >
          ↓
        </button>
      </div>
    </div>
  )

  return (
    <div ref={editor} className="settings-navigation-customization" role="group" aria-label="Navigation customization">
      <p>Changes apply to this profile. Favourites stay above other destinations in their group. Home, Sources, and Help stay visible.</p>
      <div className="settings-navigation-toolbar">
        <label className="settings-navigation-density">
          <span>Navigation density</span>
          <select
            aria-label="Navigation density"
            value={customization.density}
            onChange={(event) => update({ ...customization, density: event.target.value === 'compact' ? 'compact' : 'comfortable' })}
          >
            <option value="comfortable">Comfortable</option>
            <option value="compact">Compact</option>
          </select>
        </label>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => update(defaultCustomization)}
        >
          Reset navigation
        </button>
      </div>
      {navGroups.map((group) => {
        const sections = orderSidebarItems(group.sections, (section) => section.id, customization)
        const sameTier = (items: string[], id: string) => items.filter((item) => customization.favorites.includes(item) === customization.favorites.includes(id))
        const sectionIds = sections.map((section) => section.id)
        return (
          <section key={group.id} className="settings-navigation-group" aria-label={group.title ?? 'Main destinations'}>
            <h3>{group.title ?? 'Main destinations'}</h3>
            {sections.map((section) => {
              const getId = (leaf: NavLeaf) => childId(section, leaf)
              const children = orderSidebarItems(section.children ?? [], getId, customization)
              const childIds = children.map(getId)
              return (
                <div key={section.id} className="settings-navigation-branch">
                  {row(section.label, section.id, sameTier(sectionIds, section.id))}
                  {children.map((leaf) => row(leaf.label, getId(leaf), sameTier(childIds, getId(leaf)), true))}
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}

const SIDEBAR_FLYOUT_GAP = 8

function sidebarFlyoutBottom() {
  // Persistent playback publishes its measured bottom reservation without shifting the canvas.
  const reserved = Number.parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--audio-bar-height')) || 0
  return Math.max(SIDEBAR_FLYOUT_GAP, window.innerHeight - reserved - SIDEBAR_FLYOUT_GAP)
}

function loadSidebarWidth(profileId: string): number | null {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY + profileId))
    return Number.isFinite(value) && value >= MIN_SIDEBAR_WIDTH && value <= MAX_SIDEBAR_WIDTH ? value : null
  } catch {
    return null
  }
}

function loadCompactPinned(profileId: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    return localStorage.getItem(COMPACT_PINNED_KEY + profileId) === 'true'
  } catch {
    return false
  }
}

function loadSavedSectionState(): Record<string, boolean> {
  if (typeof window === 'undefined') return { live: true, 'movies-series': true }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'))
      }
    }
  } catch {}
  return { live: true, 'movies-series': true }
}

function getSynchronousSidebarCollapsed(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const raw = localStorage.getItem('kinora.prefs.v2')
    if (raw) {
      const parsed = JSON.parse(raw)
      if (typeof parsed?.sidebarCollapsed === 'boolean') {
        return parsed.sidebarCollapsed
      }
    }
  } catch {}
  return false
}

if (typeof document !== 'undefined') {
  const initialCollapsed = getSynchronousSidebarCollapsed()
  document.documentElement.dataset.sidebar = initialCollapsed ? 'collapsed' : 'expanded'
}

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { playlists, prefs, setPref, recordings = [], xtreamSources = [], guides = [] } = useStore()
  const { activeProfile } = useProfiles()
  const profileId = activeProfile?.id ?? 'default'
  const location = useLocation()
  const { pathname, search, hash } = location
  const navigate = useNavigate()

  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>(loadSavedSectionState)
  const [flyout, setFlyout] = useState<SidebarFlyout | null>(null)
  const [compactPinnedState, setCompactPinnedState] = useState(() => ({ profileId, value: loadCompactPinned(profileId) }))
  const [compactPointerInside, setCompactPointerInside] = useState(false)
  const [compactFocusInside, setCompactFocusInside] = useState(false)
  const [sidebarWidthState, setSidebarWidthState] = useState(() => ({ profileId, value: loadSidebarWidth(profileId) }))
  const [dragWidth, setDragWidth] = useState<number | null>(null)
  const [customizationState, setCustomizationState] = useState(() => ({ profileId, value: loadCustomization(profileId) }))
  const [initialCollapsed] = useState(getSynchronousSidebarCollapsed)
  const [isCompactViewport, setIsCompactViewport] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(min-width: 761px) and (max-width: 1100px)').matches
  })
  const [isMobileViewport, setIsMobileViewport] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(max-width: 760px)').matches
  })
  const compactPinned = compactPinnedState.profileId === profileId
    ? compactPinnedState.value
    : loadCompactPinned(profileId)
  const compactOverlay = isCompactViewport && !isMobileViewport
    && (compactPinned || compactPointerInside || compactFocusInside || flyout?.keepsCompactReveal === true)
  const asideRef = useRef<HTMLElement>(null)
  const railRef = useRef<HTMLElement>(null)
  const flyoutRef = useRef<HTMLElement>(null)
  const flyoutTriggerRef = useRef<HTMLButtonElement | null>(null)
  const returnFocusRef = useRef<{ element: HTMLElement | null; href: string } | null>(null)
  const wasMobileOpen = useRef(false)
  const desktopCollapsed = prefs.sidebarCollapsed ?? initialCollapsed
  const collapsed = (desktopCollapsed || isCompactViewport) && !open && !compactOverlay
  const sidebarWidth = sidebarWidthState.profileId === profileId ? sidebarWidthState.value : loadSidebarWidth(profileId)
  const visibleSidebarWidth = dragWidth ?? sidebarWidth
  const resizingEnabled = !isCompactViewport && !isMobileViewport && !collapsed && !open
  const customization = customizationState.profileId === profileId ? customizationState.value : loadCustomization(profileId)

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{ profileId: string; value: SidebarCustomization }>).detail
      if (detail?.profileId === profileId) setCustomizationState({ profileId, value: detail.value })
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === CUSTOMIZATION_KEY + profileId) {
        setCustomizationState({ profileId, value: loadCustomization(profileId) })
      }
    }
    window.addEventListener('kinora:sidebar-customization', sync)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('kinora:sidebar-customization', sync)
      window.removeEventListener('storage', onStorage)
    }
  }, [profileId])
  // The compact desktop breakpoint is a visual icon dock too, even when the
  // user has not explicitly pinned the sidebar closed.
  const iconDock = (collapsed || isCompactViewport) && !isMobileViewport && !open
  // Responsive compact navigation already reveals its inline labels on hover/focus.
  const glyphHints = collapsed && !isCompactViewport && !isMobileViewport

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const compactMql = window.matchMedia('(min-width: 761px) and (max-width: 1100px)')
    const mobileMql = window.matchMedia('(max-width: 760px)')
    const sync = () => {
      setIsCompactViewport(compactMql.matches)
      setIsMobileViewport(mobileMql.matches)
    }
    sync()
    compactMql.addEventListener?.('change', sync)
    mobileMql.addEventListener?.('change', sync)
    return () => {
      compactMql.removeEventListener?.('change', sync)
      mobileMql.removeEventListener?.('change', sync)
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const previousWidth = root.style.getPropertyValue('--side-w')
    if (resizingEnabled && visibleSidebarWidth !== null) root.style.setProperty('--side-w', `${visibleSidebarWidth}px`)
    else root.style.removeProperty('--side-w')
    return () => {
      if (previousWidth) root.style.setProperty('--side-w', previousWidth)
      else root.style.removeProperty('--side-w')
    }
  }, [resizingEnabled, visibleSidebarWidth])

  const saveSidebarWidth = (width: number) => {
    const value = Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(width)))
    setSidebarWidthState({ profileId, value })
    try { localStorage.setItem(WIDTH_KEY + profileId, String(value)) } catch {}
  }

  const currentSidebarWidth = () => sidebarWidth ?? Math.max(MIN_SIDEBAR_WIDTH, (asideRef.current?.getBoundingClientRect().width ?? 226) + 18)

  const resizeFromPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.type === 'pointerdown') {
      const currentWidth = currentSidebarWidth()
      event.currentTarget.setPointerCapture(event.pointerId)
      event.currentTarget.dataset.startX = String(event.clientX)
      event.currentTarget.dataset.startWidth = String(currentWidth)
      setDragWidth(currentWidth)
    } else if (event.type === 'pointermove' && event.currentTarget.hasPointerCapture(event.pointerId)) {
      const startX = Number(event.currentTarget.dataset.startX)
      const startWidth = Number(event.currentTarget.dataset.startWidth)
      setDragWidth(Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, startWidth + event.clientX - startX)))
    } else if ((event.type === 'pointerup' || event.type === 'pointercancel') && dragWidth !== null) {
      event.currentTarget.releasePointerCapture(event.pointerId)
      saveSidebarWidth(dragWidth)
      setDragWidth(null)
    }
  }

  useEffect(() => {
    const el = asideRef.current
    if (!el) return
    const hiddenOffscreen = isMobileViewport && !open
    if (hiddenOffscreen) {
      el.setAttribute('inert', '')
      el.setAttribute('aria-hidden', 'true')
    } else {
      el.removeAttribute('inert')
      el.removeAttribute('aria-hidden')
    }
  }, [isMobileViewport, open])

  const mobileDrawerHistoryPushed = useRef(false)
  const currentHref = pathname + search + hash
  const selectMobileDestination = (event: ReactMouseEvent<HTMLAnchorElement>, to: string, currentView = false) => {
    if (!open || !isMobileViewport || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if (to === currentHref || currentView) {
      event.preventDefault()
      onClose()
    } else if (mobileDrawerHistoryPushed.current && window.history.state?.kinoraMobileDrawer === true) {
      // Convert the temporary drawer entry into the destination instead of leaving an extra Back stop.
      event.preventDefault()
      navigate(to, { replace: true })
    }
  }

  useEffect(() => {
    const mobileOpen = open && isMobileViewport
    if (mobileOpen && !wasMobileOpen.current) {
      returnFocusRef.current = {
        element: document.activeElement instanceof HTMLElement ? document.activeElement : null,
        href: currentHref,
      }
      try {
        const currentState = window.history.state && typeof window.history.state === 'object' ? window.history.state : {}
        // BrowserRouter reads idx when its next navigation replaces this temporary entry.
        const nextState = Number.isInteger(currentState.idx) ? { ...currentState, idx: currentState.idx + 1 } : currentState
        window.history.pushState({ ...nextState, kinoraMobileDrawer: true }, '')
        mobileDrawerHistoryPushed.current = true
      } catch {}
      asideRef.current?.querySelector<HTMLElement>('.sidebar-mobile-close')?.focus()
    } else if (!mobileOpen && wasMobileOpen.current) {
      const returnFocus = returnFocusRef.current
      const stayedOnRoute = returnFocus?.href === currentHref
      if (mobileDrawerHistoryPushed.current) {
        mobileDrawerHistoryPushed.current = false
        try {
          if (window.history.state && typeof window.history.state === 'object' && window.history.state.kinoraMobileDrawer) {
            if (stayedOnRoute) {
              window.history.back()
            } else {
              const { kinoraMobileDrawer: _ignored, ...cleanState } = window.history.state as Record<string, unknown>
              window.history.replaceState(cleanState, '')
            }
          }
        } catch {}
      }
      if (stayedOnRoute && returnFocus?.element?.isConnected) returnFocus.element.focus({ preventScroll: true })
      else document.getElementById('main')?.focus({ preventScroll: true })
      returnFocusRef.current = null
    }
    wasMobileOpen.current = mobileOpen
  }, [open, isMobileViewport, currentHref])

  useEffect(() => {
    if (!open || !isMobileViewport) return
    const onPopState = () => {
      if (mobileDrawerHistoryPushed.current) {
        mobileDrawerHistoryPushed.current = false
        onClose()
      }
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [open, isMobileViewport, onClose])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const setCollapsed = (val: boolean | ((c: boolean) => boolean)) => {
    const next = typeof val === 'function' ? val(desktopCollapsed) : val
    setPref('sidebarCollapsed', next)
  }

  const setCompactPinned = (value: boolean) => {
    setCompactPinnedState({ profileId, value })
    try {
      localStorage.setItem(COMPACT_PINNED_KEY + profileId, String(value))
    } catch {}
  }

  useEffect(() => onClose(), [currentHref, onClose])

  useEffect(() => {
    setFlyout(null)
  }, [pathname, search, isMobileViewport, open])

  useEffect(() => {
    if (!flyout) return
    const dismissOutside = (event: Event) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (event.type === 'focusin' && (target === document.body || target === document.documentElement)) return
      if (flyoutRef.current?.contains(target) || flyoutTriggerRef.current?.contains(target)) return
      setFlyout(null)
    }
    const dismissOnViewportChange = () => setFlyout(null)
    const dismissOnOutsideScroll = (event: Event) => {
      if (event.target instanceof Node && flyoutRef.current?.contains(event.target)) return
      const rail = railRef.current
      // A clipped trigger can scroll into view on focus before activation,
      // then deliver the scroll event after the flyout is already open.
      if (rail && event.target === rail && rail.scrollTop === flyout.railScrollTop) return
      dismissOnViewportChange()
    }
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('focusin', dismissOutside)
    window.addEventListener('resize', dismissOnViewportChange)
    window.addEventListener('scroll', dismissOnOutsideScroll, true)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('focusin', dismissOutside)
      window.removeEventListener('resize', dismissOnViewportChange)
      window.removeEventListener('scroll', dismissOnOutsideScroll, true)
    }
  }, [flyout])

  useLayoutEffect(() => {
    const panel = flyoutRef.current
    const trigger = flyoutTriggerRef.current
    if (!flyout || !panel || !trigger) return
    const place = () => {
      const anchor = trigger.getBoundingClientRect()
      const bounds = panel.getBoundingClientRect()
      const width = bounds.width || 232
      const top = Math.max(SIDEBAR_FLYOUT_GAP, Math.min(anchor.top, sidebarFlyoutBottom() - bounds.height))
      const left = anchor.right + width + 16 > window.innerWidth
        ? Math.max(8, anchor.left - width - 8)
        : anchor.right + 8
      setFlyout((current) => {
        if (!current || current.sectionId !== flyout.sectionId) return current
        if (Math.abs(current.top - top) < 0.5 && Math.abs(current.left - left) < 0.5) return current
        return { ...current, top, left }
      })
    }
    place()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    observer?.observe(trigger)
    observer?.observe(panel)
    const playerBar = document.querySelector('.audio-player-bar')
    if (playerBar) observer?.observe(playerBar)
    const initial = panel.querySelector<HTMLElement>('a[aria-current="page"]')
      ?? panel.querySelector<HTMLElement>('a[href]')
    if (initial) focusAndReveal(initial, false)
    return () => observer?.disconnect()
  }, [flyout?.sectionId])

  const openFlyout = (section: NavSection, trigger: HTMLButtonElement) => {
    const rect = trigger.getBoundingClientRect()
    const flyoutWidth = 232
    const bottom = sidebarFlyoutBottom()
    const flyoutHeight = Math.min(420, bottom - SIDEBAR_FLYOUT_GAP)
    const top = Math.max(SIDEBAR_FLYOUT_GAP, Math.min(rect.top, bottom - flyoutHeight))
    const left = rect.right + flyoutWidth + 16 > window.innerWidth
      ? Math.max(8, rect.left - flyoutWidth - 8)
      : rect.right + 8
    const railScrollTop = railRef.current?.scrollTop ?? 0
    const keepsCompactReveal = compactOverlay && !compactPinned
    flyoutTriggerRef.current = trigger
    setFlyout((current) => current?.sectionId === section.id
      ? null
      : { sectionId: section.id, top, left, railScrollTop, keepsCompactReveal })
  }

  const closeFlyout = (restoreFocus: boolean) => {
    if (restoreFocus) flyoutTriggerRef.current?.focus({ preventScroll: true })
    setFlyout(null)
  }

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(expandedSections))
    } catch {}
  }, [expandedSections])

  useLayoutEffect(() => {
    document.documentElement.dataset.sidebar = collapsed ? 'collapsed' : 'expanded'
  }, [collapsed])

  // Keyboard shortcut: Ctrl+B or Cmd+B to toggle sidebar collapse
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b' && !e.shiftKey && !e.altKey) {
        const activeEl = document.activeElement
        const isInput = activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement
        if (!isInput) {
          e.preventDefault()
          if (isCompactViewport && !isMobileViewport) setCompactPinned(!compactPinned)
          else setCollapsed((c) => !c)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [collapsed, compactPinned, isCompactViewport, isMobileViewport])

  const isLeafActive = (leaf: NavLeaf) => {
    const params = new URLSearchParams(search)
    if (leaf.to.includes('?')) {
      const [leafPath, leafQuery] = leaf.to.split('?')
      if (pathname !== leafPath) return false
      const expected = new URLSearchParams(leafQuery)
      for (const [key, value] of expected.entries()) {
        if (params.get(key) !== value) return false
      }
      return true
    }
    if (leaf.exact) {
      if (leaf.to === '/live') {
        return pathname === '/live' && params.get('view') !== 'channels' && params.get('tab') !== 'catchup'
      }
      return pathname === leaf.to && !search
    }
    if (leaf.to === '/series') {
      return pathname === '/series' || pathname.startsWith('/series/') || pathname.startsWith('/tv-shows')
    }
    return pathname === leaf.to || pathname.startsWith(leaf.to + '/')
  }

  // Automatically expand group containing active item
  useEffect(() => {
    for (const group of navGroups) {
      for (const section of group.sections) {
        if (section.children) {
          const matchesChild = section.children.some(isLeafActive)
          if (matchesChild && !expandedSections[section.id]) {
            setExpandedSections((prev) => ({ ...prev, [section.id]: true }))
          }
        }
      }
    }
  }, [pathname, search])

  const toggleSection = (id: string) => {
    setExpandedSections((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const isSectionActive = (section: NavSection) => {
    if (section.to === '/') return pathname === '/'
    if (section.id === 'live') {
      return pathname === '/live' || pathname.startsWith('/live/') || pathname === '/recordings'
    }
    if (section.id === 'movies-series') {
      return (
        pathname === '/movies' ||
        pathname.startsWith('/movies/') ||
        pathname === '/series' ||
        pathname.startsWith('/series/') ||
        pathname.startsWith('/tv-shows')
      )
    }
    if (section.id === 'audio') {
      return pathname === '/radio' || pathname === '/music' || pathname === '/podcasts' || pathname === '/audiobooks'
    }
    if (section.id === 'discover') {
      return pathname.startsWith('/genres') || (section.children?.some(isLeafActive) ?? false)
    }
    if (section.to) {
      return pathname === section.to || pathname.startsWith(section.to + '/')
    }
    if (section.children) {
      return section.children.some(isLeafActive)
    }
    return false
  }

  const displayGroups = navGroups.map((group) => ({
    ...group,
    sections: orderSidebarItems(group.sections, (section) => section.id, customization)
      .filter((section) => !customization.hidden.includes(section.id) || isSectionActive(section)),
  })).filter((group) => group.sections.length > 0)

  const visibleChildren = (section: NavSection) => orderSidebarItems(section.children ?? [], (leaf) => childId(section, leaf), customization)
    .filter((leaf) => !customization.hidden.includes(childId(section, leaf)) || isLeafActive(leaf))

  const isSettingsActive = pathname === '/settings' || pathname.startsWith('/settings/')
  const mediaServerCount = mediaServerManager.loadServers().length
  const stalkerCount = loadSavedStalkerPortals().length
  const totalSources = playlists.length + xtreamSources.length + guides.length + mediaServerCount + stalkerCount
  const isAnyRecording = recordings.some((r) => r.status === 'recording')

  const containMobileTab = (e: React.KeyboardEvent<HTMLElement>) => {
    if (!open || !isMobileViewport || e.key !== 'Tab') return
    const sidebar = asideRef.current
    if (!sidebar) return
    const focusable = Array.from(sidebar.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((el) => {
      const style = getComputedStyle(el)
      return style.display !== 'none' && style.visibility !== 'hidden'
    })
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (!first || !last) {
      e.preventDefault()
      sidebar.focus()
    } else if (e.shiftKey && (document.activeElement === first || !sidebar.contains(document.activeElement))) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && (document.activeElement === last || !sidebar.contains(document.activeElement))) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <>
      <aside
        ref={asideRef}
        className={`sidebar material-surface${open ? ' is-open' : ''}${collapsed ? ' is-collapsed' : ''}${compactOverlay ? ' is-compact-overlay' : ''}`}
        data-material-surface="sidebar"
        data-density={customization.density}
        role={isMobileViewport ? 'dialog' : undefined}
        aria-modal={isMobileViewport && open ? true : undefined}
        aria-label={isMobileViewport ? 'Navigation menu' : 'Main navigation'}
        onKeyDown={containMobileTab}
        onPointerEnter={() => { if (isCompactViewport && !isMobileViewport) setCompactPointerInside(true) }}
        onPointerLeave={() => setCompactPointerInside(false)}
        onFocusCapture={() => { if (isCompactViewport && !isMobileViewport) setCompactFocusInside(true) }}
        onBlurCapture={(event) => {
          if (isCompactViewport && !isMobileViewport && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setCompactFocusInside(false)
          }
        }}
      >
        {resizingEnabled && (
          <div
            className="sidebar-resize-handle"
            role="separator"
            aria-label="Sidebar width"
            aria-orientation="vertical"
            aria-valuemin={MIN_SIDEBAR_WIDTH}
            aria-valuemax={MAX_SIDEBAR_WIDTH}
            aria-valuenow={Math.round(visibleSidebarWidth ?? currentSidebarWidth())}
            tabIndex={0}
            onPointerDown={resizeFromPointer}
            onPointerMove={resizeFromPointer}
            onPointerUp={resizeFromPointer}
            onPointerCancel={resizeFromPointer}
            onKeyDown={(event) => {
              const currentWidth = currentSidebarWidth()
              const nextWidth = event.key === 'ArrowLeft' ? currentWidth - 16
                : event.key === 'ArrowRight' ? currentWidth + 16
                  : event.key === 'Home' ? MIN_SIDEBAR_WIDTH
                    : event.key === 'End' ? MAX_SIDEBAR_WIDTH : null
              if (nextWidth !== null) {
                event.preventDefault()
                saveSidebarWidth(nextWidth)
              }
            }}
          />
        )}
        {/* Dedicated Rounded Header Area */}
        <div className="sidebar-top">
          <Link to="/" className="sidebar-brand" aria-label="Kinora home" title="Kinora Home" onClick={(event) => selectMobileDestination(event, '/')}>
            <Logo />
          </Link>
          <Tooltip content="Expand navigation" shortcut="Ctrl/⌘+B" position="right" suppress={!glyphHints || Boolean(flyout)}>
            <button
              type="button"
              className="sidebar-collapse-btn"
              onClick={() => isCompactViewport
                ? setCompactPinned(!compactPinned)
                : setCollapsed((c) => !c)}
              aria-label={isCompactViewport
                ? compactPinned ? 'Unpin sidebar' : 'Pin sidebar open'
                : collapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
              aria-keyshortcuts="Control+B Meta+B"
              aria-pressed={isCompactViewport ? compactPinned : undefined}
              title={glyphHints ? undefined : isCompactViewport
                ? compactPinned ? 'Unpin navigation' : 'Pin navigation open'
                : 'Collapse navigation (Ctrl+B)'}
            >
              <Icon name="layoutSidebar" size={18} />
            </button>
          </Tooltip>
          <button
            type="button"
            className="sidebar-mobile-close"
            onClick={onClose}
            aria-label="Close navigation menu"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {/* Separated Navigation Sections */}
        <nav ref={railRef} className="sidebar-scrollable" aria-label="Primary navigation">
          {displayGroups.map((group, groupIdx) => (
            <div key={group.id} className="sidebar-group-block">
              {groupIdx > 0 && (
                <div className="sidebar-section-divider sidebar-group-divider" aria-hidden="true" />
              )}

              {group.title && !collapsed && (
                <div className="sidebar-group-header">
                  <span className="sidebar-group-label">{group.title}</span>
                </div>
              )}

              <div className="sidebar-group-surface">
                {group.sections.map((section) => {
                  const hasChildren = Boolean(section.children && section.children.length > 0)
                  const isExpanded = Boolean(expandedSections[section.id])
                  const active = isSectionActive(section)
                  const flyoutOpen = iconDock && flyout?.sectionId === section.id
                  const inlineChildrenOpen = !collapsed && isExpanded && !flyoutOpen

                  if (!hasChildren) {
                    const hint = section.id === 'sources' ? `Sources (${playlists.length} playlists, ${guides.length} guide feeds)` : section.label
                    return (
                      <div key={section.id} className="sidebar-item-wrap" data-tour={section.id === 'reading' ? 'nav-group-reading' : undefined}>
                        <Tooltip content={hint} position="right" suppress={!glyphHints || Boolean(flyout)}>
                          <NavLink
                            to={section.to ?? '/'}
                            end={section.to === '/'}
                            className={`sidebar-root-btn${active ? ' is-active material-surface' : ''}`}
                            data-tour={section.id === 'reading' ? 'nav-books' : section.id === 'sources' ? 'nav-sources' : section.id === 'help' ? 'nav-help' : section.id === 'home' ? 'nav-home' : undefined}
                            data-material-surface="sidebarSelection"
                            aria-label={section.label}
                            title={glyphHints ? undefined : hint}
                            onClick={(event) => selectMobileDestination(event, section.to ?? '/')}
                          >
                            <span className="sidebar-icon-box">
                              <Icon name={section.icon} size={20} className="sidebar-icon" />
                            </span>
                            {!collapsed && <span className="sidebar-label">{section.label}</span>}
                            {!collapsed && customization.favorites.includes(section.id) && <Icon name="star" size={12} className="sidebar-favorite-mark" />}
                            {!collapsed && section.id === 'sources' && totalSources > 0 && (
                              <span className="sidebar-badge">{totalSources}</span>
                            )}
                          </NavLink>
                        </Tooltip>
                      </div>
                    )
                  }

                  // If expanded and not collapsed, the parent button should not look selected when a child is active
                  const isHeaderActive = active && (!isExpanded || collapsed)
                  const children = visibleChildren(section)

                  return (
                    <div key={section.id} className={`sidebar-section-wrap ${active ? 'is-active-parent' : ''}`}>
                      <div className="sidebar-group-header-row">
                        <Tooltip content={section.label} position="right" suppress={!glyphHints || Boolean(flyout)}>
                          <button
                            type="button"
                            className={`sidebar-root-btn ${isHeaderActive ? 'is-active material-surface' : ''}`}
                            data-tour={section.id === 'live' ? 'nav-group-live' : section.id === 'movies-series' ? 'nav-group-films' : section.id === 'audio' ? 'nav-group-audio' : section.id === 'reading' ? 'nav-group-reading' : undefined}
                            data-material-surface="sidebarSelection"
                            onClick={(event) => {
                              if (iconDock) {
                                openFlyout(section, event.currentTarget)
                              } else if (collapsed) {
                                setExpandedSections((previous) => ({ ...previous, [section.id]: true }))
                                setCollapsed(false)
                              } else {
                                toggleSection(section.id)
                              }
                            }}
                            aria-label={section.label}
                            title={glyphHints ? undefined : section.label}
                            disabled={children.length === 0}
                            aria-expanded={children.length > 0 && (flyoutOpen || inlineChildrenOpen)}
                            aria-controls={children.length === 0 ? undefined : flyoutOpen ? `sidebar-flyout-${section.id}` : inlineChildrenOpen ? `sidebar-children-${section.id}` : undefined}
                            onKeyDown={(event) => {
                              if (event.key === 'Escape' && flyout?.sectionId === section.id) {
                                event.preventDefault()
                                closeFlyout(true)
                              }
                            }}
                          >
                            <span className="sidebar-icon-box">
                              <Icon name={section.icon} size={20} className="sidebar-icon" />
                            </span>
                            {!collapsed && <span className="sidebar-label">{section.label}</span>}
                            {!collapsed && customization.favorites.includes(section.id) && <Icon name="star" size={12} className="sidebar-favorite-mark" />}
                            {!collapsed && section.id === 'live' && isAnyRecording && (
                              <span className="sidebar-badge is-rec" title="Recording active">
                                <span className="sidebar-rec-dot" /> REC
                              </span>
                            )}
                            {!collapsed && (
                              <Icon
                                name="chevronRight"
                                size={14}
                                className={`sidebar-chevron ${isExpanded ? 'is-open' : ''}`}
                              />
                            )}
                          </button>
                        </Tooltip>
                      </div>

                      {inlineChildrenOpen && children.length > 0 && (
                        <div id={`sidebar-children-${section.id}`} className={`sidebar-children-list ${section.id === 'discover' ? 'sidebar-nav-explore' : ''}`}>
                          {children.map((child) => {
                            const childActive = isLeafActive(child)
                            const favorite = customization.favorites.includes(childId(section, child))
                            return (
                              <Link
                                key={childId(section, child)}
                                to={child.to}
                                className={`sidebar-child-link side-link ${childActive ? 'is-active' : ''}`}
                                aria-current={childActive ? 'page' : undefined}
                                data-tour={child.to === '/live' ? 'nav-live' : child.to === '/movies' ? 'nav-films' : child.to === '/music' ? 'nav-music' : child.to === '/radio' ? 'nav-radio' : child.to === '/podcasts' ? 'nav-podcasts' : child.to === '/books' ? 'nav-books' : child.to === '/audiobooks' ? 'nav-audiobooks' : undefined}
                                onClick={(event) => selectMobileDestination(event, child.to, child.to.includes('?') && childActive)}
                              >
                                <Icon name={child.icon} size={16} className="sidebar-child-icon" />
                                <span className="sidebar-child-label">{child.label}</span>
                                {favorite && <Icon name="star" size={12} className="sidebar-favorite-mark" />}
                                {child.to === '/recordings' && isAnyRecording && (
                                  <span className="sidebar-rec-dot" title="Active recording" />
                                )}
                              </Link>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Visually Separate Settings Area Anchored at the Bottom */}
        <div className="sidebar-bottom">
          <div className="sidebar-section-divider sidebar-bottom-divider" aria-hidden="true" />
          <div className="sidebar-settings-card">
            <Tooltip content="Settings" position="right" suppress={!glyphHints || Boolean(flyout)}>
              <NavLink
                to="/settings"
                className={`sidebar-root-btn settings-root-btn ${isSettingsActive ? 'is-active' : ''}`}
                data-tour="nav-settings"
                aria-label="Settings"
                title={glyphHints ? undefined : 'Settings'}
                onClick={(event) => selectMobileDestination(event, '/settings')}
              >
                <span className="sidebar-icon-box">
                  <Icon name="settings" size={20} className="sidebar-icon" />
                </span>
                {!collapsed && <span className="sidebar-label">Settings</span>}
              </NavLink>
            </Tooltip>
          </div>
        </div>
      </aside>

      {iconDock && flyout && (() => {
        const section = navGroups.flatMap((group) => group.sections).find((item) => item.id === flyout.sectionId)
        if (!section) return null
        const children = visibleChildren(section)
        if (children.length === 0) return null
        return createPortal(
          <nav
            ref={flyoutRef}
            id={`sidebar-flyout-${section.id}`}
            className="sidebar-flyout material-surface"
            data-material-surface="menu"
            aria-label={`${section.label} navigation`}
            style={{ top: flyout.top, left: flyout.left }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                closeFlyout(true)
                return
              }
              if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
              const links = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>('a[href]'))
              if (!links.length) return
              const current = links.findIndex((link) => link === document.activeElement)
              const next = event.key === 'Home' ? 0
                : event.key === 'End' ? links.length - 1
                : event.key === 'ArrowUp' ? (current <= 0 ? links.length - 1 : current - 1)
                : (current + 1) % links.length
              event.preventDefault()
              event.stopPropagation()
              const target = links[next]
              if (target) focusAndReveal(target)
            }}
          >
            <div className="sidebar-flyout-title">{section.label}</div>
            {children.map((child) => (
              <Link
                key={childId(section, child)}
                to={child.to}
                className={`sidebar-flyout-link${isLeafActive(child) ? ' is-active' : ''}`}
                aria-current={isLeafActive(child) ? 'page' : undefined}
                onClick={() => closeFlyout(isLeafActive(child))}
              >
                <Icon name={child.icon} size={17} className="sidebar-child-icon" />
                <span className="sidebar-child-label">{child.label}</span>
                {customization.favorites.includes(childId(section, child)) && <Icon name="star" size={12} className="sidebar-favorite-mark" />}
                {child.to === '/recordings' && isAnyRecording && (
                  <span className="sidebar-rec-dot" title="Active recording" />
                )}
              </Link>
            ))}
          </nav>,
          document.body,
        )
      })()}

      {open && <div className="sidebar-backdrop" onClick={onClose} aria-hidden="true" />}
    </>
  )
}
