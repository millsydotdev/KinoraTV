// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { act, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useFocusTrap } from './useFocusTrap'

function TrapHarness({ canHandleTab }: { canHandleTab?: () => boolean }) {
  const [open, setOpen] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dialogRef, open, canHandleTab)

  return (
    <div>
      <button type="button" data-testid="trigger" onClick={() => setOpen(true)}>
        Open Dialog
      </button>
      {open && (
        <div ref={dialogRef} role="dialog" aria-modal="true" data-testid="modal">
          <div aria-hidden="true">
            <button autoFocus type="button" data-autofocus="true" data-testid="hidden-ancestor-control">Unavailable</button>
          </div>
          <div style={{ display: 'none' }}>
            <button type="button" data-testid="hidden-display-control">Unavailable</button>
          </div>
          <div inert>
            <button type="button" data-testid="inert-ancestor-control">Unavailable</button>
          </div>
          <div hidden>
            <button type="button" data-testid="hidden-attribute-control">Unavailable</button>
          </div>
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
      const hiddenAncestorControl = host.querySelector<HTMLButtonElement>('[data-testid="hidden-ancestor-control"]')!
      const hiddenDisplayControl = host.querySelector<HTMLButtonElement>('[data-testid="hidden-display-control"]')!
      const inertAncestorControl = host.querySelector<HTMLButtonElement>('[data-testid="inert-ancestor-control"]')!
      const hiddenAttributeControl = host.querySelector<HTMLButtonElement>('[data-testid="hidden-attribute-control"]')!
      const last = host.querySelector<HTMLButtonElement>('[data-testid="last"]')!
      expect(document.activeElement).toBe(first)
      expect(document.activeElement).not.toBe(hiddenAncestorControl)
      expect(document.activeElement).not.toBe(hiddenDisplayControl)
      expect(document.activeElement).not.toBe(inertAncestorControl)
      expect(document.activeElement).not.toBe(hiddenAttributeControl)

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

      // An outside focus escape while open must not replace the original opener.
      const escaped = host.appendChild(document.createElement('button'))
      escaped.focus()
      expect(document.activeElement).toBe(escaped)

      // Closing restores focus back to trigger, not the escaped outside node.
      await act(async () => {
        last.click()
      })
      expect(document.activeElement).toBe(trigger)
      escaped.remove()
    } finally {
      await act(async () => {
        root.unmount()
      })
      host.remove()
    }
  })

  it('yields Tab to a child without restoring the saved opener early', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const controls = (key: string) => host.querySelector<HTMLButtonElement>(`[data-testid="${key}"]`)!
    let childOwnsFocus = false
    const canHandleTab = () => !childOwnsFocus
    try {
      await act(async () => root.render(<TrapHarness canHandleTab={canHandleTab} />))
      const opener = controls('trigger')
      await act(async () => { opener.focus(); opener.click() })
      expect(document.activeElement).toBe(controls('first'))
      const child = host.appendChild(document.createElement('button'))
      childOwnsFocus = true
      child.focus()

      const tabInChild = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true, bubbles: true })
      await act(async () => document.dispatchEvent(tabInChild))
      expect(tabInChild.defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(child)

      childOwnsFocus = false
      const tabAfterChild = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true, bubbles: true })
      await act(async () => document.dispatchEvent(tabAfterChild))
      expect(tabAfterChild.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(controls('first'))
      await act(async () => controls('last').click())
      expect(document.activeElement).toBe(opener)
      child.remove()
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
