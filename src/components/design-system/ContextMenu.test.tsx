// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu } from './ContextMenu'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('ContextMenu', () => {
  let root: Root
  let host: HTMLDivElement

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
})
