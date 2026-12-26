// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GlassTabBar } from '../../vendor/liquid-glass-source/glass-tab-bar'
import { PrismFloatingTabBar, PrismFloatingTabBarPanel } from './PrismFloatingTabBar'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const items = [
  { value: 'home', label: 'Home', icon: <span>H</span> },
  { value: 'library', label: 'Library', icon: <span>L</span> },
  { value: 'search', label: 'Search', icon: <span>S</span> },
  { value: 'settings', label: 'Settings', icon: <span>⚙</span>, disabled: true },
] as const

function Harness({ dir = 'ltr', onChange }: { dir?: 'ltr' | 'rtl'; onChange?: (value: string) => void }) {
  const [value, setValue] = useState<'home' | 'library' | 'search' | 'settings'>('home')
  return (
    <div dir={dir}>
      <PrismFloatingTabBar aria-label="Sample sections" items={items} value={value} onValueChange={next => { onChange?.(next); setValue(next) }}>
        {items.map((item) => <PrismFloatingTabBarPanel key={item.value} value={item.value}>{item.label}</PrismFloatingTabBarPanel>)}
      </PrismFloatingTabBar>
    </div>
  )
}

describe('PrismFloatingTabBar', () => {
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

  it('exposes a labelled tablist, one selected tab and linked section panels', () => {
    act(() => root.render(<Harness />))
    const list = host.querySelector('[role="tablist"]')
    const selected = host.querySelector('[role="tab"][aria-selected="true"]')
    expect(list?.getAttribute('aria-label')).toBe('Sample sections')
    expect(host.querySelectorAll('[role="tab"][aria-selected="true"]')).toHaveLength(1)
    expect(selected?.textContent).toContain('Home')
    const panel = host.querySelector<HTMLElement>('[role="tabpanel"]')
    expect(panel?.textContent).toBe('Home')
    expect(selected?.getAttribute('aria-controls')).toBe(panel?.id)
    expect(panel?.getAttribute('aria-labelledby')).toBe(selected?.id)
  })

  it('activates the selected section from a pointer click', () => {
    act(() => root.render(<Harness />))
    const library = host.querySelector<HTMLButtonElement>('[role="tab"]')
    const tabs = host.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    act(() => tabs[1]?.click())
    expect(library?.getAttribute('aria-selected')).toBe('false')
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Library')
  })

  it('uses automatic arrow-key activation and does not select the disabled item', () => {
    act(() => root.render(<Harness />))
    const home = host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
    act(() => {
      home?.focus()
      home?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Library')
    const search = host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
    act(() => search?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Search')
    act(() => host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    ))
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Home')
    expect(document.activeElement).toBe(host.querySelector('[role="tab"][aria-selected="true"]'))
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('tabindex')).toBe('0')
  })

  it('supports Home and End at the enabled boundaries', () => {
    act(() => root.render(<Harness />))
    const home = host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
    act(() => {
      home?.focus()
      home?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    })
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Search')
    const search = host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
    act(() => search?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })))
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Home')
  })

  it('maps remote/gamepad directions physically in RTL', () => {
    act(() => root.render(<Harness dir="rtl" />))
    const home = host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
    act(() => {
      home?.focus()
      window.dispatchEvent(new CustomEvent('kinora:input-action', {
        bubbles: true,
        cancelable: true,
        detail: { action: 'left', source: 'gamepad' },
      }))
    })
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Library')
    const library = host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
    act(() => window.dispatchEvent(new CustomEvent('kinora:input-action', {
      cancelable: true,
      detail: { action: 'right', source: 'remote' },
    })))
    expect(document.activeElement).not.toBe(library)
    expect(document.activeElement?.textContent).toContain('Home')
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Home')
  })

  it('skips a disabled item during remote navigation', () => {
    act(() => root.render(<Harness />))
    const search = host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2]
    act(() => {
      search?.focus()
      window.dispatchEvent(new CustomEvent('kinora:input-action', {
        cancelable: true,
        detail: { action: 'right', source: 'remote' },
      }))
    })
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Home')
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('aria-disabled')).not.toBe('true')
  })
  it('keeps focus and selection in physical RTL keyboard order and emits one change per command', () => {
    const onChange = vi.fn()
    act(() => root.render(<Harness dir="rtl" onChange={onChange} />))
    const tabs = host.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    act(() => {
      tabs[0]?.focus()
      tabs[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(tabs[1])
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true')
    expect(onChange.mock.calls).toEqual([['library']])
    act(() => tabs[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })))
    expect(document.activeElement).toBe(tabs[0])
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
    expect(onChange.mock.calls).toEqual([['library'], ['home']])
    act(() => tabs[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, ctrlKey: true })))
    expect(document.activeElement).toBe(tabs[0])
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('does not navigate from a panel control or a different focused tab bar', () => {
    const changeA = vi.fn(), changeB = vi.fn()
    act(() => root.render(<>
      <PrismFloatingTabBar aria-label="First" items={items} value="home" onValueChange={changeA}>
        <PrismFloatingTabBarPanel value="home"><button>Panel action</button></PrismFloatingTabBarPanel>
      </PrismFloatingTabBar>
      <PrismFloatingTabBar aria-label="Second" items={items} value="home" onValueChange={changeB} />
    </>))
    const panel = host.querySelector<HTMLButtonElement>('[role="tabpanel"] button')!
    act(() => {
      panel.focus()
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      window.dispatchEvent(new CustomEvent('kinora:input-action', { cancelable: true, detail: { action: 'right', source: 'remote' } }))
    })
    expect(document.activeElement).toBe(panel)
    expect(changeA).not.toHaveBeenCalled()
    expect(changeB).not.toHaveBeenCalled()
    const second = host.querySelector<HTMLButtonElement>('[role="tablist"][aria-label="Second"] [role="tab"]')!
    act(() => {
      second.focus()
      window.dispatchEvent(new CustomEvent('kinora:input-action', { cancelable: true, detail: { action: 'right', source: 'remote' } }))
    })
    expect(changeA).not.toHaveBeenCalled()
    expect(changeB.mock.calls).toEqual([['library']])
  })
  it('lets remote and gamepad spatial navigation leave a strip with only one enabled tab', () => {
    const onChange = vi.fn()
    const single = items.map(item => ({ ...item, disabled: item.value !== 'home' }))
    act(() => root.render(<PrismFloatingTabBar aria-label="One enabled" items={single} value="home" onValueChange={onChange} />))
    const home = host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!
    act(() => home.focus())
    for (const [source, action] of [['remote', 'right'], ['gamepad', 'left']] as const) {
      const event = new CustomEvent('kinora:input-action', { cancelable: true, detail: { action, source } })
      act(() => { expect(window.dispatchEvent(event)).toBe(true) })
      expect(event.defaultPrevented).toBe(false)
    }
    expect(document.activeElement).toBe(home)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('preserves actual uncontrolled vendor first-enabled and explicit initial selection', () => {
    const reordered = [items[3], items[1], items[0], items[2]]
    act(() => root.render(<>
      <GlassTabBar aria-label="First enabled" items={reordered} opticalEnabled={false} />
      <GlassTabBar aria-label="Explicit initial" items={reordered} defaultValue="search" opticalEnabled={false} />
    </>))
    const automatic = host.querySelector('[role="tablist"][aria-label="First enabled"]')!
    const explicit = host.querySelector('[role="tablist"][aria-label="Explicit initial"]')!
    expect(automatic.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Library')
    expect(explicit.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Search')
    act(() => automatic.querySelectorAll<HTMLButtonElement>('[role="tab"]')[2]?.click())
    expect(automatic.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Home')
    expect(explicit.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Search')
  })
})
