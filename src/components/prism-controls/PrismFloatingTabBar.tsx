import { useCallback, useEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { getTopOverlay } from '../../lib/overlayFocus'
import { focusAndReveal } from '../../lib/remoteNav'
import type { InputAction, InputSourceKind } from '../../lib/inputManager'
import { useOpticalLayerSettings } from '../OpticalSearchLayer'
import '../../vendor/liquid-glass/glass-layer.css'
import {
  GlassTabBar,
  GlassTabBarPanel,
  type GlassTabBarItem,
  type GlassTabBarProps,
} from '../../vendor/liquid-glass-source/glass-tab-bar'
import './PrismFloatingTabBar.css'

/**
 * Kinora's floating navigation/tabs surface, adapted from the geometry and motion
 * template in bilalgursen/liquid-glass `glass-tab-bar.tsx` (MIT, pinned 38ed8b9b).
 * Keep the upstream LICENSE in `vendor/liquid-glass-source`. The shared optical layer
 * is enabled only when Kinora's effective `content` role admits it; otherwise the
 * exact same tab semantics use the CSS pill fallback.
 */
export type PrismFloatingTabBarItem<T extends string> = GlassTabBarItem<T>

export { GlassTabBarPanel as PrismFloatingTabBarPanel }

export interface PrismFloatingTabBarProps<T extends string> {
  items: readonly PrismFloatingTabBarItem<T>[]
  value: NoInfer<T>
  onValueChange: (value: NoInfer<T>) => void
  'aria-label': string
  children?: ReactNode
  className?: string
  style?: CSSProperties
}

export function PrismFloatingTabBar<T extends string>({
  items,
  value,
  onValueChange,
  'aria-label': label,
  children,
  className = '',
  style,
}: PrismFloatingTabBarProps<T>) {
  const rootRef = useRef<HTMLDivElement>(null)
  const glass = useOpticalLayerSettings('content')

  // The upstream SDK's roving collection can include disabled tabs. Own only
  // navigation within this exact bar; its native click/Enter/Space and linked
  // panel semantics remain upstream, as does the optical motion.
  const navigationTarget = useCallback((key: 'left' | 'right' | 'first' | 'last') => {
    const root = rootRef.current
    const focused = document.activeElement
    if (!root || !(focused instanceof HTMLButtonElement) || focused.getAttribute('role') !== 'tab'
        || focused.closest('.kp-floating-tabbar-frame') !== root) return null
    const list = focused.closest<HTMLElement>('[role="tablist"][data-glass-host]')
    if (!list || list.closest('.kp-floating-tabbar-frame') !== root
        || !list.closest('.kp-floating-tabbar') || focused.closest('[inert], [hidden], [aria-hidden="true"]')) return null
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
  }, [onValueChange, value])

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || event.nativeEvent.isComposing || event.target !== document.activeElement) return
    const key = event.key === 'ArrowLeft' ? 'left' : event.key === 'ArrowRight' ? 'right'
      : event.key === 'Home' ? 'first' : event.key === 'End' ? 'last' : null
    if (!key) return
    const target = navigationTarget(key)
    if (!target) return
    // Stop the SDK's own list handler for these four commands only, including
    // non-cancelable programmatic events; leave native presses and Tab alone.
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
  const barProps: Pick<GlassTabBarProps<T>, 'surface' | 'tint' | 'blur'> = {
    surface: glass ? 'liquid' : 'frosted',
    tint: glass?.tint,
    blur: glass?.blur,
  }

  return (
    <div ref={rootRef} onKeyDownCapture={onKeyDownCapture} className={`kp-floating-tabbar-frame ${className}`.trim()}>
      <GlassTabBar
        items={items}
        value={value}
        onValueChange={onValueChange}
        aria-label={label}
        className="kp-floating-tabbar"
        style={barStyle}
        opticalEnabled={Boolean(glass)}
        {...barProps}
      >
        {children}
      </GlassTabBar>
    </div>
  )
}
