// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { CastVolumeControls } from './CastReceiverControls'
import type { CastSession } from '../lib/casting/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const fixture: CastSession = {
  sessionId: 'fixture', device: { id: 'fixture', name: 'Receiver', protocol: 'dlna', status: 'connected', renderingControlUrl: 'http://example.invalid/control' },
  state: 'connected', media: null, volume: null, isMuted: null, currentTime: null, duration: null,
}
const host = document.createElement('div')
document.body.append(host)
const root = createRoot(host)
afterEach(() => { act(() => root.render(null)); host.replaceChildren() })

it('keeps the request action focused and prevents repeats while the receiver is pending', () => {
  const send = vi.fn()
  function Harness() {
    const [pending, setPending] = useState(false)
    return <>
      <CastVolumeControls session={{ ...fixture, commandPending: pending }} setVolume={value => { send(value); setPending(true) }}/>
      <button onClick={() => setPending(false)}>Complete request</button>
    </>
  }
  act(() => root.render(<Harness/>))
  const input = host.querySelector('input')!
  const request = host.querySelector('button')!
  expect(request.disabled).toBe(true)
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '42')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(request.disabled).toBe(false)
  request.focus()
  act(() => { request.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); request.click() })
  expect(send).toHaveBeenCalledExactlyOnceWith(42)
  expect(document.activeElement).toBe(request)
  expect(request.disabled).toBe(false)
  expect(request.getAttribute('aria-disabled')).toBe('true')
  expect(host.querySelectorAll('[role="status"]')).toHaveLength(1)
  act(() => request.click())
  expect(send).toHaveBeenCalledTimes(1)
  act(() => {
    const cancel = host.querySelectorAll('button')[1]
    if (!cancel) throw new Error('Missing cancel button')
    cancel.click()
  })
  expect(request.getAttribute('aria-disabled')).not.toBe('true')
  expect(document.activeElement).toBe(request)
  expect(host.querySelector('[role="status"]')?.textContent).toBe('')
})
