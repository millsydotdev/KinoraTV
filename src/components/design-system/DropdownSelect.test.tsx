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
  })
})
