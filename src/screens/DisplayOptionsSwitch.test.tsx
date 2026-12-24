// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { Switch } from '../components/ui'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('preserves a single focusable display preference switch and its checked state', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const change = vi.fn()
  function Harness() {
    const [checked, setChecked] = useState(false)
    return <Switch label="Reduce motion" checked={checked} onChange={(next) => {
      change(next)
      setChecked(next)
    }} />
  }
  try {
    await act(async () => root.render(<Harness />))
    expect(host.querySelectorAll('[role="switch"]')).toHaveLength(1)
    const button = host.querySelector('button')!
    expect(button.getAttribute('aria-label')).toBe('Reduce motion')
    button.focus()
    await act(async () => button.click())
    expect(button.getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(button)
    await act(async () => button.click())
    expect(button.getAttribute('aria-checked')).toBe('false')
    expect(change.mock.calls).toEqual([[true], [false]])
    expect(host.querySelector('canvas')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
