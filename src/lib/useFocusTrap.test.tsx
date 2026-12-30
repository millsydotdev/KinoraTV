// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { act, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useFocusTrap } from './useFocusTrap'

function TrapHarness({ canHandleTab, enableIneligibleCloseCases = false }: { canHandleTab?: () => boolean; enableIneligibleCloseCases?: boolean }) {
  const [open, setOpen] = useState(false)
  const [triggerIneligible, setTriggerIneligible] = useState<'hidden' | 'disabled' | 'aria-hidden' | 'inert' | 'display-none' | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dialogRef, open, canHandleTab)

  return (
    <div>
      <div
        hidden={triggerIneligible === 'hidden'}
        aria-hidden={triggerIneligible === 'aria-hidden' ? 'true' : undefined}
        inert={triggerIneligible === 'inert'}
        style={{ display: triggerIneligible === 'display-none' ? 'none' : undefined }}
      >
        <button type="button" disabled={triggerIneligible === 'disabled'} data-testid="trigger" onClick={() => setOpen(true)}>
          Open Dialog
        </button>
      </div>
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
          {enableIneligibleCloseCases && <>
            <button type="button" data-testid="close-hide-opener" onClick={() => { setTriggerIneligible('hidden'); setOpen(false) }}>Close and hide opener</button>
            <button type="button" data-testid="close-disable-opener" onClick={() => { setTriggerIneligible('disabled'); setOpen(false) }}>Close and disable opener</button>
            <button type="button" data-testid="close-aria-hide-opener" onClick={() => { setTriggerIneligible('aria-hidden'); setOpen(false) }}>Close and aria-hide opener</button>
            <button type="button" data-testid="close-inert-opener" onClick={() => { setTriggerIneligible('inert'); setOpen(false) }}>Close and inert opener</button>
            <button type="button" data-testid="close-display-hide-opener" onClick={() => { setTriggerIneligible('display-none'); setOpen(false) }}>Close and display-hide opener</button>
          </>}
        </div>
      )}
    </div>
  )
}

function NestedTrapHarness() {
  const [parentOpen, setParentOpen] = useState(false)
  const [childOpen, setChildOpen] = useState(false)
  const parentRef = useRef<HTMLDivElement>(null)
  const childRef = useRef<HTMLDivElement>(null)
  useFocusTrap(parentRef, parentOpen)
  useFocusTrap(childRef, childOpen)

  return <div>
    <button type="button" data-testid="nested-external-trigger" onClick={() => setParentOpen(true)}>Open parent</button>
    {parentOpen && <div ref={parentRef} role="dialog" aria-modal="true" data-testid="parent-dialog">
      <button type="button" data-testid="parent-first">Parent first</button>
      <button type="button" data-testid="nested-child-trigger" onClick={() => setChildOpen(true)}>Open child</button>
      {childOpen && <div ref={childRef} role="dialog" aria-modal="true" data-testid="child-dialog">
        <button type="button" data-testid="child-first">Child first</button>
        <button type="button" data-testid="close-parent-with-child-open" onClick={() => setParentOpen(false)}>Close parent</button>
        <button type="button" data-testid="child-last" onClick={() => setChildOpen(false)}>Close child</button>
      </div>}
      {!childOpen && <button type="button" data-testid="parent-last" onClick={() => setParentOpen(false)}>Close parent</button>}
    </div>}
  </div>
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

      // A newly focused destination owns focus; closing the old trap must not steal it.
      const escaped = host.appendChild(document.createElement('button'))
      escaped.focus()
      expect(document.activeElement).toBe(escaped)

      await act(async () => {
        last.click()
      })
      expect(document.activeElement).toBe(escaped)
      escaped.remove()
    } finally {
      await act(async () => {
        root.unmount()
      })
      host.remove()
    }
  })

  it.each([
    ['hidden', 'close-hide-opener'],
    ['disabled', 'close-disable-opener'],
    ['aria-hidden', 'close-aria-hide-opener'],
    ['inert', 'close-inert-opener'],
    ['display:none', 'close-display-hide-opener'],
  ])('does not restore an opener that became %s while the trap was open', async (_mode, closeId) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(<TrapHarness enableIneligibleCloseCases />))
      const trigger = host.querySelector<HTMLButtonElement>('[data-testid="trigger"]')!
      await act(async () => { trigger.focus(); trigger.click() })
      expect(document.activeElement).toBe(host.querySelector('[data-testid="first"]'))
      await act(async () => host.querySelector<HTMLButtonElement>(`[data-testid="${closeId}"]`)!.click())
      expect(document.activeElement).not.toBe(trigger)
    } finally {
      await act(async () => root.unmount())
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

  it('returns focus from a nested trap to its opener, then to the original parent opener', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const control = (id: string) => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!
    try {
      await act(async () => root.render(<NestedTrapHarness />))
      const external = control('nested-external-trigger')
      await act(async () => { external.focus(); external.click() })
      expect(document.activeElement).toBe(control('parent-first'))

      const nestedTrigger = control('nested-child-trigger')
      await act(async () => { nestedTrigger.focus(); nestedTrigger.click() })
      expect(document.activeElement).toBe(control('child-first'))

      const childWrap = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      const focusDuringChildWrap: string[] = []
      const recordChildWrapFocus = (event: FocusEvent) => {
        const target = event.target
        if (target instanceof HTMLElement) focusDuringChildWrap.push(target.closest<HTMLElement>('[data-testid]')?.dataset.testid ?? '')
      }
      document.addEventListener('focusin', recordChildWrapFocus, true)
      try {
        await act(async () => {
          control('child-last').focus()
          focusDuringChildWrap.length = 0
          document.dispatchEvent(childWrap)
        })
      } finally {
        document.removeEventListener('focusin', recordChildWrapFocus, true)
      }
      expect(childWrap.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(control('child-first'))
      expect(focusDuringChildWrap).toEqual(['child-first'])

      await act(async () => control('child-last').click())
      expect(host.querySelector('[data-testid="child-dialog"]')).toBeNull()
      expect(document.activeElement).toBe(nestedTrigger)

      await act(async () => control('parent-last').click())
      expect(host.querySelector('[data-testid="parent-dialog"]')).toBeNull()
      expect(document.activeElement).toBe(external)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('does not let an unmounting nested trap steal focus from the original opener', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const control = (id: string) => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!
    try {
      await act(async () => root.render(<NestedTrapHarness />))
      const external = control('nested-external-trigger')
      await act(async () => { external.focus(); external.click() })
      const nestedTrigger = control('nested-child-trigger')
      await act(async () => { nestedTrigger.focus(); nestedTrigger.click() })
      expect(document.activeElement).toBe(control('child-first'))

      await act(async () => control('close-parent-with-child-open').click())
      expect(host.querySelector('[data-testid="parent-dialog"]')).toBeNull()
      expect(host.querySelector('[data-testid="child-dialog"]')).toBeNull()
      expect(document.activeElement).toBe(external)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
