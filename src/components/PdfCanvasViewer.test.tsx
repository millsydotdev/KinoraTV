// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PdfCanvasViewer } from './PdfCanvasViewer'

const renderFixture = vi.hoisted(() => ({ hold: false, pending: [] as Array<{page: number; release: () => void}> }))
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  GlobalWorkerOptions: {},
  getDocument: ({ data }: { data: Uint8Array }) => ({
    promise: Promise.resolve({
      numPages: 3,
      getOutline: async () => data[0] === 2 ? [
        { title: 'First local section', dest: [{ num: 12, gen: 0 }, 'Fit'] },
        { title: 'Named local section', dest: 'named-second' },
        { title: 'An unrelated external link', url: 'https://outside.example.invalid/', dest: null },
        { title: 'An invalid local page', dest: [15, 'Fit'] },
        { title: 'An unavailable named section', dest: 'unknown' },
      ] : null,
      getDestination: async (name: string) => name === 'named-second' ? [{ num: 14, gen: 0 }, 'Fit'] : null,
      getPageIndex: async ({ num }: { num: number; gen: number }) => num === 12 ? 0 : 1,
      getPage: async (pageNumber: number) => ({
        getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 140 * scale }),
        render: () => ({ promise: renderFixture.hold ? new Promise<void>((release) => renderFixture.pending.push({page: pageNumber, release})) : Promise.resolve() }),
        getTextContent: async () => ({ items: [
          ...(pageNumber === 2 ? [{ str: 'The searchable' }, { str: 'phrase is here' }] : []),
          ...(pageNumber === 3 ? [{ str: 'Another SEARCHABLE' }, { str: 'phrase' }] : []),
          ...(pageNumber === 1 ? [{ str: 'First page' }] : []),
          { type: 'beginMarkedContent' },
        ] }),
      }),
    }),
  }),
}))
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({ default: '/worker.js' }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('PDF viewer keyboard navigation', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    renderFixture.hold = false
    renderFixture.pending.length = 0
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.restoreAllMocks()
  })

  it('handles page shortcuts only while the PDF canvas has focus', async () => {
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([1]), title: 'Test PDF' })))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

    const canvas = container.querySelector<HTMLCanvasElement>('canvas')!
    const pageNumber = () => container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent
    const nextButton = container.querySelector<HTMLButtonElement>('button[aria-label="Next PDF page"]')!

    expect(canvas.tabIndex).toBe(0)
    nextButton.focus()
    await act(async () => nextButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true })))
    expect(pageNumber()).toBe('Page 1 of 3')

    canvas.focus()
    await act(async () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
    expect(pageNumber()).toBe('Page 2 of 3')
  })

  it('keeps page zoom geometry instead of applying a second CSS width limit', async () => {
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([1]), title: 'Test PDF' })))
    const canvas = container.querySelector<HTMLCanvasElement>('canvas')!
    const viewport = canvas.closest<HTMLElement>('[aria-label="PDF page view"]')
    expect(viewport?.getAttribute('role')).toBe('region')
    expect(canvas.style.width).toBe('125px')
    expect(canvas.style.height).toBe('175px')
    expect(canvas.style.maxWidth).toBe('')
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Zoom in PDF"]')?.click())
    expect(canvas.style.width).toBe('150px')
    expect(canvas.style.height).toBe('210px')
    expect(canvas.style.flexShrink).toBe('0')
  })

  it('starts at and follows the profile-restored PDF page', async () => {
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([1]), title: 'Test PDF', pageIndex: 1 })))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent).toBe('Page 2 of 3')

    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([1]), title: 'Test PDF', pageIndex: 2 })))
    expect(container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent).toBe('Page 3 of 3')
  })

  it('admits actual decoder total and confirms the alternate completed page after initial canvas cancellation', async () => {
    renderFixture.hold = true
    const ready = vi.fn((pages: number) => pages === 3 ? 2 : 0)
    const rendered = vi.fn()
    const bytes = new Uint8Array([1])
    function OwnedPdf() {
      const [page, setPage] = useState(0)
      return createElement(PdfCanvasViewer, {
        bytes, title: 'Held PDF', pageIndex: page,
        onDocumentReady: (pages: number) => {
          const index = ready(pages)
          setPage(index)
          return index
        },
        onPageChange: rendered,
      })
    }
    await act(async () => root.render(createElement(OwnedPdf)))
    await vi.waitFor(() => expect(renderFixture.pending.some(p => p.page === 3)).toBe(true))
    expect(ready).toHaveBeenCalledTimes(1)
    expect(ready).toHaveBeenCalledWith(3)
    expect(rendered).not.toHaveBeenCalled()
    expect(container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent).toBe('Page 3 of 3')
    // Genuine viewer navigation retires the held initial page without a
    // completion receipt. Releasing it must not report a rendered page.
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Previous PDF page"]')!.click())
    await vi.waitFor(() => expect(renderFixture.pending.some(p => p.page === 2)).toBe(true))
    expect(container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent).toBe('Page 2 of 3')
    await act(async () => {
      for (const pending of renderFixture.pending.filter(p => p.page === 3)) pending.release()
    })
    expect(rendered).not.toHaveBeenCalled()
    await act(async () => {
      for (const pending of renderFixture.pending.filter(p => p.page === 2)) pending.release()
    })
    expect(rendered).toHaveBeenCalledTimes(1)
    expect(rendered).toHaveBeenCalledWith(1, 3)
  })

  it('lists only in-range local outline destinations and navigates the resolved named page', async () => {
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([2]), title: 'Outlined PDF' })))
    const toggle = () => Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'PDF contents')
    await vi.waitFor(() => expect(toggle()).toBeDefined())
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false')
    await act(async () => toggle()?.click())
    const links = () => [...container.querySelectorAll<HTMLButtonElement>('nav button')]
    expect(links().map((button) => button.textContent?.trim())).toEqual([
      'First local section · Page 1', 'Named local section · Page 2',
    ])
    expect(links()[0]?.getAttribute('aria-current')).toBe('page')
    await act(async () => links()[1]?.click())
    expect(container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent).toBe('Page 2 of 3')
    expect(links()[1]?.getAttribute('aria-current')).toBe('page')

    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([1]), title: 'No outline PDF' })))
    expect(toggle()).toBeUndefined()
    expect(container.querySelector('nav')).toBeNull()
  })

  it('searches PDF text across pages and navigates matching pages', async () => {
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([1]), title: 'Test PDF' })))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search PDF"]')!
    const form = input.closest('form')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'SEARCHABLE phrase')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

    const pageNumber = () => container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent
    const status = () => container.querySelector('[role="status"]')?.textContent
    expect(pageNumber()).toBe('Page 2 of 3')
    expect(status()).toContain('2 matching pages')

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Next PDF match"]')!.click())
    expect(pageNumber()).toBe('Page 3 of 3')
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Previous PDF match"]')!.click())
    expect(pageNumber()).toBe('Page 2 of 3')

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'not in this file')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(status()).toBe('No matching pages in this PDF.')
  })
})
