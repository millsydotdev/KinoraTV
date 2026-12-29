// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismFloatingTabBar, PrismFloatingTabBarPanel, type PrismFloatingTabBarItem } from './PrismFloatingTabBar'

const items: readonly PrismFloatingTabBarItem<'home' | 'library' | 'settings'>[] = [
  { value: 'home', label: 'Home', icon: <span>H</span> },
  { value: 'library', label: 'Library', icon: <span>L</span> },
  { value: 'settings', label: 'Settings', icon: <span>S</span>, disabled: true },
]

describe('PrismFloatingTabBar first-party implementation', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('renders native tabs and associated kept-mounted panels without a vendor control', () => {
    act(() => root.render(<PrismFloatingTabBar aria-label="Sections" items={items} value="home" onValueChange={() => {}}>
      <PrismFloatingTabBarPanel value="home">Home content</PrismFloatingTabBarPanel>
      <PrismFloatingTabBarPanel value="library">Library content</PrismFloatingTabBarPanel>
    </PrismFloatingTabBar>))

    const list = host.querySelector('[role="tablist"]')
    const tabs = host.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    const panels = host.querySelectorAll<HTMLElement>('[role="tabpanel"]')
    expect(list?.getAttribute('aria-label')).toBe('Sections')
    expect(tabs).toHaveLength(3)
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
    expect(tabs[0]?.getAttribute('aria-controls')).toBe(panels[0]?.id)
    expect(panels[0]?.getAttribute('aria-labelledby')).toBe(tabs[0]?.id)
    expect(panels[1]?.hidden).toBe(true)
    expect(tabs[2]?.disabled).toBe(true)
    expect(host.querySelector('[data-glass-layer], [data-vendor-glass]')).toBeNull()
  })

  it('keeps controlled pointer and keyboard activation on the native tabs', () => {
    const onValueChange = vi.fn()
    act(() => root.render(<PrismFloatingTabBar aria-label="Sections" items={items} value="home" onValueChange={onValueChange} />))
    const tabs = host.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    act(() => tabs[1]?.click())
    expect(onValueChange).toHaveBeenLastCalledWith('library')
    act(() => {
      tabs[0]?.focus()
      tabs[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(tabs[1])
    expect(onValueChange).toHaveBeenLastCalledWith('library')
    expect(onValueChange).toHaveBeenCalledTimes(2)
  })

  it('positions the resting selected capsule on the 86px slots without scaled hit targets', () => {
    act(() => root.render(<PrismFloatingTabBar aria-label="Sections" items={items} value="library" onValueChange={() => {}} />))
    const highlight = host.querySelector<HTMLElement>('[data-glass-highlight]')
    const tabs = host.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    expect(highlight?.style.insetInlineStart).toBe('calc(4px + var(--kp-tabbar-column))')
    expect(tabs[1]?.getAttribute('tabindex')).toBe('0')
    expect(tabs[0]?.getAttribute('tabindex')).toBe('-1')
  })
})
