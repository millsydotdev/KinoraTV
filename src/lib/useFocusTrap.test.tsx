// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { act, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useFocusTrap } from './useFocusTrap'

function TrapHarness() {
  const [open, setOpen] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dialogRef, open)

  return (
    <div>
      <button type="button" data-testid="trigger" onClick={() => setOpen(true)}>
        Open Dialog
      </button>
      {open && (
        <div ref={dialogRef} role="dialog" aria-modal="true" data-testid="modal">
          <button type="button" data-testid="first">First</button>
          <button type="button" data-testid="last" onClick={() => setOpen(false)}>Close</button>
        </div>
      )}
    </div>
  )
}

describe('useFocusTrap', () => {
  it('moves focus inside on open, wraps Tab/Shift+Tab, and restores trigger focus on close', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    try {
      await act(async () => {
        root.render(<TrapHarness />)
      })
      const trigger = host.querySelector<HTMLButtonElement>('[data-testid="trigger"]')!
      trigger.focus()
      expect(document.activeElement).toBe(trigger)

      await act(async () => {
        trigger.click()
      })
      const first = host.querySelector<HTMLButtonElement>('[data-testid="first"]')!
      const last = host.querySelector<HTMLButtonElement>('[data-testid="last"]')!
      expect(document.activeElement).toBe(first)

      // Shift+Tab on first wraps to last
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
      })
      expect(document.activeElement).toBe(last)

      // Tab on last wraps to first
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
      })
      expect(document.activeElement).toBe(first)

      // Closing restores focus back to trigger
      await act(async () => {
        last.click()
      })
      expect(document.activeElement).toBe(trigger)
    } finally {
      await act(async () => {
        root.unmount()
      })
      host.remove()
    }
  })
})
