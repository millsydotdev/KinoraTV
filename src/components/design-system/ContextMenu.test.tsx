// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu } from './ContextMenu'
import { getTopOverlay } from '../../lib/overlayFocus'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('ContextMenu', () => {
  let root: Root
  let host: HTMLDivElement
  let dialog: HTMLDialogElement | null = null

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 })
    host = document.createElement('div')
    host.style.transform = 'translateX(100px)'
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    dialog?.remove()
    dialog = null
  })

  it('portals into its owning dialog so it remains in the native top layer', async () => {
    dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    document.body.appendChild(dialog)
    await act(async () => root.render(
      <ContextMenu open x={20} y={20} items={[]} onClose={() => {}} portalContainer={dialog} />,
    ))
    const menu = dialog.querySelector<HTMLElement>('[role="menu"]')
    expect(menu).toBeTruthy()
    expect(getTopOverlay()).toBe(menu)
  })

  it('portals outside transformed surfaces and clamps by its measured size', async () => {
    const getBounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 256, bottom: 408, width: 256, height: 408,
      toJSON: () => ({}),
    } as DOMRect)

    await act(async () => root.render(<ContextMenu open x={700} y={500} items={[]} onClose={() => {}} />))

    const menu = document.body.querySelector<HTMLElement>('[role="menu"]')
    expect(menu?.parentElement).toBe(document.body)
    expect(menu?.style.left).toBe('536px')
    expect(menu?.style.top).toBe('184px')
    getBounds.mockRestore()
  })

  it('keeps focus within a nested submenu and restores focus to its parent', async () => {
    const items = [{
      id: 'collections',
      label: 'Collections',
      children: [{ id: 'saved', label: 'Saved collection', run: vi.fn() }],
    }]
    const onClose = vi.fn()
    await act(async () => root.render(<><button type="button">Open menu</button></>))
    const trigger = host.querySelector('button')!
    trigger.focus()
    await act(async () => root.render(<>
      <button type="button">Open menu</button>
      <ContextMenu open x={20} y={20} items={items} onClose={onClose} />
    </>))

    const parent = document.body.querySelector<HTMLElement>('[data-menu-item-id="collections"]')!
    await act(async () => {
      parent.focus()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })
    const child = document.body.querySelector<HTMLElement>('.ds-context-submenu [role="menuitem"]')!
    expect(child.closest('[role="menu"]')?.getAttribute('data-material-surface')).toBe('submenu')
    expect(parent.closest('[role="menu"]')?.getAttribute('data-material-surface')).toBe('contextMenu')
    expect(document.activeElement).toBe(child)

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(parent)

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onClose).toHaveBeenCalledOnce()
    await act(async () => root.render(<>
      <button type="button">Open menu</button>
      <ContextMenu open={false} x={20} y={20} items={items} onClose={onClose} />
    </>))
    expect(document.activeElement).toBe(trigger)
  })

  it('lets an explicit surface transition keep its owner while ordinary actions still dismiss', async () => {
    const advance = vi.fn()
    const ordinary = vi.fn()
    const onClose = vi.fn()
    const items = [
      { id: 'show-detail', label: 'Open details', closeOnSelect: false, run: advance },
      { id: 'copy', label: 'Copy link', run: ordinary },
    ]
    await act(async () => root.render(<ContextMenu open x={20} y={20} items={items} onClose={onClose} />))
    const menu = document.body.querySelector('[role="menu"]')!
    await act(async () => menu.querySelector<HTMLButtonElement>('[data-menu-item-id="show-detail"]')!.click())
    expect(advance).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => menu.querySelector<HTMLButtonElement>('[data-menu-item-id="copy"]')!.click())
    expect(ordinary).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('keeps a pointer-opened submenu visible after selecting its parent', async () => {
    const items = [{
      id: 'collections',
      label: 'Collections',
      children: [{ id: 'saved', label: 'Saved collection', run: vi.fn() }],
    }]
    await act(async () => root.render(<ContextMenu open x={20} y={20} items={items} onClose={() => {}} />))
    const parent = document.body.querySelector<HTMLElement>('[data-menu-item-id="collections"]')!
    await act(async () => {
      parent.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    })
    await act(async () => parent.click())
    expect(document.body.querySelector('.ds-context-submenu [role="menuitem"]')?.textContent).toBe('Saved collection')
  })

  it('keeps the compact media submenu as the only active menu and restores the parent action', async () => {
    const width = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    try {
      const items = [{
        id: 'more-actions',
        label: 'More actions',
        children: [{ id: 'copy', label: 'Copy Link', run: vi.fn() }],
      }]
      await act(async () => root.render(<ContextMenu open x={350} y={20} items={items}
        mediaCardLabel="Options for Low Orbit" onClose={() => {}} />))
      const parent = document.querySelector<HTMLButtonElement>('[data-menu-item-id="more-actions"]')!
      await act(async () => parent.click())
      const menu = document.querySelector('[aria-label="Options for Low Orbit"]')!
      const submenu = document.querySelector('[aria-label="More actions submenu"]')!
      expect(menu.getAttribute('aria-hidden')).toBe('true')
      expect(document.activeElement?.textContent).toBe('Copy Link')
      const back = submenu.querySelector<HTMLButtonElement>('.ds-context-back')!
      await act(async () => back.click())
      expect(document.querySelector('[aria-label="More actions submenu"]')).toBeNull()
      expect(menu.getAttribute('aria-hidden')).toBeNull()
      expect(document.activeElement).toBe(parent)
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    }
  })

})
