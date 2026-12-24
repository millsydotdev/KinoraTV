// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { Dialog } from './Dialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('dismisses only a genuine complete backdrop gesture, not a retargeted held child press', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const onClose = vi.fn()
  const onControl = vi.fn()
  const content = (closeDisabled = false) => <Dialog open onClose={onClose} title="Owned dialog" closeDisabled={closeDisabled}>
    <button type="button" data-dialog-initial-focus onClick={onControl}>Reveal</button>
  </Dialog>
  try {
    await act(async () => root.render(content()))
    const dialog = host.querySelector('dialog')!
    const reveal = host.querySelector<HTMLButtonElement>('[data-dialog-initial-focus]')!
    const heading = host.querySelector('h2')!
    const rect = vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 300, 200))
    const pointer = (target: Element, type: string, x: number, y: number, id = 1) => target.dispatchEvent(
      new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, pointerId: id, pointerType: 'mouse', button: 0, clientX: x, clientY: y }),
    )
    const click = (target: Element, x: number, y: number, detail = 1) => target.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, detail, button: 0, clientX: x, clientY: y }),
    )
    expect(document.activeElement).toBe(reveal)
    // Reproduce the browser's common-ancestor click, even though both pointer
    // events originated inside different elements.
    pointer(reveal, 'pointerdown', 140, 210)
    pointer(heading, 'pointerup', 180, 120)
    click(dialog, 180, 120)
    expect(onClose).not.toHaveBeenCalled()
    expect(onControl).not.toHaveBeenCalled()

    pointer(reveal, 'pointerdown', 140, 210)
    pointer(dialog, 'pointerup', 15, 15)
    click(dialog, 15, 15)
    pointer(dialog, 'pointerdown', 15, 15)
    pointer(heading, 'pointerup', 180, 120)
    click(dialog, 180, 120)
    pointer(dialog, 'pointerdown', 15, 15)
    pointer(dialog, 'pointercancel', 15, 15)
    click(dialog, 15, 15)
    pointer(dialog, 'pointerdown', 15, 15, 1)
    pointer(dialog, 'pointerup', 15, 15, 2)
    click(dialog, 15, 15)
    click(dialog, 15, 15, 0)
    expect(onClose).not.toHaveBeenCalled()

    pointer(dialog, 'pointerdown', 15, 15)
    pointer(dialog, 'pointerup', 15, 15)
    click(dialog, 15, 15)
    expect(onClose).toHaveBeenCalledTimes(1)
    click(dialog, 15, 15)
    expect(onClose).toHaveBeenCalledTimes(1)

    const cancel = new Event('cancel', { bubbles: true, cancelable: true })
    dialog.dispatchEvent(cancel)
    expect(cancel.defaultPrevented).toBe(false)
    await act(async () => root.render(content(true)))
    const blockedCancel = new Event('cancel', { bubbles: true, cancelable: true })
    dialog.dispatchEvent(blockedCancel)
    expect(blockedCancel.defaultPrevented).toBe(true)
    pointer(dialog, 'pointerdown', 15, 15)
    pointer(dialog, 'pointerup', 15, 15)
    click(dialog, 15, 15)
    expect(onClose).toHaveBeenCalledTimes(1)
    rect.mockRestore()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it('keeps the explicit Close button functional', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    function Harness() {
      const [open,setOpen] = useState(true)
      return <Dialog open={open} onClose={() => setOpen(false)} title="Owned dialog">Owned data</Dialog>
    }
    await act(async () => root.render(<Harness />))
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click())
    expect(host.querySelector('dialog')?.open).toBe(false)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
