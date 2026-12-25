import { Fragment, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type KeyboardEvent, type SetStateAction } from 'react'
import { Icon } from './Icon'
import { useProfiles } from '../state/profiles'
import { PdfCanvasViewer } from './PdfCanvasViewer'
import { type ReaderPreferences } from '../lib/readerPreferences'
import { useReaderAppearance } from '../state/useReaderAppearance'
import {
  loadAllBookProgress,
  parseLocalBookFile,
  saveBookProgress,
  type BookBookmark,
  type BookChapter,
  type ParsedBook,
} from '../lib/bookParser'
import './BookReaderModal.css'

export interface BookReaderModalProps {
  isOpen: boolean
  onClose: () => void
  title: string
  author?: string
  sourceName?: string
  chapters?: BookChapter[]
  initialBook?: ParsedBook | null
  shelfAdmission?: { bookId: string; message: string }
}

const SAMPLE_TYPOGRAPHY_CHAPTERS: BookChapter[] = [
  {
    title: 'Sample Chapter: Typography & Reader Preview',
    subtitle: 'Explicitly labelled sample text for testing Kinora reader themes and font scaling',
    content: [
      'This is an explicit reader typography sample. Open any local EPUB, PDF, plain text, Markdown, or HTML file using the Open Local Book button above to read your own books with saved reading progress and bookmarks.',
      'Use the Appearance toolbar to switch between Cinema Dark, Warm Sepia, Night Black, and Paper Light themes, adjust font family and size, or use Left and Right arrow keys to move between chapters.',
    ],
  },
]

type ReaderTheme = 'dark' | 'sepia' | 'black' | 'light'
type ReaderFont = 'serif' | 'sans' | 'mono'

function ComicPage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <figure className="book-reader-comic-page">
      {failed
        ? <p role="alert">{alt} could not be decoded on this device.</p>
        : <img src={src} alt={alt} onError={() => setFailed(true)} />}
    </figure>
  )
}

export function BookReaderModal({
  isOpen,
  onClose,
  title,
  author = 'Digital Library',
  sourceName = 'Kinora Reader',
  chapters,
  initialBook = null,
  shelfAdmission,
}: BookReaderModalProps) {
  const { activeProfile } = useProfiles()
  const profileId = activeProfile?.id ?? 'default'
  const dialogRef = useRef<HTMLDialogElement>(null)
  const readerSurfaceRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const localFileGeneration = useRef(0)
  const chapterRefs = useRef<(HTMLElement | null)[]>([])
  const restorePositionRef = useRef<{ chapterIndex: number; paragraphIndex: number; exactParagraph?: boolean } | null>(null)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!isOpen || !dialog) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.showModal()
    contentRef.current?.focus({ preventScroll: true })
    return () => {
      if (dialog.open) dialog.close()
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [isOpen])

  const [loadedBook, setLoadedBook] = useState<ParsedBook | null>(initialBook)
  const [useSamplePreview, setUseSamplePreview] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadingFile, setLoadingFile] = useState(false)
  const [readerStatus, setReaderStatus] = useState('')
  const [readerFullscreen, setReaderFullscreen] = useState(false)

  // A file read may outlast the modal, shelf selection, or active profile.
  // Invalidate it on the commit, before old results can reach the new reader.
  useLayoutEffect(() => {
    setLoadingFile(false)
    return () => { localFileGeneration.current += 1 }
  }, [initialBook, isOpen, profileId])

  const [currentPage, setCurrentPage] = useState(0)
  const [paragraphIndex, setParagraphIndex] = useState(0)
  const [pdfPageCount, setPdfPageCount] = useState(0)
  const [bookmarks, setBookmarks] = useState<BookBookmark[]>([])
  const readerAppearance = useReaderAppearance(profileId, isOpen)
  const setReaderPreferences = readerAppearance.commit
  const { theme, fontFamily, fontSize, lineHeight, measure, margins, readingMode } = readerAppearance.appearance
  const setTheme = (theme: ReaderTheme) => setReaderPreferences((current) => ({ ...current, theme }))
  const setFontFamily = (fontFamily: ReaderFont) => setReaderPreferences((current) => ({ ...current, fontFamily }))
  const setFontSize: Dispatch<SetStateAction<number>> = (value) => setReaderPreferences((current) => ({ ...current, fontSize: typeof value === 'function' ? value(current.fontSize) : value }))
  const setLineHeight: Dispatch<SetStateAction<number>> = (value) => setReaderPreferences((current) => ({ ...current, lineHeight: typeof value === 'function' ? value(current.lineHeight) : value }))
  const setMeasure = (measure: ReaderPreferences['measure']) => setReaderPreferences((current) => ({ ...current, measure }))
  const setMargins = (margins: ReaderPreferences['margins']) => setReaderPreferences((current) => ({ ...current, margins }))
  const setReadingMode = (readingMode: ReaderPreferences['readingMode']) => setReaderPreferences((current) => ({ ...current, readingMode }))
  const [showSettings, setShowSettings] = useState(false)
  const [showToc, setShowToc] = useState(false)
  const [bookSearch, setBookSearch] = useState('')
  // The saved position must be applied before the first save, or the mount
  // render writes its zero position over this profile's saved progress.
  const [restoredBookKey, setRestoredBookKey] = useState<string | null>(null)

  useEffect(() => {
    setLoadedBook(initialBook)
    setUseSamplePreview(false)
    setLoadError(null)
    setReaderStatus('')
    setBookSearch('')
    setPdfPageCount(0)
  }, [initialBook, isOpen, profileId])

  useEffect(() => {
    const surface = readerSurfaceRef.current
    const sync = () => setReaderFullscreen(Boolean(surface && document.fullscreenElement === surface))
    sync()
    if (!surface) return
    document.addEventListener('fullscreenchange', sync)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      if (document.fullscreenElement === surface) void document.exitFullscreen?.().catch(() => {})
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) setRestoredBookKey(null)
  }, [isOpen])

  // Clean up PDF object URLs when unmounting or swapping books
  useEffect(() => {
    const url = loadedBook?.pdfBlobUrl
    return () => {
      if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url)
      }
    }
  }, [loadedBook?.pdfBlobUrl])

  const effectiveTitle = loadedBook?.title ?? title
  const effectiveAuthor = loadedBook?.author ?? author
  const effectiveChapters: BookChapter[] =
    loadedBook?.chapters ??
    (chapters && chapters.length > 0 ? chapters : useSamplePreview ? SAMPLE_TYPOGRAPHY_CHAPTERS : [])

  const bookKey = loadedBook?.id ?? `book:${effectiveTitle.toLowerCase().trim()}`
  const totalPages = Math.max(1, effectiveChapters.length)
  const activeChapter = effectiveChapters[currentPage] ?? effectiveChapters[0] ?? null
  const searchTerm = bookSearch.trim().toLocaleLowerCase()
  const visibleChapters = effectiveChapters.flatMap((chapter, index) => {
    const paragraphIndex = chapter.content.findIndex((paragraph) => paragraph.toLocaleLowerCase().includes(searchTerm))
    return !searchTerm || chapter.title.toLocaleLowerCase().includes(searchTerm) || paragraphIndex >= 0
      ? [{ chapter, index, paragraphIndex: Math.max(0, paragraphIndex) }]
      : []
  })
  const isPdfMode = loadedBook?.format === 'pdf' && Boolean(loadedBook.pdfBytes || loadedBook.pdfBlobUrl)
  const isComicMode = loadedBook?.format === 'cbz'
  const pageOnly = isPdfMode || isComicMode
  const progressPageCount = isPdfMode ? pdfPageCount : effectiveChapters.length
  const totalParagraphs = Math.max(1, effectiveChapters.reduce((sum, chapter) => sum + Math.max(1, chapter.content.length), 0))
  const paragraphOffset = effectiveChapters.slice(0, currentPage).reduce((sum, chapter) => sum + Math.max(1, chapter.content.length), 0)
  const chapterParagraphCount = Math.max(1, activeChapter?.content.length ?? 0)
  const readingPercent = pageOnly
    ? Math.round(((currentPage + 1) / Math.max(1, progressPageCount)) * 100)
    : Math.round((paragraphOffset + Math.min(paragraphIndex, chapterParagraphCount - 1) + 1) / totalParagraphs * 100)

  // Restore saved reading progress & bookmarks on open
  useEffect(() => {
    if (!isOpen) return
    const all = loadAllBookProgress(profileId)
    const saved = all[bookKey]
    if (saved) {
      const pageCount = isPdfMode ? saved.totalChapters : effectiveChapters.length
      const clamped = Math.max(0, Math.min(saved.chapterIndex, Math.max(0, pageCount - 1)))
      const savedParagraph = Math.max(0, Math.min(saved.paragraphIndex ?? 0, Math.max(0, (effectiveChapters[clamped]?.content.length ?? 1) - 1)))
      restorePositionRef.current = pageOnly ? null : { chapterIndex: clamped, paragraphIndex: savedParagraph }
      setCurrentPage(clamped)
      setParagraphIndex(savedParagraph)
      setBookmarks(Array.isArray(saved.bookmarks) ? saved.bookmarks : [])
    } else {
      restorePositionRef.current = pageOnly ? null : { chapterIndex: 0, paragraphIndex: 0 }
      setCurrentPage(0)
      setParagraphIndex(0)
      setBookmarks([])
    }
    setRestoredBookKey(bookKey)
  }, [isOpen, bookKey, profileId, effectiveChapters.length, isPdfMode, pageOnly, readingMode])

  useEffect(() => {
    const position = restorePositionRef.current
    if (!isOpen || pageOnly || !position || currentPage !== position.chapterIndex) return
    const chapter = chapterRefs.current[position.chapterIndex]
    // Paragraph zero of a restored chapter is its reading start, including
    // the heading. Only explicit search or a later saved paragraph should
    // scroll directly to body text. Keep existing exact-paragraph behavior.
    if (position.paragraphIndex === 0 && !position.exactParagraph) {
      if (readingMode !== 'continuous' || position.chapterIndex === 0) {
        if (contentRef.current) contentRef.current.scrollTop = 0
      } else {
        chapter?.scrollIntoView?.({ block: 'start' })
      }
    } else {
      const target = chapter?.querySelector<HTMLElement>(`[data-reader-paragraph-index="${position.paragraphIndex}"]`)
      if (target) {
        if (readingMode !== 'continuous' && contentRef.current) contentRef.current.scrollTop = 0
        target.scrollIntoView?.({ block: 'start' })
      }
    }
    restorePositionRef.current = null
  }, [isOpen, pageOnly, currentPage, readingMode, effectiveChapters.length])

  // Persist reading progress automatically whenever chapter changes
  useEffect(() => {
    if (!isOpen || progressPageCount === 0 || useSamplePreview || restoredBookKey !== bookKey) return
    saveBookProgress(
      {
        bookKey,
        title: effectiveTitle,
        author: effectiveAuthor,
        format: loadedBook?.format ?? 'text',
        chapterIndex: currentPage,
        ...(pageOnly ? {} : { paragraphIndex }),
        totalChapters: progressPageCount,
        percent: readingPercent,
        bookmarks,
        updatedAt: new Date().toISOString(),
      },
      profileId,
    )
  }, [isOpen, bookKey, effectiveTitle, effectiveAuthor, loadedBook?.format, currentPage, paragraphIndex, progressPageCount, readingPercent, bookmarks, profileId, useSamplePreview, pageOnly, restoredBookKey])

  // Text zoom belongs to the reading surface, not the toolbar or PDF viewer.
  useEffect(() => {
    const content = contentRef.current
    if (!isOpen || pageOnly || !activeChapter || !content) return
    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault()
        if (e.deltaY < 0) setFontSize((s) => Math.min(32, s + 1))
        else if (e.deltaY > 0) setFontSize((s) => Math.max(12, s - 1))
      }
    }
    content.addEventListener('wheel', handleWheel, { passive: false })
    return () => content.removeEventListener('wheel', handleWheel)
  }, [isOpen, pageOnly, activeChapter, setFontSize])

  const handleReaderKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.defaultPrevented) return
    // Only the reading surface owns chapter shortcuts. Toolbar controls keep
    // their native keyboard behavior, and Space/PageUp/PageDown scroll prose.
    if (event.target !== contentRef.current || !activeChapter || isPdfMode) return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const step = event.key === 'ArrowRight' ? 1 : -1
      event.preventDefault()
      event.stopPropagation()
      goToSection(Math.max(0, Math.min(totalPages - 1, currentPage + step)))
    }
  }

  const handleOpenLocalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const generation = ++localFileGeneration.current
    const isCurrent = () => generation === localFileGeneration.current
    setLoadingFile(true)
    setLoadError(null)
    setReaderStatus('')
    try {
      const parsed = await parseLocalBookFile(file)
      if (!isCurrent()) return
      setLoadedBook(parsed)
      setUseSamplePreview(false)
      setCurrentPage(0)
      setParagraphIndex(0)
      restorePositionRef.current = null
      setReaderStatus(`Opened "${parsed.title}" (${parsed.format.toUpperCase()})`)
    } catch (err) {
      if (!isCurrent()) return
      const msg = err instanceof Error ? err.message : 'Could not parse selected book file.'
      setLoadError(msg)
    } finally {
      if (isCurrent()) setLoadingFile(false)
    }
  }

  const addBookmark = () => {
    if (!activeChapter && !isPdfMode) return
    const existing = bookmarks.find((b) => b.chapterIndex === currentPage && (pageOnly || (b.paragraphIndex ?? 0) === paragraphIndex))
    if (existing) {
      setReaderStatus(`Already bookmarked: ${existing.label}`)
      return
    }
    const next: BookBookmark = {
      id: `bm-${Date.now()}`,
      chapterIndex: currentPage,
      ...(!pageOnly ? { paragraphIndex } : {}),
      label: pageOnly ? `Page ${currentPage + 1}` : `Section ${currentPage + 1}, paragraph ${paragraphIndex + 1}: ${activeChapter!.title.slice(0, 40)}`,
      createdAt: new Date().toISOString(),
    }
    const updated = [...bookmarks, next]
    setBookmarks(updated)
    setReaderStatus(pageOnly ? `Bookmarked Page ${currentPage + 1}` : `Bookmarked Section ${currentPage + 1}, paragraph ${paragraphIndex + 1}`)
  }

  const removeBookmark = (id: string) => {
    setBookmarks((prev) => prev.filter((b) => b.id !== id))
  }

  const goToSection = (index: number) => {
    setCurrentPage(index)
    setParagraphIndex(0)
    if (readingMode === 'continuous' && !pageOnly) chapterRefs.current[index]?.scrollIntoView?.({ block: 'start' })
    else if (!isPdfMode && contentRef.current) contentRef.current.scrollTop = 0
  }

  const goToSearchResult = (chapterIndex: number, paragraphIndex: number) => {
    setShowToc(false)
    if (chapterIndex === currentPage) {
      setParagraphIndex(paragraphIndex)
      if (readingMode !== 'continuous' && contentRef.current) contentRef.current.scrollTop = 0
      chapterRefs.current[chapterIndex]?.querySelector<HTMLElement>(`[data-reader-paragraph-index="${paragraphIndex}"]`)?.scrollIntoView?.({ block: 'start' })
      return
    }
    restorePositionRef.current = { chapterIndex, paragraphIndex, exactParagraph: true }
    setCurrentPage(chapterIndex)
    setParagraphIndex(paragraphIndex)
  }

  const handleReaderScroll = () => {
    const content = contentRef.current
    if (!content || pageOnly) return
    const threshold = content.getBoundingClientRect().top + 24
    const index = readingMode === 'continuous'
      ? chapterRefs.current.findIndex((chapter) => chapter && chapter.getBoundingClientRect().bottom > threshold)
      : currentPage
    if (index < 0) return
    if (readingMode === 'continuous') setCurrentPage((page) => page === index ? page : index)
    const paragraphs = chapterRefs.current[index]?.querySelectorAll<HTMLElement>('[data-reader-paragraph-index]')
    const visibleParagraph = Array.from(paragraphs ?? []).findIndex((paragraph) => paragraph.getBoundingClientRect().bottom > threshold)
    setParagraphIndex(visibleParagraph < 0 ? Math.max(0, (paragraphs?.length ?? 1) - 1) : visibleParagraph)
  }

  const renderChapter = (chapter: BookChapter, index: number) => (
    <article
      key={index}
      ref={(element) => { chapterRefs.current[index] = element }}
      aria-current={index === currentPage ? 'page' : undefined}
      className={`book-reader-page font-${fontFamily}`}
      style={{ fontSize: `${fontSize}px`, lineHeight, maxWidth: `${measure === 'narrow' ? 560 : measure === 'wide' ? 840 : 680}px` }}
    >
      <header className="book-reader-page-header">
        <h2 className="book-reader-chapter-title">{chapter.title}</h2>
        {chapter.subtitle && <div className="book-reader-chapter-sub">{chapter.subtitle}</div>}
      </header>
      <div className="book-reader-text">
        {chapter.illustrations?.filter((illustration) => illustration.afterParagraph === 0).map((illustration, imageIndex) => (
          <figure className="book-reader-illustration" key={`before-${imageIndex}`}>
            <img src={illustration.src} alt={illustration.alt} loading="lazy" />
          </figure>
        ))}
        {chapter.content.map((paragraph, paragraphIndex) => (
          <Fragment key={paragraphIndex}>
            <p data-reader-paragraph-index={paragraphIndex}>{paragraph}</p>
            {chapter.illustrations?.filter((illustration) => illustration.afterParagraph === paragraphIndex + 1).map((illustration, imageIndex) => (
              <figure className="book-reader-illustration" key={`after-${paragraphIndex}-${imageIndex}`}>
                <img src={illustration.src} alt={illustration.alt} loading="lazy" />
              </figure>
            ))}
          </Fragment>
        ))}
      </div>
    </article>
  )

  const toggleFullscreen = async () => {
    // The Fullscreen API rejects a dialog element. Keep the native modal
    // responsible for focus, and request fullscreen on its content surface.
    const surface = readerSurfaceRef.current
    if (!surface) return
    try {
      if (document.fullscreenElement === surface) await document.exitFullscreen()
      else if (typeof surface.requestFullscreen === 'function') await surface.requestFullscreen()
      else setReaderStatus('Fullscreen is not supported in this view.')
    } catch {
      setReaderStatus('Fullscreen could not be changed in this view.')
    }
  }

  const closeReader = () => {
    localFileGeneration.current += 1
    const surface = readerSurfaceRef.current
    if (surface && document.fullscreenElement === surface) void document.exitFullscreen?.().catch(() => {}).finally(onClose)
    else onClose()
  }

  if (!isOpen) return null

  return (
    <dialog
      ref={dialogRef}
      className={`book-reader-overlay theme-${theme}`}
      aria-label={`Reading: ${effectiveTitle}`}
      onKeyDown={handleReaderKeyDown}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        closeReader()
      }}
    >
      <div ref={readerSurfaceRef} className="book-reader-surface">
      <input
        ref={fileInputRef}
        type="file"
        accept=".cbz,.epub,.pdf,.txt,.md,.html,.xhtml,.htm"
        style={{ display: 'none' }}
        onChange={handleOpenLocalFile}
      />

      <header className="book-reader-header">
        <div className="book-reader-title-group">
          <Icon name="book" size={20} />
          <div>
            <div className="book-reader-book-title">{effectiveTitle}</div>
            <div className="book-reader-author">
              {effectiveAuthor} ({loadedBook ? loadedBook.format.toUpperCase() : sourceName})
            </div>
          </div>
        </div>

        <div className="book-reader-controls">
          <button
            type="button"
            className="book-reader-tool-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={loadingFile}
            title="Open a local CBZ, EPUB, PDF, TXT, Markdown, or HTML file"
          >
            <Icon name="folder" size={15} />
            <span>{loadingFile ? 'Opening...' : 'Open Local Book'}</span>
          </button>

          {effectiveChapters.length > 0 && !isPdfMode && (
            <>
              <button
                type="button"
                className={`book-reader-tool-btn ${showToc ? 'is-active' : ''}`} data-tour="reader-contents"
                onClick={() => setShowToc((v) => !v)}
                aria-expanded={showToc}
                title={isComicMode ? 'Comic pages and bookmarks' : 'Table of contents and bookmarks'}
              >
                <Icon name="library" size={15} />
                <span>{isComicMode ? 'Pages' : 'Contents'} ({effectiveChapters.length})</span>
              </button>

              {!isComicMode && <button
                type="button"
                className={`book-reader-tool-btn ${showSettings ? 'is-active' : ''}`}
                onClick={() => setShowSettings(!showSettings)}
                aria-expanded={showSettings}
                title="Typography and appearance settings"
              >
                <Icon name="settings" size={15} />
                <span>Appearance</span>
              </button>}
            </>
          )}
          {isPdfMode && (
            <button
              type="button"
              className={`book-reader-tool-btn ${showToc ? 'is-active' : ''}`} data-tour="reader-contents"
              onClick={() => setShowToc((v) => !v)}
              aria-expanded={showToc}
              title="PDF bookmarks"
            >
              <Icon name="library" size={15} />
              <span>Bookmarks ({bookmarks.length})</span>
            </button>
          )}
          <button
            type="button"
            className="book-reader-tool-btn"
            onClick={() => void toggleFullscreen()}
            aria-pressed={readerFullscreen}
            aria-label={readerFullscreen ? 'Exit fullscreen reader' : 'Enter fullscreen reader'}
          >
            <Icon name={readerFullscreen ? 'minimize' : 'fullscreen'} size={16} className="book-reader-fullscreen-icon" />
            <span>{readerFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
          </button>
          {(isPdfMode || effectiveChapters.length > 0) && (
            <button
              type="button"
              className="book-reader-tool-btn"
              onClick={addBookmark}
              title={pageOnly ? 'Save bookmark for this page' : 'Save bookmark for this paragraph'}
            >
              <Icon name="bookmark" size={15} />
              <span>Bookmark</span>
            </button>
          )}

          <button
            type="button"
            className="book-reader-tool-btn"
            onClick={closeReader}
            aria-label="Close reader"
            title="Close reader (Esc)"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      </header>

      {shelfAdmission && loadedBook?.id === shelfAdmission.bookId && (
        <p className="book-reader-admission-notice" role="status">{shelfAdmission.message}</p>
      )}
      <div className="book-reader-status" role="status">{readerStatus}</div>
      {readerAppearance.error && <div className="book-reader-status">
        <span role="status">{readerAppearance.error}</span>{' '}
        <button type="button" className="book-reader-tool-btn" onClick={readerAppearance.reload}>Reload appearance</button>
      </div>}

      {showSettings && !pageOnly && (
        <section className="book-reader-settings-bar" aria-label="Reader appearance settings">
          <div className="book-setting-group">
            <span className="book-setting-label">Theme:</span>
            <div className="book-theme-options" role="radiogroup" aria-label="Reading theme">
              {(['dark', 'sepia', 'black', 'light'] as ReaderTheme[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`book-theme-swatch swatch-${t} ${theme === t ? 'is-active' : ''}`}
                  disabled={!readerAppearance.available}
                  onClick={() => setTheme(t)}
                  title={`${t} theme`}
                  aria-label={`${t} theme`}
                />
              ))}
            </div>
          </div>

          <div className="book-setting-group">
            <span className="book-setting-label">Font:</span>
            {(['serif', 'sans', 'mono'] as ReaderFont[]).map((f) => (
              <button
                key={f}
                type="button"
                className={`book-reader-tool-btn ${fontFamily === f ? 'is-active' : ''}`}
                disabled={!readerAppearance.available}
                onClick={() => setFontFamily(f)}
              >
                {f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>

          <div className="book-setting-group">
            <span className="book-setting-label">Size:</span>
            <button type="button" className="book-reader-tool-btn" disabled={!readerAppearance.available} onClick={() => setFontSize((s) => Math.max(14, s - 2))}>
              A-
            </button>
            <span style={{ minWidth: 32, textAlign: 'center', fontWeight: 600 }}>{fontSize}px</span>
            <button type="button" className="book-reader-tool-btn" disabled={!readerAppearance.available} onClick={() => setFontSize((s) => Math.min(28, s + 2))}>
              A+
            </button>
          </div>

          <div className="book-setting-group">
            <span className="book-setting-label">Spacing:</span>
            {[
              { label: 'Compact', val: 1.5 },
              { label: 'Normal', val: 1.75 },
              { label: 'Spacious', val: 2.0 },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                className={`book-reader-tool-btn ${lineHeight === opt.val ? 'is-active' : ''}`}
                disabled={!readerAppearance.available}
                onClick={() => setLineHeight(opt.val)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="book-setting-group" role="group" aria-label="Reading measure">
            <span className="book-setting-label">Measure:</span>
            {(['narrow', 'standard', 'wide'] as const).map((value) => (
              <button key={value} type="button" className={`book-reader-tool-btn ${measure === value ? 'is-active' : ''}`} disabled={!readerAppearance.available} onClick={() => setMeasure(value)} aria-pressed={measure === value}>
                {value.charAt(0).toUpperCase() + value.slice(1)}
              </button>
            ))}
          </div>

          <div className="book-setting-group" role="group" aria-label="Page margins">
            <span className="book-setting-label">Margins:</span>
            {(['compact', 'comfortable', 'wide'] as const).map((value) => (
              <button key={value} type="button" className={`book-reader-tool-btn ${margins === value ? 'is-active' : ''}`} disabled={!readerAppearance.available} onClick={() => setMargins(value)} aria-pressed={margins === value}>
                {value.charAt(0).toUpperCase() + value.slice(1)}
              </button>
            ))}
          </div>

          <div className="book-setting-group" role="group" aria-label="Reading flow">
            <span className="book-setting-label">Flow:</span>
            {(['paged', 'continuous'] as const).map((value) => (
              <button key={value} type="button" className={`book-reader-tool-btn ${readingMode === value ? 'is-active' : ''}`} disabled={!readerAppearance.available} onClick={() => setReadingMode(value)} aria-pressed={readingMode === value}>
                {value === 'paged' ? 'Paged' : 'Continuous'}
              </button>
            ))}
          </div>
        </section>
      )}

      {showToc && (isPdfMode || effectiveChapters.length > 0) && (
        <section
          className="book-reader-settings-bar"
          aria-label={isPdfMode ? 'PDF bookmarks' : isComicMode ? 'Comic pages and bookmarks' : 'Table of contents and bookmarks'}
          style={{ flexDirection: 'column', alignItems: 'stretch', gap: '10px', maxHeight: '220px', overflowY: 'auto' }}
        >
          {!pageOnly && <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span>Find in book</span>
            <input type="search" aria-label="Search this book" data-tour="reader-find" value={bookSearch} onChange={(event) => setBookSearch(event.target.value)} />
          </label>}
          {!pageOnly && searchTerm && visibleChapters.length === 0 && <p role="status">No matching sections in this book.</p>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {!isPdfMode && (isComicMode ? effectiveChapters.map((chapter, index) => ({ chapter, index, paragraphIndex: 0 })) : visibleChapters).map(({ chapter, index, paragraphIndex }) => (
              <button
                key={index}
                type="button"
                className={`book-reader-tool-btn ${index === currentPage ? 'is-active' : ''}`}
                onClick={() => {
                  if (isComicMode) {
                    goToSection(index)
                    setShowToc(false)
                    contentRef.current?.focus({ preventScroll: true })
                  } else goToSearchResult(index, paragraphIndex)
                }}
              >
                {isComicMode ? chapter.title : `${index + 1}. ${chapter.title}`}
              </button>
            ))}
          </div>
          {bookmarks.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
              <span className="book-setting-label">Bookmarks:</span>
              {bookmarks.map((bm) => (
                <span key={bm.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <button
                    type="button"
                    className="book-reader-tool-btn"
                    onClick={() => {
                      if (pageOnly) goToSection(bm.chapterIndex)
                      else goToSearchResult(bm.chapterIndex, bm.paragraphIndex ?? 0)
                      setShowToc(false)
                    }}
                  >
                    {bm.label}
                  </button>
                  <button
                    type="button"
                    className="book-reader-tool-btn"
                    onClick={() => removeBookmark(bm.id)}
                    aria-label={`Remove bookmark ${bm.label}`}
                  >
                    x
                  </button>
                </span>
              ))}
            </div>
          )}
          {isPdfMode && bookmarks.length === 0 && <p role="status">No bookmarks saved.</p>}
        </section>
      )}

      <div
        ref={contentRef}
        className={`book-reader-content-wrap margins-${margins}${readingMode === 'continuous' && !pageOnly ? ' is-continuous' : ''}`}
        role="region"
        aria-label="Reading content"
        tabIndex={0}
        onScroll={handleReaderScroll}
      >
        {loadError && (
          <div role="alert" style={{ maxWidth: '680px', margin: '16px auto', padding: '12px 16px', borderRadius: '8px', border: '1px solid var(--red, #d44)', color: 'var(--red, #f66)' }}>
            {loadError}
          </div>
        )}

        {isPdfMode && loadedBook?.pdfBytes ? (
          <PdfCanvasViewer
            bytes={loadedBook.pdfBytes}
            title={effectiveTitle}
            initialPage={currentPage}
            pageIndex={currentPage}
            onPageChange={(pageIdx, pdfTotal) => {
              setCurrentPage(pageIdx)
              setPdfPageCount(pdfTotal)
            }}
          />
        ) : isComicMode && activeChapter?.illustrations?.[0] ? (
          <ComicPage key={`${bookKey}:${currentPage}`} {...activeChapter.illustrations[0]} />
        ) : activeChapter ? readingMode === 'continuous' ? (
          effectiveChapters.map(renderChapter)
        ) : (
          renderChapter(activeChapter, currentPage)
        ) : (
          <div style={{ maxWidth: '560px', margin: '48px auto', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '14px', alignItems: 'center' }}>
            <Icon name="book" size={40} />
            <h2 style={{ margin: 0 }}>No Book File Loaded</h2>
            <p style={{ margin: 0, opacity: 0.8, lineHeight: 1.6 }}>
              This catalogue entry is a directory portal rather than an inline text file. Open a downloaded CBZ, EPUB, PDF, plain text, Markdown, or HTML file from your device to read it inside Kinora with saved progress and bookmarks.
            </p>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center', marginTop: '6px' }}>
              <button type="button" className="btn btn-primary" onClick={() => fileInputRef.current?.click()}>
                <Icon name="folder" size={16} />
                <span>Open Local Book (.cbz, .epub, .pdf, .txt)</span>
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setUseSamplePreview(true)}>
                <span>Preview Reader Typography</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {activeChapter && !isPdfMode && (
        <footer className="book-reader-footer">
          <button
            type="button"
            className="book-reader-tool-btn"
            onClick={() => goToSection(Math.max(0, currentPage - 1))}
            disabled={currentPage === 0}
            aria-label="Previous page"
          >
            <Icon name="left" size={16} />
            <span>Previous</span>
          </button>

          <div className="book-reader-page-info">
            <span>
              {isComicMode ? 'Page' : 'Section'} {currentPage + 1} of {totalPages} ({readingPercent}%)
            </span>
            <div className="book-reader-progress-bar" role="progressbar" aria-label="Reading progress" aria-valuenow={readingPercent} aria-valuemin={0} aria-valuemax={100}>
              <div className="book-reader-progress-fill" style={{ width: `${readingPercent}%` }} />
            </div>
          </div>

          <button
            type="button"
            className="book-reader-tool-btn"
            onClick={() => goToSection(Math.min(totalPages - 1, currentPage + 1))}
            disabled={currentPage === totalPages - 1}
            aria-label="Next page"
          >
            <span>Next</span>
            <Icon name="right" size={16} />
          </button>
        </footer>
      )}
      </div>
    </dialog>
  )
}
