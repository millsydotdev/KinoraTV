import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Icon } from './Icon'

export interface PdfCanvasViewerProps {
  bytes: Uint8Array
  title: string
  initialPage?: number
  pageIndex?: number
  /** Optional owner admission after actual document load; returns the initial page. */
  onDocumentReady?: (totalPages: number) => number
  onPageChange?: (pageIndex: number, totalPages: number) => void
}

interface PdfOutlineNode {
  title?: string
  dest?: string | unknown[] | null
  items?: PdfOutlineNode[]
}

interface PdfOutlineEntry {
  title: string
  page: number
  depth: number
}

type PdfTextChunk = { items: Array<{ str?: string; hasEOL?: boolean }> }
type PageTextResult = { status: 'loading' | 'ready' | 'empty' | 'truncated' | 'unavailable'; text?: string }
type PageTextReceipt = PageTextResult & { bytes: Uint8Array; key: string }
const MAX_PAGE_TEXT_CHARS = 128 * 1024
const MAX_PAGE_TEXT_ITEMS = 20_000

interface PdfDocumentLike {
  numPages: number
  getOutline: () => Promise<PdfOutlineNode[] | null>
  getDestination: (name: string) => Promise<unknown[] | null>
  getPageIndex: (reference: { num: number; gen: number }) => Promise<number>
  getPage: (pageNumber: number) => Promise<{
    getViewport: (opts: { scale: number; rotation?: number }) => { width: number; height: number }
    getTextContent: () => Promise<PdfTextChunk>
    streamTextContent: () => ReadableStream<PdfTextChunk>
    render: (opts: {
      canvasContext: CanvasRenderingContext2D
      viewport: { width: number; height: number }
      transform?: number[]
    }) => { promise: Promise<void>; cancel?: () => void }
  }>
}

// Read only same-document destinations. OPDS/web links and PDF actions are never followed here.
async function readLocalOutline(doc: PdfDocumentLike, stillCurrent: () => boolean): Promise<PdfOutlineEntry[]> {
  const entries: PdfOutlineEntry[] = []
  let remaining = 160
  const visit = async (nodes: PdfOutlineNode[], depth: number) => {
    if (depth > 5) return
    for (const node of nodes) {
      if (remaining-- <= 0 || !stillCurrent()) return
      if (!node || typeof node !== 'object') continue
      const title = typeof node.title === 'string' ? node.title.trim().slice(0, 200) : ''
      if (title && node.dest) {
        try {
          const destination = typeof node.dest === 'string' ? await doc.getDestination(node.dest) : node.dest
          if (!stillCurrent()) return
          const location = Array.isArray(destination) ? destination[0] : null
          let index = -1
          if (typeof location === 'number') {
            index = location
          } else if (location && typeof location === 'object' && 'num' in location && 'gen' in location &&
              typeof location.num === 'number' && Number.isSafeInteger(location.num) && location.num > 0 &&
              typeof location.gen === 'number' && Number.isSafeInteger(location.gen) && location.gen >= 0) {
            index = await doc.getPageIndex({ num: location.num, gen: location.gen })
          }
          if (stillCurrent() && Number.isSafeInteger(index) && index >= 0 && index < doc.numPages) {
            entries.push({ title, page: index + 1, depth })
          }
        } catch {
          // A malformed local destination must not block reading or the other entries.
        }
      }
      if (Array.isArray(node.items)) await visit(node.items, depth + 1)
    }
  }
  const outline = await doc.getOutline()
  if (Array.isArray(outline)) await visit(outline, 0)
  return entries
}

/**
 * CSP-safe canvas PDF renderer powered by pdfjs-dist.
 * Uses a bundled same-origin worker asset so Kinora's strict script CSP remains intact across WebViews.
 */
export function PdfCanvasViewer({
  bytes,
  title,
  initialPage = 0,
  pageIndex,
  onDocumentReady,
  onPageChange,
}: PdfCanvasViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const outlineId = useId()
  const pageTextId = useId()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const renderAuthority = useRef<object | null>(null)
  const docRef = useRef<PdfDocumentLike | null>(null)
  const searchGeneration = useRef(0)
  const pageIndexRef = useRef(pageIndex)
  const [pageNumber, setPageNumber] = useState(Math.max(1, initialPage + 1))
  const [pageInput, setPageInput] = useState(String(Math.max(1, initialPage + 1)))
  const [numPages, setNumPages] = useState(0)
  const [documentGeneration, setDocumentGeneration] = useState(0)
  const [completedRender, setCompletedRender] = useState<{ bytes: Uint8Array; key: string } | null>(null)
  const [pageText, setPageText] = useState<PageTextReceipt | null>(null)
  const [scale, setScale] = useState(1.25)
  const [fitWidth, setFitWidth] = useState(false)
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0)
  const [containerWidth, setContainerWidth] = useState(0)
  const [renderedWidth, setRenderedWidth] = useState(0)
  const [loading, setLoading] = useState(true)
  const [rendering, setRendering] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [matchingPages, setMatchingPages] = useState<number[]>([])
  const [selectedMatch, setSelectedMatch] = useState(0)
  const [searchStatus, setSearchStatus] = useState('')
  const [searching, setSearching] = useState(false)
  const [outline, setOutline] = useState<PdfOutlineEntry[]>([])
  const [showOutline, setShowOutline] = useState(false)

  useEffect(() => {
    pageIndexRef.current = pageIndex
    if (pageIndex !== undefined && numPages > 0) {
      setPageNumber(Math.max(1, Math.min(pageIndex + 1, numPages)))
    }
  }, [pageIndex, numPages])

  useEffect(() => {
    setPageInput(String(pageNumber))
  }, [pageNumber])

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0
      if (w > 0) setContainerWidth(Math.floor(w))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Load PDF document lazily when bytes change
  useEffect(() => {
    let cancelled = false
    let loadingTask: { destroy: () => Promise<void> } | null = null
    const destroyTask = () => {
      const task = loadingTask
      loadingTask = null
      if (task) void task.destroy().catch(() => { /* retired worker cannot publish */ })
    }
    searchGeneration.current++
    setLoading(true)
    setRendering(false)
    setCompletedRender(null)
    setNumPages(0)
    setPageNumber(1)
    setPageInput('1')
    setRenderedWidth(0)
    const canvas = canvasRef.current
    if (canvas) {
      // Discard pixels belonging to a replaced or failed document.
      canvas.width = 0
      canvas.height = 0
    }
    setError(null)
    setOutline([])
    setShowOutline(false)
    setMatchingPages([])
    setSearchStatus('')
    setSearching(false)

    const loadDoc = async () => {
      try {
        // Load the matching compatibility build and worker lazily for browsers and desktop WebViews.
        const [pdfjs, workerUrlMod] = await Promise.all([
          import('pdfjs-dist/legacy/build/pdf.mjs'),
          import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
        ])
        if (cancelled) return

        if (pdfjs.GlobalWorkerOptions && workerUrlMod.default) {
          pdfjs.GlobalWorkerOptions.workerSrc = workerUrlMod.default
        }

        // Copy bytes because pdfjs-dist transfers the underlying ArrayBuffer to the worker
        const copy = new Uint8Array(bytes.byteLength)
        copy.set(bytes)

        const task = pdfjs.getDocument({
          data: copy,
          useSystemFonts: true,
        })
        loadingTask = task
        const doc = (await task.promise) as unknown as PdfDocumentLike
        if (cancelled) return

        docRef.current = doc
        const admittedPage = onDocumentReady ? onDocumentReady(doc.numPages) : (pageIndexRef.current ?? initialPage)
        const clamped = Math.max(1, Math.min(admittedPage + 1, doc.numPages))
        setNumPages(doc.numPages)
        setPageNumber(clamped)
        setDocumentGeneration((generation) => generation + 1)
        // With explicit document admission, page progress is confirmed only
        // after successful canvas rendering, not merely after opening bytes.
        if (!onDocumentReady) onPageChange?.(clamped - 1, doc.numPages)
        setLoading(false)
        void readLocalOutline(doc, () => !cancelled).then((entries) => {
          if (!cancelled) setOutline(entries)
        }).catch(() => {
          // A missing or unreadable outline does not block the pages.
        })
      } catch (err) {
        if (cancelled) return
        docRef.current = null
        destroyTask()
        setLoading(false)
        setError(err instanceof Error ? err.message : 'Unable to render this PDF document.')
      }
    }

    void loadDoc()

    return () => {
      cancelled = true
      searchGeneration.current++
      docRef.current = null
      // The loading task owns both its pending setup and any admitted document.
      // Do not wait for a retired decode to resolve before tearing down its worker.
      destroyTask()
    }
  }, [bytes])

  const searchPdf = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const query = searchQuery.trim().toLowerCase()
    const doc = docRef.current
    const generation = ++searchGeneration.current
    setMatchingPages([])
    setSelectedMatch(0)
    if (!query || !doc) {
      setSearchStatus('')
      setSearching(false)
      return
    }

    setSearching(true)
    setSearchStatus('Searching PDF…')
    try {
      const matches: number[] = []
      for (let page = 1; page <= doc.numPages; page++) {
        const content = await (await doc.getPage(page)).getTextContent()
        if (generation !== searchGeneration.current) return
        if (content.items.map((item) => item.str ?? '').join(' ').toLowerCase().includes(query)) matches.push(page)
      }
      if (generation !== searchGeneration.current) return
      setMatchingPages(matches)
      setSelectedMatch(0)
      const firstMatch = matches[0]
      if (firstMatch !== undefined) {
        setPageNumber(firstMatch)
        setSearchStatus(`${matches.length} matching ${matches.length === 1 ? 'page' : 'pages'}. Match 1 of ${matches.length}, page ${firstMatch}.`)
      } else {
        setSearchStatus('No matching pages in this PDF.')
      }
    } catch {
      if (generation === searchGeneration.current) setSearchStatus('Could not search this PDF.')
    } finally {
      if (generation === searchGeneration.current) setSearching(false)
    }
  }

  const moveMatch = (direction: -1 | 1) => {
    if (matchingPages.length < 2) return
    const next = (selectedMatch + direction + matchingPages.length) % matchingPages.length
    const page = matchingPages[next]
    if (page === undefined) return
    setSelectedMatch(next)
    setPageNumber(page)
    setSearchStatus(`${matchingPages.length} matching pages. Match ${next + 1} of ${matchingPages.length}, page ${page}.`)
  }

  // A completed raster belongs to this exact admitted document and view.
  // Equal page counts after a byte replacement are not decoder identity.
  const renderKey = JSON.stringify([documentGeneration, pageNumber, numPages, scale, fitWidth, rotation, containerWidth])
  const rasterCurrent = completedRender?.bytes === bytes && completedRender.key === renderKey
  // A text alternative is only available for the exact current completed visual page.
  const pageTextCurrent = rasterCurrent && !loading && !rendering && !error &&
    pageText?.bytes === bytes && pageText.key === renderKey ? pageText : null
  const pageTextStatus = error ? 'Page text unavailable while this page cannot be rendered.'
    : !pageTextCurrent || pageTextCurrent.status === 'loading' ? 'Preparing embedded text for the current page…'
    : pageTextCurrent.status === 'empty' ? 'No embedded text was found on this page. It may be image-only; OCR is not available.'
    : pageTextCurrent.status === 'unavailable' ? 'Could not extract embedded text for this page.'
    : pageTextCurrent.status === 'truncated' ? 'Only a bounded portion of the embedded text could be extracted. This is not the complete page.'
    : 'Embedded text is available. Reading order and formatting may differ from the PDF.'

  // Retire current presentation before paint, including page/zoom/layout
  // changes. Keep the stable focusable canvas, but never its previous pixels.
  useLayoutEffect(() => {
    const authority = {}
    renderAuthority.current = authority
    setCompletedRender(null)
    setPageText(null)
    const canvas = canvasRef.current
    if (canvas) canvas.width = canvas.width
    return () => { if (renderAuthority.current === authority) renderAuthority.current = null }
  }, [bytes, renderKey])

  // Render active page onto canvas
  useEffect(() => {
    const doc = docRef.current
    const canvas = canvasRef.current
    const authority = renderAuthority.current
    if (!doc || !canvas || !authority || numPages === 0 || pageNumber < 1 || pageNumber > numPages) return

    let cancelled = false
    const current = () => !cancelled && renderAuthority.current === authority && docRef.current === doc && canvasRef.current === canvas
    let activeTask: { promise: Promise<void>; cancel?: () => void } | null = null
    let textReader: ReadableStreamDefaultReader<PdfTextChunk> | null = null
    const extractPageText = async (page: Awaited<ReturnType<PdfDocumentLike['getPage']>>) => {
      if (!current()) return
      setPageText({ bytes, key: renderKey, status: 'loading' })
      try {
        // PDF.js streams the actual page's embedded text. Do not expose raw
        // annotations, links, markup, or text from earlier/later pages.
        const reader = page.streamTextContent().getReader()
        textReader = reader
        const parts: string[] = []
        let chars = 0, items = 0, truncated = false
        try {
          while (current()) {
            const { done, value } = await reader.read()
            if (!current()) return
            if (done) break
            for (const item of value.items) {
              if (++items > MAX_PAGE_TEXT_ITEMS) { truncated = true; break }
              if (typeof item.str !== 'string') continue
              const separator = item.hasEOL ? '\n' : ' '
              const remaining = MAX_PAGE_TEXT_CHARS - chars
              // Count before allocating concatenation. A bounded partial result
              // must never be presented as the complete extracted page.
              if (item.str.length + separator.length > remaining) {
                if (remaining > 0) parts.push(item.str.slice(0, remaining))
                truncated = true
                break
              }
              parts.push(item.str, separator)
              chars += item.str.length + separator.length
            }
            if (truncated) {
              void reader.cancel().catch(() => {})
              break
            }
          }
          if (!current()) return
          const text = parts.join('').trim()
          setPageText({ bytes, key: renderKey, status: truncated ? 'truncated' : text ? 'ready' : 'empty', text })
        } finally {
          if (textReader === reader) textReader = null
          reader.releaseLock()
        }
      } catch {
        // Missing embedded text is not a failed canvas; refuse stale extracts
        // and report a decoder error separately from visual rendering.
        if (current()) setPageText({ bytes, key: renderKey, status: 'unavailable' })
      }
    }
    setRendering(true)
    setError(null)

    const renderPage = async () => {
      try {
        const page = await doc.getPage(pageNumber)
        if (!current()) return
        const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1
        let activeScale = scale
        if (fitWidth && containerWidth > 64) {
          const baseViewport = page.getViewport({ scale: 1, rotation })
          if (baseViewport.width > 0) {
            activeScale = Math.max(0.5, Math.min(2.5, (containerWidth - 24) / baseViewport.width))
          }
        }
        const viewport = page.getViewport({ scale: activeScale, rotation })
        // Local file byte limits do not bound decoded page dimensions. Refuse
        // excessive raster allocation (private staging plus visible bitmap)
        // before allocating either canvas; a smaller zoom remains available.
        const pixelsWide = Math.floor(viewport.width * dpr)
        const pixelsHigh = Math.floor(viewport.height * dpr)
        const maxRasterSide = 8192
        const maxRasterPixels = 16 * 1024 * 1024
        if (!Number.isSafeInteger(pixelsWide) || !Number.isSafeInteger(pixelsHigh) ||
          pixelsWide < 1 || pixelsHigh < 1 || pixelsWide > maxRasterSide || pixelsHigh > maxRasterSide ||
          pixelsWide > Math.floor(maxRasterPixels / pixelsHigh)) {
          throw new Error('This PDF page exceeds the safe raster size at the current zoom. Reduce zoom or use Fit width.')
        }
        // PDF.js may still finish drawing after retirement/cancel. Its render
        // task receives only a detached, private canvas, never the live one.
        const staging = document.createElement('canvas')
        staging.width = pixelsWide
        staging.height = pixelsHigh
        const ctx = staging.getContext('2d')
        if (!ctx) throw new Error('Canvas 2D rendering context is unavailable.')

        activeTask = page.render({
          canvasContext: ctx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        })
        await activeTask.promise
        if (current()) {
          // Only this exact admitted render can copy to the visible canvas.
          // All operations are synchronous from the final check through copy.
          const visible = canvas.getContext('2d')
          if (!visible) throw new Error('Canvas 2D rendering context is unavailable.')
          canvas.width = staging.width
          canvas.height = staging.height
          visible.drawImage(staging, 0, 0)
          const displayWidth = Math.max(1, Math.floor(viewport.width))
          setRenderedWidth(displayWidth)
          canvas.style.width = String(displayWidth) + 'px'
          canvas.style.height = `${Math.floor(viewport.height)}px`
          setCompletedRender({ bytes, key: renderKey })
          setRendering(false)
          onPageChange?.(pageNumber - 1, numPages)
          void extractPageText(page)
        }
      } catch (err) {
        if (!current()) return
        const name = err instanceof Error ? err.name : ''
        if (name === 'RenderingCancelledException') return
        setRendering(false)
        setError(err instanceof Error ? err.message : 'Could not render PDF page.')
      }
    }

    void renderPage()

    return () => {
      cancelled = true
      const reader = textReader
      textReader = null
      if (reader) void reader.cancel().catch(() => {})
      try {
        activeTask?.cancel?.()
      } catch {
        // Safe ignore
      }
    }
  }, [bytes, renderKey, pageNumber, numPages, scale, fitWidth, rotation, containerWidth])

  // The focused canvas owns page shortcuts before the global window
  // spatial-navigation listener can move focus to another control. Keep
  // bubbling so global keyboard activity is still recorded; its action
  // dispatcher respects defaultPrevented.
  const handleCanvasKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (event.defaultPrevented || numPages <= 1 || loading ||
        event.target !== canvasRef.current || document.activeElement !== canvasRef.current ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'ArrowRight' || event.key === 'PageDown') {
      event.preventDefault()
      setPageNumber((p) => Math.min(numPages, p + 1))
    } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
      event.preventDefault()
      setPageNumber((p) => Math.max(1, p - 1))
    }
  }

  return (
    <div
      ref={containerRef}
      data-testid="pdf-canvas-viewer"
      style={{
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '12px',
      }}
    >
      <div
        className="book-reader-settings-bar"
        style={{
          width: '100%',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '8px',
          borderRadius: '8px',
        }}
        aria-label="PDF document controls"
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="book-reader-tool-btn"
            onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
            disabled={loading || pageNumber <= 1}
            aria-label="Previous PDF page"
          >
            <Icon name="left" size={14} />
            <span>Prev</span>
          </button>
          <span
            data-testid="pdf-page-indicator"
            style={{ fontSize: '0.85rem', fontWeight: 600, minWidth: '104px', textAlign: 'center' }}
          >
            {numPages > 0 ? `Page ${pageNumber} of ${numPages}` : loading ? 'Loading PDF...' : 'PDF unavailable'}
          </span>
          {numPages > 1 && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const target = Number.parseInt(pageInput, 10)
                if (Number.isFinite(target)) {
                  setPageNumber(Math.max(1, Math.min(numPages, target)))
                }
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              <input
                type="number"
                min={1}
                max={numPages}
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                aria-label="Jump to PDF page number"
                style={{ width: '54px', padding: '3px 6px', fontSize: '0.8rem', borderRadius: '6px', border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)' }}
              />
              <button type="submit" className="book-reader-tool-btn" aria-label="Go to page">Go</button>
            </form>
          )}
          <button
            type="button"
            className="book-reader-tool-btn"
            onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
            disabled={loading || numPages === 0 || pageNumber >= numPages}
            aria-label="Next PDF page"
          >
            <span>Next</span>
            <Icon name="right" size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`book-reader-tool-btn ${fitWidth ? 'is-active' : ''}`}
            onClick={() => setFitWidth((f) => !f)}
            disabled={loading}
            aria-pressed={fitWidth}
            aria-label="Fit PDF to width"
          >
            Fit Width
          </button>
          <button
            type="button"
            className="book-reader-tool-btn"
            onClick={() => setRotation((r) => (((r + 90) % 360) as 0 | 90 | 180 | 270))}
            disabled={loading}
            aria-label={`Rotate PDF page (${rotation} deg)`}
            title="Rotate 90 degrees"
          >
            <Icon name="rotateCw" size={14} />
            <span>{rotation}°</span>
          </button>
          <button
            type="button"
            className="book-reader-tool-btn"
            onClick={() => {
              setFitWidth(false)
              setScale((s) => Math.max(0.75, Math.round((s - 0.25) * 100) / 100))
            }}
            disabled={loading || (!fitWidth && scale <= 0.75)}
            aria-label="Zoom out PDF"
          >
            -
          </button>
          <span style={{ fontSize: '0.82rem', minWidth: '46px', textAlign: 'center' }}>
            {fitWidth ? 'Fit' : `${Math.round(scale * 100)}%`}
          </span>
          <button
            type="button"
            className="book-reader-tool-btn"
            onClick={() => {
              setFitWidth(false)
              setScale((s) => Math.min(2.25, Math.round((s + 0.25) * 100) / 100))
            }}
            disabled={loading || (!fitWidth && scale >= 2.25)}
            aria-label="Zoom in PDF"
          >
            +
          </button>
        </div>
        <form onSubmit={searchPdf} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => {
              searchGeneration.current++
              setSearchQuery(event.target.value)
              setMatchingPages([])
              setSearchStatus('')
              setSearching(false)
            }}
            aria-label="Search PDF"
            placeholder="Search this PDF"
            style={{ width: 'min(220px, 40vw)', minHeight: '36px', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)' }}
          />
          <button type="submit" className="book-reader-tool-btn" disabled={loading || searching || !searchQuery.trim()}>Search</button>
          <button type="button" className="book-reader-tool-btn" aria-label="Previous PDF match" onClick={() => moveMatch(-1)} disabled={searching || matchingPages.length < 2}>Prev match</button>
          <button type="button" className="book-reader-tool-btn" aria-label="Next PDF match" onClick={() => moveMatch(1)} disabled={searching || matchingPages.length < 2}>Next match</button>
        </form>
      </div>

      {!loading && outline.length > 0 && (
        <div style={{ alignSelf: 'stretch' }}>
          <button
            id={outlineId + '-button'}
            type="button"
            className="book-reader-tool-btn"
            aria-expanded={showOutline}
            aria-controls={outlineId}
            onClick={() => setShowOutline((value) => !value)}
          >
            <Icon name="library" size={14} />
            PDF contents
          </button>
          <nav id={outlineId} aria-labelledby={outlineId + '-button'} hidden={!showOutline}
            style={{ maxHeight: 'min(16rem, 35vh)', overflowY: 'auto' }}>
            <ol>
              {outline.map((entry, index) => (
                <li key={index} style={{ marginInlineStart: String(Math.min(3, entry.depth) * 0.55) + 'rem' }}>
                  <button type="button" className="book-reader-tool-btn"
                    aria-current={index === outline.findIndex((item) => item.page === pageNumber) ? 'page' : undefined}
                    onClick={() => setPageNumber(entry.page)}>
                    {entry.title} · Page {entry.page}
                  </button>
                </li>
              ))}
            </ol>
          </nav>
        </div>
      )}

      {searchStatus && <div role="status" aria-live="polite" style={{ alignSelf: 'flex-start', fontSize: '0.85rem' }}>{searchStatus}</div>}

      {error && (
        <div
          role="alert"
          style={{
            maxWidth: '640px',
            padding: '12px 16px',
            borderRadius: '8px',
            border: '1px solid var(--red, #d44)',
            color: 'var(--red, #f66)',
            fontSize: '0.875rem',
          }}
        >
          {error}
        </div>
      )}

      <div
        role="region"
        aria-label="PDF page view"
        tabIndex={containerWidth > 0 && renderedWidth > containerWidth ? 0 : undefined}
        style={{
          width: '100%',
          overflowX: 'auto',
          display: 'flex',
          padding: '8px 0 24px',
        }}
      >
        <canvas
          ref={canvasRef}
          onKeyDown={handleCanvasKeyDown}
          className="pdf-reader-page-canvas"
          tabIndex={0}
          aria-label={error && numPages === 0 ? 'PDF page unavailable' : `PDF page ${pageNumber} of ${title}`}
          aria-busy={!rasterCurrent && !error}
          aria-details={pageTextId}
          data-rendered={(rasterCurrent && !loading && !rendering && numPages > 0 && !error) ? 'true' : 'false'}
          style={{
            background: '#ffffff',
            borderRadius: '6px',
            boxShadow: '0 10px 30px rgba(0, 0, 0, 0.45)',
            flex: '0 0 auto',
            marginInline: 'auto',
            height: 'auto',
            opacity: rasterCurrent ? 1 : 0.75,
            transition: 'opacity 0.12s ease',
          }}
        />
      </div>
      <section id={pageTextId} aria-label="PDF page text" style={{ width: '100%', minWidth: 0 }}>
        <span aria-live="polite" style={{ display: 'block', fontSize: '0.85rem' }}>{pageTextStatus}</span>
        <details>
          <summary className="book-reader-tool-btn">Read extracted page text</summary>
          {pageTextCurrent?.text && (
            <p data-testid="pdf-page-text" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginBlock: '12px' }}>
              {pageTextCurrent.text}
            </p>
          )}
        </details>
      </section>
    </div>
  )
}
