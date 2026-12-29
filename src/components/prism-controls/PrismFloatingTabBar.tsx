import { createContext, useCallback, useContext, useId, useMemo, useRef, useEffect, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react'
import { getTopOverlay } from '../../lib/overlayFocus'
import { focusAndReveal } from '../../lib/remoteNav'
import type { InputAction, InputSourceKind } from '../../lib/inputManager'
import { PrismOpticalSurface, type PrismOpticalScene } from './PrismOpticalSurface'
import { usePrismSceneRole } from './PrismSceneDecoration'
import './PrismFloatingTabBar.css'
import './PrismFloatingTabBar.first-party.css'

export type PrismFloatingTabBarItem<T extends string> = {
  value: T
  label: string
  /** Drawn at 28 px, whatever its own size. */
  icon: ReactNode
  disabled?: boolean
}

export interface PrismFloatingTabBarProps<T extends string> {
  items: readonly PrismFloatingTabBarItem<T>[]
  value: NoInfer<T>
  onValueChange: (value: NoInfer<T>) => void
  'aria-label': string
  children?: ReactNode
  className?: string
  style?: CSSProperties
  /** Explicit, leased stage pixels for the first-party outer glass. Missing or ineligible scenes keep the CSS bar. */
  scene?: PrismOpticalScene | null
  /** Explicit stock, dark appearance from the scene owner. Omit for adaptive roles. */
  opticalProfile?: 'neutral-tabs-dark'
}

export interface PrismFloatingTabBarPanelProps extends HTMLAttributes<HTMLDivElement> {
  value: string
  /** Keep inactive panel contents mounted. Defaults to true. */
  keepMounted?: boolean
}

type TabBarContextValue = { prefix: string; values: readonly string[]; selected: string }
const TabBarContext = createContext<TabBarContextValue | null>(null)
const tabId = (prefix: string, index: number) => `${prefix}-tab-${index}`
const panelId = (prefix: string, index: number) => `${prefix}-panel-${index}`

/** A labelled panel paired with a tab in the nearest PrismFloatingTabBar. */
export function PrismFloatingTabBarPanel({ value, keepMounted = true, children, id, ...props }: PrismFloatingTabBarPanelProps) {
  const context = useContext(TabBarContext)
  const index = context?.values.indexOf(value) ?? -1
  const active = context ? context.selected === value : true
  if (!keepMounted && !active) return null
  return <div {...props} id={id ?? (context && index >= 0 ? panelId(context.prefix, index) : undefined)}
    role="tabpanel" aria-labelledby={context && index >= 0 ? tabId(context.prefix, index) : undefined}
    hidden={context ? !active : undefined}>{children}</div>
}

export function PrismFloatingTabBar<T extends string>({
  items,
  value,
  onValueChange,
  'aria-label': label,
  children,
  className = '',
  style,
  scene = null, opticalProfile,
}: PrismFloatingTabBarProps<T>) {
  const rootRef = useRef<HTMLDivElement>(null)
  const prefix = `kp-tabbar-${useId().replace(/:/g, '')}`
  const sceneRole = usePrismSceneRole('content', !!scene)
  // Optical paint is admitted only while both the caller's exact scene lease
  // and the current Appearance role lease remain live. AbortSignal.any retires
  // the renderer synchronously; the composed predicate also rejects stale
  // same-turn policy/scene ABA before a frame can be published.
  const admittedScene = useMemo(() => {
    if (!scene || !sceneRole || typeof AbortSignal.any !== 'function') return null
    const signal = AbortSignal.any([scene.signal, sceneRole.signal])
    return {
      ...scene,
      signal,
      isCurrent: () => !signal.aborted && sceneRole.isCurrent() && scene.isCurrent(),
    }
  }, [scene, sceneRole])

  // Own only navigation within this exact native tablist. The browser still owns
  // click, Enter, Space, focus, disabled state, and the single native tab stop.
  const navigationTarget = useCallback((key: 'left' | 'right' | 'first' | 'last') => {
    const root = rootRef.current
    const focused = document.activeElement
    if (!root || !(focused instanceof HTMLButtonElement) || focused.getAttribute('role') !== 'tab' ||
        focused.closest('.kp-floating-tabbar-frame') !== root) return null
    const list = focused.closest<HTMLElement>('[role="tablist"].kp-floating-tabbar-list')
    if (!list || list.closest('.kp-floating-tabbar-frame') !== root || focused.closest('[inert], [hidden], [aria-hidden="true"]')) return null
    const tabs = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      .filter(tab => tab.closest('[role="tablist"]') === list)
    if (tabs.length !== items.length) return null
    const enabled = tabs.flatMap((tab, index) => {
      const item = items[index]
      return item && !item.disabled && !tab.disabled && tab.getAttribute('aria-disabled') !== 'true'
        ? [{ tab, item }] : []
    })
    const index = enabled.findIndex(entry => entry.tab === focused)
    if (index < 0) return null
    const direction = focused.closest('[dir]')?.getAttribute('dir')?.toLowerCase()
    const rtl = direction === 'rtl' || (direction !== 'ltr' && getComputedStyle(focused).direction === 'rtl')
    const forward = key === 'right' ? !rtl : rtl
    const next = key === 'first' ? 0 : key === 'last' ? enabled.length - 1
      : (index + (forward ? 1 : enabled.length - 1)) % enabled.length
    return enabled[next] ?? null
  }, [items])

  const activateNavigation = useCallback((target: NonNullable<ReturnType<typeof navigationTarget>>, source: InputSourceKind) => {
    if (document.activeElement !== target.tab) focusAndReveal(target.tab, true, source)
    if (target.item.value !== value) onValueChange(target.item.value)
  }, [onValueChange, value, navigationTarget])

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || event.nativeEvent.isComposing || event.target !== document.activeElement) return
    const key = event.key === 'ArrowLeft' ? 'left' : event.key === 'ArrowRight' ? 'right'
      : event.key === 'Home' ? 'first' : event.key === 'End' ? 'last' : null
    if (!key) return
    const target = navigationTarget(key)
    if (!target) return
    event.preventDefault()
    event.stopPropagation()
    activateNavigation(target, 'keyboard')
  }

  useEffect(() => {
    const onInputAction = (event: Event) => {
      if (event.defaultPrevented || getTopOverlay()) return
      const detail = (event as CustomEvent<{ action: InputAction; source: InputSourceKind }>).detail
      if (!detail || (detail.source !== 'remote' && detail.source !== 'gamepad')) return
      if (detail.action !== 'left' && detail.action !== 'right') return
      const target = navigationTarget(detail.action)
      // A one-enabled-tab strip must not trap spatial remote focus.
      if (!target || target.tab === document.activeElement) return
      event.preventDefault()
      activateNavigation(target, detail.source)
    }
    window.addEventListener('kinora:input-action', onInputAction)
    return () => window.removeEventListener('kinora:input-action', onInputAction)
  }, [activateNavigation, navigationTarget])

  const preferredWidth = Math.max(0, items.length * 86 + 16)
  const barStyle: CSSProperties = { ...style, width: `min(100%, ${preferredWidth}px)` }
  const selectedIndex = items.findIndex(item => item.value === value && !item.disabled)
  const firstEnabled = items.findIndex(item => !item.disabled)
  const selectedOffset = selectedIndex <= 0 ? '4px' : `calc(4px + ${Array.from({ length: selectedIndex }, () => 'var(--kp-tabbar-column)').join(' + ')})`
  const rootValues = items.map(item => item.value)
  const context: TabBarContextValue = { prefix, values: rootValues, selected: value }

  return (
    <div ref={rootRef} onKeyDownCapture={onKeyDownCapture} className={`kp-floating-tabbar-frame ${className}`.trim()}>
      <div className="kp-floating-tabbar" style={barStyle}>
        <TabBarContext.Provider value={context}>
          {children}
          <div role="tablist" aria-label={label} aria-orientation="horizontal" className="kp-floating-tabbar-list"
            style={{ ['--kp-tabbar-count' as string]: Math.max(1, items.length) }}>
            {admittedScene && sceneRole && <PrismOpticalSurface className="kp-floating-tabbar-optical" scene={admittedScene}
              radius={31} material="frosted" edgeFamily="tabs" profile={opticalProfile} strength={sceneRole.opacity} frost={sceneRole.blur} />}
            <span aria-hidden="true" data-glass-highlight="" hidden={selectedIndex < 0}
              style={{ insetInlineStart: selectedOffset, ['--tab-bar-pill' as string]: `calc(var(--kp-tabbar-column) + 8px)` }} />
            {items.map((item, index) => {
              const selected = item.value === value
              return <button key={item.value} type="button" role="tab" id={tabId(prefix, index)}
                aria-selected={selected} aria-controls={panelId(prefix, index)} disabled={item.disabled}
                tabIndex={selected && !item.disabled ? 0 : selectedIndex < 0 && index === firstEnabled ? 0 : -1}
                onClick={() => { if (!item.disabled && item.value !== value) onValueChange(item.value) }}>
                <span aria-hidden="true">{item.icon}</span><span>{item.label}</span>
              </button>
            })}
          </div>
        </TabBarContext.Provider>
      </div>
    </div>
  )
}
