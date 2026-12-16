import { useTrackedDownloadAdmission } from '../components/useTrackedDownloadAdmission'
import { nextOnboardingWorkflowStep } from '../lib/onboardingWorkflow'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { Icon } from '../components/Icon'
import { Art } from '../components/ui'
import { BookReaderModal } from '../components/BookReaderModal'
import { OpdsCatalogModal } from '../components/OpdsCatalogModal'
import { useToast } from '../components/Toast'
import { useProfiles } from '../state/profiles'
import { fetchOpdsCatalogue, opdsAcquisitionNotice, type OpdsEntry, type OpdsCatalogConfig } from '../lib/opds'
import { readOpdsTextEdition, type OpdsEditionSource } from '../lib/opds/textEdition'
import { getOpdsCatalogs, markOpdsCatalogValidated, removeOpdsCatalog, saveOpdsCatalog } from '../state/opdsCatalogs'
import { MAX_BOOK_FILE_BYTES } from '../lib/bookLimits'
import {
  cacheBookFile,
  loadBookshelf,
  loadCachedBookFile,
  removeBookshelfEntry,
  saveBookshelfEntry,
  type BookshelfEntry,
} from '../state/bookshelf'
import { cachedFileMatchesEdition, loadAllBookProgress, parseLocalBookFile, type ParsedBook } from '../lib/bookParser'
import { getDownloads, inNativeShell, type DownloadItem } from '../lib/native'
import { getOfflinePlaybackUrl, statusLabel } from '../lib/downloader'
import { useStore } from '../state/store'
import './Bookshelf.css'

const BOOKSHELF_PAGE_SIZE = 8

const sameBookTitle = (left: string, right: string) => left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase()

export function BooksScreen() {
  const startDownload = useTrackedDownloadAdmission()
  const toast = useToast()
  const store = useStore()
  const { activeProfile } = useProfiles()
  const profileId = activeProfile?.id ?? 'default'
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const fromOnboarding = searchParams.get('onboarding') === 'books'
  const activeProfileIdRef = useRef(profileId)
  const setupProgressRef = useRef({ profileId: store.activeProfile.id, status: store.setupStatus, step: store.setupStep, path: store.setupPath, interests: store.setupInterests })
  const mountedRef = useRef(true)
  activeProfileIdRef.current = profileId
  setupProgressRef.current = { profileId: store.activeProfile.id, status: store.setupStatus, step: store.setupStep, path: store.setupPath, interests: store.setupInterests }
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [catalogs, setCatalogs] = useState<OpdsCatalogConfig[]>(() => getOpdsCatalogs())
  const [selectedCatalogId, setSelectedCatalogId] = useState<string>(() => catalogs[0]?.id ?? '')
  const [opdsBooks, setOpdsBooks] = useState<OpdsEntry[]>([])
  const [inlineEditionSource, setInlineEditionSource] = useState<OpdsEditionSource | null>(null)
  const inlineFeedGeneration = useRef(0)
  const [opdsVisibleCount, setOpdsVisibleCount] = useState(24)
  const [opdsFeedTitle, setOpdsFeedTitle] = useState<string>('')
  const [opdsCurrentUrl, setOpdsCurrentUrl] = useState<string | null>(null)
  const [opdsNextPageUrl, setOpdsNextPageUrl] = useState<string | null>(null)
  const [opdsPrevPageUrl, setOpdsPrevPageUrl] = useState<string | null>(null)
  const [opdsLoading, setOpdsLoading] = useState(false)
  const [opdsError, setOpdsError] = useState<string | null>(null)
  const [opdsOpen, setOpdsOpen] = useState(false)
  const [opdsModalOpen, setOpdsModalOpen] = useState(false)

  const [newCatalogName, setNewCatalogName] = useState('')
  const [newCatalogUrl, setNewCatalogUrl] = useState('')

  const [readerOpen, setReaderOpen] = useState(false)
  const [activeBook, setActiveBook] = useState<ParsedBook | null>(null)
  const [readerProfileId, setReaderProfileId] = useState(profileId)
  const [bookshelf, setBookshelf] = useState<BookshelfEntry[]>(() => loadBookshelf(profileId))
  const [shelfQuery, setShelfQuery] = useState('')
  const [shelfLimit, setShelfLimit] = useState(BOOKSHELF_PAGE_SIZE)
  const shelfId = useId()
  const shelfSearch = useRef<HTMLInputElement | null>(null)
  const [shelfRevealId, setShelfRevealId] = useState<string | null>(null)
  const shelfReveal = useRef<HTMLButtonElement | null>(null)
  const shelfNeedle = shelfQuery.trim().toLocaleLowerCase()
  const visibleShelf = bookshelf.filter((entry) => !shelfNeedle ||
    [entry.title, entry.author, entry.series, entry.opdsCatalogueName, entry.format].some((value) => value?.toLocaleLowerCase().includes(shelfNeedle)))
  const shelfEditionLabels = useMemo(() => {
    const groups = new Map<string, BookshelfEntry[]>()
    for (const entry of bookshelf) {
      const key = JSON.stringify([entry.title.trim().toLocaleLowerCase(), entry.format, entry.opdsCatalogueName ?? ''])
      groups.set(key, [...(groups.get(key) ?? []), entry])
    }
    const labels = new Map<string, string>()
    for (const entries of groups.values()) {
      if (entries.length > 1) {
        entries.sort((a, b) => a.addedAt.localeCompare(b.addedAt) || a.id.localeCompare(b.id))
          .forEach((entry, index) => labels.set(entry.id, ` · Edition ${index + 1}`))
      }
    }
    return labels
  }, [bookshelf])
  const [unavailableBookIds, setUnavailableBookIds] = useState<string[]>([])
  const [unreadableBookIds, setUnreadableBookIds] = useState<string[]>([])
  const recoveryTargetRef = useRef<{ entry: BookshelfEntry; profileId: string } | null>(null)
  const openedBookQueryRef = useRef<string | null>(null)
  const readerOpenGeneration = useRef(0)

  // Local files, existing shelf entries and downloaded editions compete for one Reader.
  const beginReaderOpen = () => {
    const requestProfileId = profileId
    const generation = ++readerOpenGeneration.current
    return {
      requestProfileId,
      isCurrent: () => generation === readerOpenGeneration.current &&
        activeProfileIdRef.current === requestProfileId && mountedRef.current,
    }
  }

  const openReader = (book: ParsedBook) => {
    setReaderProfileId(profileId)
    setActiveBook(book)
    setReaderOpen(true)
  }

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const completeOnboardingStep = (requestProfileId: string) => {
    const current = setupProgressRef.current
    if (fromOnboarding && mountedRef.current && current.profileId === requestProfileId && current.status === 'paused' && current.step === 'books') {
      store.saveSetupStep(nextOnboardingWorkflowStep(current.path, current.interests, current.step), { completed: 'books' })
    }
  }

  useEffect(() => {
    readerOpenGeneration.current += 1
    setBookshelf(loadBookshelf(profileId))
    setShelfQuery('')
    setShelfLimit(BOOKSHELF_PAGE_SIZE)
    setShelfRevealId(null)
    setUnavailableBookIds([])
    setUnreadableBookIds([])
    recoveryTargetRef.current = null
    setReaderOpen(false)
    setActiveBook(null)
    setReaderProfileId(profileId)
  }, [profileId])

  useEffect(() => {
    if (shelfRevealId) {
      shelfReveal.current?.focus()
      setShelfRevealId(null)
    }
  }, [shelfRevealId])

  const recentProgress = Object.values(loadAllBookProgress(profileId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 4)

  const handleOpenLocalBook = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const { requestProfileId, isCurrent } = beginReaderOpen()
    const recovery = recoveryTargetRef.current
    recoveryTargetRef.current = null
    try {
      const parsed = await parseLocalBookFile(file)
      if (!isCurrent()) return
      const recoveryEntry = recovery?.profileId === requestProfileId ? recovery.entry : null
      const isContentKey = /^(?:epub|pdf|txt|html|md|cbz):v2:[0-9a-f]{64}$/.test(recoveryEntry?.id ?? '')
      if (recoveryEntry && (isContentKey ? recoveryEntry.id !== parsed.id : !sameBookTitle(recoveryEntry.title, parsed.title))) {
        toast(`That file does not match "${recoveryEntry.title}". Choose the matching book to restore its saved progress.`)
        return
      }
      const existing = loadBookshelf(requestProfileId)
      let previous = recoveryEntry ?? existing.find((entry) => entry.id === parsed.id)
      // Recover an older id only if we can verify an exact existing copy. A
      // same-title legacy entry with a missing or different file stays untouched.
      if (!previous && parsed.legacyLocalId) {
        const legacy = existing.find((entry) => entry.id === parsed.legacyLocalId && entry.hasCachedFile)
        if (legacy) {
          const priorFile = await loadCachedBookFile(legacy.id, requestProfileId)
          if (priorFile && await cachedFileMatchesEdition(priorFile, parsed)) previous = legacy
        }
      }
      if (!isCurrent()) return
      const openedBook = previous ? { ...parsed, id: previous.id } : parsed
      const cached = await cacheBookFile(openedBook.id, file, requestProfileId)
      if (!isCurrent()) return
      const now = new Date().toISOString()
      saveBookshelfEntry({
        id: openedBook.id,
        title: openedBook.title,
        author: openedBook.author,
        series: openedBook.series ?? previous?.series,
        shelfCover: openedBook.shelfCover ?? previous?.shelfCover,
        format: openedBook.format,
        addedAt: previous?.addedAt ?? now,
        lastOpenedAt: now,
        fileName: file.name,
        hasCachedFile: cached,
      }, requestProfileId)
      const persisted = loadBookshelf(requestProfileId).some((entry) => entry.id === openedBook.id)
      if (!isCurrent()) return
      setBookshelf(loadBookshelf(requestProfileId))
      setUnavailableBookIds((ids) => ids.filter((id) => id !== openedBook.id))
      setUnreadableBookIds((ids) => ids.filter((id) => id !== openedBook.id))
      openReader(openedBook)
      if (persisted) {
        completeOnboardingStep(requestProfileId)
        toast(recoveryEntry
          ? `Restored "${openedBook.title}" and kept this profile's reading progress.`
          : `Opened "${openedBook.title}"`)
      } else {
        toast(`Opened "${openedBook.title}" for this session, but Kinora could not save it to this profile's bookshelf.`)
      }
    } catch (err) {
      if (isCurrent()) toast(err instanceof Error ? err.message : 'Failed to open book file.')
    }
  }

  const handleReopenBookshelfItem = async (entry: BookshelfEntry) => {
    const { requestProfileId, isCurrent } = beginReaderOpen()
    let parseFailed = false
    try {
      const cachedFile = entry.hasCachedFile ? await loadCachedBookFile(entry.id, requestProfileId) : null
      if (!isCurrent()) return
      let downloadItem: DownloadItem | null | undefined
      if (!cachedFile && entry.downloadId) {
        try {
          downloadItem = (await getDownloads(true)).find((download) => download.id === entry.downloadId) ?? null
        } catch {
          if (!isCurrent()) return
          toast(`Could not check the download for "${entry.title}". Open Downloads to try again.`, {
            label: 'View Downloads',
            run: () => window.dispatchEvent(new CustomEvent('kinora:open-downloads')),
          })
          return
        }
        if (!isCurrent()) return
        if (downloadItem && downloadItem.kind === 'book' && downloadItem.status !== 'completed') {
          const status = statusLabel(downloadItem.status).toLowerCase()
          toast(`"${entry.title}" is ${status}. View Downloads to check its progress.`, {
            label: 'View Downloads',
            run: () => window.dispatchEvent(new CustomEvent('kinora:open-downloads')),
          })
          return
        }
      }
      const downloaded = !cachedFile && entry.downloadId ? await loadDownloadedBookFile(entry.downloadId, downloadItem) : null
      if (!isCurrent()) return
      const file = cachedFile ?? downloaded?.file ?? null
      if (file) {
        let parsed: ParsedBook
        try {
          parsed = await parseLocalBookFile(file)
        } catch {
          parseFailed = true
          throw new Error('Saved book file could not be read.')
        }
        if (!isCurrent()) return
        const hasCachedFile = Boolean(cachedFile) || await cacheBookFile(entry.id, file, requestProfileId)
        if (!isCurrent()) return
        const saved = saveBookshelfEntry({ ...entry, series: parsed.series ?? entry.series, shelfCover: parsed.shelfCover ?? entry.shelfCover, hasCachedFile, lastOpenedAt: new Date().toISOString() }, requestProfileId)
        setBookshelf(saved)
        openReader({ ...parsed, id: entry.id, title: entry.title, author: entry.author })
        setUnavailableBookIds((ids) => ids.filter((id) => id !== entry.id))
        setUnreadableBookIds((ids) => ids.filter((id) => id !== entry.id))
        return
      }
    } catch {
      // Keep the shelf entry and its progress available for recovery.
    }
    if (isCurrent()) {
      if (parseFailed) setUnreadableBookIds((ids) => ids.includes(entry.id) ? ids : [...ids, entry.id])
      recoveryTargetRef.current = { entry, profileId: requestProfileId }
      setUnavailableBookIds((ids) => ids.includes(entry.id) ? ids : [...ids, entry.id])
    }
  }

  const loadDownloadedBookFile = async (downloadId: string, knownItem?: DownloadItem | null): Promise<{ item: DownloadItem; file: File } | null> => {
    const item = knownItem === undefined ? (await getDownloads(true)).find((download) => download.id === downloadId) : knownItem
    if (!item || item.kind !== 'book' || item.status !== 'completed') return null
    const size = item.totalBytes || item.downloadedBytes
    if (!size || size > MAX_BOOK_FILE_BYTES) throw new Error('Only completed books up to 25 MiB can be opened in Kinora Reader.')
    const response = await fetch(getOfflinePlaybackUrl(item))
    if (!response.ok) throw new Error('The downloaded book file is unavailable.')
    const blob = await response.blob()
    if (blob.size > MAX_BOOK_FILE_BYTES) throw new Error('Only completed books up to 25 MiB can be opened in Kinora Reader.')
    return { item, file: new File([blob], `${item.title}.${item.extension}`) }
  }

  const handleOpenDownloadedBook = async (downloadId: string) => {
    const { requestProfileId, isCurrent } = beginReaderOpen()
    try {
      const downloaded = await loadDownloadedBookFile(downloadId)
      if (!isCurrent()) return
      if (!downloaded) throw new Error('This completed book download is no longer available.')
      const { item, file } = downloaded
      const parsed = await parseLocalBookFile(file)
      if (!isCurrent()) return
      const existing = loadBookshelf(requestProfileId)
      const recoveryEntry = existing.find((entry) => entry.id === `download:${item.id}` || entry.downloadId === item.id)
      const id = recoveryEntry?.id ?? `download:${item.id}`
      const cached = await cacheBookFile(id, file, requestProfileId)
      if (!isCurrent()) return
      const now = new Date().toISOString()
      saveBookshelfEntry({
        id,
        title: parsed.title,
        author: parsed.author,
        series: parsed.series ?? recoveryEntry?.series,
        shelfCover: parsed.shelfCover ?? recoveryEntry?.shelfCover,
        format: parsed.format,
        addedAt: recoveryEntry?.addedAt ?? now,
        lastOpenedAt: now,
        fileName: file.name,
        hasCachedFile: cached,
        downloadId: item.id,
      }, requestProfileId)
      const shelfSaved = loadBookshelf(requestProfileId).some((entry) => entry.id === id && entry.downloadId === item.id)
      if (!isCurrent()) return
      setBookshelf(loadBookshelf(requestProfileId))
      setUnavailableBookIds((ids) => ids.filter((entryId) => entryId !== id))
      setUnreadableBookIds((ids) => ids.filter((entryId) => entryId !== id))
      openReader({ ...parsed, id })
      toast(shelfSaved
        ? `Opened "${parsed.title}" and saved it to this profile's bookshelf.`
        : `Opened "${parsed.title}" for this session, but Kinora could not save it to this profile's bookshelf.`)
    } catch (err) {
      if (isCurrent()) {
        toast(err instanceof Error ? err.message : 'Could not open the downloaded book.')
      }
    }
  }

  useEffect(() => {
    const state = location.state as { bookDownloadId?: unknown } | null
    if (typeof state?.bookDownloadId !== 'string') return
    void handleOpenDownloadedBook(state.bookDownloadId)
    navigate(location.pathname, { replace: true, state: null })
  }, [location.key])

  useEffect(() => {
    const id = searchParams.get('open')
    if (!id) {
      openedBookQueryRef.current = null
      return
    }
    if (openedBookQueryRef.current === id) return
    const entry = loadBookshelf(profileId).find((book) => book.id === id)
    if (!entry) return
    openedBookQueryRef.current = id
    void handleReopenBookshelfItem(entry)
    const next = new URLSearchParams(searchParams)
    next.delete('open')
    setSearchParams(next, { replace: true })
  }, [profileId, searchParams, setSearchParams])

  const handleOpenOpdsBook = async (book: ParsedBook, sourceFile?: File, catalogueName?: string) => {
    const { requestProfileId, isCurrent } = beginReaderOpen()
    if (!isCurrent()) return
    const recovery = recoveryTargetRef.current
    recoveryTargetRef.current = null
    const recoveryEntry = recovery?.profileId === requestProfileId && recovery.entry.id === book.id
      ? recovery.entry
      : loadBookshelf(requestProfileId).find((entry) => entry.id === book.id)
    const openedBook = recoveryEntry ? { ...book, id: recoveryEntry.id } : book
    const hasCachedFile = sourceFile ? await cacheBookFile(openedBook.id, sourceFile, requestProfileId) : false
    if (!isCurrent()) return
    const now = new Date().toISOString()
    saveBookshelfEntry({
      id: openedBook.id,
      title: openedBook.title,
      author: openedBook.author,
      series: openedBook.series ?? recoveryEntry?.series,
      shelfCover: openedBook.shelfCover ?? recoveryEntry?.shelfCover,
      format: openedBook.format,
      addedAt: recoveryEntry?.addedAt ?? now,
      lastOpenedAt: now,
      fileName: sourceFile?.name,
      hasCachedFile,
      opdsCatalogueName: catalogueName ?? recoveryEntry?.opdsCatalogueName,
    }, requestProfileId)
    const persisted = loadBookshelf(requestProfileId).some((entry) => entry.id === openedBook.id)
    if (!isCurrent()) return
    setBookshelf(loadBookshelf(requestProfileId))
    setUnavailableBookIds((ids) => ids.filter((id) => id !== openedBook.id))
    setUnreadableBookIds((ids) => ids.filter((id) => id !== openedBook.id))
    openReader(openedBook)
    toast(persisted
      ? hasCachedFile
        ? recoveryEntry
          ? `Restored "${openedBook.title}" and kept this profile's reading progress.`
          : `Opened "${openedBook.title}" and saved it to this profile's bookshelf.`
        : `Opened "${openedBook.title}", but its file could not be cached for offline reopening. Its reading progress remains saved to this profile.`
      : `Opened "${openedBook.title}" for this session, but Kinora could not save it to this profile's bookshelf.`)
  }

  const recordOpdsDownload = (entry: OpdsEntry, item: DownloadItem) => {
    const requestProfileId = profileId
    const id = `download:${item.id}`
    const existing = loadBookshelf(requestProfileId).find((book) => book.id === id)
    const now = new Date().toISOString()
    const next = saveBookshelfEntry({
      id,
      title: entry.title,
      author: entry.authors.join(', ') || 'Unknown Author',
      format: item.extension.replace(/^\./, '').toLowerCase() === 'pdf' ? 'pdf' : 'epub',
      addedAt: existing?.addedAt ?? now,
      lastOpenedAt: existing?.lastOpenedAt ?? now,
      hasCachedFile: existing?.hasCachedFile ?? false,
      downloadId: item.id,
    }, requestProfileId)
    if (activeProfileIdRef.current === requestProfileId) setBookshelf(next)
    if (!loadBookshelf(requestProfileId).some((book) => book.id === id && book.downloadId === item.id)) {
      toast(`Download started, but Kinora could not save "${entry.title}" to this profile's Bookshelf.`)
    }
  }

  const handleBrowseOpds = async (catalog?: OpdsCatalogConfig, pageUrl?: string): Promise<boolean> => {
    const target = catalog ?? catalogs.find((c) => c.id === selectedCatalogId) ?? catalogs[0]
    const requestUrl = pageUrl ?? target?.url
    if (!requestUrl) return false
    const generation = ++inlineFeedGeneration.current
    if (target) setSelectedCatalogId(target.id)
    setOpdsCurrentUrl(requestUrl)
    setOpdsOpen(true)
    setOpdsLoading(true)
    setOpdsError(null)
    try {
      const feed = await fetchOpdsCatalogue(requestUrl)
      if (generation !== inlineFeedGeneration.current) return false
      setInlineEditionSource({ url: target?.url ?? requestUrl, label: target?.name || feed.title || 'OPDS Catalogue' })
      setOpdsFeedTitle(feed.title || target?.name || 'OPDS Catalogue')
      setOpdsBooks(feed.entries)
      setOpdsVisibleCount(24)
      setOpdsNextPageUrl(feed.nextPageUrl ?? null)
      setOpdsPrevPageUrl(feed.prevPageUrl ?? null)
      if (feed.entries.length === 0) {
        setOpdsError('Catalogue loaded, but no book entries were found at this feed level.')
      }
      if (target && !target.isDefault) {
        if (!markOpdsCatalogValidated(target.id)) {
          setOpdsError('Catalogue loaded, but Kinora could not save its verified status. Check available storage and try again.')
          return false
        }
        completeOnboardingStep(profileId)
      }
      return true
    } catch (err) {
      if (generation !== inlineFeedGeneration.current) return false
      setInlineEditionSource(null)
      setOpdsBooks([])
      setOpdsNextPageUrl(null)
      setOpdsPrevPageUrl(null)
      setOpdsError(err instanceof Error ? err.message : 'Could not fetch OPDS catalogue.')
      return false
    } finally {
      if (generation === inlineFeedGeneration.current) setOpdsLoading(false)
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
        accept=".epub,.pdf,.txt,.md,.html,.xhtml,.htm,.cbz"
        style={{ display: 'none' }}
        onChange={handleOpenLocalBook}
      />
      <div className="media-hero-content">
        {fromOnboarding && <Link className="btn btn-secondary btn-small" to="/setup">{store.setupStep === 'done' ? 'Return to setup review' : 'Return to setup'}</Link>}
        <span className="media-hero-kicker">DIGITAL LIBRARIES &amp; LITERATURE</span>
        <h2 className="media-hero-title">Books, Ebooks &amp; Reading</h2>
        <p className="media-hero-subtitle">
          Read local EPUB, PDF, text, HTML, and CBZ books with saved progress and bookmarks, or browse open OPDS catalogues through Kinora's guarded feed fetcher.
        </p>
        {!inNativeShell() && <p className="muted" role="note">Browser preview cannot fetch OPDS catalogue addresses. Catalogue browsing is available in the Kinora desktop app.</p>}

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '14px' }}>
          <button
            type="button"
            className="btn btn-primary btn-small"
            onClick={() => {
              recoveryTargetRef.current = null
              fileInputRef.current?.click()
            }}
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
              const shelfHit = bookshelf.find((b) => b.id === item.bookKey)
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
                      recoveryTargetRef.current = null
                      fileInputRef.current?.click()
                    }
                  }}
                >
                  {item.title} ({item.percent}%){shelfHit?.opdsCatalogueName ? ` · ${shelfHit.opdsCatalogueName}` : ''}{shelfHit ? shelfEditionLabels.get(shelfHit.id) : ''}
                </button>
              )
            })}
          </div>
        )}

        {bookshelf.length > 0 && (
          <section className="bookshelf-region material-surface" aria-labelledby={`${shelfId}-title`}>
            <div className="bookshelf-header">
              <h3 id={`${shelfId}-title`}>My Bookshelf ({bookshelf.length})</h3>
              <div>
                <label htmlFor={`${shelfId}-search`}>Search bookshelf</label>
                <div className="bookshelf-search">
                  <input ref={shelfSearch} data-tour="book-shelf-search" id={`${shelfId}-search`} className="input" type="search" maxLength={160}
                    placeholder="Title, author or series"
                    value={shelfQuery} onChange={(event) => {
                      setShelfQuery(event.target.value)
                      setShelfLimit(BOOKSHELF_PAGE_SIZE)
                    }} />
                  {shelfQuery && <button type="button" className="btn btn-secondary btn-small" onClick={() => {
                    setShelfQuery('')
                    setShelfLimit(BOOKSHELF_PAGE_SIZE)
                    shelfSearch.current?.focus()
                  }}>Clear bookshelf search</button>}
                </div>
              </div>
            </div>
            <p aria-live="polite" className="bookshelf-count">
              {visibleShelf.length ? `Showing ${Math.min(visibleShelf.length, shelfLimit)} of ${visibleShelf.length} ${shelfNeedle ? 'matching' : 'saved'} books` : 'No saved books match that search.'}
            </p>
            <ul className="bookshelf-grid">
            {visibleShelf.slice(0, shelfLimit).map((entry) => (
              <li key={entry.id} className="bookshelf-item">
                <Art src={entry.shelfCover ?? ''} alt={entry.shelfCover ? 'Cover for ' + entry.title : ''}
                  fitMode="poster" className="bookshelf-cover" fallbackIcon="book" />
                <div className="bookshelf-item-main">
                <span className="bookshelf-item-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  ref={entry.id === shelfRevealId ? shelfReveal : undefined}
                  onClick={() => void handleReopenBookshelfItem(entry)}
                >
                  {entry.title} ({entry.format.toUpperCase()}){entry.opdsCatalogueName ? ` · ${entry.opdsCatalogueName}` : ''}{shelfEditionLabels.get(entry.id)}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  aria-label={`Remove ${entry.title}${shelfEditionLabels.get(entry.id) ?? ''} from bookshelf`}
                  onClick={() => {
                    setBookshelf(removeBookshelfEntry(entry.id, profileId))
                    toast(`Removed "${entry.title}" from bookshelf`)
                    shelfSearch.current?.focus()
                  }}
                >
                  <Icon name="trash" size={15} aria-hidden="true" />
                </button>
                </span>
                <span className="faint bookshelf-author">{entry.author}</span>
                {entry.series && <span className="faint bookshelf-series">{entry.series}</span>}
                {unavailableBookIds.includes(entry.id) && (
                  <div
                    role="status"
                    style={{ display: 'grid', gap: '8px', maxWidth: '420px', padding: '10px', borderRadius: '8px', border: '1px solid var(--line)', background: 'var(--surface-2)' }}
                  >
                    <span>{unreadableBookIds.includes(entry.id)
                      ? 'The saved book file could not be read. Your reading progress is still saved to this profile.'
                      : 'The saved book file is not available on this device. Your reading progress is still saved to this profile.'}</span>
                    <span style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() => {
                          recoveryTargetRef.current = { entry, profileId }
                          fileInputRef.current?.click()
                        }}
                      >Choose matching file</button>
                      {inNativeShell() && catalogs.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => {
                            recoveryTargetRef.current = { entry, profileId }
                            setOpdsModalOpen(true)
                          }}
                        >Browse OPDS Catalogues</button>
                      )}
                      {inNativeShell() && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => {
                            recoveryTargetRef.current = { entry, profileId }
                            window.dispatchEvent(new CustomEvent('kinora:open-downloads'))
                          }}
                        >View Downloads</button>
                      )}
                    </span>
                  </div>
                )}
                </div>
              </li>
            ))}
            </ul>
            {visibleShelf.length > shelfLimit && <button type="button" className="btn btn-secondary" onClick={() => {
              setShelfRevealId(visibleShelf[shelfLimit]?.id ?? null)
              setShelfLimit((previous) => previous + BOOKSHELF_PAGE_SIZE)
            }}>Show more saved books ({visibleShelf.length - shelfLimit} remaining)</button>}
          </section>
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
            {opdsError && (
              <div role="alert" style={{ margin: '8px 0', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <p style={{ margin: 0, color: 'var(--bad)', fontSize: '0.875rem' }}>{opdsError}</p>
                {opdsCurrentUrl && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    disabled={opdsLoading}
                    onClick={() => void handleBrowseOpds(undefined, opdsCurrentUrl)}
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            {!opdsLoading && opdsBooks.length > 0 && (
              <div>
                <div style={{ fontSize: '0.8125rem', color: 'var(--text-2)', marginBottom: '8px' }}>
                  {opdsFeedTitle}: showing {Math.min(opdsVisibleCount, opdsBooks.length)} of {opdsBooks.length} entries
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '10px', maxHeight: '280px', overflowY: 'auto' }}>
                  {opdsBooks.slice(0, opdsVisibleCount).map((book) => {
                    const directLinks = book.acquisitionLinks.filter((link) => !opdsAcquisitionNotice(link))
                    const epubOrPdf = directLinks.find((l) => (l.type ?? '').includes('epub') || (l.type ?? '').includes('pdf')) ?? directLinks[0]
                    const formatLabel = epubOrPdf?.title || 'Download'
                    const acquireBook = async () => {
                      if (!epubOrPdf) return
                      const retry = { label: 'Retry', run: () => { void acquireBook() } }
                      const lowerType = (epubOrPdf.type || '').toLowerCase()
                      const lowerHref = epubOrPdf.href.split('?')[0]?.toLowerCase() ?? ''
                      const isHtml = lowerType.includes('html') || lowerHref.endsWith('.html') || lowerHref.endsWith('.htm')
                      const isPlain = lowerType.includes('text/plain') || lowerHref.endsWith('.txt') || lowerHref.endsWith('.md')
                      if (isHtml || isPlain) {
                        try {
                          if (!inlineEditionSource) return
                          const { book: parsed, file } = await readOpdsTextEdition(
                            inlineEditionSource, book, epubOrPdf.href, isHtml ? 'html' : lowerHref.endsWith('.md') ? 'md' : 'txt',
                          )
                          await handleOpenOpdsBook(parsed, file, inlineEditionSource.label)
                          return
                        } catch {
                          // Fall through to retry/fallback feedback below
                        }
                        if (isPlain) {
                          toast(`Could not open the text edition of ${book.title} in Kinora Reader.`, retry)
                          return
                        }
                      }
                      if (inNativeShell()) {
                        const ext = lowerType.includes('pdf') || lowerHref.endsWith('.pdf') ? 'pdf' : 'epub'
                        try {
                          const item = await startDownload(epubOrPdf.href, book.title, 'book', ext, book.coverUrl ?? null)
                          if (item) {
                            recordOpdsDownload(book, item)
                            toast(`Download started: ${book.title}`, {
                              label: 'View Downloads',
                              run: () => window.dispatchEvent(new CustomEvent('kinora:open-downloads')),
                            })
                            return
                          }
                          toast(`Could not start download for ${book.title}.`, retry)
                          return
                        } catch (err) {
                          toast(err instanceof Error ? err.message : `Could not download ${book.title}.`, retry)
                          return
                        }
                      }
                      window.open(epubOrPdf.href, '_blank', 'noopener,noreferrer')
                    }
                    return (
                      <div key={book.id} style={{ padding: '10px', borderRadius: '8px', background: 'var(--surface-2)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <strong style={{ fontSize: '0.875rem' }}>{book.title}</strong>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-3)' }}>{book.authors.join(', ') || 'Unknown Author'}</span>
                        {!epubOrPdf && book.acquisitionLinks[0] && (
                          <span role="note">{opdsAcquisitionNotice(book.acquisitionLinks[0])}</span>
                        )}
                        {epubOrPdf && (
                          <button
                            type="button"
                            className="text-link"
                            style={{ fontSize: '0.75rem', marginTop: '4px', textAlign: 'left', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                            onClick={() => { void acquireBook() }}
                          >
                            Acquire ({formatLabel})
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
                {(opdsBooks.length > opdsVisibleCount || opdsPrevPageUrl || opdsNextPageUrl) && (
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
                    {opdsBooks.length > opdsVisibleCount && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() => setOpdsVisibleCount((count) => count + 24)}
                      >
                        Show more ({opdsBooks.length - opdsVisibleCount} remaining)
                      </button>
                    )}
                    {opdsPrevPageUrl && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() => void handleBrowseOpds(undefined, opdsPrevPageUrl)}
                      >
                        Previous Page
                      </button>
                    )}
                    {opdsNextPageUrl && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() => void handleBrowseOpds(undefined, opdsNextPageUrl)}
                      >
                        Next Page
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )

  const readerBook = readerProfileId === profileId ? activeBook : null

  return (
    <>
      <MediaCategoryPage categoryId="books" customBannerHero={customHero} cardVariant="compact" />
      <BookReaderModal
        key={`${profileId}:${readerBook?.id ?? 'closed'}`}
        isOpen={readerOpen && readerBook !== null}
        onClose={() => {
          readerOpenGeneration.current++
          setReaderOpen(false)
        }}
        title={readerBook?.title ?? 'Book Reader'}
        author={readerBook?.author}
        sourceName="Local Book"
        initialBook={readerBook}
      />
      <OpdsCatalogModal
        open={opdsModalOpen}
        onCatalogConnected={() => completeOnboardingStep(profileId)}
        onDownloadStarted={(entry, item) => recordOpdsDownload(entry, item)}
        onClose={() => {
          recoveryTargetRef.current = null
          setOpdsModalOpen(false)
          setCatalogs(getOpdsCatalogs())
        }}
        onOpenBook={(book, sourceFile, catalogueName) => { void handleOpenOpdsBook(book, sourceFile, catalogueName) }}
      />
    </>
  )
}
