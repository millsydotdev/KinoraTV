import { nextOnboardingWorkflowStep } from '../lib/onboardingWorkflow'
import { useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { ContextualTip } from '../components/ContextualTip'
import { Icon } from '../components/Icon'
import { Art } from '../components/ui'
import { BookReaderModal } from '../components/BookReaderModal'
import { OpdsCatalogModal } from '../components/OpdsCatalogModal'
import { useToast } from '../components/Toast'
import type { NotificationLevel } from '../components/Notifications'
import { useProfiles, isProfileStoreMutationAllowed } from '../state/profiles'
import type { OpdsEntry } from '../lib/opds'
import { useOpdsCatalogReceipt } from '../state/useOpdsCatalogReceipt'
import { MAX_BOOK_FILE_BYTES } from '../lib/bookLimits'
import {
  BOOKSHELF_CAPACITY,
  cacheBookFile,
  readBookshelf,
  loadCachedBookFile,
  removeBookshelfEntry,
  saveBookshelfEntry,
  type BookshelfEntry,
  type BookshelfReadResult,
} from '../state/bookshelf'
import { cachedFileMatchesEdition, readBookProgress, parseLocalBookFile, type ParsedBook } from '../lib/bookParser'
import { getDownloads, inNativeShell, type DownloadItem } from '../lib/native'
import { getOfflinePlaybackUrl, downloadCleanupPending, statusLabel } from '../lib/downloader'
import { useStore } from '../state/store'
import { isExternalItemKidSafe } from '../lib/kidsMode'
import './Bookshelf.css'

const BOOKSHELF_PAGE_SIZE = 8

type DownloadOpening = {
  profileId: string
  downloadId: string
  generation: number
  phase: 'opening' | 'failed'
  showRetry: boolean
}

type LocalBookOpening = { profileId: string; generation: number } &
  ({ phase: 'opening' } | { phase: 'failed'; message: string })

class DownloadedBookBodyUnavailable extends Error {
  constructor() { super('The downloaded book file is unavailable.') }
}

const sameBookTitle = (left: string, right: string) => left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase()

export function BooksScreen() {
  const toast = useToast()
  const store = useStore()
  const { activeProfile, getProfileOwnershipSnapshot } = useProfiles()
  const profileId = activeProfile?.id ?? 'default'
  // Capture the admitted owner of this render, not merely whichever profile
  // happens to be active after an async operation or an A→B→A switch.
  const renderedOwner = getProfileOwnershipSnapshot()
  const renderedEpoch = renderedOwner?.epoch ?? null
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const fromOnboarding = searchParams.get('onboarding') === 'books'
  const activeProfileIdRef = useRef(profileId)
  const setupProgressRef = useRef({ profileId: store.activeProfile.id, status: store.setupStatus, step: store.setupStep, path: store.setupPath, interests: store.setupInterests })
  const mountedRef = useRef(true)
  activeProfileIdRef.current = profileId
  const ownerCurrent = () => {
    if (!mountedRef.current || !renderedOwner || renderedOwner.profileId !== profileId ||
      activeProfileIdRef.current !== profileId || !isProfileStoreMutationAllowed()) return false
    const current = getProfileOwnershipSnapshot()
    return current?.profileId === renderedOwner.profileId && current.epoch === renderedOwner.epoch
  }
  setupProgressRef.current = { profileId: store.activeProfile.id, status: store.setupStatus, step: store.setupStep, path: store.setupPath, interests: store.setupInterests }
  const fileInputRef = useRef<HTMLInputElement>(null)
  const localBookOpenerRef = useRef<HTMLButtonElement>(null)
  const downloadedBookRetryRef = useRef<HTMLButtonElement>(null)
  const [downloadOpening, setDownloadOpening] = useState<DownloadOpening | null>(null)
  const currentDownloadOpening = downloadOpening?.profileId === profileId ? downloadOpening : null
  const localOpeningId = useId()
  const [localOpening, setLocalOpening] = useState<LocalBookOpening | null>(null)
  const currentLocalOpening = localOpening?.profileId === profileId ? localOpening : null

  const {receipt:opdsReceipt,refresh:refreshOpdsReceipt}=useOpdsCatalogReceipt()
  const catalogues=opdsReceipt.status==='ready'?opdsReceipt.catalogues:[]
  const requestedCatalogueId = searchParams.get('catalogue')
  const requestedCatalogue = requestedCatalogueId && !store.isKidsMode
    ? catalogues.find((catalogue) => catalogue?.id === requestedCatalogueId)
    : undefined
  const [opdsModalOpen, setOpdsModalOpen] = useState(false)
  useEffect(() => {
    if (requestedCatalogue && ownerCurrent()) setOpdsModalOpen(true)
  }, [requestedCatalogueId, requestedCatalogue?.id, renderedEpoch])

  const [readerOpen, setReaderOpen] = useState(false)
  const [activeBook, setActiveBook] = useState<ParsedBook | null>(null)
  const [readerProfileId, setReaderProfileId] = useState(profileId)
  const [readerEpoch, setReaderEpoch] = useState(renderedEpoch)
  const [ownedShelf, setOwnedShelf] = useState<{profileId: string; epoch: number | null; receipt: BookshelfReadResult}>(() => ({profileId, epoch: renderedEpoch, receipt: renderedOwner ? readBookshelf(profileId) : {status:'unavailable'}}))
  const shelfReceipt: BookshelfReadResult = ownedShelf.profileId === profileId && ownedShelf.epoch === renderedEpoch ? ownedShelf.receipt : {status:'unavailable'}
  const bookshelf = shelfReceipt.status === 'ready' ? shelfReceipt.entries : []
  const refreshShelf = (requestProfileId: string) => {
    const receipt: BookshelfReadResult = ownerCurrent() && requestProfileId === profileId ? readBookshelf(requestProfileId) : {status:'unavailable'}
    if (ownerCurrent() && requestProfileId === profileId) setOwnedShelf({profileId:requestProfileId,epoch:renderedEpoch,receipt})
    return receipt
  }

  const [shelfNotice, setShelfNotice] = useState<{ profileId: string; message: string; readerWarning?: {bookId:string;message:string} } | null>(null)
  const removalRef = useRef<{ profileId: string; id: string } | null>(null)
  const [removal, setRemoval] = useState<{ profileId: string; id: string; pending: boolean; message?: string } | null>(null)
  const currentRemoval = removal?.profileId === profileId ? removal : null
  const [shelfQuery, setShelfQuery] = useState('')
  const [shelfLimit, setShelfLimit] = useState(BOOKSHELF_PAGE_SIZE)
  const shelfId = useId()
  const shelfSearch = useRef<HTMLInputElement | null>(null)
  const shelfOpeners = useRef(new Map<string, HTMLButtonElement>())
  const retryReaderReturn = useRef<string | null>(null)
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
  const [cacheUnavailableBookIds, setCacheUnavailableBookIds] = useState<string[]>([])
  const recoveryTargetRef = useRef<{ entry: BookshelfEntry; profileId: string } | null>(null)
  const openedBookQueryRef = useRef<string | null>(null)
  const readerOpenGeneration = useRef(0)
  const readerPdfAdmissionController = useRef<AbortController | null>(null)
  const retireReaderPdfAdmission = () => { readerPdfAdmissionController.current?.abort(); readerPdfAdmissionController.current = null }
  const downloadedBookOpenController = useRef<AbortController | null>(null)

  // A disappearing Retry control cannot be restored by the modal's generic
  // opener cleanup. Only restore the same render owner after the DOM commits.
  const focusShelfAfterRetry = (entryId: string | null, generation: number, previousFocus?: HTMLElement | null) => {
    requestAnimationFrame(() => {
      if (!ownerCurrent() || readerOpenGeneration.current !== generation) return
      const active = document.activeElement
      if (active && active !== document.body && active !== previousFocus && active.isConnected) return
      const rowOpener = entryId ? shelfOpeners.current.get(entryId) : undefined
      const target = rowOpener?.isConnected && !rowOpener.disabled ? rowOpener
        : shelfSearch.current?.isConnected ? shelfSearch.current : localBookOpenerRef.current
      target?.focus()
    })
  }

  const retryShelfRead = () => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const receipt = refreshShelf(profileId)
    if (receipt.status === 'ready') focusShelfAfterRetry(null, readerOpenGeneration.current, previousFocus)
  }

  // Local files, existing shelf entries and downloaded editions compete for one Reader.
  const beginReaderOpen = () => {
    if (!ownerCurrent()) return null
    const requestProfileId = profileId
    const blocked = removalRef.current?.profileId === requestProfileId
    const generation = ++readerOpenGeneration.current
    retireReaderPdfAdmission()
    const pdfAdmission = new AbortController()
    readerPdfAdmissionController.current = pdfAdmission
    retryReaderReturn.current = null
    downloadedBookOpenController.current?.abort()
    downloadedBookOpenController.current = null
    setDownloadOpening(null)
    setLocalOpening(null)
    return {
      requestProfileId,
      generation,
      pdfSignal: pdfAdmission.signal,
      isCurrent: () => !blocked && !pdfAdmission.signal.aborted && generation === readerOpenGeneration.current &&
        ownerCurrent(),
    }
  }

  const openReader = (book: ParsedBook) => {
    if (!ownerCurrent()) return
    setReaderProfileId(profileId)
    setReaderEpoch(renderedEpoch)
    setActiveBook(book)
    setReaderOpen(true)
  }

  useLayoutEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      retireReaderPdfAdmission()
      downloadedBookOpenController.current?.abort()
    }
  }, [])

  const completeOnboardingStep = (requestProfileId: string) => {
    const current = setupProgressRef.current
    if (fromOnboarding && ownerCurrent() && current.profileId === requestProfileId && current.status === 'paused' && current.step === 'books') {
      store.saveSetupStep(nextOnboardingWorkflowStep(current.path, current.interests, current.step), { completed: 'books' })
    }
  }

  useLayoutEffect(() => {
    readerOpenGeneration.current += 1
    retireReaderPdfAdmission()
    retryReaderReturn.current = null
    downloadedBookOpenController.current?.abort()
    downloadedBookOpenController.current = null
    setDownloadOpening(null)
    setLocalOpening(null)
    setOpdsModalOpen(false)
    removalRef.current = null
    setRemoval(null)
    refreshShelf(profileId)
    setShelfNotice(null)
    setShelfQuery('')
    setShelfLimit(BOOKSHELF_PAGE_SIZE)
    setShelfRevealId(null)
    setUnavailableBookIds([])
    setUnreadableBookIds([])
    setCacheUnavailableBookIds([])
    recoveryTargetRef.current = null
    setReaderOpen(false)
    setActiveBook(null)
    setReaderProfileId(profileId)
    setReaderEpoch(renderedEpoch)
  }, [profileId, renderedEpoch])

  useEffect(() => {
    if (shelfRevealId) {
      shelfReveal.current?.focus()
      setShelfRevealId(null)
    }
  }, [shelfRevealId])

  const [, refreshProgressRead] = useState(0)
  const readingProgress = renderedOwner ? readBookProgress(profileId) : null
  const recentProgress = Object.values(readingProgress && readingProgress.status !== 'blocked' ? readingProgress.entries : {})
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 4)

  const publishShelfNotice = (requestProfileId: string, message: string | null) => {
    if (ownerCurrent() && activeProfileIdRef.current === requestProfileId) {
      setShelfNotice(message ? { profileId: requestProfileId, message } : null)
    }
  }
  // Passive shelf transactions already have an authoritative inline receipt.
  // Keep their complete notification history without duplicating it over the
  // current page or evicting any unrelated action-bearing toast.
  const publishShelfOutcome = (requestProfileId: string, message: string, level: NotificationLevel, readerWarning?: {bookId:string;message:string}) => {
    if (!ownerCurrent() || activeProfileIdRef.current !== requestProfileId) return
    setShelfNotice({profileId:requestProfileId,message,readerWarning})
    toast(message, { silent: true, level })
  }
  const shelfRefusal = (title: string, status: 'full' | 'not-confirmed') => status === 'full'
    ? `Opened "${title}" for this session. Bookshelf full (${BOOKSHELF_CAPACITY} books). Existing saved books and files were kept. Remove one, then reopen to save.`
    : `Opened "${title}" for this session. Could not confirm saving to this profile’s bookshelf. Cached files were kept. Reopen to retry.`
  const shelfWarningLevel = (status: 'saved' | 'full' | 'not-confirmed'): NotificationLevel => status === 'full' ? 'warning' : 'error'
  const readerWarning = (bookId: string, status: 'saved' | 'full' | 'not-confirmed') => ({
    bookId,
    message: status === 'full'
      ? `Session only. Bookshelf full (${BOOKSHELF_CAPACITY}). Remove one, then reopen to save.`
      : status === 'not-confirmed'
        ? 'Session only. Saving to this profile was not confirmed. Reopen to retry.'
        : 'Offline file not confirmed. Reopen or choose the matching file.',
  })
  // Metadata capacity and durable ownership first. Keep a pending cache
  // intent on any unknown/failed second phase; no file is silently discarded.
  const persistOpenedBook = async (entry: BookshelfEntry, file: File | undefined,
    requestProfileId: string, isCurrent: () => boolean, expectedRaw?: string | null) => {
    if (!isCurrent()) return { status: 'not-confirmed', cached: false } as const
    const admitted = saveBookshelfEntry({ ...entry, cachePending: file ? true : entry.cachePending }, requestProfileId, expectedRaw, isCurrent)
    if (admitted.status !== 'saved') { if(isCurrent()) refreshShelf(requestProfileId); return { status: admitted.status, cached: false } as const }
    if (!isCurrent()) return { status: 'not-confirmed', cached: false } as const
    refreshShelf(requestProfileId)
    if (!file) return { status: 'saved', cached: entry.hasCachedFile === true } as const
    const cached = await cacheBookFile(entry.id, file, requestProfileId, () => isCurrent() && admitted.isCurrent())
    if (!isCurrent() || !admitted.isCurrent()) {
      if(isCurrent()) refreshShelf(requestProfileId)
      return { status: 'not-confirmed', cached: false } as const
    }
    if (!cached) return { status: 'saved', cached: false } as const
    const final = saveBookshelfEntry({ ...entry, cachePending: false, hasCachedFile: true }, requestProfileId, admitted.raw, isCurrent)
    if (final.status !== 'saved') { if(isCurrent()) refreshShelf(requestProfileId); return { status: 'not-confirmed', cached: false } as const }
    refreshShelf(requestProfileId)
    return { status: 'saved', cached: true } as const
  }
  const exactShelfRow = (receipt: BookshelfReadResult, selected: BookshelfEntry) => {
    if (receipt.status !== 'ready') return undefined
    const current = receipt.entries.find(row => row.id === selected.id)
    return current && JSON.stringify(current) === JSON.stringify(selected) ? current : undefined
  }
  const refuseStaleShelfSelection = (requestProfileId: string) => {
    refreshShelf(requestProfileId)
    const message = 'Saved bookshelf records changed or could not be read. Existing books and files were kept. Select the current book again.'
    if (opdsModalOpen) {
      publishShelfNotice(requestProfileId, message)
      toast(message, { level: 'warning', transientKey: `bookshelf:${requestProfileId}:${renderedEpoch}:opds` })
    } else publishShelfOutcome(requestProfileId, message, 'warning')
  }
  const cacheNotice = (title: string) => `Opened "${title}", but its file could not be cached or confirmed. Reopen or choose the matching file.`

  const handleOpenLocalBook = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (removalRef.current?.profileId === profileId) { toast('Wait until the bookshelf removal finishes before opening a book.'); return }
    const request = beginReaderOpen()
    if (!request) return
    const { requestProfileId, generation, isCurrent, pdfSignal } = request
    setLocalOpening({ profileId: requestProfileId, generation, phase: 'opening' })
    const recovery = recoveryTargetRef.current
    recoveryTargetRef.current = null
    try {
      const parsed = await parseLocalBookFile(file, isCurrent, pdfSignal)
      if (!isCurrent()) return
      const previousShelf = readBookshelf(requestProfileId)
      const selectedRecovery = recovery?.profileId === requestProfileId ? recovery.entry : null
      const recoveryEntry = selectedRecovery ? exactShelfRow(previousShelf, selectedRecovery) : undefined
      if (selectedRecovery && !recoveryEntry) {
        refuseStaleShelfSelection(requestProfileId)
        return
      }
      const isContentKey = /^(?:epub|pdf|txt|html|md|cbz):v2:[0-9a-f]{64}$/.test(recoveryEntry?.id ?? '')
      if (recoveryEntry && (isContentKey ? recoveryEntry.id !== parsed.id : !sameBookTitle(recoveryEntry.title, parsed.title))) {
        toast(`That file does not match "${recoveryEntry.title}". Choose the matching book to restore its saved progress.`)
        return
      }
      const existing = previousShelf.status === 'ready' ? previousShelf.entries : []
      let previous = recoveryEntry ?? existing.find((entry) => entry.id === parsed.id)
      // Recover an older id only if we can verify an exact existing copy. A
      // same-title legacy entry with a missing or different file stays untouched.
      if (!previous && parsed.legacyLocalId) {
        const legacy = existing.find((entry) => entry.id === parsed.legacyLocalId && entry.hasCachedFile)
        if (legacy) {
          const prior = await loadCachedBookFile(legacy.id, requestProfileId, {
            isCurrent: () => isCurrent() && previousShelf.status === 'ready' && previousShelf.isCurrent(),
          })
          if (prior.status === 'found' && await cachedFileMatchesEdition(prior.file, parsed) &&
            isCurrent() && previousShelf.status === 'ready' && previousShelf.isCurrent()) previous = legacy
        }
      }
      if (!isCurrent()) return
      const openedBook = previous ? { ...parsed, id: previous.id } : parsed
      const now = new Date().toISOString()
      const persisted = await persistOpenedBook({
        id: openedBook.id,
        title: openedBook.title,
        author: openedBook.author,
        series: openedBook.series ?? previous?.series,
        shelfCover: openedBook.shelfCover ?? previous?.shelfCover,
        format: openedBook.format,
        addedAt: previous?.addedAt ?? now,
        lastOpenedAt: now,
        fileName: file.name,
        hasCachedFile: previous?.hasCachedFile ?? false,
        downloadId: recoveryEntry ? undefined : previous?.downloadId,
      }, file, requestProfileId, isCurrent, previousShelf.status === 'ready' ? previousShelf.raw : undefined)
      if (!isCurrent()) return
      if (selectedRecovery && persisted.status !== 'saved') {
        refuseStaleShelfSelection(requestProfileId)
        return
      }
      setUnavailableBookIds((ids) => ids.filter((id) => id !== openedBook.id))
      setUnreadableBookIds((ids) => ids.filter((id) => id !== openedBook.id))
      setCacheUnavailableBookIds(ids=>ids.filter(id=>id!==openedBook.id))
      openReader(openedBook)
      if (persisted.status === 'saved') completeOnboardingStep(requestProfileId)
      if (persisted.status === 'saved' && persisted.cached) {
        publishShelfOutcome(requestProfileId, recoveryEntry
          ? `Restored "${openedBook.title}" and kept this profile's reading progress.`
          : `Opened "${openedBook.title}"`, 'success')
      } else {
        const message = persisted.status === 'saved' ? cacheNotice(openedBook.title) : shelfRefusal(openedBook.title, persisted.status)
        publishShelfOutcome(requestProfileId, message, shelfWarningLevel(persisted.status), readerWarning(openedBook.id, persisted.status))
      }
    } catch (err) {
      if (isCurrent()) {
        const message = err instanceof Error && !(err instanceof DOMException)
          ? err.message : 'Could not read the selected book file.'
        setLocalOpening({ profileId: requestProfileId, generation, phase: 'failed', message })
      }
    } finally {
      if (isCurrent()) setLocalOpening((current) =>
        current?.generation === generation && current.phase === 'opening' ? null : current)
    }
  }

  const handleReopenBookshelfItem = async (entry: BookshelfEntry, fromRetry = false) => {
    if(store.isKidsMode&&!isExternalItemKidSafe(entry.title,null,entry.author)){
      toast('This saved book is not eligible in Kids Mode.')
      return
    }
    if (removalRef.current?.profileId === profileId) return
    const request = beginReaderOpen()
    if (!request) return
    const { requestProfileId, isCurrent, pdfSignal } = request
    let parseFailed = false
    let cacheFailed = false
    try {
      const stored = readBookshelf(requestProfileId)
      const exact = exactShelfRow(stored, entry)
      if (stored.status !== 'ready' || !exact) {
        refuseStaleShelfSelection(requestProfileId)
        return // A newer durable row wins; reselect it rather than using old download/cache flags.
      }
      entry = exact
      const currentShelf = () => isCurrent() && stored.isCurrent()
      const cache = entry.hasCachedFile || entry.cachePending
        ? await loadCachedBookFile(entry.id, requestProfileId, {
          allowLegacy: !(entry.cachePending && !entry.hasCachedFile),
          isCurrent: currentShelf,
        })
        : {status:'missing' as const}
      if (!isCurrent()) return
      if (!currentShelf()) {
        refreshShelf(requestProfileId)
        return
      }
      // Unavailable is not absence. Never inspect/fetch/re-cache a downloaded
      // replacement just because the existing IDB record could not be read.
      if (cache.status === 'unavailable' || cache.status === 'stale') { cacheFailed = true; throw new Error('Saved book cache access is unavailable.') }
      const cachedFile = cache.status === 'found' ? cache.file : null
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
        if (!currentShelf()) return
        if (downloadItem && downloadItem.kind === 'book' && downloadItem.status !== 'completed') {
          const cleanup = downloadCleanupPending(downloadItem)
          const status = cleanup === 'cancel' ? 'awaiting cancellation cleanup' : cleanup === 'delete' ? 'awaiting removal' : statusLabel(downloadItem.status).toLowerCase()
          toast(`"${entry.title}" is ${status}. View Downloads to check its progress.`, {
            label: 'View Downloads',
            run: () => window.dispatchEvent(new CustomEvent('kinora:open-downloads')),
          })
          return
        }
      }
      const downloaded = !cachedFile && entry.downloadId ? await loadDownloadedBookFile(entry.downloadId, downloadItem, currentShelf) : null
      if (!currentShelf()) return
      const file = cachedFile ?? downloaded?.file ?? null
      if (file) {
        let parsed: ParsedBook
        try {
          parsed = await parseLocalBookFile(file, currentShelf, pdfSignal)
        } catch {
          // A decoder refusal caused by a changed durable row is not evidence
          // that its successor is corrupt. Retire only this admitted attempt.
          if (!currentShelf()) {
            if (isCurrent()) {
              readerOpenGeneration.current += 1
              retireReaderPdfAdmission()
              refuseStaleShelfSelection(requestProfileId)
            }
            return
          }
          parseFailed = true
          throw new Error('Saved book file could not be read.')
        }
        if (!currentShelf()) {
          if (isCurrent()) {
            readerOpenGeneration.current += 1
            retireReaderPdfAdmission()
            refuseStaleShelfSelection(requestProfileId)
          }
          return
        }
        const saved = await persistOpenedBook({ ...entry, series: parsed.series ?? entry.series, shelfCover: parsed.shelfCover ?? entry.shelfCover,
          hasCachedFile: Boolean(cachedFile) || entry.hasCachedFile, cachePending: cachedFile ? false : entry.cachePending, lastOpenedAt: new Date().toISOString() }, cachedFile ? undefined : file, requestProfileId, isCurrent, stored.raw)
        if (!isCurrent()) return
        const message = saved.status !== 'saved' ? shelfRefusal(entry.title, saved.status) : !saved.cached ? cacheNotice(entry.title) : null
        if (message) publishShelfOutcome(requestProfileId, message, shelfWarningLevel(saved.status), readerWarning(entry.id, saved.status))
        else publishShelfNotice(requestProfileId, null)
        if (fromRetry) retryReaderReturn.current = entry.id
        openReader({ ...parsed, id: entry.id, title: entry.title, author: entry.author })
        setUnavailableBookIds((ids) => ids.filter((id) => id !== entry.id))
        setUnreadableBookIds((ids) => ids.filter((id) => id !== entry.id))
        setCacheUnavailableBookIds((ids) => ids.filter((id) => id !== entry.id))
        return
      }
    } catch {
      // Keep the shelf entry and its progress available for recovery.
    }
    if (isCurrent()) {
      setUnreadableBookIds(ids => parseFailed ? [...new Set([...ids, entry.id])] : ids.filter(id=>id!==entry.id))
      setCacheUnavailableBookIds(ids => cacheFailed ? [...new Set([...ids, entry.id])] : ids.filter(id=>id!==entry.id))
      // The row now owns its recovery status. Retire the previous inline
      // transaction result, not its durable notification history.
      publishShelfNotice(requestProfileId, null)
      recoveryTargetRef.current = { entry, profileId: requestProfileId }
      setUnavailableBookIds((ids) => ids.includes(entry.id) ? ids : [...ids, entry.id])
    }
  }

  const loadDownloadedBookFile = async (
    downloadId: string, knownItem?: DownloadItem | null, isCurrent?: () => boolean, signal?: AbortSignal,
  ): Promise<{ item: DownloadItem; file: File } | null> => {
    const item = knownItem === undefined ? (await getDownloads(true)).find((download) => download.id === downloadId) : knownItem
    if ((isCurrent && !isCurrent()) || !item || item.kind !== 'book' || item.status !== 'completed') return null
    const size = item.totalBytes || item.downloadedBytes
    if (!size || size > MAX_BOOK_FILE_BYTES) throw new Error('Only completed books up to 25 MiB can be opened in Kinora Reader.')
    let blob: Blob
    try {
      const response = await fetch(getOfflinePlaybackUrl(item), { signal })
      if (!response.ok) throw new DownloadedBookBodyUnavailable()
      blob = await response.blob()
    } catch {
      throw new DownloadedBookBodyUnavailable()
    }
    if (blob.size > MAX_BOOK_FILE_BYTES) throw new Error('Only completed books up to 25 MiB can be opened in Kinora Reader.')
    return { item, file: new File([blob], `${item.title}.${item.extension}`) }
  }

  const handleOpenDownloadedBook = async (downloadId: string, retryGeneration?: number) => {
    if (removalRef.current?.profileId === profileId) { toast('Wait until the bookshelf removal finishes before opening a book.'); return }
    if (retryGeneration !== undefined && (!mountedRef.current || activeProfileIdRef.current !== profileId ||
      readerOpenGeneration.current !== retryGeneration)) return
    const request = beginReaderOpen()
    if (!request) return
    const { requestProfileId, generation, isCurrent, pdfSignal } = request
    const attempt = { profileId: requestProfileId, downloadId, generation }
    const controller = new AbortController()
    downloadedBookOpenController.current = controller
    setDownloadOpening({ ...attempt, phase: 'opening', showRetry: retryGeneration !== undefined })
    try {
      const downloaded = await loadDownloadedBookFile(downloadId, undefined, isCurrent, controller.signal)
      if (!isCurrent()) return
      if (!downloaded) throw new Error('This completed book download is no longer available.')
      const { item, file } = downloaded
      const parsed = await parseLocalBookFile(file, isCurrent, pdfSignal)
      if (!isCurrent()) return
      const storedShelf = readBookshelf(requestProfileId)
      const existing = storedShelf.status === 'ready' ? storedShelf.entries : []
      const recoveryEntry = existing.find((entry) => entry.id === `download:${item.id}` || entry.downloadId === item.id)
      const id = recoveryEntry?.id ?? `download:${item.id}`
      const now = new Date().toISOString()
      const shelfSaved = await persistOpenedBook({
        id,
        title: parsed.title,
        author: parsed.author,
        series: parsed.series ?? recoveryEntry?.series,
        shelfCover: parsed.shelfCover ?? recoveryEntry?.shelfCover,
        format: parsed.format,
        addedAt: recoveryEntry?.addedAt ?? now,
        lastOpenedAt: now,
        fileName: file.name,
        hasCachedFile: recoveryEntry?.hasCachedFile ?? false,
        downloadId: item.id,
      }, file, requestProfileId, isCurrent, storedShelf.status === 'ready' ? storedShelf.raw : undefined)
      if (!isCurrent()) return
      setUnavailableBookIds((ids) => ids.filter((entryId) => entryId !== id))
      setUnreadableBookIds((ids) => ids.filter((entryId) => entryId !== id))
      setCacheUnavailableBookIds(ids=>ids.filter(entryId=>entryId!==id))
      // The retry control is retiring. Give the Reader's existing opener restoration a real target.
      if (retryGeneration !== undefined && (document.activeElement === downloadedBookRetryRef.current ||
        document.activeElement === document.body)) localBookOpenerRef.current?.focus({ preventScroll: true })
      setDownloadOpening(null)
      openReader({ ...parsed, id })
      const message = shelfSaved.status !== 'saved' ? shelfRefusal(parsed.title, shelfSaved.status) : !shelfSaved.cached ? cacheNotice(parsed.title) : null
      publishShelfOutcome(requestProfileId, message ?? `Opened "${parsed.title}" and saved it to this profile's bookshelf.`, message ? shelfWarningLevel(shelfSaved.status) : 'success', message ? readerWarning(id, shelfSaved.status) : undefined)
    } catch (err) {
      if (!isCurrent()) return
      if (err instanceof DownloadedBookBodyUnavailable) {
        setDownloadOpening({ ...attempt, phase: 'failed', showRetry: true })
      } else {
        setDownloadOpening(null)
        toast(err instanceof Error ? err.message : 'Could not open the downloaded book.')
      }
    } finally {
      if (downloadedBookOpenController.current === controller) downloadedBookOpenController.current = null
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
    const originProfile = searchParams.get('openProfile')
    const originEpoch = searchParams.get('openEpoch')
    if (originProfile !== null || originEpoch !== null) {
      const originIsCurrent = originProfile === profileId && originEpoch === String(renderedEpoch) && ownerCurrent()
      if (!originIsCurrent) {
        openedBookQueryRef.current = null
        const next = new URLSearchParams(searchParams)
        next.delete('open')
        next.delete('openProfile')
        next.delete('openEpoch')
        setSearchParams(next, { replace: true })
        return
      }
    }
    if (openedBookQueryRef.current === id) return
    const receipt = readBookshelf(profileId)
    const entry = receipt.status === 'ready' ? receipt.entries.find((book) => book.id === id) : undefined
    if (!entry) return
    openedBookQueryRef.current = id
    void handleReopenBookshelfItem(entry)
    const next = new URLSearchParams(searchParams)
    next.delete('open')
    next.delete('openProfile')
    next.delete('openEpoch')
    setSearchParams(next, { replace: true })
  }, [profileId, renderedEpoch, searchParams, setSearchParams])

  const handleOpenOpdsBook = async (book: ParsedBook, sourceFile: File | undefined, catalogueName: string | undefined, recovery: typeof recoveryTargetRef.current) => {
    if (removalRef.current?.profileId === profileId) { toast('Wait until the bookshelf removal finishes before opening a book.'); return }
    const request = beginReaderOpen()
    if (!request) return
    const { requestProfileId, isCurrent } = request
    if (!isCurrent()) return
    if (recoveryTargetRef.current === recovery) recoveryTargetRef.current = null
    const storedShelf = readBookshelf(requestProfileId)
    const selectedRecovery = recovery?.profileId === requestProfileId ? recovery.entry : null
    const exactRecovery = selectedRecovery ? exactShelfRow(storedShelf, selectedRecovery) : undefined
    if (selectedRecovery && !exactRecovery) {
      refuseStaleShelfSelection(requestProfileId)
      return
    }
    if (exactRecovery && exactRecovery.id !== book.id) {
      toast(`That edition does not match "${exactRecovery.title}". Choose the matching book to restore its saved progress.`)
      return
    }
    const recoveryEntry = exactRecovery ?? (storedShelf.status === 'ready' ? storedShelf.entries.find(entry=>entry.id===book.id) : undefined)
    const openedBook = recoveryEntry ? { ...book, id: recoveryEntry.id } : book
    const now = new Date().toISOString()
    const persisted = await persistOpenedBook({
      id: openedBook.id,
      title: openedBook.title,
      author: openedBook.author,
      series: openedBook.series ?? recoveryEntry?.series,
      shelfCover: openedBook.shelfCover ?? recoveryEntry?.shelfCover,
      format: openedBook.format,
      addedAt: recoveryEntry?.addedAt ?? now,
      lastOpenedAt: now,
      fileName: sourceFile?.name,
      hasCachedFile: recoveryEntry?.hasCachedFile ?? false,
      opdsCatalogueName: catalogueName ?? recoveryEntry?.opdsCatalogueName,
    }, sourceFile, requestProfileId, isCurrent, storedShelf.status === 'ready' ? storedShelf.raw : undefined)
    if (!isCurrent()) return
    if (selectedRecovery && persisted.status !== 'saved') {
      refuseStaleShelfSelection(requestProfileId)
      return
    }
    setUnavailableBookIds((ids) => ids.filter((id) => id !== openedBook.id))
    setUnreadableBookIds((ids) => ids.filter((id) => id !== openedBook.id))
      setCacheUnavailableBookIds(ids=>ids.filter(id=>id!==openedBook.id))
    openReader(openedBook)
    const message = persisted.status !== 'saved' ? shelfRefusal(openedBook.title, persisted.status) : !persisted.cached ? cacheNotice(openedBook.title) : null
    publishShelfOutcome(requestProfileId, message ?? (recoveryEntry
      ? `Restored "${openedBook.title}" and kept this profile's reading progress.`
      : `Opened "${openedBook.title}" and saved it to this profile's bookshelf.`), message ? shelfWarningLevel(persisted.status) : 'success', message ? readerWarning(openedBook.id, persisted.status) : undefined)
  }

  const recordOpdsDownload = (entry: OpdsEntry, item: DownloadItem, recovery: typeof recoveryTargetRef.current) => {
    const requestProfileId = profileId
    if (!ownerCurrent()) return
    const storedShelf = readBookshelf(requestProfileId)
    const format = item.extension.replace(/^\./, '').toLowerCase()
    const selected = recovery?.profileId === requestProfileId ? recovery.entry : null
    if (recovery) {
      const exact = selected ? exactShelfRow(storedShelf, selected) : undefined
      // The existing download row carries a native item identity, not a
      // provider edition hash. A new item with the same title is not proof
      // of a match. The queue is already started; never imply cancellation.
      if (storedShelf.status !== 'ready' || !exact || item.kind !== 'book' ||
        (format !== 'epub' && format !== 'pdf') || exact.format !== format ||
        !exact.downloadId || exact.downloadId !== item.id) {
        refreshShelf(requestProfileId)
        const message = 'Download started separately, but the selected saved edition changed or could not be matched. Existing bookshelf records and files were kept. View Downloads to find the new download.'
        publishShelfNotice(requestProfileId, message); toast(message, { level: 'warning', transientKey: `bookshelf:${requestProfileId}:${renderedEpoch}:opds` })
        return
      }
      const saved = saveBookshelfEntry(exact, requestProfileId, storedShelf.raw, ownerCurrent)
      if (!ownerCurrent()) return
      refreshShelf(requestProfileId)
      if (saved.status !== 'saved') {
        const message = 'Download started separately, but Kinora could not confirm attaching it to the selected saved edition. Existing cached files were kept.'
        publishShelfNotice(requestProfileId, message); toast(message, { level: 'error', transientKey: `bookshelf:${requestProfileId}:${renderedEpoch}:opds` })
      } else publishShelfNotice(requestProfileId, null)
      return
    }
    // Ordinary catalogue queue: only a verified current shelf snapshot may
    // admit the new native item. Never write using an unknown raw receipt.
    if (item.kind !== 'book') {
      refreshShelf(requestProfileId)
      const message = 'A download was reported, but its item type is not a book. Existing bookshelf records and files were kept. View Downloads to inspect the reported item.'
      publishShelfNotice(requestProfileId, message); toast(message, { level: 'error', transientKey: `bookshelf:${requestProfileId}:${renderedEpoch}:opds` })
      return
    }
    if (storedShelf.status !== 'ready' || !item.id || (format !== 'pdf' && format !== 'epub')) {
      refreshShelf(requestProfileId)
      const message = `Download started, but Kinora could not save "${entry.title}" to this profile's Bookshelf.`
      publishShelfNotice(requestProfileId, message); toast(message, { level: 'error', transientKey: `bookshelf:${requestProfileId}:${renderedEpoch}:opds` })
      return
    }
    const id = `download:${item.id}`
    const existing = storedShelf.entries.find(book => book.id === id)
    const now = new Date().toISOString()
    const next = saveBookshelfEntry({
      id,
      title: entry.title,
      author: entry.authors.join(', ') || 'Unknown Author',
      format,
      addedAt: existing?.addedAt ?? now,
      lastOpenedAt: existing?.lastOpenedAt ?? now,
      hasCachedFile: existing?.hasCachedFile ?? false,
      downloadId: item.id,
    }, requestProfileId, storedShelf.raw, ownerCurrent)
    if (!ownerCurrent()) return
    refreshShelf(requestProfileId)
    if (next.status !== 'saved') {
      const message = next.status === 'full'
        ? `Download started, but bookshelf capacity (${BOOKSHELF_CAPACITY} books) is reached. Existing books and the download were kept.`
        : `Download started, but Kinora could not save "${entry.title}" to this profile's Bookshelf.`
      publishShelfNotice(requestProfileId, message); toast(message, { level: next.status === 'full' ? 'warning' : 'error', transientKey: `bookshelf:${requestProfileId}:${renderedEpoch}:opds` })
    } else publishShelfNotice(requestProfileId, null)
  }

  const handleRemoveBookshelfEntry = async (entry: BookshelfEntry) => {
    if (!ownerCurrent() || removalRef.current?.profileId === profileId) return
    const receipt = readBookshelf(profileId)
    const exact = exactShelfRow(receipt, entry)
    if (receipt.status !== 'ready' || !exact) {
      refuseStaleShelfSelection(profileId)
      return
    }
    entry = exact
    const request = { profileId, id: entry.id }
    removalRef.current = request
    // An older reader open must not recreate the removed shelf metadata.
    readerOpenGeneration.current += 1
    retireReaderPdfAdmission()
    downloadedBookOpenController.current?.abort()
    downloadedBookOpenController.current = null
    setDownloadOpening(null)
    setLocalOpening(null)
    setRemoval({ ...request, pending: true })
    const result = await removeBookshelfEntry(entry.id, request.profileId, () => ownerCurrent() && removalRef.current === request, receipt.raw)
    if (removalRef.current !== request || !ownerCurrent()) return
    removalRef.current = null
    if (result.status === 'not-confirmed') {
      refreshShelf(request.profileId)
      setRemoval({ ...request, pending: false, message: 'Could not confirm removing this book from the bookshelf. Its cached file was kept. Check storage and try again.' })
      return
    }
    refreshShelf(request.profileId)
    setRemoval(null)
    if (result.status === 'missing') {
      publishShelfOutcome(request.profileId, `"${entry.title}" is no longer on this profile's bookshelf. No cached file was deleted.`, 'warning')
    } else if (result.cleanup === 'not-confirmed') {
      publishShelfOutcome(request.profileId, `Removed "${entry.title}" from bookshelf, but could not confirm clearing its cached file. Your reading progress was kept.`, 'error')
    } else if (result.cleanup === 'retained') {
      publishShelfOutcome(request.profileId, `Updated "${entry.title}" on the bookshelf. A newer bookshelf or cache operation was left untouched.`, 'warning')
    } else {
      publishShelfOutcome(request.profileId, `Removed "${entry.title}" from bookshelf`, 'success')
    }
    // If the last row was removed, its search control disappears.
    requestAnimationFrame(() => {
      if (ownerCurrent() && !removalRef.current) {
        (result.entries.length ? shelfSearch.current : localBookOpenerRef.current)?.focus()
      }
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
        {!store.isKidsMode&&opdsReceipt.status!=='ready'&&<p role="alert">Saved OPDS catalogue settings could not be verified. <button type="button" className="btn btn-secondary btn-small" onClick={refreshOpdsReceipt}>Retry OPDS source index</button> <Link to="/sources?section=opds">Manage OPDS source recovery</Link></p>}
        {requestedCatalogueId&&!requestedCatalogue&&<p role="status">This OPDS catalogue is no longer available in the current source configuration. {!store.isKidsMode&&<Link to="/sources?section=opds">Manage OPDS catalogues in Sources</Link>}</p>}
        {!inNativeShell() && <p className="muted" role="note">Browser preview cannot fetch OPDS catalogue addresses. Catalogue browsing is available in the Kinora desktop app.</p>}
        {!inNativeShell() && <ContextualTip>Open a local book here without connecting an online catalogue. To browse an OPDS address, use the desktop app.</ContextualTip>}

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '14px' }}>
          <button
            type="button"
            className="btn btn-primary btn-small"
            onClick={() => {
              recoveryTargetRef.current = null
              fileInputRef.current?.click()
            }}
            ref={localBookOpenerRef}
            aria-describedby={currentLocalOpening ? localOpeningId : undefined}
            data-tour="book-open"
          >
            <Icon name="folder" size={15} />
            <span>Open a local book</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => { if(ownerCurrent())setOpdsModalOpen(true) }}
          >
            <Icon name="library" size={15} />
            <span>Browse OPDS Catalogues</span>
          </button>
        </div>

        {currentLocalOpening && (
          <p className="faint" id={localOpeningId} role="status">
            {currentLocalOpening.phase === 'opening'
              ? 'Opening selected book…'
              : `${currentLocalOpening.message} Try opening it again or choose a different file.`}
          </p>
        )}

        {currentDownloadOpening && (
          <div className="downloaded-book-opening" data-downloaded-reader-opening data-phase={currentDownloadOpening.phase}>
            <p className="faint" role="status">
              {currentDownloadOpening.phase === 'opening' ? 'Opening downloaded book…' : 'Could not open the downloaded book.'}
            </p>
            {currentDownloadOpening.phase === 'opening' && (
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => {
                  if (readerOpenGeneration.current !== currentDownloadOpening.generation) return
                  readerOpenGeneration.current += 1
                  retireReaderPdfAdmission()
                  downloadedBookOpenController.current?.abort()
                  downloadedBookOpenController.current = null
                  localBookOpenerRef.current?.focus({ preventScroll: true })
                  setDownloadOpening(null)
                  toast('Opening the book was cancelled. The download was kept.')
                }}
              >Cancel opening book</button>
            )}
            {currentDownloadOpening.showRetry && (
              <button
                ref={downloadedBookRetryRef}
                type="button"
                className="btn btn-secondary btn-small"
                aria-disabled={currentDownloadOpening.phase === 'opening'}
                onClick={() => {
                  if (currentDownloadOpening.phase === 'failed') {
                    void handleOpenDownloadedBook(currentDownloadOpening.downloadId, currentDownloadOpening.generation)
                  }
                }}
              >
                Retry opening download
              </button>
            )}
          </div>
        )}

        {readingProgress?.status === 'blocked' && (
          <div role="status" className="book-reader-admission-notice">
            Saved reading progress is unavailable. Existing storage has not been changed.{' '}
            <button type="button" className="btn btn-secondary btn-small" onClick={() => refreshProgressRead((value) => value + 1)}>Retry reading progress</button>
          </div>
        )}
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

        {shelfReceipt.status === 'unavailable' && (
          <div className="bookshelf-region bookshelf-recovery">
            <p role="alert">Saved bookshelf records could not be read safely. Existing books and cached files were kept.</p>
            <button type="button" className="btn btn-secondary btn-small" onClick={retryShelfRead}>Retry bookshelf</button>
          </div>
        )}
        {shelfNotice?.profileId === profileId && <p role="status" className="bookshelf-count bookshelf-persistent-notice">{shelfNotice.message}</p>}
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
            <p className="bookshelf-count" role="note">
              {bookshelf.length >= BOOKSHELF_CAPACITY
                ? `Bookshelf capacity reached (${BOOKSHELF_CAPACITY} books). Remove one before adding another. Existing books and files are kept.`
                : `${bookshelf.length} of ${BOOKSHELF_CAPACITY} saved books. Kinora does not automatically remove saved books.`}
            </p>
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
                  ref={(node) => {
                    if (node) shelfOpeners.current.set(entry.id, node)
                    else shelfOpeners.current.delete(entry.id)
                    if (entry.id === shelfRevealId) shelfReveal.current = node
                  }}
                  disabled={Boolean(currentRemoval?.pending)}
                  onClick={() => void handleReopenBookshelfItem(entry)}
                >
                  {entry.title} ({entry.format.toUpperCase()}){entry.opdsCatalogueName ? ` · ${entry.opdsCatalogueName}` : ''}{shelfEditionLabels.get(entry.id)}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  aria-label={`Remove ${entry.title}${shelfEditionLabels.get(entry.id) ?? ''} from bookshelf`}
                  aria-disabled={Boolean(currentRemoval?.pending)}
                  aria-describedby={currentRemoval?.id === entry.id && currentRemoval.message ? `${shelfId}-remove-error` : undefined}
                  onClick={() => void handleRemoveBookshelfEntry(entry)}
                >
                  <Icon name="trash" size={15} aria-hidden="true" />
                </button>
                </span>
                {currentRemoval?.id === entry.id && (
                  currentRemoval.pending
                    ? <p role="status" className="faint">Removing from bookshelf…</p>
                    : currentRemoval.message && <p id={`${shelfId}-remove-error`} role="alert" className="field-error">{currentRemoval.message}</p>
                )}
                <span className="faint bookshelf-author">{entry.author}</span>
                {entry.cachePending && <span className="faint bookshelf-series">Offline file availability is unconfirmed.</span>}
                {entry.series && <span className="faint bookshelf-series">{entry.series}</span>}
                {unavailableBookIds.includes(entry.id) && (
                  <div className="bookshelf-recovery bookshelf-row-recovery">
                    <p role="status">{unreadableBookIds.includes(entry.id)
                      ? 'The saved book file could not be read. Your reading progress is still saved to this profile.'
                      : cacheUnavailableBookIds.includes(entry.id)
                        ? 'Cache unavailable. No download or file change. Reading progress kept.'
                        : 'The saved book file is not available on this device. Your reading progress is still saved to this profile.'}</p>
                    <div className="bookshelf-recovery-actions">
                      <button type="button" className="btn btn-secondary btn-small" onClick={() => void handleReopenBookshelfItem(entry, true)}>Retry saved book</button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() => {
                          recoveryTargetRef.current = { entry, profileId }
                          fileInputRef.current?.click()
                        }}
                      >Choose matching file</button>
                      {inNativeShell() && catalogues.length > 0 && (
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
                    </div>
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


      </div>
    </div>
  )

  const readerBook = readerProfileId === profileId && readerEpoch === renderedEpoch && renderedOwner ? activeBook : null
  // Async modal acquisition keeps the selection from the initiating render,
  // even if the same owner closes/reopens or changes recovery selection.
  const modalRecovery = recoveryTargetRef.current

  return (
    <>
      <MediaCategoryPage categoryId="books" customBannerHero={customHero} cardVariant="compact" />
      <BookReaderModal
        key={`${profileId}:${renderedEpoch}:${readerBook?.id ?? 'closed'}`}
        isOpen={readerOpen && readerBook !== null}
        onClose={() => {
          if (!ownerCurrent()) return
          const generation = ++readerOpenGeneration.current
          retireReaderPdfAdmission()
          const returnId = retryReaderReturn.current
          retryReaderReturn.current = null
          const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
          setReaderOpen(false)
          if (returnId) focusShelfAfterRetry(returnId, generation, previousFocus)
        }}
        title={readerBook?.title ?? 'Book Reader'}
        author={readerBook?.author}
        sourceName="Local Book"
        initialBook={readerBook}
        shelfAdmission={shelfNotice?.profileId === profileId ? shelfNotice.readerWarning : undefined}
      />
      <OpdsCatalogModal
        key={`${profileId}:${renderedEpoch}`}
        open={opdsModalOpen && ownerCurrent()}
        onCatalogConnected={() => completeOnboardingStep(profileId)}
        onDownloadStarted={(entry, item) => recordOpdsDownload(entry, item, modalRecovery)}
        initialCatalogUrl={requestedCatalogue?.url}
        initialCatalogId={requestedCatalogueId??undefined}
        manageSourcesLink={!store.isKidsMode && <Link to={fromOnboarding ? "/sources?section=opds&onboarding=books" : "/sources?section=opds"} onClick={() => setOpdsModalOpen(false)}>Manage OPDS catalogues in Sources</Link>}
        onClose={() => {
          if (!ownerCurrent()) return
          recoveryTargetRef.current = null
          setOpdsModalOpen(false)
          if (requestedCatalogueId) setSearchParams((current) => {
            const next = new URLSearchParams(current)
            next.delete('catalogue')
            return next
          }, { replace: true })
        }}
        onOpenBook={(book, sourceFile, catalogueName) => { void handleOpenOpdsBook(book, sourceFile, catalogueName, modalRecovery) }}
      />
    </>
  )
}
