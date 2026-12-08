// uiState.tsx - Centralized UI overlay, drawer, and floating widget state manager.
// Coordinates floating widgets (PiP player dock, audio bar, toasts, tour) and side drawers
// so floating overlays never shift or shrink underlying page containers (like the TV Guide)
// and never collide with open side sheets or full-width bars.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

export type WidgetCorner = 'bottom-right' | 'bottom-left' | 'top-left' | 'top-right'
export type WidgetSize = 'compact' | 'standard'
export type WidgetKind = 'floating' | 'bar' | 'toast'
export type WidgetMode = 'docked' | 'minimized' | 'expanded' | 'hidden'
export type WidgetId = 'pip-player' | 'audio-bar' | 'remote-hints' | 'guided-tour' | 'toasts' | string

export interface WidgetRecord {
  id: WidgetId
  kind: WidgetKind
  visible: boolean
  mode: WidgetMode
  corner: WidgetCorner
  /** Only full-width docked bars reserve page layout space; floating widgets never shift page boxes. */
  reservesLayout: boolean
  width: number
  height: number
}

export interface DrawerRecord {
  id: string
  side: 'left' | 'right'
  width: number
}

export interface ResolvedWidgetLayout {
  /** Reserved bottom inset for full-width docked bars only (never floating corner widgets). */
  bottomBarHeight: number
  /** Active right-hand drawer width so right-corner floating widgets yield without overlapping it. */
  rightDrawerWidth: number
  /** Active left-hand drawer width when open. */
  leftDrawerWidth: number
  /** Effective corner for the floating PiP player widget. */
  pipCorner: WidgetCorner
  /** Effective floating PiP size preset ('compact' or 'standard'). */
  pipSize: WidgetSize
  /** Whether a floating widget is active over the viewport (informational only; never shrinks page boxes). */
  hasFloatingOverlay: boolean
}

const STORAGE_KEY = 'kinora.ui.widgets.v1'
const CORNER_ORDER: readonly WidgetCorner[] = ['bottom-right', 'bottom-left', 'top-left', 'top-right']

export function isWidgetCorner(value: unknown): value is WidgetCorner {
  return typeof value === 'string' && CORNER_ORDER.includes(value as WidgetCorner)
}

export function isWidgetSize(value: unknown): value is WidgetSize {
  return value === 'compact' || value === 'standard'
}

export function nextWidgetCorner(current: WidgetCorner): WidgetCorner {
  const index = CORNER_ORDER.indexOf(current)
  return CORNER_ORDER[(index + 1) % CORNER_ORDER.length] ?? 'bottom-right'
}

export function snapCornerFromPoint(
  clientX: number,
  clientY: number,
  viewportWidth: number,
  viewportHeight: number,
): WidgetCorner {
  const horizontal = clientX < viewportWidth / 2 ? 'left' : 'right'
  const vertical = clientY < viewportHeight / 2 ? 'top' : 'bottom'
  return `${vertical}-${horizontal}` as WidgetCorner
}

interface PersistedWidgetPrefs {
  version: 1
  corners: Partial<Record<string, WidgetCorner>>
  sizes?: Partial<Record<string, WidgetSize>>
}

export function loadWidgetPrefs(): {
  corners: Partial<Record<string, WidgetCorner>>
  sizes: Partial<Record<string, WidgetSize>>
} {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { corners: {}, sizes: {} }
    const parsed = JSON.parse(raw) as Partial<PersistedWidgetPrefs>
    if (!parsed || typeof parsed !== 'object') return { corners: {}, sizes: {} }
    const corners: Partial<Record<string, WidgetCorner>> = {}
    if (parsed.corners && typeof parsed.corners === 'object') {
      for (const [id, corner] of Object.entries(parsed.corners)) {
        if (isWidgetCorner(corner)) corners[id] = corner
      }
    }
    const sizes: Partial<Record<string, WidgetSize>> = {}
    if (parsed.sizes && typeof parsed.sizes === 'object') {
      for (const [id, size] of Object.entries(parsed.sizes)) {
        if (isWidgetSize(size)) sizes[id] = size
      }
    }
    return { corners, sizes }
  } catch {
    return { corners: {}, sizes: {} }
  }
}

export function loadWidgetCorners(): Partial<Record<string, WidgetCorner>> {
  return loadWidgetPrefs().corners
}

export function saveWidgetPrefs(
  corners: Partial<Record<string, WidgetCorner>>,
  sizes: Partial<Record<string, WidgetSize>>,
): boolean {
  try {
    const payload: PersistedWidgetPrefs = { version: 1, corners, sizes }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
    return true
  } catch {
    return false
  }
}

export function resolveWidgetLayout(
  widgets: Readonly<Record<string, WidgetRecord>>,
  drawers: Readonly<Record<string, DrawerRecord>>,
  preferredCorners: Readonly<Partial<Record<string, WidgetCorner>>>,
  preferredSizes: Readonly<Partial<Record<string, WidgetSize>>> = {},
): ResolvedWidgetLayout {
  let bottomBarHeight = 0
  let hasFloatingOverlay = false

  for (const widget of Object.values(widgets)) {
    if (!widget.visible || widget.mode === 'hidden') continue
    if (widget.reservesLayout && widget.kind === 'bar') {
      bottomBarHeight = Math.max(bottomBarHeight, Math.max(0, Math.ceil(widget.height)))
    } else if (widget.kind === 'floating') {
      hasFloatingOverlay = true
    }
  }

  let rightDrawerWidth = 0
  let leftDrawerWidth = 0
  for (const drawer of Object.values(drawers)) {
    if (drawer.side === 'right') rightDrawerWidth = Math.max(rightDrawerWidth, Math.max(0, Math.ceil(drawer.width)))
    if (drawer.side === 'left') leftDrawerWidth = Math.max(leftDrawerWidth, Math.max(0, Math.ceil(drawer.width)))
  }

  const pipWidget = widgets['pip-player']
  const pipCorner = preferredCorners['pip-player'] ?? pipWidget?.corner ?? 'bottom-right'
  const pipSize = preferredSizes['pip-player'] ?? 'standard'

  return {
    bottomBarHeight,
    rightDrawerWidth,
    leftDrawerWidth,
    pipCorner,
    pipSize,
    hasFloatingOverlay,
  }
}

export interface UIStateContextValue {
  activeModal: string | null
  activePopover: string | null
  drawers: Readonly<Record<string, DrawerRecord>>
  widgets: Readonly<Record<string, WidgetRecord>>
  layout: ResolvedWidgetLayout
  setActiveModal: (id: string | null) => void
  setActivePopover: (id: string | null) => void
  setDrawerOpen: (id: string, open: boolean, side?: 'left' | 'right', width?: number) => void
  registerWidget: (widget: Omit<WidgetRecord, 'corner'> & { corner?: WidgetCorner }) => void
  unregisterWidget: (id: WidgetId) => void
  setWidgetCorner: (id: WidgetId, corner: WidgetCorner) => void
  cycleWidgetCorner: (id: WidgetId) => WidgetCorner
  setWidgetSize: (id: WidgetId, size: WidgetSize) => void
  toggleWidgetSize: (id: WidgetId) => WidgetSize
}

const UIStateContext = createContext<UIStateContextValue | null>(null)

export function UIStateProvider({ children }: { children: ReactNode }) {
  const [activeModal, setActiveModal] = useState<string | null>(null)
  const [activePopover, setActivePopover] = useState<string | null>(null)
  const [drawers, setDrawers] = useState<Record<string, DrawerRecord>>({})
  const [widgets, setWidgets] = useState<Record<string, WidgetRecord>>({})
  const [widgetPrefs, setWidgetPrefs] = useState(loadWidgetPrefs)
  const preferredCorners = widgetPrefs.corners
  const preferredSizes = widgetPrefs.sizes

  const setDrawerOpen = useCallback((id: string, open: boolean, side: 'left' | 'right' = 'right', width = 400) => {
    setDrawers((prev) => {
      const existing = prev[id]
      if (!open) {
        if (!existing) return prev
        const next = { ...prev }
        delete next[id]
        return next
      }
      if (existing && existing.side === side && existing.width === width) return prev
      return { ...prev, [id]: { id, side, width } }
    })
  }, [])

  const registerWidget = useCallback((widget: Omit<WidgetRecord, 'corner'> & { corner?: WidgetCorner }) => {
    setWidgets((prev) => {
      const existing = prev[widget.id]
      const corner = widget.corner ?? existing?.corner ?? 'bottom-right'
      if (
        existing &&
        existing.kind === widget.kind &&
        existing.visible === widget.visible &&
        existing.mode === widget.mode &&
        existing.corner === corner &&
        existing.reservesLayout === widget.reservesLayout &&
        existing.width === widget.width &&
        existing.height === widget.height
      ) {
        return prev
      }
      return {
        ...prev,
        [widget.id]: { ...widget, corner },
      }
    })
  }, [])

  const unregisterWidget = useCallback((id: WidgetId) => {
    setWidgets((prev) => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])

  const setWidgetCorner = useCallback((id: WidgetId, corner: WidgetCorner) => {
    if (!isWidgetCorner(corner)) return
    setWidgetPrefs((prev) => {
      if (prev.corners[id] === corner) return prev
      const nextCorners = { ...prev.corners, [id]: corner }
      saveWidgetPrefs(nextCorners, prev.sizes)
      return { corners: nextCorners, sizes: prev.sizes }
    })
    setWidgets((prev) => {
      const existing = prev[id]
      if (!existing || existing.corner === corner) return prev
      return { ...prev, [id]: { ...existing, corner } }
    })
  }, [])

  const cycleWidgetCorner = useCallback((id: WidgetId): WidgetCorner => {
    const current = preferredCorners[id] ?? widgets[id]?.corner ?? 'bottom-right'
    const next = nextWidgetCorner(current)
    setWidgetCorner(id, next)
    return next
  }, [preferredCorners, widgets, setWidgetCorner])

  const setWidgetSize = useCallback((id: WidgetId, size: WidgetSize) => {
    if (!isWidgetSize(size)) return
    setWidgetPrefs((prev) => {
      if (prev.sizes[id] === size) return prev
      const nextSizes = { ...prev.sizes, [id]: size }
      saveWidgetPrefs(prev.corners, nextSizes)
      return { corners: prev.corners, sizes: nextSizes }
    })
  }, [])

  const toggleWidgetSize = useCallback((id: WidgetId): WidgetSize => {
    const current = preferredSizes[id] ?? 'standard'
    const next: WidgetSize = current === 'compact' ? 'standard' : 'compact'
    setWidgetSize(id, next)
    return next
  }, [preferredSizes, setWidgetSize])

  const layout = useMemo(
    () => resolveWidgetLayout(widgets, drawers, preferredCorners, preferredSizes),
    [widgets, drawers, preferredCorners, preferredSizes],
  )

  // Publish single authoritative CSS inset variables for floating overlays without shifting page layout boxes.
  useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    root.style.setProperty('--ui-right-drawer-width', `${layout.rightDrawerWidth}px`)
    root.style.setProperty('--ui-left-drawer-width', `${layout.leftDrawerWidth}px`)
    const barPx = `${layout.bottomBarHeight}px`
    root.style.setProperty('--ui-bottom-bar-height', barPx)
    root.style.setProperty('--audio-bar-height', barPx)
    return () => {
      root.style.setProperty('--ui-right-drawer-width', '0px')
      root.style.setProperty('--ui-left-drawer-width', '0px')
      root.style.setProperty('--ui-bottom-bar-height', '0px')
      root.style.setProperty('--audio-bar-height', '0px')
    }
  }, [layout.rightDrawerWidth, layout.leftDrawerWidth, layout.bottomBarHeight])

  const value = useMemo<UIStateContextValue>(
    () => ({
      activeModal,
      activePopover,
      drawers,
      widgets,
      layout,
      setActiveModal,
      setActivePopover,
      setDrawerOpen,
      registerWidget,
      unregisterWidget,
      setWidgetCorner,
      cycleWidgetCorner,
      setWidgetSize,
      toggleWidgetSize,
    }),
    [
      activeModal,
      activePopover,
      drawers,
      widgets,
      layout,
      setDrawerOpen,
      registerWidget,
      unregisterWidget,
      setWidgetCorner,
      cycleWidgetCorner,
      setWidgetSize,
      toggleWidgetSize,
    ],
  )

  return <UIStateContext.Provider value={value}>{children}</UIStateContext.Provider>
}

export function useUIState(): UIStateContextValue {
  const ctx = useContext(UIStateContext)
  if (!ctx) throw new Error('useUIState must be used inside <UIStateProvider>')
  return ctx
}

export function useOptionalUIState(): UIStateContextValue | null {
  return useContext(UIStateContext)
}
