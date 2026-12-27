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

test('slider comparison extent icons stay optional and native value text is exact', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    act(() => root.render(<PrismSlider label="Brightness" value={40} min={0} max={100}
      step={5} valueText="40" startIcon="moon" endIcon="sun" onValueChange={() => {}} />))
    const input = host.querySelector<HTMLInputElement>('input[type="range"]')
    expect(input?.labels?.[0]?.textContent).toBe('Brightness')
    expect(input?.getAttribute('aria-valuetext')).toBe('40')
    expect(host.querySelectorAll('.kp-slider-extent-icon')).toHaveLength(2)
    expect(input?.closest('.kp-slider-range-row')).not.toBeNull()
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})

test('horizontal tabs leave composing and already handled keys to their owner', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const change = vi.fn()
  try {
    act(() => root.render(<PrismTabs label="Range" selected="day" onSelectionChange={change}
      tabs={[{ key: 'day', label: 'Day', panel: 'Today' }, { key: 'week', label: 'Week', panel: 'This week' }]} />))
    const [day, week] = host.querySelectorAll('button')
    day!.focus()
    const arrow = (isComposing = false) => new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true, isComposing })
    const handled = arrow()
    handled.preventDefault()
    const composing = arrow(true)
    act(() => { day!.dispatchEvent(handled); day!.dispatchEvent(composing) })
    expect(composing.defaultPrevented).toBe(false)
    expect(change).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(day)
    act(() => { day!.dispatchEvent(arrow()) })
    expect(document.activeElement).toBe(week)
    expect(change).toHaveBeenCalledExactlyOnceWith('week')
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
