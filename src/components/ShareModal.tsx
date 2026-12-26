import { type TitleClassificationDisplay } from '../lib/titleClassification'
import { playCopyOutcomeSound } from '../lib/soundEffects'
import { useEffect, useLayoutEffect, useState, useRef, useSyncExternalStore, useCallback } from 'react'
import { useProfiles } from '../state/profiles'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import { Icon } from './Icon'
import { Art } from './ui'
import { TitleClassificationBadge } from './AgeRatingBadge'
import { writeClipboardText, getClipboardHostFlight, subscribeClipboardHost, tryAcquireClipboardHost, releaseClipboardHost, type ClipboardHostLease } from '../lib/clipboard'
import './ShareModal.css'

export interface ShareItem {
  title: string
  kind: 'movie' | 'series' | 'episode' | 'channel' | 'programme' | 'resource'
  year?: number | string
  classification?: TitleClassificationDisplay | null
  genres?: string[]
  art?: string
  imdbId?: string
  tmdbId?: number | string
  synopsis?: string
  deepLinkPath?: string
  linkNote?: string
}

interface ShareModalProps {
  open: boolean
  onClose: () => void
  item: ShareItem | null
}

export function getCanonicalOrigin(): string {
  if (typeof window === 'undefined') return 'https://kinora.tv'
  const hostname = window.location.hostname
  const protocol = window.location.protocol
  const port = window.location.port
  if (
    protocol === 'tauri:' ||
    protocol === 'asset:' ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname.endsWith('.localhost') ||
    port === '5199' ||
    port === '5173' ||
    port === '3000'
  ) {
    return 'https://kinora.tv'
  }
  return window.location.origin
}

export function buildKinoraDeepLink(deepLinkPath?: string): { webUrl: string; appSchemeUrl: string } {
  const origin = getCanonicalOrigin()
  const rawPath = deepLinkPath
    ? deepLinkPath
    : typeof window !== 'undefined'
      ? window.location.pathname
      : '/'
  const normalizedPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`
  const webUrl = `${origin}${normalizedPath}`
  const appSchemeUrl = `kinora://${normalizedPath.replace(/^\/+/, '')}`
  return { webUrl, appSchemeUrl }
}

export function ShareModal({ open, onClose, item }: ShareModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [copiedReceipt, setCopiedReceipt] = useState<{ kind: 'imdb' | 'kinora' | 'app'; url: string } | null>(null)
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null)
  const flight = useSyncExternalStore(subscribeClipboardHost, getClipboardHostFlight, () => null)
  const operation = useRef<{ token: symbol; ownerCurrent: () => boolean; viewKey: string; format: 'web' | 'app' } | null>(null)
  const captureOwner = useProfileFeedbackOwner()
  const profile = useProfiles()
  const profileEpoch = profile.getProfileOwnershipSnapshot()?.epoch ?? null
  const generation = useRef(0)
  const [linkFormat, setLinkFormat] = useState<'web' | 'app'>('web')

  const focusTicket = useRef(Symbol('share-focus-owner'))
  const hasDialog = open && item !== null
  const ownerKey = item ? JSON.stringify([item.kind, item.title, buildKinoraDeepLink(item.deepLinkPath).webUrl, item.imdbId, item.tmdbId]) : ''
  useLayoutEffect(() => { focusTicket.current = Symbol('share-focus-owner') }, [ownerKey, profile.activeProfile.id, profile.activeProfile.createdAt, profileEpoch])
  useLayoutEffect(() => {
    generation.current += 1
    operation.current = null
    setLinkFormat('web')
    setCopiedReceipt(null)
    setFeedback(null)
    return () => { generation.current += 1; operation.current = null }
  }, [hasDialog, ownerKey, profile.activeProfile.id, profile.activeProfile.createdAt, profileEpoch])

  const requestClose = useCallback(() => {
    // Retire feedback synchronously even if a parent has not yet committed
    // the close; the actual host flight still owns its serialization slot.
    generation.current += 1
    operation.current = null
    setCopiedReceipt(null)
    setFeedback(null)
    onClose()
  }, [onClose])
  const changeFormat = (format: 'web' | 'app') => {
    if (format === linkFormat) return
    generation.current += 1
    operation.current = null
    setLinkFormat(format)
    setCopiedReceipt(null)
    setFeedback(null)
  }

  useEffect(() => {
    const dialog = dialogRef.current
    if (!hasDialog || !dialog) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const ticket = focusTicket.current
    const focusOwnerCurrent = captureOwner()
    if (!dialog.open) dialog.showModal()
    return () => {
      const before = document.activeElement
      if (dialog.open) dialog.close()
      const validReturn = ticket === focusTicket.current && focusOwnerCurrent() && opener?.isConnected
      if (validReturn && opener && (document.activeElement === document.body || dialog.contains(document.activeElement))) {
        opener.focus({ preventScroll: true })
      } else if (!validReturn && opener && before !== opener && document.activeElement === opener) {
        // Native dialog.close can itself restore its originally focused
        // element. Do not retain that stale restoration after owner ABA.
        opener.blur()
      }
    }
  }, [hasDialog, captureOwner])

  useEffect(() => {
    if (!hasDialog) return
    const onKeyDown = (e: KeyboardEvent) => {
      const dialog = dialogRef.current
      if (!dialog?.open || !dialog.contains(document.activeElement)) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        requestClose()
        return
      }
      if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"])',
      )).filter((control) => control.tabIndex >= 0 && control.getClientRects().length > 0 &&
        getComputedStyle(control).visibility === 'visible')
      const target = e.shiftKey
        ? document.activeElement === controls[0] && controls.at(-1)
        : document.activeElement === controls.at(-1) && controls[0]
      if (target) {
        e.preventDefault()
        target.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [hasDialog, requestClose])

  useEffect(() => {
    if (!copiedReceipt) return
    const t = setTimeout(() => { setCopiedReceipt(null); setFeedback(current => current?.error ? current : null) }, 2500)
    return () => clearTimeout(t)
  }, [copiedReceipt])

  if (!open || !item) return null

  const { webUrl, appSchemeUrl } = buildKinoraDeepLink(item.deepLinkPath)
  const activeKinoraUrl = linkFormat === 'web' ? webUrl : appSchemeUrl
  const imdbUrl = item.imdbId && /^tt\d+$/.test(item.imdbId) ? `https://www.imdb.com/title/${item.imdbId}/` : null
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  const selectedKind = linkFormat === 'web' ? 'kinora' : 'app'
  const copiedSelected = copiedReceipt?.kind === selectedKind && copiedReceipt.url === activeKinoraUrl
  const copiedImdb = copiedReceipt?.kind === 'imdb' && copiedReceipt.url === imdbUrl

  const pending = flight?.kind ?? null
  const pendingHere = !!flight && operation.current?.token === flight.token && operation.current.viewKey === ownerKey &&
    operation.current.format === linkFormat && operation.current.ownerCurrent()
  const startOperation = (kind: 'copy' | 'share') => {
    // Read the live slot, not a render snapshot: two dialog instances or
    // reentrant host callbacks cannot admit a second call.
    if (getClipboardHostFlight() || !dialogRef.current?.open) return null
    const ownerCurrent = captureOwner()
    if (!ownerCurrent()) return null
    const epoch = generation.current
    const dialog = dialogRef.current
    const lease = tryAcquireClipboardHost(kind)
    if (!lease) return null
    const token = lease.token
    if (!ownerCurrent() || generation.current !== epoch || !dialog?.open || dialog !== dialogRef.current) {
      releaseClipboardHost(lease)
      return null
    }
    const attempt = { token, lease, epoch, dialog, ownerCurrent }
    operation.current = {token, ownerCurrent, viewKey: ownerKey, format: linkFormat}
    setCopiedReceipt(null)
    setFeedback(null)
    return attempt
  }
  const isCurrent = (attempt: { token: symbol; epoch: number; dialog: HTMLDialogElement | null; ownerCurrent: () => boolean }) =>
    attempt.token === operation.current?.token && getClipboardHostFlight()?.token === attempt.token &&
    attempt.epoch === generation.current && !!attempt.dialog?.open && attempt.dialog === dialogRef.current && attempt.ownerCurrent()
  const finishOperation = (lease: ClipboardHostLease) => {
    if (operation.current?.token === lease.token) operation.current = null
    releaseClipboardHost(lease)
  }

  const copy = async (url: string, kind: 'imdb' | 'kinora' | 'app', event: React.MouseEvent<HTMLButtonElement>) => {
    const attempt = startOperation('copy')
    if (!attempt) return
    const trusted = event.nativeEvent.isTrusted
    const control = event.currentTarget
    try {
      if (!isCurrent(attempt)) return
      const copied = await writeClipboardText(url,attempt.lease)
      if (!isCurrent(attempt)) return
      if (trusted && attempt.dialog?.contains(control)) playCopyOutcomeSound(copied)
      if (!copied) {
        setFeedback({ error: true, text: 'Could not access clipboard' })
        return
      }
      setCopiedReceipt({ kind, url })
      setFeedback({ error: false, text: kind === 'imdb' ? 'IMDb link copied.' : kind === 'kinora' ? 'Web link copied.' : 'App link copied.' })
    } finally {
      finishOperation(attempt.lease)
    }
  }

  const handleNativeShare = async () => {
    if (!canNativeShare) return
    const attempt = startOperation('share')
    if (!attempt) return
    const payload = { title: item.title, text: `Check out ${item.title} on Kinora`, url: activeKinoraUrl }
    try {
      let supported = true
      try { if (typeof navigator.canShare === 'function') supported = navigator.canShare(payload) } catch { supported = false }
      if (!supported) {
        if (isCurrent(attempt)) setFeedback({ error: true, text: 'System sharing is unavailable for this link format. Copy Link instead.' })
        return
      }
      if (!isCurrent(attempt)) return
      await navigator.share(payload)
      if (isCurrent(attempt)) setFeedback({ error: false, text: 'Link handed to system sharing.' })
    } catch (error) {
      if (isCurrent(attempt) && (error as Error)?.name !== 'AbortError') {
        setFeedback({ error: true, text: 'Could not share the selected link. Copy it instead.' })
      }
    } finally {
      finishOperation(attempt.lease)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="share-modal-dialog"
      onClose={requestClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) requestClose()
      }}
      aria-label={`Share ${item.title}`}
    >
      <div className="share-modal-content">
        <header className="share-modal-header">
          <div className="share-modal-title-row">
            <Icon name="share" size={20} className="share-modal-icon" />
            <h3 className="share-modal-heading">Share Title</h3>
          </div>
          <button
            type="button"
            className="share-modal-close-btn"
            onClick={requestClose}
            aria-label="Close share dialog"
          >
            <Icon name="x" size={18} />
          </button>
        </header>

        {/* Media Preview Card */}
        <div className="share-media-card">
          {item.art ? (
            <Art src={item.art} alt={item.title} className="share-media-art" fallbackIcon={item.kind === 'series' ? 'series' : 'film'} />
          ) : (
            <div className="share-media-art-placeholder">
              <Icon name="film" size={24} />
            </div>
          )}
          <div className="share-media-info">
            <span className="share-media-kind-badge">{item.kind.toUpperCase()}</span>
            <h4 className="share-media-title">{item.title}</h4>
            <div className="share-media-meta">
              {item.year && <span>{item.year}</span>}
              <TitleClassificationBadge display={item.classification} className="share-cert-badge-mark" scope={item.kind === 'episode' ? 'series' : undefined} />
              {item.genres && item.genres.length > 0 && <span>{item.genres.slice(0, 2).join(', ')}</span>}
            </div>
            {item.synopsis && (
              <p className="share-media-synopsis" style={{ fontSize: '0.8125rem', color: 'var(--text-2)', marginTop: '8px', lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                {item.synopsis}
              </p>
            )}
          </div>
        </div>

        {/* TMDB & IMDb Metadata Integration */}
        {item.tmdbId && (
          <div className="share-section">
            <h5 className="share-section-title">The Movie Database (TMDB)</h5>
            <div className="share-imdb-card">
              <div className="share-imdb-info">
                <span className="share-imdb-badge" style={{ background: '#01b4e4' }}>TMDB</span>
                <span className="share-imdb-id">#{item.tmdbId}</span>
                <span className="share-verified-tag">
                  <Icon name="check" size={12} /> Enriched
                </span>
              </div>
              <div className="share-imdb-actions">
                <a
                  href={`https://www.themoviedb.org/${item.kind === 'series' ? 'tv' : 'movie'}/${item.tmdbId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-sm"
                  title="Open official TMDB page"
                >
                  <Icon name="externalLink" size={14} /> Open TMDB
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Verified IMDb Integration */}
        <div className="share-section">
          <h5 className="share-section-title">IMDb Title Page</h5>
          {item.imdbId && imdbUrl ? (
            <div className="share-imdb-card">
              <div className="share-imdb-info">
                <span className="share-imdb-badge">IMDb</span>
                <span className="share-imdb-id">{item.imdbId}</span>
                <span className="share-verified-tag">
                  <Icon name="check" size={12} /> Verified
                </span>
              </div>
              <div className="share-imdb-actions">
                <a
                  href={imdbUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-sm"
                  title="Open official IMDb page"
                >
                  <Icon name="externalLink" size={14} /> Open IMDb
                </a>
                <button
                  type="button"
                  className={`btn btn-secondary btn-sm ${copiedImdb ? 'is-success' : ''}`}
                  disabled={pending !== null}
                  onClick={(event) => copy(imdbUrl, 'imdb', event)}
                >
                  <Icon name={copiedImdb ? 'check' : 'copy'} size={14} />
                  {copiedImdb ? 'Copied!' : 'Copy IMDb Link'}
                </button>
              </div>
            </div>
          ) : (
            <div className="share-imdb-unavailable">
              <Icon name="info" size={16} />
              <span>No verified IMDb identifier associated with this item.</span>
            </div>
          )}
        </div>

        {/* Kinora Link */}
        <div className="share-section">
          <div className="share-format-heading">
            <h5 className="share-section-title" style={{ margin: 0 }}>Kinora Deep Link</h5>
            <div className="share-link-format-pills" role="group" aria-label="Link format">
              <button
                type="button"
                className={`share-pill-btn ${linkFormat === 'web' ? 'is-active' : ''}`}
                aria-pressed={linkFormat === 'web'}
                onClick={() => changeFormat('web')}
              >
                Web ({webUrl.startsWith('https:') ? 'https' : 'http'})
              </button>
              <button
                type="button"
                className={`share-pill-btn ${linkFormat === 'app' ? 'is-active' : ''}`}
                aria-pressed={linkFormat === 'app'}
                onClick={() => changeFormat('app')}
              >
                App (kinora://)
              </button>
            </div>
          </div>
          <div className="share-url-row">
            <input
              type="text"
              readOnly
              value={activeKinoraUrl}
              className="share-url-input"
              aria-label="Kinora share URL"
            />
            <button
              type="button"
              className={`btn btn-primary btn-sm ${copiedSelected ? 'is-success' : ''}`}
              disabled={pending !== null}
              onClick={(event) => copy(activeKinoraUrl, selectedKind, event)}
            >
              <Icon name={copiedSelected ? 'check' : 'copy'} size={14} />
              {copiedSelected ? 'Copied!' : 'Copy Link'}
            </button>
          </div>
        </div>

        {item.linkNote && <p className="share-operation-note">{item.linkNote}</p>}
        {feedback && <p className="share-operation-note" role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
        {pending && <p className="share-operation-note" role="status">{pendingHere ? (pending === 'share' ? 'Opening system sharing…' : 'Copy operation in progress…') : 'A previous share or copy operation is still in progress. Wait for it to finish before trying again.'}</p>}
        {!canNativeShare && <p className="share-operation-note">System sharing is unavailable in this environment. Copy the link instead.</p>}

        {/* Native System Share */}
        {canNativeShare && (
          <div className="share-native-row">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleNativeShare}
              disabled={pending !== null}
            >
              <Icon name="share" size={15} /> Share via System Dialog...
            </button>
          </div>
        )}
      </div>
    </dialog>
  )
}
