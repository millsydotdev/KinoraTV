// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test, expect, vi } from 'vitest'
import { PrismSlider, PrismTabs } from './PrismSelection'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

test('vertical tabs skip disabled controls, preserve controlled state, and link the active panel', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const change = vi.fn()
  const tabs = [
    {key: 'a', label: 'First', panel: 'Panel A'},
    {key: 'b', label: 'Blocked', panel: 'Panel B', disabled: true},
    {key: 'c', label: 'Last', panel: 'Panel C'},
  ]
  const render = (selected: string) => act(() => root.render(
    <PrismTabs label="Example tabs" selected={selected} tabs={tabs} orientation="vertical" onSelectionChange={change} />,
  ))
  try {
    render('a')
    const [first, , last] = [...host.querySelectorAll('button')]
    if (!first || !last) throw new Error("Expected both enabled tab controls")
    first.focus()
    act(() => first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
    expect(change).toHaveBeenCalledExactlyOnceWith('c')
    expect(document.activeElement).toBe(last)
    expect(last.getAttribute('aria-selected')).toBe('false')
    render('c')
    const panel = document.getElementById(last.getAttribute('aria-controls')!)!
    expect(last.getAttribute('aria-selected')).toBe('true')
    expect(panel.hidden).toBe(false)
    expect(panel.getAttribute('aria-labelledby')).toBe(last.id)
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

test('a non-finite slider bound fails unavailable instead of emitting a change', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const change = vi.fn()
  try {
    act(() => root.render(<PrismSlider label="Opacity" value={25} min={0} max={Infinity} onValueChange={change} />))
    expect(host.querySelector('input')?.disabled).toBe(true)
    expect(host.querySelector('input')?.getAttribute('max')).toBe('1')
    expect(host.textContent).toContain('Unavailable')
    expect(change).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
