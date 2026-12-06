import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { Icon } from '../components/Icon'
import { BookReaderModal } from '../components/BookReaderModal'
import { OpdsCatalogModal } from '../components/OpdsCatalogModal'
import { useToast } from '../components/Toast'
import { useProfiles } from '../state/profiles'
import { fetchOpdsCatalogue, type OpdsEntry, type OpdsCatalogConfig } from '../lib/opds'
import { getOpdsCatalogs, markOpdsCatalogValidated, removeOpdsCatalog, saveOpdsCatalog } from '../state/opdsCatalogs'
import {
  cacheBookFile,
  loadBookshelf,
  loadCachedBookFile,
  removeBookshelfEntry,
  saveBookshelfEntry,
  type BookshelfEntry,
} from '../state/bookshelf'
import { loadAllBookProgress, parseLocalBookFile, extractParagraphsFromHtml, parsePlainTextToChapters, type ParsedBook } from '../lib/bookParser'
import { fetchMetadata, inNativeShell, startDownload } from '../lib/native'
import { useStore } from '../state/store'

export function BooksScreen() {
  const toast = useToast()
  const store = useStore()
  const { activeProfile } = useProfiles()
  const profileId = activeProfile?.id ?? 'default'
  const [searchParams] = useSearchParams()
  const fromOnboarding = searchParams.get('onboarding') === 'books'
  const activeProfileIdRef = useRef(profileId)
  const setupProgressRef = useRef({ profileId: store.activeProfile.id, status: store.setupStatus, step: store.setupStep })
  const mountedRef = useRef(true)
  activeProfileIdRef.current = profileId
  setupProgressRef.current = { profileId: store.activeProfile.id, status: store.setupStatus, step: store.setupStep }
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [catalogs, setCatalogs] = useState<OpdsCatalogConfig[]>(() => getOpdsCatalogs())
  const [selectedCatalogId, setSelectedCatalogId] = useState<string>(() => catalogs[0]?.id ?? '')
  const [opdsBooks, setOpdsBooks] = useState<OpdsEntry[]>([])
  const [opdsFeedTitle, setOpdsFeedTitle] = useState<string>('')
  const [opdsLoading, setOpdsLoading] = useState(false)
  const [opdsError, setOpdsError] = useState<string | null>(null)
  const [opdsOpen, setOpdsOpen] = useState(false)
  const [opdsModalOpen, setOpdsModalOpen] = useState(false)

  const [newCatalogName, setNewCatalogName] = useState('')
  const [newCatalogUrl, setNewCatalogUrl] = useState('')

  const [readerOpen, setReaderOpen] = useState(false)
  const [activeBook, setActiveBook] = useState<ParsedBook | null>(null)
  const [bookshelf, setBookshelf] = useState<BookshelfEntry[]>(() => loadBookshelf(profileId))

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const completeOnboardingStep = (requestProfileId: string) => {
    const current = setupProgressRef.current
    if (fromOnboarding && mountedRef.current && current.profileId === requestProfileId && current.status === 'paused' && current.step === 'books') {
      store.saveSetupStep('done', { completed: 'books' })
    }
  }

  useEffect(() => {
    setBookshelf(loadBookshelf(profileId))
  }, [profileId])

  const recentProgress = Object.values(loadAllBookProgress(profileId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 4)

  const handleOpenLocalBook = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const requestProfileId = profileId
    try {
      const parsed = await parseLocalBookFile(file)
      if (activeProfileIdRef.current !== requestProfileId) return
      const cached = await cacheBookFile(parsed.id, file, requestProfileId)
      const now = new Date().toISOString()
      saveBookshelfEntry({
        id: parsed.id,
        title: parsed.title,
        author: parsed.author,
        format: parsed.format,
        addedAt: now,
        lastOpenedAt: now,
        fileName: file.name,
        hasCachedFile: cached,
      }, requestProfileId)
      const persisted = loadBookshelf(requestProfileId).some((entry) => entry.id === parsed.id)
      if (activeProfileIdRef.current !== requestProfileId || !mountedRef.current) return
      setBookshelf(loadBookshelf(requestProfileId))
      setActiveBook(parsed)
      setReaderOpen(true)
      if (persisted) {
        completeOnboardingStep(requestProfileId)
        toast(`Opened "${parsed.title}"`)
      } else {
        toast(`Opened "${parsed.title}" for this session, but Kinora could not save it to this profile's bookshelf.`)
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to open book file.')
    }
  }

  const handleReopenBookshelfItem = async (entry: BookshelfEntry) => {
    if (entry.hasCachedFile) {
      const cachedFile = await loadCachedBookFile(entry.id, profileId)
      if (cachedFile) {
        try {
          const parsed = await parseLocalBookFile(cachedFile)
          setBookshelf(saveBookshelfEntry({ ...entry, lastOpenedAt: new Date().toISOString() }, profileId))
          setActiveBook(parsed)
          setReaderOpen(true)
          return
        } catch {
          // Fall through to file picker prompt
        }
      }
    }
    toast(`Select "${entry.fileName || entry.title}" to resume reading.`)
    fileInputRef.current?.click()
  }

  const handleBrowseOpds = async (catalog?: OpdsCatalogConfig): Promise<boolean> => {
    const target = catalog ?? catalogs.find((c) => c.id === selectedCatalogId) ?? catalogs[0]
    if (!target) return false
    setSelectedCatalogId(target.id)
    setOpdsOpen(true)
    setOpdsLoading(true)
    setOpdsError(null)
    try {
      const feed = await fetchOpdsCatalogue(target.url)
      setOpdsFeedTitle(feed.title || target.name)
      setOpdsBooks(feed.entries)
      if (feed.entries.length === 0) {
        setOpdsError('Catalogue loaded, but no book entries were found at this feed level.')
      }
      if (!target.isDefault) {
        if (!markOpdsCatalogValidated(target.id)) {
          setOpdsError('Catalogue loaded, but Kinora could not save its verified status. Check available storage and try again.')
          return false
        }
        completeOnboardingStep(profileId)
      }
      return true
    } catch (err) {
      setOpdsBooks([])
      setOpdsError(err instanceof Error ? err.message : 'Could not fetch OPDS catalogue.')
      return false
    } finally {
      setOpdsLoading(false)
    }
  }

  const handleAddOpdsCatalog = (e: React.FormEvent) => {
    e.preventDefault()
    const url = newCatalogUrl.trim()
    const name = newCatalogName.trim() || url
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      toast('OPDS catalogue address must start with http:// or https://')
      return
    }
    const created: OpdsCatalogConfig = {
      id: `opds-custom-${Date.now()}`,
      name,
      url,
      icon: 'book',
      isDefault: false,
    }
    if (!saveOpdsCatalog(created)) {
      toast('Kinora could not save this OPDS catalogue. Check available storage and try again.')
      return
    }
    setCatalogs(getOpdsCatalogs())
    setNewCatalogName('')
    setNewCatalogUrl('')
    void handleBrowseOpds(created).then((connected) => {
      toast(connected ? `Added and connected OPDS catalogue: ${name}` : `Saved OPDS catalogue: ${name}. Connection could not be confirmed yet.`)
    })
  }

  const customHero = (
    <div className="media-hero-banner books-hero">
      <input
        ref={fileInputRef}
        type="file"
        accept=".epub,.pdf,.txt,.md,.html,.xhtml,.htm"
        style={{ display: 'none' }}
        onChange={handleOpenLocalBook}
      />
      <div className="media-hero-content">
        {fromOnboarding && <Link className="btn btn-secondary btn-small" to="/setup">{store.setupCompletedSteps.includes('books') ? 'Return to setup review' : 'Return to setup'}</Link>}
        <span className="media-hero-kicker">DIGITAL LIBRARIES &amp; LITERATURE</span>
        <h2 className="media-hero-title">Books, Ebooks &amp; Reading</h2>
        <p className="media-hero-subtitle">
          Read local EPUB, PDF, text, and HTML books with saved progress and bookmarks, or browse open OPDS catalogues through Kinora's guarded feed fetcher.
        </p>
        {!inNativeShell() && <p className="muted" role="note">Browser preview cannot fetch OPDS catalogue addresses. Catalogue browsing is available in the Kinora desktop app.</p>}

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '14px' }}>
          <button
            type="button"
            className="btn btn-primary btn-small"
            onClick={() => fileInputRef.current?.click()}
            data-tour="book-open"
          >
            <Icon name="folder" size={15} />
            <span>Open a local book</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => setOpdsModalOpen(true)}
          >
            <Icon name="library" size={15} />
            <span>Browse OPDS Catalogues</span>
          </button>
        </div>

        {recentProgress.length > 0 && (
          <div style={{ marginTop: '12px', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.8125rem', color: 'var(--text-2)' }}>
            <span>Reading progress:</span>
            {recentProgress.map((item) => {
              const shelfHit = bookshelf.find((b) => b.title.toLowerCase() === item.title.toLowerCase())
              return (
                <button
                  key={item.bookKey}
                  type="button"
                  className="btn btn-secondary btn-small"
                  style={{ padding: '3px 9px', fontSize: '0.78rem' }}
                  onClick={() => {
                    if (shelfHit) {
                      void handleReopenBookshelfItem(shelfHit)
                    } else {
                      toast(`Re-open "${item.title}" to resume at ${item.percent}%`)
                      fileInputRef.current?.click()
                    }
                  }}
                >
                  {item.title} ({item.percent}%)
                </button>
              )
            })}
          </div>
        )}

        {bookshelf.length > 0 && (
          <div style={{ marginTop: '12px', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.8125rem', color: 'var(--text-2)' }}>
            <span>My Bookshelf ({bookshelf.length}):</span>
            {bookshelf.slice(0, 8).map((entry) => (
              <span key={entry.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() => void handleReopenBookshelfItem(entry)}
                >
                  {entry.title} ({entry.format.toUpperCase()})
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  aria-label={`Remove ${entry.title} from bookshelf`}
                  onClick={() => {
                    setBookshelf(removeBookshelfEntry(entry.id, profileId))
                    toast(`Removed "${entry.title}" from bookshelf`)
                  }}
                >
                  x
                </button>
              </span>
            ))}
          </div>
        )}

        {opdsOpen && (
          <div style={{ marginTop: '16px', padding: '14px', borderRadius: '10px', background: 'var(--surface)', border: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '10px' }}>
              {catalogs.map((cat) => (
                <div key={cat.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <button
                    type="button"
                    className={`btn btn-small ${selectedCatalogId === cat.id ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => void handleBrowseOpds(cat)}
                  >
                    {cat.name}
                  </button>
                  {!cat.isDefault && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      aria-label={`Remove ${cat.name}`}
                      onClick={() => {
                        removeOpdsCatalog(cat.id)
                        setCatalogs(getOpdsCatalogs())
                      }}
                    >
                      x
                    </button>
                  )}
                </div>
              ))}
            </div>

            <form onSubmit={handleAddOpdsCatalog} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
              <input
                type="text"
                className="input-text"
                placeholder="Catalogue name"
                value={newCatalogName}
                onChange={(e) => setNewCatalogName(e.target.value)}
                style={{ width: '180px', padding: '5px 8px', fontSize: '0.8125rem' }}
              />
              <input
                type="url"
                className="input-text"
                placeholder="https://example.org/opds/feed.xml"
                value={newCatalogUrl}
                onChange={(e) => setNewCatalogUrl(e.target.value)}
                style={{ flex: 1, minWidth: '220px', padding: '5px 8px', fontSize: '0.8125rem' }}
              />
              <button type="submit" className="btn btn-secondary btn-small">
                Add OPDS Feed
              </button>
            </form>

            {opdsLoading && <p className="muted" style={{ margin: '8px 0' }}>Loading OPDS catalogue...</p>}
            {opdsError && <p style={{ margin: '8px 0', color: 'var(--bad)', fontSize: '0.875rem' }}>{opdsError}</p>}

            {!opdsLoading && opdsBooks.length > 0 && (
              <div>
                <div style={{ fontSize: '0.8125rem', color: 'var(--text-2)', marginBottom: '8px' }}>
                  {opdsFeedTitle}: {opdsBooks.length} entries
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '10px', maxHeight: '280px', overflowY: 'auto' }}>
                  {opdsBooks.slice(0, 24).map((book) => {
                    const epubOrPdf = book.acquisitionLinks.find((l) => (l.type ?? '').includes('epub') || (l.type ?? '').includes('pdf')) ?? book.acquisitionLinks[0]
                    const formatLabel = book.supportedFormats[0]?.toUpperCase() || epubOrPdf?.title || 'Download'
                    return (
                      <div key={book.id} style={{ padding: '10px', borderRadius: '8px', background: 'var(--surface-2)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <strong style={{ fontSize: '0.875rem' }}>{book.title}</strong>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-3)' }}>{book.authors.join(', ') || 'Unknown Author'}</span>
                        {epubOrPdf && (
                          <button
                            type="button"
                            className="text-link"
                            style={{ fontSize: '0.75rem', marginTop: '4px', textAlign: 'left', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                            onClick={async () => {
                              const lowerType = (epubOrPdf.type || '').toLowerCase()
                              const lowerHref = epubOrPdf.href.split('?')[0]?.toLowerCase() ?? ''
                              const isHtml = lowerType.includes('html') || lowerHref.endsWith('.html') || lowerHref.endsWith('.htm')
                              const isPlain = lowerType.includes('text/plain') || lowerHref.endsWith('.txt') || lowerHref.endsWith('.md')
                              if (isHtml || isPlain) {
                                try {
                                  const raw = await fetchMetadata(epubOrPdf.href)
                                  if (raw && raw.trim()) {
                                    const chapters = isHtml
                                      ? (() => {
                                          const p = extractParagraphsFromHtml(raw)
                                          return p.paragraphs.length > 0
                                            ? [{ title: p.title || book.title, content: p.paragraphs }]
                                            : parsePlainTextToChapters(raw, book.title)
                                        })()
                                      : parsePlainTextToChapters(raw, book.title)
                                    if (chapters.length > 0) {
                                      setActiveBook({
                                        id: `opds-${book.id}`,
                                        title: book.title,
                                        author: book.authors.join(', ') || 'OPDS Catalogue',
                                        format: isHtml ? 'html' : 'txt',
                                        chapters,
                                      })
                                      setReaderOpen(true)
                                      return
                                    }
                                  }
                                } catch {
                                  // Fallback below
                                }
                              }
                              if (inNativeShell()) {
                                const ext = lowerType.includes('pdf') || lowerHref.endsWith('.pdf') ? 'pdf' : 'epub'
                                try {
                                  const item = await startDownload(epubOrPdf.href, book.title, 'book', ext, book.coverUrl ?? null)
                                  if (item) {
                                    toast(`Download started: ${book.title}`, {
                                      label: 'View Downloads',
                                      run: () => window.dispatchEvent(new CustomEvent('kinora:open-downloads')),
                                    })
                                    return
                                  }
                                } catch (err) {
                                  toast(err instanceof Error ? err.message : `Could not download ${book.title}.`)
                                  return
                                }
                              }
                              window.open(epubOrPdf.href, '_blank', 'noopener,noreferrer')
                            }}
                          >
                            Acquire ({formatLabel})
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )

  return (
    <>
      <MediaCategoryPage categoryId="books" customBannerHero={customHero} cardVariant="compact" />
      <BookReaderModal
        isOpen={readerOpen}
        onClose={() => setReaderOpen(false)}
        title={activeBook?.title ?? 'Book Reader'}
        author={activeBook?.author}
        sourceName="Local Book"
        initialBook={activeBook}
      />
      <OpdsCatalogModal
        open={opdsModalOpen}
        onCatalogConnected={() => completeOnboardingStep(profileId)}
        onClose={() => {
          setOpdsModalOpen(false)
          setCatalogs(getOpdsCatalogs())
        }}
        onOpenBook={(book) => {
          setActiveBook(book)
          setReaderOpen(true)
        }}
      />
    </>
  )
}
