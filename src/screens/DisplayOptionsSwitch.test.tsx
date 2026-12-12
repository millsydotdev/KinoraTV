// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { NativeGlassSwitch } from '../vendor/liquid-glass/controls/native-glass-switch'

vi.mock('../vendor/liquid-glass/controls/glass/useGlassCanvas', () => ({
  useGlassCanvas: () => ({ canvasRef: null, invalidate: () => {} }),
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('keeps preference activation and focus on the same native switch across optical tiers', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const change = vi.fn()
  function Harness({ optical, disabled = false }: { optical: boolean; disabled?: boolean }) {
    const [checked, setChecked] = useState(false)
    return <NativeGlassSwitch label="Reduce motion" optical={optical} disabled={disabled} checked={checked} onChange={(next) => {
      change(next)
      setChecked(next)
    }} />
  }

  try {
    await act(async () => root.render(<Harness optical />))
    expect(host.querySelectorAll('input[role="switch"]')).toHaveLength(1)
    const input = host.querySelector('input')!
    input.focus()
    await act(async () => input.click())
    expect(input.checked).toBe(true)
    expect(change.mock.calls).toEqual([[true]])

    await act(async () => root.render(<Harness optical={false} />))
    expect(host.querySelector('input')).toBe(input)
    expect(document.activeElement).toBe(input)
    expect(host.querySelector('canvas')).toBeNull()
    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', bubbles: true, cancelable: true,
    })))
    expect(input.checked).toBe(false)
    expect(change.mock.calls).toEqual([[true], [false]])

    await act(async () => root.render(<Harness optical={false} disabled />))
    await act(async () => input.click())
    expect(change.mock.calls).toEqual([[true], [false]])
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
