// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PdfCanvasViewer } from './PdfCanvasViewer'
import { BookReaderModal } from './BookReaderModal'
import { initGlobalRemoteNav, navigateSpatial } from '../lib/remoteNav'

const renderFixture = vi.hoisted(() => ({
  hold: false,
  holdText: false,
  textReaders: [] as Array<{marker: number; page: number; cancel: ReturnType<typeof vi.fn>; release: () => void; reject: (reason: Error) => void}>,
  pending: [] as Array<{page: number; canvas: HTMLCanvasElement; release: () => void}>,
  pixels: new WeakMap<HTMLCanvasElement, number>(),
  renderCalls: [] as Array<{ marker: number; canvas: HTMLCanvasElement }>,
  loads: [] as Array<{marker: number; destroy: ReturnType<typeof vi.fn>; release: () => void; reject: (reason: Error) => void}>,
}))
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  GlobalWorkerOptions: {},
  getDocument: ({ data }: { data: Uint8Array }) => {
    const doc = {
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
        getViewport: ({ scale }: { scale: number }) => ({ width: (data[0] === 8 ? 7000 : data[0] === 7 ? 4000 : 100) * scale, height: (data[0] === 7 ? 4000 : 140) * scale }),
        render: ({ canvasContext }: { canvasContext: CanvasRenderingContext2D }) => {
          const canvas = canvasContext.canvas
          renderFixture.renderCalls.push({ marker: data[0]!, canvas })
          const paint = () => renderFixture.pixels.set(canvas, data[0]!)
          return {
            promise: renderFixture.hold
              ? new Promise<void>((release) => renderFixture.pending.push({page: pageNumber, canvas, release: () => { paint(); release() }}))
              : Promise.resolve().then(() => { paint() }),
          }
        },
        streamTextContent: () => ({ getReader: () => {
          const marker = data[0]!
          const items = marker === 4 ? [] : marker === 6 ? [{str: 'a'.repeat(140_000)}] : marker === 3
            ? [{str: pageNumber === 1 ? 'First exact text <script>old</script>' : 'Second exact text <img src=untrusted>', hasEOL: true}, {str: 'Next line'}]
            : [{str: 'Actual embedded page ' + pageNumber}]
          let sent = false
          let release = () => {}
          let reject = (_reason: Error) => {}
          const cancel = vi.fn(async (reason: unknown) => { expect(reason).toBeInstanceOf(Error) })
          // The held fixture deliberately resolves even after cancellation,
          // proving the viewer's real current-page fence independent of it.
          const read = () => {
            if (sent) return Promise.resolve({done: true})
            sent = true
            if (renderFixture.holdText) return new Promise((resolve, fail) => {
              release = () => resolve({done: false, value: {items}})
              reject = fail
            })
            return marker === 5 ? Promise.reject(new Error('Authored text decoder failure'))
              : Promise.resolve({done: false, value: {items}})
          }
          renderFixture.textReaders.push({marker, page: pageNumber, cancel, release: () => release(), reject: reason => reject(reason)})
          return { read, cancel, releaseLock: () => {} }
        } }),
        getTextContent: async () => ({ items: [
          ...(pageNumber === 2 ? [{ str: 'The searchable' }, { str: 'phrase is here' }] : []),
          ...(pageNumber === 3 ? [{ str: 'Another SEARCHABLE' }, { str: 'phrase' }] : []),
          ...(pageNumber === 1 ? [{ str: 'First page' }] : []),
          { type: 'beginMarkedContent' },
        ] }),
      }),
    }
    const destroy = vi.fn(async () => undefined)
    let release = () => {}
    let reject = (_reason: Error) => {}
    const promise = data[0] === 9
      ? new Promise<typeof doc>((resolve, fail) => { release = () => resolve(doc); reject = fail })
      : Promise.resolve(doc)
    renderFixture.loads.push({marker: data[0]!, destroy, release, reject})
    return { promise, destroy }
  },
}))
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({ default: '/worker.js' }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('PDF viewer keyboard navigation', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    renderFixture.hold = false
    renderFixture.holdText = false
    renderFixture.textReaders.length = 0
    renderFixture.pending.length = 0
    renderFixture.loads.length = 0
    renderFixture.pixels = new WeakMap()
    renderFixture.renderCalls.length = 0
    localStorage.clear()
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return {
        canvas: this,
        drawImage: (source: HTMLCanvasElement) => {
          const pixel = renderFixture.pixels.get(source)
          if (pixel !== undefined) renderFixture.pixels.set(this, pixel)
        },
      } as unknown as CanvasRenderingContext2D
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.restoreAllMocks()
  })

  it('destroys a retired pending PDF task immediately and ignores its later stale document', async () => {
    const retiredReady = vi.fn(() => 0)
    const currentReady = vi.fn(() => 1)
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([9]), title: 'Retired PDF', onDocumentReady: retiredReady })))
    await vi.waitFor(() => expect(renderFixture.loads).toHaveLength(1))
    const retired = renderFixture.loads[0]!
    expect(retired.destroy).not.toHaveBeenCalled()
    expect(retiredReady).not.toHaveBeenCalled()
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([1]), title: 'Current PDF', onDocumentReady: currentReady })))
    expect(retired.destroy).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(currentReady).toHaveBeenCalledWith(3))
    await act(async () => retired.release())
    expect(retiredReady).not.toHaveBeenCalled()
    expect(retired.destroy).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent).toBe('Page 2 of 3')
    expect(container.querySelector('canvas')?.getAttribute('role')).toBe('img')
    expect(container.querySelector('canvas')?.getAttribute('aria-label')).toBe('PDF page 2 of Current PDF')
    expect(renderFixture.loads[1]!.destroy).not.toHaveBeenCalled()
  })

  it('does not confirm a held old raster when a replacement has the same page count and page', async () => {
    renderFixture.hold = true
    const oldRendered = vi.fn()
    const newRendered = vi.fn()
    const ready = () => 0
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([1]), title: 'Old PDF', onDocumentReady: ready, onPageChange: oldRendered })))
    await vi.waitFor(() => expect(renderFixture.pending).toHaveLength(1))
    expect(container.querySelector('canvas')?.getAttribute('data-rendered')).toBe('false')
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([2]), title: 'New PDF', onDocumentReady: ready, onPageChange: newRendered })))
    await vi.waitFor(() => expect(renderFixture.pending).toHaveLength(2))
    expect(renderFixture.pending.map((item) => item.page)).toEqual([1, 1])
    const visible = container.querySelector('canvas')!
    const [old, next] = renderFixture.pending
    expect(old!.canvas).not.toBe(next!.canvas)
    expect(old!.canvas.isConnected).toBe(false)
    expect(next!.canvas.isConnected).toBe(false)
    expect(visible).not.toBe(old!.canvas)
    expect(visible).not.toBe(next!.canvas)
    // Actual fixture paints the current staging canvas first, then the retired
    // task really mutates its own canvas after current presentation.
    await act(async () => next!.release())
    expect(newRendered).toHaveBeenCalledWith(0, 3)
    expect(visible.getAttribute('data-rendered')).toBe('true')
    expect(renderFixture.pixels.get(visible)).toBe(2)
    await act(async () => old!.release())
    expect(renderFixture.pixels.get(old!.canvas)).toBe(1)
    expect(renderFixture.pixels.get(visible)).toBe(2)
    expect(oldRendered).not.toHaveBeenCalled()
    expect(newRendered).toHaveBeenCalledTimes(1)
    expect(visible.getAttribute('data-rendered')).toBe('true')
  })

  it('clears previous PDF page authority and reports a failed replacement without exposing stale pixels', async () => {
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([1]), title: 'First PDF', initialPage: 2 })))
    await vi.waitFor(() => expect(container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent).toBe('Page 3 of 3'))
    const failedReady = vi.fn(() => 0)
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([9]), title: 'Failed PDF', onDocumentReady: failedReady })))
    expect(renderFixture.loads[0]!.destroy).toHaveBeenCalledTimes(1)
    const held = renderFixture.loads[1]!
    expect(container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent).toBe('Loading PDF...')
    expect(container.querySelector<HTMLCanvasElement>('canvas')?.width).toBe(0)
    await act(async () => held.reject(new Error('Authored PDF decoding failure')))
    expect(held.destroy).toHaveBeenCalledTimes(1)
    expect(failedReady).not.toHaveBeenCalled()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Authored PDF decoding failure')
    expect(container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent).toBe('PDF unavailable')
    for (const label of ['Previous PDF page', 'Next PDF page']) {
      expect(container.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')?.disabled).toBe(true)
    }
    const canvas = container.querySelector<HTMLCanvasElement>('canvas')!
    expect(canvas.dataset.rendered).toBe('false')
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
    expect(canvas.getAttribute('aria-label')).toBe('PDF page unavailable')
  })

  it.each([7, 8])('refuses oversized PDF raster dimensions before allocation/render and recovers at lower zoom (%i)', async (marker) => {
    const rendered = vi.fn()
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([marker]), title: 'Large PDF', onDocumentReady: () => 0, onPageChange: rendered })))
    await vi.waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain('exceeds the safe raster size'))
    expect(renderFixture.renderCalls).toHaveLength(0)
    expect(rendered).not.toHaveBeenCalled()
    const visible = container.querySelector<HTMLCanvasElement>('canvas')!
    expect(visible.getAttribute('data-rendered')).toBe('false')
    expect(visible.width).toBe(0)
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Zoom out PDF"]')!.click())
    await vi.waitFor(() => expect(visible.getAttribute('data-rendered')).toBe('true'))
    expect(renderFixture.renderCalls).toHaveLength(1)
    expect(renderFixture.renderCalls[0]?.canvas.isConnected).toBe(false)
    expect(rendered).toHaveBeenCalledWith(0, 3)
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('exposes only current rendered embedded page text, ignoring a retired worker and escaping PDF strings', async () => {
    renderFixture.holdText = true
    const bytes = new Uint8Array([3])
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes, title: 'Text PDF' })))
    await vi.waitFor(() => expect(renderFixture.textReaders).toHaveLength(1))
    const canvas = container.querySelector<HTMLCanvasElement>('canvas')!
    const region = container.querySelector<HTMLElement>('section[aria-label="PDF page text"]')!
    expect(canvas.getAttribute('aria-details')).toBe(region.id)
    expect(canvas.dataset.rendered).toBe('true')
    expect(region.querySelector('[data-testid="pdf-page-text"]')).toBeNull()
    expect(region.textContent).toContain('Preparing embedded text')
    const retired = renderFixture.textReaders[0]!
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Next PDF page"]')!.click())
    await vi.waitFor(() => expect(renderFixture.textReaders).toHaveLength(2))
    expect(retired.cancel).toHaveBeenCalledTimes(1)
    expect(retired.cancel).toHaveBeenCalledWith(expect.any(Error))
    expect(region.querySelector('[data-testid="pdf-page-text"]')).toBeNull()
    const current = renderFixture.textReaders[1]!
    expect(current.page).toBe(2)
    await act(async () => current.release())
    const text = () => region.querySelector('[data-testid="pdf-page-text"]')
    expect(text()?.textContent).toBe('Second exact text <img src=untrusted>\nNext line')
    expect(text()?.querySelector('img,script,a,iframe')).toBeNull()
    expect(region.textContent).toContain('Embedded text is available')
    await act(async () => retired.release())
    expect(text()?.textContent).toBe('Second exact text <img src=untrusted>\nNext line')
    expect(region.textContent).not.toContain('First exact text')
    expect(canvas.getAttribute('aria-label')).toBe('PDF page 2 of Text PDF')

    renderFixture.holdText = true
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Previous PDF page"]')!.click())
    await vi.waitFor(() => expect(renderFixture.textReaders).toHaveLength(3))
    expect(text()).toBeNull()
    const stillPending = renderFixture.textReaders[2]!
    renderFixture.holdText = false
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([4]), title: 'No embedded text' })))
    await vi.waitFor(() => expect(region.textContent).toContain('No embedded text was found'))
    expect(stillPending.cancel).toHaveBeenCalledTimes(1)
    expect(stillPending.cancel).toHaveBeenCalledWith(expect.any(Error))
    await act(async () => stillPending.release())
    expect(text()).toBeNull()
    expect(region.textContent).toContain('OCR is not available')
    expect(canvas.dataset.rendered).toBe('true')
  })

  it('labels text extraction failure and bounded partial text without failing real canvas presentation', async () => {
    const canvas = () => container.querySelector<HTMLCanvasElement>('canvas')!
    const region = () => container.querySelector<HTMLElement>('section[aria-label="PDF page text"]')!
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([5]), title: 'Text extraction failure' })))
    await vi.waitFor(() => expect(region().textContent).toContain('Could not extract embedded text'))
    expect(canvas().dataset.rendered).toBe('true')
    expect(region().querySelector('[data-testid="pdf-page-text"]')).toBeNull()
    expect(container.querySelector('[role="alert"]')).toBeNull()
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([6]), title: 'Oversized text' })))
    await vi.waitFor(() => expect(region().textContent).toContain('This is not the complete page.'))
    expect(region().querySelector('[data-testid="pdf-page-text"]')?.textContent?.length).toBe(128 * 1024)
    expect(canvas().dataset.rendered).toBe('true')
    expect(renderFixture.textReaders.at(-1)?.cancel).toHaveBeenCalledTimes(1)
    expect(renderFixture.textReaders.at(-1)?.cancel).toHaveBeenCalledWith(expect.any(Error))
    // A failed replacement cannot retain any text alternative from the last PDF.
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([9]), title: 'Failed replacement' })))
    expect(region().querySelector('[data-testid="pdf-page-text"]')).toBeNull()
    await act(async () => renderFixture.loads.at(-1)!.reject(new Error('Authored PDF failure')))
    expect(region().textContent).toContain('Page text unavailable')
    expect(region().querySelector('[data-testid="pdf-page-text"]')).toBeNull()
  })

  it('returns an actual Reader PDF bookmark jump to the live canvas and its page keyboard shortcuts', async () => {
    const book = { id: 'pdf:actual-bookmark-focus', title: 'Bookmark PDF', author: 'Reader', format: 'pdf' as const, chapters: [], pdfBytes: new Uint8Array([1]) }
    const click = (label: string) => act(async () => container.querySelector<HTMLButtonElement>(label)!.click())
    const canvas = () => container.querySelector<HTMLCanvasElement>('.pdf-reader-page-canvas')!
    const indicator = () => container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent
    const rendered = (page: number) => vi.waitFor(() => {
      expect(indicator()).toBe('Page ' + page + ' of 3')
      expect(canvas().getAttribute('data-rendered')).toBe('true')
    })
    // App installs this real global listener before opening the reader.
    const cleanupRemote = initGlobalRemoteNav()
    try {
      await act(async () => root.render(createElement(BookReaderModal, { isOpen: true, onClose: () => {}, title: book.title, initialBook: book })))
      await rendered(1)
      await click('button[aria-label="Next PDF page"]')
      await rendered(2)
      await click('button[title="Save bookmark for this page"]')
      await click('button[aria-label="Next PDF page"]')
      await rendered(3)
      await click('button[title="PDF bookmarks"]')
      const jump = Array.from(container.querySelectorAll<HTMLButtonElement>('[aria-label="PDF bookmarks"] button')).find((button) => button.textContent === 'Page 2')!
      jump.focus()
      await act(async () => jump.click())
      await rendered(2)
      expect(document.activeElement).toBe(canvas())
      const previous = container.querySelector<HTMLButtonElement>('button[aria-label="Previous PDF page"]')!
      // Happy DOM has no layout. Give the real spatial navigator an eligible
      // left-hand control, as on desktop, rather than a zero-size fixture.
      vi.spyOn(canvas(), 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 100, 125, 175))
      vi.spyOn(previous, 'getBoundingClientRect').mockReturnValue(new DOMRect(40, 130, 50, 44))
      expect(navigateSpatial('left', 'keyboard')).toBe(true)
      expect(document.activeElement).toBe(previous)
      canvas().focus()
      const press = async (keyName: string, expected: number) => {
        const key = new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true })
        await act(async () => canvas().dispatchEvent(key))
        expect(key.defaultPrevented).toBe(true)
        await rendered(expected)
        expect(document.activeElement).toBe(canvas())
      }
      // Actual prior failure was Left from the bookmark's returned canvas.
      await press('ArrowLeft', 1)
      await press('ArrowRight', 2)
      await press('PageDown', 3)
      await press('PageUp', 2)
      await press('ArrowRight', 3)
    } finally {
      cleanupRemote()
    }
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
