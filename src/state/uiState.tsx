// uiState.tsx - Centralized UI overlay, drawer, and floating widget state manager.
// Coordinates floating widgets (PiP player dock, audio bar, toasts, tour) and side drawers
// so floating overlays never shift or shrink underlying page containers (like the TV Guide)
// and never collide with open side sheets or full-width bars.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

export type WidgetCorner = 'bottom-right' | 'bottom-left' | 'top-left' | 'top-right'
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
  /** Whether a floating widget is active over the viewport (informational only; never shrinks page boxes). */
  hasFloatingOverlay: boolean
}

const STORAGE_KEY = 'kinora.ui.widgets.v1'
const CORNER_ORDER: readonly WidgetCorner[] = ['bottom-right', 'bottom-left', 'top-left', 'top-right']

export function isWidgetCorner(value: unknown): value is WidgetCorner {
  return typeof value === 'string' && CORNER_ORDER.includes(value as WidgetCorner)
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
}

export function loadWidgetCorners(): Partial<Record<string, WidgetCorner>> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Partial<PersistedWidgetPrefs>
    if (!parsed || typeof parsed !== 'object' || !parsed.corners || typeof parsed.corners !== 'object') return {}
    const clean: Partial<Record<string, WidgetCorner>> = {}
    for (const [id, corner] of Object.entries(parsed.corners)) {
      if (isWidgetCorner(corner)) clean[id] = corner
    }
    return clean
  } catch {
    return {}
  }
}

export function saveWidgetCorners(corners: Partial<Record<string, WidgetCorner>>): boolean {
  try {
    const payload: PersistedWidgetPrefs = { version: 1, corners }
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

  return {
    bottomBarHeight,
    rightDrawerWidth,
    leftDrawerWidth,
    pipCorner,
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
}

const UIStateContext = createContext<UIStateContextValue | null>(null)

export function UIStateProvider({ children }: { children: ReactNode }) {
  const [activeModal, setActiveModal] = useState<string | null>(null)
  const [activePopover, setActivePopover] = useState<string | null>(null)
  const [drawers, setDrawers] = useState<Record<string, DrawerRecord>>({})
  const [widgets, setWidgets] = useState<Record<string, WidgetRecord>>({})
  const [preferredCorners, setPreferredCorners] = useState<Partial<Record<string, WidgetCorner>>>(loadWidgetCorners)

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
    setPreferredCorners((prev) => {
      if (prev[id] === corner) return prev
      const next = { ...prev, [id]: corner }
      saveWidgetCorners(next)
      return next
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

  const layout = useMemo(
    () => resolveWidgetLayout(widgets, drawers, preferredCorners),
    [widgets, drawers, preferredCorners],
  )

  // Publish single authoritative CSS inset variables for floating overlays without shifting page layout boxes.
  useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    root.style.setProperty('--ui-right-drawer-width', `${layout.rightDrawerWidth}px`)
    root.style.setProperty('--ui-left-drawer-width', `${layout.leftDrawerWidth}px`)
    if (layout.bottomBarHeight > 0) {
      root.style.setProperty('--ui-bottom-bar-height', `${layout.bottomBarHeight}px`)
    } else {
      root.style.setProperty('--ui-bottom-bar-height', '0px')
    }
    return () => {
      root.style.setProperty('--ui-right-drawer-width', '0px')
      root.style.setProperty('--ui-left-drawer-width', '0px')
      root.style.setProperty('--ui-bottom-bar-height', '0px')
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
