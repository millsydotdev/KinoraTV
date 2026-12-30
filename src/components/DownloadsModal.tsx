// DownloadsModal.tsx - Modal interface for managing offline VOD and episode downloads.
// Strictly adheres to project typography standards: zero em-dashes across all code and comments.

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Icon, type IconName } from './Icon'
import { Art } from './ui'
import { Dialog } from './Dialog'
import { useBackgroundTasks } from './BackgroundTaskCenter'
import {
  cancelDownload,
  deleteDownload,
  getDownloads,
  getDownloadStorageCapacity,
  IngestError,
  inNativeShell,
  type DownloadStorageCapacity,
  pauseDownload,
  resumeDownload,
  type DownloadItem,
} from '../lib/native'
import {
  calculateProgress,
  downloadCleanupPending,
  formatBytes,
  formatEta,
  formatSpeed,
  getOfflinePlaybackUrl,
  statusLabel,
  statusTone,
} from '../lib/downloader'
import { getTopOverlay } from '../lib/overlayFocus'
import { focusAndReveal } from '../lib/remoteNav'
import { normalizeSearchString } from '../lib/globalSearchMatrix'
import './DownloadsModal.css'

export interface DownloadsModalProps {
  open: boolean
  onClose: () => void
  onPlayItem?: (item: DownloadItem, streamUrl: string) => void
  onOpenBookItem?: (item: DownloadItem) => void
  allowOfflineMediaPlayback?: boolean
}

type FilterTab = 'all' | 'queue' | 'completed'
type DestructiveDownloadAction = 'cancel' | 'delete'
type ReportedDownloadAction = DestructiveDownloadAction | 'pause' | 'resume' | 'retry'
type DownloadConfirmation = { id: string; action: DestructiveDownloadAction }
const completedCancelMessage = 'This download already finished. Use Delete to remove the saved file.'
type CapacityView = DownloadStorageCapacity | { status: 'checking' }
const LOW_DOWNLOAD_SPACE_BYTES = 512 * 1024 * 1024
const DOWNLOAD_PAGE_SIZE = 32

function downloadFallbackIcon(kind: DownloadItem['kind']): IconName {
  switch (kind) {
    case 'book': return 'book'
    case 'audio': return 'audio'
    case 'episode': return 'tv'
    case 'movie':
    case 'video': return 'film'
    default: return 'download'
  }
}

function canCancelDownload(item: DownloadItem): boolean {
  return item.status === 'downloading' || item.status === 'paused' || item.status === 'queued' ||
    downloadCleanupPending(item) === 'cancel'
}

function isInDownloadQueue(item: DownloadItem): boolean {
  return item.status !== 'completed' && (item.status !== 'cancelled' || downloadCleanupPending(item) !== null)
}

export function DownloadsModal({ open, onClose, onPlayItem, onOpenBookItem, allowOfflineMediaPlayback = true }: DownloadsModalProps) {
  const { startTask, completeTask, failTask, unconfirmTask } = useBackgroundTasks()
  const nativeAvailable = inNativeShell()
  const [items, setItems] = useState<DownloadItem[]>([])
  const [filter, setFilter] = useState<FilterTab>('all')
  const [titleQuery, setTitleQuery] = useState('')
  const [visibleLimit, setVisibleLimit] = useState(DOWNLOAD_PAGE_SIZE)
  const [revealId, setRevealId] = useState<string | null>(null)
  const revealTitleRef = useRef<HTMLSpanElement>(null)
  const showMoreRef = useRef<HTMLButtonElement>(null)
  const titleSearchRef = useRef<HTMLInputElement>(null)
  const titleSearchId = useId()
  const [loading, setLoading] = useState(open && nativeAvailable)
  const [loadError, setLoadError] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<DownloadConfirmation | null>(null)
  const safeConfirmationButton = useRef<HTMLButtonElement>(null)
  const confirmationOpener = useRef<HTMLButtonElement | null>(null)
  const restoreConfirmationFocus = useRef(false)
  const filterTabsRef = useRef<HTMLDivElement>(null)
  const [capacity, setCapacity] = useState<CapacityView>({ status: 'checking' })
  const capacityInFlight = useRef(false)
  const descriptionId = useId()
  const resultsId = useId()
  const refreshSequence = useRef(0)
  const viewGeneration = useRef(0)
  const actionsInFlight = useRef(new Map<string, string>())
  const [pendingActions, setPendingActions] = useState<ReadonlyMap<string, string>>(() => new Map())
  const actionsUnavailable = !nativeAvailable || loading || loadError

  const tabItems = items.filter((item) => {
    if (filter === 'queue') {
      return isInDownloadQueue(item)
    }
    if (filter === 'completed') {
      return item.status === 'completed'
    }
    return true
  })

  const titleTerms = normalizeSearchString(titleQuery).split(/[\s\p{P}]+/u).filter(Boolean)
  const filteredItems = titleTerms.length
    ? tabItems.filter((item) => {
        const searchableTitle = normalizeSearchString(item.title)
        return titleTerms.every((term) => searchableTitle.includes(term))
      })
    : tabItems
  const hasNoTitleMatch = titleTerms.length > 0 && tabItems.length > 0 && filteredItems.length === 0
  const queueCount = items.filter(isInDownloadQueue).length
  const completedCount = items.filter((i) => i.status === 'completed').length

  const visibleItems = filteredItems.slice(0, visibleLimit)

  const refreshDownloads = async (showLoading = false) => {
    const sequence = ++refreshSequence.current
    if (showLoading) {
      setLoading(true)
      setLoadError(false)
      setActionError(null)
    }
    try {
      const list = await getDownloads(true)
      if (sequence !== refreshSequence.current) return
      setItems(list)
      setLoadError(false)
      return list
    } catch {
      if (sequence !== refreshSequence.current) return
      setLoadError(true)
    } finally {
      if (sequence === refreshSequence.current) setLoading(false)
    }
  }

  const refreshCapacity = async () => {
    if (capacityInFlight.current) return
    const generation = viewGeneration.current
    capacityInFlight.current = true
    setCapacity({ status: 'checking' })
    try {
      const current = await getDownloadStorageCapacity()
      if (generation === viewGeneration.current) setCapacity(current)
    } catch {
      if (generation === viewGeneration.current) setCapacity({ status: 'unavailable' })
    } finally {
      if (generation === viewGeneration.current) capacityInFlight.current = false
    }
  }

  useLayoutEffect(() => {
    if (!open) return
    setActionError(null)
    setLoadError(false)
    setLoading(nativeAvailable)
    // Re-keying the dialog for a profile switch invalidates probes at unmount,
    // before a promise from the old view can navigate the new one.
    return () => {
      viewGeneration.current++
      actionsInFlight.current.clear()
      capacityInFlight.current = false
      confirmationOpener.current = null
      restoreConfirmationFocus.current = false
    }
  }, [open, nativeAvailable])

  useLayoutEffect(() => {
    if (!open) return
    if (confirmation) {
      safeConfirmationButton.current?.focus()
    } else if (restoreConfirmationFocus.current) {
      restoreConfirmationFocus.current = false
      const opener = confirmationOpener.current
      confirmationOpener.current = null
      if (opener?.isConnected) opener.focus()
      else filterTabsRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus()
    }
  }, [confirmation, open])

  useLayoutEffect(() => {
    if (!confirmation || visibleItems.some((item) => item.id === confirmation.id)) return
    confirmationOpener.current = null
    restoreConfirmationFocus.current = true
    setConfirmation(null)
  }, [confirmation, visibleItems])

  useLayoutEffect(() => {
    if (!open || !revealId) return
    const target = revealTitleRef.current ?? showMoreRef.current ?? filterTabsRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
    if (target) focusAndReveal(target, false)
    setRevealId(null)
  }, [open, revealId])

  useEffect(() => {
    setActionError(null)
    if (open) {
      setPendingActions(new Map())
      setConfirmation(null)
      setTitleQuery('')
      setVisibleLimit(DOWNLOAD_PAGE_SIZE)
      setRevealId(null)
      if (!nativeAvailable) {
        setItems([])
        setLoadError(false)
        setLoading(false)
        setCapacity({ status: 'unsupported' })
        return
      }
      void refreshDownloads(true)
      void refreshCapacity()
      return () => { refreshSequence.current++ }
    }
    setLoading(false)
    setLoadError(false)
  }, [open, nativeAvailable])

  // Polling loop for active downloads
  useEffect(() => {
    if (!open || !nativeAvailable || loadError || pendingActions.size > 0) return

    const hasActive = items.some(
      (i) => i.status === 'downloading' || i.status === 'queued'
    )
    if (!hasActive) return

    let polling = false
    const timer = setInterval(() => {
      if (polling || actionsInFlight.current.size > 0) return
      polling = true
      void refreshDownloads().finally(() => { polling = false })
    }, 1500)

    return () => clearInterval(timer)
  }, [open, items, nativeAvailable, loadError, pendingActions])

  // Native modal dialogs inert the page but some browsers let reverse-Tab leave
  // a nested top-layer dialog. Keep the keyboard loop on this topmost dialog.
  useEffect(() => {
    if (!open) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' && (event.key !== 'Escape' || !confirmation)) return

      const dialog = document.getElementById(descriptionId)?.closest('dialog')
      if (!dialog || !dialog.open || getTopOverlay() !== dialog) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        restoreConfirmationFocus.current = true
        setConfirmation(null)
        return
      }

      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => {
        const style = window.getComputedStyle(element)
        return (
          !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
          element.tabIndex >= 0 && style.display !== 'none' &&
          style.visibility !== 'hidden'
        )
      })
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!first || !last) return

      const activeElement = document.activeElement
      if (event.shiftKey && (activeElement === first || !dialog.contains(activeElement))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (activeElement === last || !dialog.contains(activeElement))) {
        event.preventDefault()
        first.focus()
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [confirmation, descriptionId, open])

  if (!open) return null

  const taskFailureMessages: Record<ReportedDownloadAction, string> = {
    pause: 'Could not pause this download.',
    resume: 'Could not resume this download.',
    retry: 'Could not retry this download.',
    cancel: 'Could not cancel this download.',
    delete: 'Could not delete this download.',
  }

  const runAction = async (
    id: string,
    label: string,
    action: () => Promise<unknown>,
    options: {
      requiresItem?: boolean
      skipSuccessRefresh?: boolean
      task?: ReportedDownloadAction
      failureMessage?: (current: DownloadItem[] | undefined, safeError: string | null) => string
    } = {},
  ) => {
    if (actionsUnavailable || actionsInFlight.current.has(id)) return
    const generation = viewGeneration.current
    actionsInFlight.current.set(id, label)
    setPendingActions(new Map(actionsInFlight.current))
    setActionError(null)
    const taskId = options.task && startTask(
      { pause: 'Pause download', resume: 'Resume download', retry: 'Retry download', cancel: 'Cancel download', delete: 'Delete download' }[options.task],
      'Waiting for the downloads service…', undefined, 'profile', `download-${options.task}`,
    )
    try {
      const result = await action()
      const resultObj = result && typeof result === 'object'
        ? (result as { id?: unknown; status?: unknown; errorMessage?: unknown })
        : null
      const resultMatchesId = resultObj !== null && resultObj.id === id
      const responseCorrelated = !options.requiresItem || (
        resultMatchesId &&
        (options.task === 'pause'
          ? resultObj.status === 'paused'
          : (options.task === 'resume' || options.task === 'retry') &&
            (resultObj.status === 'queued' || resultObj.status === 'downloading' || resultObj.status === 'completed'))
      )
      const responseFailed = (options.task === 'resume' || options.task === 'retry') &&
        resultMatchesId && resultObj.status === 'failed'
      const list = !options.skipSuccessRefresh && generation === viewGeneration.current
        ? await refreshDownloads() : undefined
      if (options.task) {
        const operation = options.task
        const item = list?.find((entry) => entry.id === id)
        const accepted = responseCorrelated && list !== undefined && generation === viewGeneration.current && (
          operation === 'pause' ? item?.status === 'paused'
            : operation === 'cancel' ? item?.status === 'cancelled' && downloadCleanupPending(item) === null
              : operation === 'delete' ? !item
                : item?.status === 'queued' || item?.status === 'downloading' || item?.status === 'completed'
        )
        const confirmedFailure = !accepted && (operation === 'retry' || operation === 'resume') && (
          (responseFailed && list === undefined) ||
          ((responseCorrelated || responseFailed) && list !== undefined && generation === viewGeneration.current && item?.status === 'failed')
        )
        if (confirmedFailure) {
          if (taskId) failTask(taskId, taskFailureMessages[operation])
          if (generation === viewGeneration.current) {
            const reason = item?.errorMessage?.trim() ||
              (typeof resultObj?.errorMessage === 'string' && resultObj.errorMessage.trim()) || ''
            const labelPrefix = operation === 'retry' ? 'Retry failed' : 'Resume failed'
            setActionError(reason
              ? `${labelPrefix}: ${reason}`
              : `${labelPrefix}. Check the download’s status before trying again.`)
          }
        } else if (!accepted) {
          if (taskId) unconfirmTask(taskId, 'The download outcome could not be checked. Open Downloads to check its current state.')
          if (generation === viewGeneration.current) {
            const unconfirmed = {
              pause: 'Pause could not be confirmed.',
              cancel: 'Cancellation could not be confirmed.',
              delete: 'Removal could not be confirmed.',
              retry: 'Retry could not be confirmed.',
              resume: 'Resume could not be confirmed.',
            } as const
            setActionError(operation === 'cancel' && item?.status === 'completed'
              ? completedCancelMessage
              : operation === 'cancel' && item && downloadCleanupPending(item)
                ? 'Cancellation cleanup is not confirmed. Use Retry cleanup to finish it.'
                : operation === 'delete' && item && downloadCleanupPending(item)
                  ? 'Removal is not confirmed. Use Retry removal to finish it.'
                  : unconfirmed[operation] + ' Check the download’s current status before trying again.')
          }
        } else if (taskId) {
          completeTask(taskId,
            operation === 'pause' ? 'Download paused.' : operation === 'cancel' ? 'Download cancelled.'
              : operation === 'delete' ? 'Download removed.' : item?.status === 'completed' ? 'The download has already finished.'
                : item?.status === 'queued' ? 'Download queued.' : 'Download in progress.',
          )
        }
      }
    } catch (error) {
      const genericMessage = 'Could not update this download. Check its status and try again.'
      if (generation !== viewGeneration.current) {
        if (taskId) unconfirmTask(taskId, 'The download outcome could not be checked. Open Downloads to check its current state.')
        return
      }
      const current = await refreshDownloads()
      if (generation !== viewGeneration.current) {
        if (taskId) unconfirmTask(taskId, 'The download outcome could not be checked. Open Downloads to check its current state.')
        return
      }
      const pending = current?.find((entry) => entry.id === id)
      const operation = options.task
      const confirmed = Boolean(operation && current && (
        operation === 'pause' ? pending?.status === 'paused'
          : operation === 'resume' || operation === 'retry'
            ? pending?.status === 'queued' || pending?.status === 'downloading' || pending?.status === 'completed'
            : operation === 'cancel' ? pending?.status === 'cancelled' && downloadCleanupPending(pending) === null
              : operation === 'delete' ? pending === undefined
                : false
      ))
      const noEffectConfirmed = Boolean(operation && current && pending && (
        operation === 'pause' ? pending.status === 'downloading'
          : operation === 'resume' || operation === 'retry' ? pending.status === 'failed'
            : operation === 'cancel' ? pending.status === 'queued' || pending.status === 'downloading' || pending.status === 'paused' || pending.status === 'completed'
              : operation === 'delete' ? downloadCleanupPending(pending) === null
                : false
      ))
      if (taskId && operation) {
        if (confirmed) {
          const result = operation === 'pause'
            ? 'Download paused. Current status confirms the change after the request returned an error.'
            : operation === 'cancel' ? 'Download cancelled. Current status confirms cleanup after the request returned an error.'
              : operation === 'delete' ? 'Download removed. Current inventory confirms it is gone after the request returned an error.'
                : pending?.status === 'completed' ? 'The download has already finished.'
                  : 'Download in progress. Current status confirms the transfer after the request returned an error.'
          completeTask(taskId, result)
        } else if (operation === 'cancel' && pending && downloadCleanupPending(pending)) {
          unconfirmTask(taskId, 'Cancellation cleanup is not confirmed. Use Retry cleanup in Downloads to finish it.')
        } else if (operation === 'delete' && pending && downloadCleanupPending(pending)) {
          unconfirmTask(taskId, 'Removal cleanup is not confirmed. Use Retry removal in Downloads to finish it.')
        } else if (!current || (!pending && operation !== 'delete') || !noEffectConfirmed) {
          unconfirmTask(taskId, 'The download outcome could not be checked. Open Downloads to check its current state.')
        } else {
          failTask(taskId, taskFailureMessages[operation])
        }
      }
      const safeErrorMessage = error instanceof IngestError && error.message.trim()
        ? error.message.trim()
        : null
      if (confirmed) return
      const unconfirmedMessage: Record<ReportedDownloadAction, string> = {
        pause: 'Pause could not be confirmed. Check the download’s current status before trying again.',
        resume: 'Resume could not be confirmed. Check the download’s current status before trying again.',
        retry: 'Retry could not be confirmed. Check the download’s current status before trying again.',
        cancel: 'Cancellation could not be confirmed. Check the download’s current status before trying again.',
        delete: 'Removal could not be confirmed. Check the download’s current status before trying again.',
      }
      setActionError(operation === 'cancel' && pending?.status === 'completed'
        ? completedCancelMessage
        : operation === 'cancel' && pending && downloadCleanupPending(pending)
          ? 'Cancellation cleanup is not confirmed. Use Retry cleanup to finish it.'
          : operation === 'delete' && pending && downloadCleanupPending(pending)
            ? 'Removal is not confirmed. Use Retry removal to finish it.'
            : operation && !noEffectConfirmed ? unconfirmedMessage[operation]
              : options.failureMessage?.(current, safeErrorMessage) ?? safeErrorMessage ?? genericMessage)
    } finally {
      if (generation === viewGeneration.current) {
        actionsInFlight.current.delete(id)
        setPendingActions(new Map(actionsInFlight.current))
      }
    }
  }

  const handlePause = (id: string) => runAction(id, 'Pausing', () => pauseDownload(id), { requiresItem: true, task: 'pause' })
  const handleResume = (id: string, retry: boolean) => runAction(
    id,
    retry ? 'Retrying' : 'Resuming',
    () => resumeDownload(id),
    {
      requiresItem: true,
      task: retry ? 'retry' : 'resume',
      failureMessage: (current, safeError) => {
        if (safeError) return safeError
        const entry = current?.find((item) => item.id === id)
        if (entry?.status === 'completed') return 'This download has already finished.'
        if (entry?.status === 'cancelled') return 'This download was cancelled. Start a new download instead.'
        if (current && !entry) return 'This download is no longer in the queue.'
        return retry
          ? 'Could not retry this download. Check its status and try again.'
          : 'Could not resume this download. Check its status and try again.'
      },
    },
  )
  const requestConfirmation = (item: DownloadItem, action: DestructiveDownloadAction, opener: HTMLButtonElement) => {
    if (actionsUnavailable || actionsInFlight.current.has(item.id)) return
    confirmationOpener.current = opener
    setConfirmation({ id: item.id, action })
  }

  const dismissConfirmation = () => {
    restoreConfirmationFocus.current = true
    setConfirmation(null)
  }

  const selectFilter = (next: FilterTab) => {
    confirmationOpener.current = null
    setConfirmation(null)
    setFilter(next)
    setVisibleLimit(DOWNLOAD_PAGE_SIZE)
    setRevealId(null)
  }

  const changeTitleQuery = (next: string) => {
    confirmationOpener.current = null
    setConfirmation(null)
    setTitleQuery(next)
    setVisibleLimit(DOWNLOAD_PAGE_SIZE)
    setRevealId(null)
  }

  const clearTitleQuery = () => {
    changeTitleQuery('')
    titleSearchRef.current?.focus()
  }

  const confirmDownloadAction = (intent: DownloadConfirmation) => {
    // The confirmed row may disappear. Keep keyboard focus on a stable tab
    // without choosing another download's destructive control.
    confirmationOpener.current = null
    restoreConfirmationFocus.current = true
    setConfirmation(null)
    const current = items.find((entry) => entry.id === intent.id)
    if (!current || actionsUnavailable || actionsInFlight.current.has(intent.id)) return
    if (intent.action === 'cancel') {
      if (!canCancelDownload(current)) {
        if (current.status === 'completed') setActionError(completedCancelMessage)
        return
      }
      void runAction(intent.id, 'Cancelling', () => cancelDownload(intent.id), {
        task: 'cancel',
        failureMessage: (updated, safeError) => updated?.some((entry) => entry.id === intent.id && entry.status === 'completed')
          ? completedCancelMessage
          : safeError ?? 'Could not cancel this download. Check its status and try again.',
      })
    } else {
      void runAction(intent.id, 'Deleting', () => deleteDownload(intent.id), {
        task: 'delete',
        failureMessage: (_current, safeError) => safeError ?? 'Could not delete this download. Check its status and try again.',
      })
    }
  }

  const openOfflineItem = (item: DownloadItem, onReady: (url: string) => void) => {
    const generation = viewGeneration.current
    const url = getOfflinePlaybackUrl(item)
    return runAction(item.id, 'Checking file', async () => {
      // Native HEAD validates the saved file without reading the media body.
      const controller = new AbortController()
      const timeout = window.setTimeout(() => controller.abort(), 4000)
      try {
        const response = await fetch(url, { method: 'HEAD', cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw new Error('Saved file could not be opened.')
        if (generation === viewGeneration.current) onReady(url)
      } finally {
        window.clearTimeout(timeout)
      }
    }, {
      skipSuccessRefresh: true,
      failureMessage: (current) => current?.find((entry) => entry.id === item.id)?.status === 'failed'
        ? 'This download is no longer available. Choose Retry to restore it.'
        : 'Could not open this saved file. Check that your download storage is connected, then try again.',
    })
  }


  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      className="downloads-dialog"
      describedBy={descriptionId}
      title={(
        <span className="downloads-modal-title">
          <Icon name="download" size={20} />
          <span>Downloads &amp; Offline Playback</span>
        </span>
      )}
    >
      <div className="downloads-modal">
        <p id={descriptionId} className="downloads-modal-subtitle">
          Manage downloaded movies, episodes, audio, and books on this device. Only download files your source permits; Kinora does not bypass DRM.
        </p>

        <section className="downloads-capacity" aria-label="Download storage">
          <div className="downloads-capacity-state" role="status"
            data-capacity-status={capacity.status}
            data-available-bytes={capacity.status === 'available' ? capacity.availableBytes : undefined}
            data-total-bytes={capacity.status === 'available' ? capacity.totalBytes : undefined}>
            <span>Saved files stay on this device until you delete them. Low space never automatically deletes saved downloads.</span>
            {capacity.status === 'checking' && 'Checking available download space…'}
            {capacity.status === 'unavailable' && 'Download space couldn’t be checked.'}
            {capacity.status === 'unsupported' && 'Space reporting isn’t supported in this version of Kinora.'}
            {capacity.status === 'available' && (
              <>
                <span>{formatBytes(capacity.availableBytes)} available for downloads</span>
                {capacity.availableBytes < LOW_DOWNLOAD_SPACE_BYTES && (
                  <span className="downloads-capacity-warning">Low storage space</span>
                )}
              </>
            )}
          </div>
          {capacity.status !== 'unsupported' && (
            <button type="button" className="btn btn-secondary btn-small"
              aria-disabled={capacity.status === 'checking'} onClick={() => void refreshCapacity()}>
              Refresh download space
            </button>
          )}
        </section>

        <div ref={filterTabsRef} className="downloads-filter-tabs" role="tablist" aria-label="Download status">
          {([
            ['all', 'All', items.length],
            ['queue', 'Queue', queueCount],
            ['completed', 'Completed', completedCount],
          ] as const).map(([id, label, count], index, tabs) => (
            <button
              key={id}
              id={`${resultsId}-${id}`}
              type="button"
              role="tab"
              aria-controls={resultsId}
              aria-selected={filter === id}
              tabIndex={filter === id ? 0 : -1}
              className={`downloads-tab ${filter === id ? 'active' : ''}`}
              onClick={() => selectFilter(id)}
              onKeyDown={(event) => {
                let next: FilterTab
                if (event.key === 'Home') next = 'all'
                else if (event.key === 'End') next = 'completed'
                else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                  const delta = event.key === 'ArrowLeft' ? -1 : 1
                  next = tabs[(index + delta + tabs.length) % tabs.length]![0]
                } else return
                event.preventDefault()
                selectFilter(next)
                document.getElementById(`${resultsId}-${next}`)?.focus()
              }}
            >
              {label}{nativeAvailable && !actionsUnavailable ? ` (${count})` : ''}
            </button>
          ))}
        </div>

        <div className="downloads-title-search">
          <label htmlFor={titleSearchId} className="sr-only">Search downloads by title</label>
          <Icon name="search" size={16} />
          <input
            ref={titleSearchRef}
            id={titleSearchId}
            type="search"
            className="input"
            placeholder="Search downloads by title"
            value={titleQuery}
            onChange={(event) => changeTitleQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || !titleQuery) return
              event.preventDefault()
              event.stopPropagation()
              clearTitleQuery()
            }}
          />
          {titleQuery && (
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Clear download search" onClick={clearTitleQuery}>
              <Icon name="close" size={16} />
            </button>
          )}
          {titleTerms.length > 0 && tabItems.length > 0 && !loadError && (
            <span className="sr-only" role="status">
              {filteredItems.length} matching {filteredItems.length === 1 ? 'download' : 'downloads'} in {filter === 'all' ? 'All' : filter === 'queue' ? 'Queue' : 'Completed'}
            </span>
          )}
        </div>

        <div className="downloads-modal-body" id={resultsId} role="tabpanel" aria-labelledby={`${resultsId}-${filter}`}>
          {actionError && (
            <div className="downloads-load-error" role="alert">
              <p>{actionError}</p>
            </div>
          )}
          {!nativeAvailable && <p role="status">Downloads require the Kinora desktop app. This browser cannot check or manage saved files.</p>}
          {loadError && (
            <div className="downloads-load-error" role="alert">
              <p>Could not load downloads. The saved inventory is unknown; existing files were not changed. Check storage and restart Kinora if needed.</p>
              {items.length > 0 && <p>Showing last checked status; files and progress are not currently verified.</p>}
              <button
                type="button"
                className="btn btn-secondary btn-small"
                aria-label="Retry loading downloads"
                onClick={() => { void refreshDownloads(true) }}
              >
                Try again
              </button>
            </div>
          )}
          {nativeAvailable && loading && (
            <p className="downloads-loading-state" role="status">Loading downloads...</p>
          )}
          {!nativeAvailable || (loading && items.length === 0) ? null : filteredItems.length === 0 ? (loading || loadError) ? null : (
            <div className="downloads-empty-state">
              <Icon name={hasNoTitleMatch ? 'search' : 'download'} size={32} />
              <p className="downloads-empty-title">
                {hasNoTitleMatch
                  ? 'No downloads match that title'
                  : filter === 'queue'
                  ? 'No downloads waiting or needing a retry'
                  : filter === 'completed'
                  ? 'No completed downloads yet'
                  : 'No downloads saved on this device'}
              </p>
              <p className="downloads-empty-hint">
                {hasNoTitleMatch
                  ? 'Try another title or clear your search.'
                  : 'Downloaded books open in Reader; movies, episodes, and audio are ready for offline playback.'}
              </p>
            </div>
          ) : (
            <div className="downloads-list">
              {visibleItems.map((item) => {
                const totalKnown = item.totalBytes > 0
                const progress = calculateProgress(item.downloadedBytes, item.totalBytes)
                const amount = formatBytes(item.downloadedBytes)
                const pendingAction = pendingActions.get(item.id)
                const cleanupPending = downloadCleanupPending(item)
                const tone = pendingAction ? 'faint' : cleanupPending ? 'warn' : statusTone(item.status)
                const isDownloading = item.status === 'downloading'
                const isPaused = item.status === 'paused'
                const isFailed = item.status === 'failed'
                const isCompleted = item.status === 'completed'
                const fallbackIcon = downloadFallbackIcon(item.kind)
                const titleId = `${descriptionId}-title-${item.id}`
                const intent = confirmation?.id === item.id ? confirmation : null
                const showsTransferProgress = isDownloading || isPaused || item.status === 'queued'

                return (
                  <div key={item.id} className="download-row">
                    <div className="download-row-media">
                      {item.artworkUrl ? (
                        <Art src={item.artworkUrl} alt="" contentId={`download:${item.id}`} className="download-artwork" fallbackIcon={fallbackIcon} />
                      ) : (
                        <div className="download-icon-fallback">
                          <Icon
                            name={fallbackIcon}
                            size={20}
                          />
                        </div>
                      )}
                    </div>

                    <div className="download-row-content">
                      <div className="download-header-line">
                        <span id={titleId} className="download-title" title={item.title} tabIndex={-1}
                          ref={item.id === revealId ? revealTitleRef : undefined}>
                          {item.title}
                        </span>
                        <span className={`download-status-badge ${tone}`} aria-live="polite">
                          {pendingAction || (cleanupPending === 'delete' ? 'Removal pending' : cleanupPending === 'cancel' ? 'Cleanup pending' : statusLabel(item.status))}
                        </span>
                      </div>

                      {showsTransferProgress && (
                        <div className="download-progress-container">
                          {(totalKnown || (isDownloading && !actionsUnavailable)) && (
                            <div
                              className="download-progress-bar"
                              role="progressbar"
                              aria-label={`Download progress for ${item.title}`}
                              aria-valuenow={totalKnown ? progress : undefined}
                              aria-valuetext={`${actionsUnavailable ? 'Last recorded: ' : ''}${totalKnown
                                ? `${amount} of ${formatBytes(item.totalBytes)}`
                                : `${amount} downloaded; total size unknown`}`}
                            >
                              <div
                                className={`download-progress-fill${totalKnown ? '' : ' download-progress-fill-indeterminate'}`}
                                style={totalKnown ? { width: `${progress}%` } : undefined}
                              />
                            </div>
                          )}
                          <div className="download-stats-line">
                            <span>{actionsUnavailable ? 'Last recorded: ' : ''}{totalKnown
                              ? `${amount} of ${formatBytes(item.totalBytes)} (${progress}%)`
                              : `${amount} downloaded · total size unknown`}</span>
                            {!actionsUnavailable && isDownloading && item.speedBps > 0 && (
                              <span>
                                {formatSpeed(item.speedBps)}
                                {totalKnown && item.etaSeconds !== null && ` · ETA: ${formatEta(item.etaSeconds)}`}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {isCompleted && (
                        <div className="download-completed-info">
                          <span>
                            {formatBytes(item.totalBytes)} · {actionsUnavailable ? 'Last recorded as completed; availability not checked' : item.kind === 'book' ? 'Ready to open in Reader' : allowOfflineMediaPlayback ? 'Ready for offline playback' : 'Offline playback unavailable in Kids Mode'}
                          </span>
                        </div>
                      )}

                      {isFailed && item.downloadedBytes > 0 && (
                        <div className="download-completed-info">
                          <span>{actionsUnavailable ? 'Last recorded: ' + formatBytes(item.downloadedBytes) + ' partial data' : formatBytes(item.downloadedBytes) + ' saved on this device'}</span>
                        </div>
                      )}
                      {cleanupPending && (
                        <div className="download-completed-info">
                          <span>Cleanup not confirmed. Last recorded progress: {amount}. Existing data may remain.</span>
                        </div>
                      )}

                      {(item.errorMessage?.trim() || isFailed) && (
                        <div className="download-error-text">
                          <Icon name="alertCircle" size={12} />
                          <span>
                            {cleanupPending === 'delete'
                              ? 'Download removal is pending. Saved data may remain; select Retry removal.'
                              : item.errorMessage?.trim() || (actionsUnavailable
                                ? 'Last recorded as failed; check storage or retry loading.'
                                : 'Download failed. Select Retry to try again.')}
                          </span>
                        </div>
                      )}
                    </div>

                    {intent && (
                      <div
                        className="download-confirmation"
                        role="group"
                        aria-label={intent.action === 'delete' ? 'Confirm deleting download' : 'Confirm cancelling download'}
                        onKeyDown={(event) => {
                          if (event.key !== 'Escape') return
                          event.preventDefault()
                          event.stopPropagation()
                          dismissConfirmation()
                        }}
                      >
                        <p>
                          {intent.action === 'delete'
                            ? <>Delete <strong>{item.title}</strong> and its saved data? This can’t be undone.</>
                            : cleanupPending === 'cancel'
                              ? <>Retry cleanup for <strong>{item.title}</strong> and discard any remaining saved progress?</>
                              : <>Cancel <strong>{item.title}</strong> and discard any saved progress? Select Pause instead to finish later.</>}
                        </p>
                        <div className="download-confirmation-actions">
                          <button ref={safeConfirmationButton} type="button" className="btn btn-secondary btn-small" onClick={dismissConfirmation}>
                            Keep download
                          </button>
                          <button type="button" className="btn btn-danger btn-small" aria-disabled={actionsUnavailable} onClick={() => confirmDownloadAction(intent)}>
                            {intent.action === 'cancel' ? cleanupPending === 'cancel' ? 'Retry cleanup and discard' : 'Cancel and discard' : isCompleted ? 'Delete saved file' : 'Delete download'}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="download-row-actions" hidden={Boolean(intent)}>
                      {isCompleted && item.kind === 'book' && onOpenBookItem && (
                        <button
                          type="button"
                          className="btn btn-primary btn-small"
                          onClick={() => openOfflineItem(item, () => onOpenBookItem(item))}
                          aria-disabled={actionsUnavailable || Boolean(pendingAction)}
                          aria-describedby={titleId}
                          title="Open book in Kinora Reader"
                        >
                          <Icon name="book" size={14} />
                          Open book
                        </button>
                      )}

                      {isCompleted && item.kind !== 'book' && allowOfflineMediaPlayback && onPlayItem && (
                        <button
                          type="button"
                          className="btn btn-primary btn-small"
                          onClick={() => openOfflineItem(item, (url) => onPlayItem(item, url))}
                          aria-disabled={actionsUnavailable || Boolean(pendingAction)}
                          aria-describedby={titleId}
                          title="Play offline stream"
                        >
                          <Icon name="play" size={14} />
                          Play
                        </button>
                      )}

                      {(isDownloading || isPaused || isFailed) && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-icon"
                          onClick={() => isDownloading ? handlePause(item.id) : handleResume(item.id, isFailed)}
                          aria-disabled={actionsUnavailable || Boolean(pendingAction)}
                          aria-label={isDownloading ? `Pause ${item.title}` : `${isFailed ? 'Retry' : 'Resume'} download ${item.title}`}
                          title={isDownloading ? 'Pause download' : `${isFailed ? 'Retry' : 'Resume'} download`}
                        >
                          <Icon name={isDownloading ? 'pause' : 'play'} size={14} />
                        </button>
                      )}

                      {canCancelDownload(item) && (
                        <button
                          type="button"
                          className={cleanupPending === 'cancel' ? 'btn btn-secondary btn-small' : 'btn btn-ghost btn-icon'}
                          onClick={(event) => requestConfirmation(item, 'cancel', event.currentTarget)}
                          aria-disabled={actionsUnavailable || Boolean(pendingAction)}
                          aria-label={cleanupPending === 'cancel' ? `Retry cleanup ${item.title}` : `Cancel ${item.title}`}
                          title={cleanupPending === 'cancel' ? 'Retry cancellation cleanup' : 'Cancel and discard partial download'}
                        >
                          <Icon name={cleanupPending === 'cancel' ? 'refresh' : 'close'} size={14} />
                          {cleanupPending === 'cancel' && 'Retry cleanup'}
                        </button>
                      )}

                      <button
                        type="button"
                        className={cleanupPending === 'delete' ? 'btn btn-secondary btn-small download-delete-btn' : 'btn btn-ghost btn-icon download-delete-btn'}
                        onClick={(event) => requestConfirmation(item, 'delete', event.currentTarget)}
                        aria-disabled={actionsUnavailable || Boolean(pendingAction)}
                        aria-label={cleanupPending === 'delete' ? `Retry removal ${item.title}` : `Delete download ${item.title}`}
                        title={cleanupPending === 'delete' ? 'Retry removing download and file' : 'Delete download and file'}
                      >
                        <Icon name="trash" size={14} />
                        {cleanupPending === 'delete' && 'Retry removal'}
                      </button>
                    </div>
                  </div>
                )
              })}
              {filteredItems.length > DOWNLOAD_PAGE_SIZE && (
                <p className="downloads-page-count" role="status">
                  Showing {visibleItems.length} of {filteredItems.length} {titleTerms.length ? 'matching downloads' : 'downloads'}
                </p>
              )}
              {filteredItems.length > visibleLimit && (
                <button ref={showMoreRef} type="button" className="btn btn-secondary downloads-show-more" onClick={() => {
                  setRevealId(filteredItems[visibleLimit]?.id ?? null)
                  setVisibleLimit(previous => previous + DOWNLOAD_PAGE_SIZE)
                }}>Show more downloads ({filteredItems.length - visibleLimit} remaining)</button>
              )}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  )
}
