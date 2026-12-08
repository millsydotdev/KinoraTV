// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PdfCanvasViewer } from './PdfCanvasViewer'

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 3,
      getPage: async () => ({
        getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 140 * scale }),
        render: () => ({ promise: Promise.resolve() }),
      }),
    }),
  }),
}))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '/worker.js' }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('PDF viewer keyboard navigation', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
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

  it('starts at and follows the profile-restored PDF page', async () => {
    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([1]), title: 'Test PDF', pageIndex: 1 })))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent).toBe('Page 2 of 3')

    await act(async () => root.render(createElement(PdfCanvasViewer, { bytes: new Uint8Array([1]), title: 'Test PDF', pageIndex: 2 })))
    expect(container.querySelector('[data-testid="pdf-page-indicator"]')?.textContent).toBe('Page 3 of 3')
  })
})
