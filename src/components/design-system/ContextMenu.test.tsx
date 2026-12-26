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

  it('typeahead cycles enabled visible labels, extends a prefix, expires at 700ms and resets on foreign focus', async () => {
    let now = 100
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const onRun = vi.fn()
    try {
      await act(async () => root.render(<ContextMenu open x={20} y={20} onClose={vi.fn()} items={[
        { id: 'alpha', label: 'Alpha', run: onRun },
        { id: 'apple', label: 'Apple', disabled: true },
        { id: 'archive', label: 'Archive', shortcut: 'Z' },
        { id: 'beta', label: 'Beta' },
        { id: 'bravo', label: 'Bravo' },
        { id: 'broad', label: 'Broad' },
      ]} />))
      const item = (id: string) => document.querySelector<HTMLButtonElement>(`[data-menu-item-id="${id}"]`)!
      const key = (value: string, init: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...init })
        document.activeElement!.dispatchEvent(event)
        return event
      }
      expect(document.activeElement).toBe(item('alpha'))
      expect(key('a').defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(item('archive'))
      now += 100
      expect(key('A', { shiftKey: true }).defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(item('alpha'))
      now += 700
      key('b')
      expect(document.activeElement).toBe(item('beta'))
      now += 100
      key('r')
      expect(document.activeElement).toBe(item('bravo'))
      now += 100
      key('o')
      expect(document.activeElement).toBe(item('broad'))
      now += 700
      key('a')
      expect(document.activeElement).toBe(item('alpha'))
      // Even an ABA focus change within the deadline is a different owner.
      item('archive').focus()
      item('alpha').focus()
      now += 1
      key('b')
      expect(document.activeElement).toBe(item('beta'))
      key('Home')
      expect(document.activeElement).toBe(item('alpha'))
      expect(key('z').defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(item('alpha')) // shortcut hint is not a label
      expect(onRun).not.toHaveBeenCalled()
      for (const init of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }]) {
        const e = key('a', init)
        expect(e.defaultPrevented).toBe(false)
        expect(document.activeElement).toBe(item('alpha'))
      }
      expect(key(' ').defaultPrevented).toBe(false)
      expect(key('Enter').defaultPrevented).toBe(false)
      expect(onRun).not.toHaveBeenCalled()
      await act(async () => item('alpha').click())
      expect(onRun).toHaveBeenCalledOnce()
    } finally { clock.mockRestore() }
  })

  it('typeahead separates root and submenu ownership, skips disabled children and resets after ArrowLeft', async () => {
    let now = 100
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    try {
      const items = [
        { id: 'collections', label: 'Collections', children: [
          { id: 'saved-child', label: 'Saved child' },
          { id: 'disabled-child', label: 'Selected child', disabled: true },
          { id: 'send-child', label: 'Send child' },
        ] },
        { id: 'saved-root', label: 'Saved root' },
        { id: 'send-root', label: 'Send root' },
      ]
      await act(async () => root.render(<ContextMenu open x={20} y={20} items={items} onClose={vi.fn()} />))
      const parent = document.querySelector<HTMLButtonElement>('[data-menu-item-id="collections"]')!
      const key = (value: string) => {
        const e = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
        document.activeElement!.dispatchEvent(e)
        return e
      }
      expect(document.activeElement).toBe(parent)
      expect(key('c').defaultPrevented).toBe(true)
      await act(async () => { key('ArrowRight') })
      const submenu = document.querySelector<HTMLElement>('[aria-label="Collections submenu"]')!
      const buttons = [...submenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      expect(document.activeElement).toBe(buttons[0])
      now += 100
      expect(key('s').defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(buttons[2])
      now += 100
      key('a')
      expect(document.activeElement).toBe(buttons[0])
      await act(async () => { key('ArrowLeft') })
      expect(document.activeElement).toBe(parent)
      expect(document.querySelector('[aria-label="Collections submenu"]')).toBeNull()
      now += 100
      key('s')
      expect(document.activeElement).toBe(document.querySelector('[data-menu-item-id="saved-root"]'))
      now += 100
      key('s')
      expect(document.activeElement).toBe(document.querySelector('[data-menu-item-id="send-root"]'))
      // A hover-open child is topmost, but actual root focus still owns
      // its own typeahead and must not be silently moved into that child.
      await act(async () => {
        parent.focus()
        parent.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
      })
      expect(document.querySelector('[aria-label="Collections submenu"]')).toBeTruthy()
      expect(document.activeElement).toBe(parent)
      expect(key('s').defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(document.querySelector('[data-menu-item-id="saved-root"]'))
    } finally { clock.mockRestore() }
  })

  it('retires a root prefix on pointer-open, switch and close while the same root node keeps focus', async () => {
    let now = 100
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    try {
      await act(async () => root.render(<ContextMenu open x={20} y={20} onClose={vi.fn()} items={[
        { id: 'alpha', label: 'Alpha' },
        { id: 'beta', label: 'Beta' },
        { id: 'collections', label: 'Collections', children: [{ id: 'child-1', label: 'Child one' }] },
        { id: 'details', label: 'Details', children: [{ id: 'child-2', label: 'Child two' }] },
      ]} />))
      const item = (id: string) => document.querySelector<HTMLButtonElement>(`[data-menu-item-id="${id}"]`)!
      const alpha = item('alpha'), beta = item('beta')
      const key = (value: string) => {
        const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
        document.activeElement!.dispatchEvent(event)
        return event
      }
      const hoverAndSearch = async (id: string, expectedSubmenu: string | null) => {
        key('Home')
        expect(document.activeElement).toBe(alpha)
        now += 100
        expect(key('a').defaultPrevented).toBe(true)
        expect(document.activeElement).toBe(alpha)
        await act(async () => {
          item(id).dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
        })
        expect(document.querySelector('.ds-context-submenu')?.getAttribute('aria-label') ?? null).toBe(expectedSubmenu)
        // No focusin, replacement root, or elapsed buffer expiry can explain the reset.
        expect(document.activeElement).toBe(alpha)
        expect(item('alpha')).toBe(alpha)
        now += 100
        expect(key('b').defaultPrevented).toBe(true)
        expect(document.activeElement).toBe(beta)
      }
      await hoverAndSearch('collections', 'Collections submenu')
      await hoverAndSearch('details', 'Details submenu')
      await hoverAndSearch('beta', null)
    } finally { clock.mockRestore() }
  })

  it('does not capture printable keys from another menu or a foreign focused element', async () => {
    const items = [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }]
    await act(async () => root.render(<>
      <ContextMenu open x={20} y={20} items={items} menuLabel="Lower menu" onClose={vi.fn()} />
      <ContextMenu open x={50} y={50} items={items} menuLabel="Upper menu" onClose={vi.fn()} />
      <button type="button">Outside</button>
    </>))
    const lower = document.querySelector<HTMLElement>('[aria-label="Lower menu"]')!
    const upper = document.querySelector<HTMLElement>('[aria-label="Upper menu"]')!
    const lowerFirst = lower.querySelector<HTMLButtonElement>('[role="menuitem"]')!
    const upperFirst = upper.querySelector<HTMLButtonElement>('[role="menuitem"]')!
    const upperSecond = upper.querySelector<HTMLButtonElement>('[data-menu-item-id="two"]')!
    expect(getTopOverlay()).toBe(upper)
    const press = (target: HTMLElement) => {
      const e = new KeyboardEvent('keydown', { key: 't', bubbles: true, cancelable: true })
      target.dispatchEvent(e)
      return e
    }
    lowerFirst.focus()
    expect(press(lowerFirst).defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(lowerFirst)
    upperFirst.focus()
    expect(press(lowerFirst).defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(upperFirst)
    expect(press(upperFirst).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(upperSecond)
    const outside = host.querySelector('button')!
    outside.focus()
    expect(press(outside).defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(outside)
  })

})
