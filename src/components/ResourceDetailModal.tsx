import { canLinkRadioStation } from '../lib/radioStationLinks'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { getTopOverlay } from '../lib/overlayFocus'
import { Link } from 'react-router-dom'
import { isEducationLesson } from '../lib/educationLessons'
import type { MediaResource, ResourceEndpointCheck } from '../data/personalLibrary'
import { cataloguePublisherName } from '../data/cataloguePublisher'
import { isNewsPublisherFeedRecord, isSportsPublisherFeedRecord, VERIFICATION_STATUS_META } from '../data/personalLibrary'
import { publisherFeedHostname, publisherFeedUrl } from '../lib/publisherFeeds'
import { classifyMediaResource, hasDirectResourcePlayback, isExternalPodcastReference, canProbeResourceEndpoint } from '../data/provenance'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { OpdsCatalogModal } from './OpdsCatalogModal'
import { PodcastFeedModal } from './PodcastFeedModal'
import './ResourceDetailModal.css'

interface ResourceDetailModalProps {
  resource: MediaResource | null
  radioSchedule?: ReactNode
  inLibrary: boolean
  isFavourite: boolean
  userNotes: string
  isEnabled?: boolean
  checkStatus?: 'online' | 'offline' | 'degraded' | 'unchecked'
  lastChecked?: number
  endpointCheck?: ResourceEndpointCheck
  isCustomResource?: boolean
  onClose: () => void
  onToggleLibrary: () => boolean | void
  onToggleFavourite: () => boolean | void
  onToggleEnabled?: () => boolean | void
  onSaveNotes: (notes: string) => boolean
  onSaveConfig?: (updates: Partial<MediaResource>) => void | boolean | null
  onVerifyNow?: (resourceId: string) => void | Promise<void>
  onPlay?: (resource: MediaResource) => void
  isPlaying?: boolean
  onImportPlaylist?: (resource: MediaResource) => void
  onImportGuide?: (resource: MediaResource) => void
  isPlaylistImported?: boolean
  isGuideImported?: boolean
  importingNative?: boolean
}

export function ResourceDetailModal({
  resource,
  radioSchedule,
  inLibrary,
  isFavourite,
  userNotes,
  isEnabled = true,
  checkStatus,
  lastChecked,
  endpointCheck,
  isCustomResource,
  onClose,
  onToggleLibrary,
  onToggleFavourite,
  onToggleEnabled,
  onSaveNotes,
  onSaveConfig,
  onVerifyNow,
  onPlay,
  isPlaying,
  onImportPlaylist,
  onImportGuide,
  isPlaylistImported = false,
  isGuideImported = false,
  importingNative = false,
}: ResourceDetailModalProps) {
  const [savedChangeError, setSavedChangeError] = useState<{ resourceId: string; placement: 'header' | 'footer' } | null>(null)
  const runSavedChange = (action: (() => boolean | void) | undefined, placement: 'header' | 'footer' = 'header') => {
    if (!resource) return
    const result = action?.()
    if (result === false) setSavedChangeError({ resourceId: resource.id, placement })
    else if (result === true) setSavedChangeError(null)
  }
  const changeErrorCopy = 'Could not save this personal source change. Your previous setting is unchanged.'
  const savedChangeErrorRef = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    savedChangeErrorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [savedChangeError])

  const [notes, setNotes] = useState(userNotes)
  const [editingNotes, setEditingNotes] = useState(false)
  const [noteSaveError, setNoteSaveError] = useState(false)
  const noteErrorId = useId()
  const noteErrorRef = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    if (noteSaveError) noteErrorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [noteSaveError])
  const [verifying, setVerifying] = useState(false)
  const [verificationError, setVerificationError] = useState(false)
  const [opdsOpen, setOpdsOpen] = useState(false)
  const [podcastFeedOpen, setPodcastFeedOpen] = useState(false)
  const [confirmExternalOpen, setConfirmExternalOpen] = useState(false)
  const externalTrigger = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    if (confirmExternalOpen) return
    const trigger = externalTrigger.current
    externalTrigger.current = null
    if (document.activeElement === document.body && trigger?.isConnected && getTopOverlay()?.contains(trigger)) {
      trigger.focus({ preventScroll: true })
    }
  }, [confirmExternalOpen])

  // Custom resource config editing
  const [editingConfigFor, setEditingConfigFor] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editUrl, setEditUrl] = useState('')
  const [editPlaybackUrl, setEditPlaybackUrl] = useState('')
  const [editProvider, setEditProvider] = useState('')
  const [editError, setEditError] = useState('')

  if (!resource) return null

  const statusMeta = VERIFICATION_STATUS_META[resource.verificationStatus] ?? VERIFICATION_STATUS_META.discovered
  const lessonVideo = isEducationLesson(resource)
  const sportsFeed = isSportsPublisherFeedRecord(resource)
  const newsFeed = isNewsPublisherFeedRecord(resource)
  const publisherFeed = sportsFeed || newsFeed
  const isPlayable = !publisherFeed && !lessonVideo && hasDirectResourcePlayback(resource)
  const mayPlay = isEnabled && (resource.category !== 'radio' || canLinkRadioStation(resource, () => isEnabled))
  const canBrowseEpisodes = !publisherFeed && resource.resourceType === 'rss'
  const isPodcastReference = isExternalPodcastReference(resource)
  const portalUrl = isPodcastReference ? (resource.discoveryUrl || resource.url) : resource.url
  const canOpenExternally = !publisherFeed && !isPlayable && Boolean(portalUrl)
  const isReadingReference = (resource.category === 'books' || resource.category === 'education') &&
    resource.resourceType !== 'opds' && !lessonVideo && canOpenExternally
  const editingConfig = editingConfigFor === resource.id
  const { provenance, capability } = classifyMediaResource(resource, inLibrary)
  const canCheckEndpoint = canProbeResourceEndpoint(resource)
  const supportText = publisherFeed ? 'Headlines and summaries only'
    : lessonVideo ? 'Configured lesson video (playback not verified)'
    : hasDirectResourcePlayback(resource) ? 'Direct media playback (when reachable)'
    : resource.resourceType === 'rss' ? 'Episode feed browsing (desktop)'
    : resource.resourceType === 'opds' ? 'Catalogue browsing only (desktop)'
    : resource.resourceType === 'm3u' || resource.resourceType === 'xmltv' ? 'Compatible import format (desktop)'
    : 'External / Catalog Reference'
  const endpointText = endpointCheck ? {
    checking: 'Checking endpoint…',
    'desktop-required': 'Desktop required; no browser request was sent.',
    responded: 'Endpoint responded; playback, entitlement and rights not tested.',
    'auth-required': 'Endpoint requires authorization; not connected.',
    blocked: 'Endpoint rejected by address or connection policy.',
    failed: 'Endpoint check failed; not a playback result.',
    unknown: 'Endpoint check inconclusive; availability not established.',
  }[endpointCheck.status] : 'Not checked this session.'


  const handleVerify = () => {
    if (!canCheckEndpoint || !onVerifyNow) return
    setVerificationError(false)
    setVerifying(true)
    void Promise.resolve()
      .then(() => onVerifyNow(resource.id))
      .catch(() => setVerificationError(true))
      .finally(() => setVerifying(false))
  }

  const beginNotesEdit = () => {
    setNotes(userNotes)
    setNoteSaveError(false)
    setEditingNotes(true)
  }
  const handleNotesSave = () => {
    if (!onSaveNotes(notes)) {
      setNoteSaveError(true)
      return
    }
    setNoteSaveError(false)
    setEditingNotes(false)
  }

  const beginConfig = () => {
    setEditName(resource.name)
    setEditProvider(cataloguePublisherName(resource) ?? '')
    setEditUrl(sportsFeed ? '' : resource.url)
    setEditPlaybackUrl(sportsFeed ? '' : resource.playbackUrl ?? '')
    setEditError('')
    setEditingConfigFor(resource.id)
  }
  const closeConfig = () => {
    setEditingConfigFor(null)
    setEditUrl('')
    setEditError('')
  }
  const handleConfigSave = () => {
    if (!onSaveConfig || editingConfigFor !== resource.id) return
    const name = editName.trim() || resource.name
    const provider = editProvider.trim() || cataloguePublisherName(resource) || ''
    if (sportsFeed) {
      const requested = editUrl.trim()
      const replacement = requested ? publisherFeedUrl(requested) : undefined
      if (requested && !replacement) {
        setEditError('Enter a public HTTP or HTTPS RSS or Atom address without credentials, or leave it blank.')
        return
      }
      if (onSaveConfig({ name, provider, ...(replacement ? { url: replacement } : {}) }) === false) {
        setEditError('Could not update this feed. Check for another source with this address or try again.')
        return
      }
    } else {
      if (onSaveConfig({ name, provider, url: editUrl.trim() || resource.url, playbackUrl: editPlaybackUrl.trim() || undefined }) === false) {
        setEditError('Could not save this source config. Your previous settings are unchanged; try again.')
        return
      }
    }
    closeConfig()
  }

  return (
    <>
      <Dialog open={true} onClose={onClose} title={resource.name} wide>
      <div className="res-detail-modal">
        {/* Top Badges & Status */}
        <div className="res-detail-header-meta">
          <div className="res-detail-status-block">
            <span className={`res-provenance-pill ${provenance.id === 'personal-source' ? 'res-prov-personal' : provenance.id === 'dev-fixture' ? 'res-prov-dev' : 'res-prov-public'}`} title={provenance.description}>
              {provenance.label}
            </span>
            <span className="res-cap-pill" title={capability.description}>
              <Icon name={capability.icon} size={13} />
              <span>{capability.label}</span>
            </span>
            <span className="res-status-pill" style={{ '--pill-color': statusMeta.tone } as React.CSSProperties}>
              <span className="res-status-dot" aria-hidden="true" />
              {publisherFeed ? `Recorded feed status: ${statusMeta.label} (not independently checked this session)` : `Recorded catalogue status: ${statusMeta.label}`}
            </span>
            <span className="res-detail-type-pill">{resource.resourceType.toUpperCase()}</span>
            {resource.country && <span className="res-detail-country-pill">{resource.country}</span>}
            {resource.language && <span className="res-detail-lang-pill">{resource.language}</span>}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {inLibrary && onToggleEnabled && (
              <button
                type="button"
                className={`res-toggle-btn ${isEnabled ? 'is-on' : 'is-off'}`}
                onClick={() => runSavedChange(onToggleEnabled)}
                title={isEnabled ? 'Source active: click to disable' : 'Source disabled: click to enable'}
              >
                <span className="res-switch-track"><span className="res-switch-thumb" /></span>
                <span>{isEnabled ? 'Active' : 'Disabled'}</span>
              </button>
            )}

            <button
              type="button"
              className={`res-detail-fav-btn ${isFavourite ? 'is-fav' : ''}`}
              onClick={() => runSavedChange(onToggleFavourite)}
              title={isFavourite ? 'Remove from favourites' : 'Mark as favourite'}
            >
              <Icon name="heart" size={18} />
              <span>{isFavourite ? 'Favourited' : 'Favourite'}</span>
            </button>
          </div>
        </div>

        {/* Description & Overview */}
        {savedChangeError?.resourceId === resource.id && savedChangeError.placement === 'header' && <p ref={savedChangeErrorRef} className="field-error" role="alert">{changeErrorCopy}</p>}
        <p className="res-detail-desc">{resource.description}</p>
        {resource.category === 'radio' && resource.playbackType === 'audio' && resource.playbackUrl && (
          <p className="faint">Station listing and schedule do not confirm live playback. Play Stream attempts to tune this station.</p>
        )}

        {/* Grid of Key Properties */}
        <div className="res-detail-props-grid">
          <div className="res-detail-prop">
            <span className="res-detail-prop-label">Provider</span>
            <span className="res-detail-prop-val">{cataloguePublisherName(resource) ?? 'Not listed'}</span>
          </div>

          <div className="res-detail-prop">
            <span className="res-detail-prop-label">Category</span>
            <span className="res-detail-prop-val">{resource.category} › {resource.subcategory.replace(/-/g, ' ')}</span>
          </div>

          <div className="res-detail-prop">
            <span className="res-detail-prop-label">Licence / Terms</span>
            <span className="res-detail-prop-val">{resource.licence ?? 'Not specified'}</span>
          </div>

          <div className="res-detail-prop">
            <span className="res-detail-prop-label">Licence evidence</span>
            <span className="res-detail-prop-val">Recorded terms, not independently verified here.</span>
          </div>

          <div className="res-detail-prop">
            <span className="res-detail-prop-label">Kinora Support</span>
            <span className="res-detail-prop-val">{supportText}</span>
          </div>

          <div className="res-detail-prop">
            <span className="res-detail-prop-label">Date Discovered</span>
            <span className="res-detail-prop-val">{resource.dateDiscovered}</span>
          </div>

          <div className="res-detail-prop">
            <span className="res-detail-prop-label">{publisherFeed ? 'Feed check during setup' : 'Recorded catalogue check'}</span>
            <span className="res-detail-prop-val">{resource.lastVerified}</span>
          </div>

          {resource.channelCount !== undefined && (
            <div className="res-detail-prop">
              <span className="res-detail-prop-label">Recorded Channel Count</span>
              <span className="res-detail-prop-val tnum">{resource.channelCount} {resource.channelCount === 1 ? 'channel' : 'channels'}</span>
            </div>
          )}

          {resource.epgAvailable !== undefined && (
            <div className="res-detail-prop">
              <span className="res-detail-prop-label">Recorded EPG Availability</span>
              <span className={`res-detail-prop-val ${resource.epgAvailable ? 'val-good' : 'val-warn'}`}>
                {resource.epgAvailable ? 'Available' : 'No Guide'}
              </span>
            </div>
          )}

          {resource.region && (
            <div className="res-detail-prop">
              <span className="res-detail-prop-label">Region</span>
              <span className="res-detail-prop-val">{resource.region}</span>
            </div>
          )}

          {canCheckEndpoint && (
            <div className="res-detail-prop">
              <span className="res-detail-prop-label">Current endpoint check</span>
              <span className="res-detail-prop-val" role="status">{endpointText}{endpointCheck?.checkedAt ? ` (${new Date(endpointCheck.checkedAt).toLocaleTimeString()})` : ''}</span>
            </div>
          )}
          {!publisherFeed && canCheckEndpoint && !endpointCheck && lastChecked && (
            <div className="res-detail-prop">
              <span className="res-detail-prop-label">Earlier recorded endpoint probe (not current)</span>
              <span className={`res-detail-prop-val val-${checkStatus === 'online' ? 'good' : 'warn'}`}>
                {checkStatus === 'online' ? 'Previously reported response' : checkStatus === 'offline' ? 'Previously reported failure' : 'Previously recorded check'} ({new Date(lastChecked).toLocaleTimeString()})
              </span>
            </div>
          )}
        </div>

        {/* What it Provides */}
        <div className="res-detail-section">
          <h4 className="res-detail-sec-title">What the catalogue says this resource provides</h4>
          <p className="res-detail-sec-body">{resource.provides}</p>
        </div>

        {/* Compatibility Notes */}
        {!sportsFeed && resource.compatibilityNotes && (
          <div className="res-detail-section">
            <h4 className="res-detail-sec-title">Recorded compatibility notes</h4>
            <p className="res-detail-sec-body font-mono">{resource.compatibilityNotes}</p>
            <p className="res-detail-sec-body">Catalogue notes are not confirmed current integration or licensing evidence.</p>
          </div>
        )}

        {/* URLs & Endpoints */}
        <div className="res-detail-section">
          <div className="res-detail-notes-head">
            <h4 className="res-detail-sec-title">Endpoints & Provenance</h4>
            {isCustomResource && !lessonVideo && onSaveConfig && !editingConfig && (
              <button type="button" className="text-btn" onClick={beginConfig}>
                <Icon name="edit" size={14} /> Edit Source Config
              </button>
            )}
          </div>

          {editingConfig ? (
            <div className="res-detail-config-edit" style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 }}>
              <div>
                <label style={{ fontSize: 12, color: 'var(--text-3)', display: 'block', marginBottom: 4 }}>Source Name</label>
                <input
                  type="text"
                  aria-label="Source Name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="personal-search-input"
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ fontSize: 12, color: 'var(--text-3)', display: 'block', marginBottom: 4 }}>Provider / Organisation</label>
                <input
                  type="text"
                  aria-label="Provider / Organisation"
                  value={editProvider}
                  onChange={(e) => setEditProvider(e.target.value)}
                  className="personal-search-input"
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ fontSize: 12, color: 'var(--text-3)', display: 'block', marginBottom: 4 }}>
                  {sportsFeed ? 'Replace feed address' : 'Endpoint / Portal URL'}
                </label>
                <input
                  type="url"
                  aria-label={sportsFeed ? 'Replace feed address' : 'Endpoint / Portal URL'}
                  placeholder={sportsFeed ? 'Leave blank to keep the saved address' : undefined}
                  value={editUrl}
                  onChange={(e) => setEditUrl(e.target.value)}
                  className="personal-search-input"
                  style={{ width: '100%' }}
                />
              </div>
              {!sportsFeed && <div>
                <label style={{ fontSize: 12, color: 'var(--text-3)', display: 'block', marginBottom: 4 }}>Direct Playback Stream URL (optional)</label>
                <input
                  type="url"
                  aria-label="Direct Playback Stream URL (optional)"
                  value={editPlaybackUrl}
                  onChange={(e) => setEditPlaybackUrl(e.target.value)}
                  placeholder="https://... direct audio or video stream"
                  className="personal-search-input"
                  style={{ width: '100%' }}
                />
              </div>}
              {editError && <p className="faint" role="alert">{editError}</p>}
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn btn-small btn-primary" onClick={handleConfigSave}>Save Changes</button>
                <button type="button" className="btn btn-small btn-secondary" onClick={closeConfig}>Cancel</button>
              </div>
            </div>
          ) : sportsFeed ? (
            <div className="res-detail-link-row">
              <span className="res-detail-link-label">Publisher host:</span>
              <code className="res-detail-url">{publisherFeedHostname(resource.url) || 'Not available'}</code>
            </div>
          ) : (
            <>
              <div className="res-detail-link-row">
                <span className="res-detail-link-label">Source URL / Endpoint:</span>
                <code className="res-detail-url" title={resource.url}>{resource.url}</code>
              </div>
              {resource.playbackUrl && (
                <div className="res-detail-link-row">
                  <span className="res-detail-link-label">Direct Playback URL:</span>
                  <code className="res-detail-url" title={resource.playbackUrl}>{resource.playbackUrl}</code>
                </div>
              )}
              <div className="res-detail-link-row">
                <span className="res-detail-link-label">Provenance / Documentation:</span>
                <a href={resource.discoveryUrl} target="_blank" rel="noopener noreferrer" className="res-detail-anchor">
                  {resource.discoveryUrl}
                  <Icon name="link" size={12} />
                </a>
              </div>
            </>
          )}
        </div>

        {radioSchedule}

        {/* Personal Notes */}
        <div className="res-detail-section">
          <div className="res-detail-notes-head">
            <h4 className="res-detail-sec-title">My Personal Notes</h4>
            {!editingNotes && (
              <button type="button" className="text-btn" onClick={beginNotesEdit}>
                <Icon name="edit" size={14} /> Edit notes
              </button>
            )}
          </div>

          {editingNotes ? (
            <div className="res-detail-notes-edit">
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Add personal notes, specific station preferences, or usage tips..."
                aria-label="Personal notes"
                aria-invalid={noteSaveError || undefined}
                aria-describedby={noteSaveError ? noteErrorId : undefined}
                rows={3}
                className="res-detail-textarea"
              />
              <div className="res-detail-notes-actions">
                <button type="button" className="btn btn-small btn-primary" onClick={handleNotesSave}>Save Notes</button>
                <button type="button" className="btn btn-small btn-secondary" onClick={() => { setNotes(userNotes); setNoteSaveError(false); setEditingNotes(false) }}>Cancel</button>
              </div>
              {noteSaveError && <p ref={noteErrorRef} id={noteErrorId} className="field-error" role="alert">Could not save your personal notes. Your draft is still here; try again.</p>}
            </div>
          ) : (
            <p className="res-detail-notes-display">
              {userNotes.trim() ? userNotes : <span className="faint-italic">No personal notes recorded yet.</span>}
            </p>
          )}
        </div>

        {/* Modal Bottom Actions */}
        <div className="res-detail-actions-bar">
          <div className="res-detail-left-actions">
            {canCheckEndpoint && onVerifyNow && (
              <>
                <button type="button" className="btn btn-secondary btn-small" onClick={handleVerify} disabled={verifying}>
                  <Icon name="refresh" size={14} />
                  {verifying ? 'Checking...' : 'Check Availability'}
                </button>
                {verificationError && <span className="faint" role="alert">Availability check failed. Try again.</span>}
              </>
            )}
          </div>

          <div className="res-detail-right-actions">
            {lessonVideo && <Link to="/education" className="btn btn-primary" onClick={onClose}>Open Education</Link>}
            {sportsFeed && <Link to="/sports" className="btn btn-primary" onClick={onClose}>Open Sports reports</Link>}
            {newsFeed && inLibrary && <Link to="/news" className="btn btn-primary" onClick={onClose}>Open News desk</Link>}
            {isPlayable && mayPlay && onPlay && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onPlay(resource)}
              >
                <Icon name={isPlaying ? 'pause' : 'play'} size={16} />
                {isPlaying ? 'Pause Audio' : 'Play Stream'}
              </button>
            )}

            {resource.resourceType === 'opds' && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setOpdsOpen(true)}
              >
                <Icon name="library" size={16} />
                <span>Browse OPDS Catalogue</span>
              </button>
            )}

            {isReadingReference && (
              <p className="faint">This is a source listing, not a book or lesson you can open in Kinora.</p>
            )}

            {canBrowseEpisodes && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => { if (canBrowseEpisodes) setPodcastFeedOpen(true) }}
              >
                <Icon name="podcast" size={16} />
                <span>Browse Episodes</span>
              </button>
            )}

            {canOpenExternally && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={(event) => {
                  if (!canOpenExternally) return
                  externalTrigger.current = event.currentTarget
                  setConfirmExternalOpen(true)
                }}
                title="Opens in your default system browser"
              >
                <Icon name="link" size={16} />
                <span>Open Resource Portal</span>
                <span className="pill pill-pending" style={{ fontSize: '0.6875rem', padding: '1px 5px', marginLeft: 4 }}>External</span>
              </button>
            )}

            {resource.resourceType === 'm3u' && onImportPlaylist && (
              <button
                type="button"
                className={`btn ${isPlaylistImported ? 'btn-secondary' : 'btn-primary'}`}
                onClick={() => onImportPlaylist(resource)}
                disabled={isPlaylistImported || importingNative}
              >
                <Icon name={isPlaylistImported ? 'check' : 'live'} size={16} />
                {importingNative ? 'Reading Playlist...' : isPlaylistImported ? 'Imported to Live TV' : 'Import to Live TV'}
              </button>
            )}

            {resource.resourceType === 'xmltv' && onImportGuide && (
              <button
                type="button"
                className={`btn ${isGuideImported ? 'btn-secondary' : 'btn-primary'}`}
                onClick={() => onImportGuide(resource)}
                disabled={isGuideImported || importingNative}
              >
                <Icon name={isGuideImported ? 'check' : 'guide'} size={16} />
                {importingNative ? 'Scanning Guide...' : isGuideImported ? 'Imported to Guides' : 'Import to XMLTV Guides'}
              </button>
            )}

            <button
              type="button"
              className={`btn ${inLibrary ? 'btn-secondary' : 'btn-primary'}`}
              onClick={() => runSavedChange(onToggleLibrary, 'footer')}
            >
              <Icon name={inLibrary ? 'trash' : 'plus'} size={16} />
              {inLibrary ? 'Remove from My Sources' : 'Save to My Sources'}
            </button>
          </div>
        </div>
        {savedChangeError?.resourceId === resource.id && savedChangeError.placement === 'footer' && <p ref={savedChangeErrorRef} className="field-error" role="alert">{changeErrorCopy}</p>}
      </div>
    </Dialog>
    {canOpenExternally && confirmExternalOpen && (
      <Dialog
        open={confirmExternalOpen}
        onClose={() => setConfirmExternalOpen(false)}
        title="Open External Resource?"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmExternalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                if (canOpenExternally) window.open(portalUrl, '_blank', 'noopener,noreferrer')
                setConfirmExternalOpen(false)
              }}
            >
              Open in Browser
            </button>
          </>
        }
      >
        <p className="muted" style={{ margin: 0 }}>
          You are about to open <strong>{resource.name}</strong> ({portalUrl}) in your external system web browser outside the native Kinora application.
        </p>
      </Dialog>
    )}
    {opdsOpen && (
      <OpdsCatalogModal
        open={opdsOpen}
        onClose={() => setOpdsOpen(false)}
        initialCatalogUrl={resource.url}
      />
    )}
    {canBrowseEpisodes && podcastFeedOpen && (
      <PodcastFeedModal
        isOpen={podcastFeedOpen}
        onClose={() => setPodcastFeedOpen(false)}
        podcast={resource}
      />
    )}
  </>
  )
}
