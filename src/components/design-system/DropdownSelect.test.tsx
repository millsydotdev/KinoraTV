// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DropdownSelect } from './DropdownSelect'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('DropdownSelect (single-caret accessible combobox)', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  const opts = [
    { value: 'auto', label: 'Auto' },
    { value: '1080p', label: '1080p' },
    { value: '720p', label: '720p' },
  ]

  it('does not expose a disabled selected option as the active descendant', async () => {
    const onChange = vi.fn()
    const options = [
      { value: 'legacy', label: 'Legacy format', disabled: true },
      { value: 'auto', label: 'Automatic' },
      { value: 'manual', label: 'Manual' },
    ]
    await act(async () => {
      root.render(
        <DropdownSelect value="legacy" options={options} onChange={onChange} ariaLabel="Format" />,
      )
    })

    const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })

    const activeId = trigger.getAttribute('aria-activedescendant')
    expect(activeId).toBeTruthy()
    const activeOption = Array.from(host.querySelectorAll<HTMLElement>('[role="option"]')).find((option) => option.id === activeId)
    expect(activeOption?.textContent).toContain('Automatic')
    expect(activeOption?.getAttribute('aria-disabled')).not.toBe('true')
    expect(host.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain('Legacy format')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('renders strictly one custom chevron icon and no native select element', async () => {
    const onChange = vi.fn()
    await act(async () => {
      root.render(
        <DropdownSelect
          value="auto"
          options={opts}
          onChange={onChange}
          ariaLabel="Streaming quality"
        />,
      )
    })

    expect(host.querySelector('select')).toBeNull()
    expect(host.querySelectorAll('.ds-dropdown-caret').length).toBe(1)
    const trigger = host.querySelector('[role="combobox"]') as HTMLButtonElement
    expect(trigger).not.toBeNull()
    expect(trigger.textContent).toContain('Auto')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('supports keyboard ArrowDown, Enter selection, and Escape dismissal', async () => {
    const onChange = vi.fn()
    await act(async () => {
      root.render(
        <DropdownSelect
          value="auto"
          options={opts}
          onChange={onChange}
          ariaLabel="Streaming quality"
        />,
      )
    })

    const trigger = host.querySelector('[role="combobox"]') as HTMLButtonElement

    // Open with ArrowDown
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector('[role="listbox"]')).not.toBeNull()

    // Move down to 1080p and press Enter
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onChange).toHaveBeenCalledWith('1080p')
    expect(host.querySelector('[role="listbox"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('skips disabled options, supports typeahead, and restores focus on Escape', async () => {
    const onChange = vi.fn()
    const optsWithDisabled = [
      { value: 'auto', label: 'Auto' },
      { value: '4k', label: '4K HDR', disabled: true },
      { value: '720p', label: '720p' },
    ]
    await act(async () => {
      root.render(
        <DropdownSelect
          value="auto"
          options={optsWithDisabled}
          onChange={onChange}
          ariaLabel="Streaming quality"
        />,
      )
    })

    const trigger = host.querySelector('[role="combobox"]') as HTMLButtonElement
    trigger.focus()

    // Open and press ArrowDown: must skip disabled 4K HDR directly to 720p
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    const disabledOpt = host.querySelectorAll('[role="option"]')[1] as HTMLButtonElement
    expect(disabledOpt.getAttribute('aria-disabled')).toBe('true')
    expect(trigger.getAttribute('aria-activedescendant')).toContain('-opt-2')

    // Escape closes menu without changing value and restores focus to trigger
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('[role="listbox"]')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(trigger)

    // Typeahead '7' opens and highlights 720p, Enter commits it
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: '7', bubbles: true }))
    })
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onChange).toHaveBeenCalledWith('720p')
  })
})
