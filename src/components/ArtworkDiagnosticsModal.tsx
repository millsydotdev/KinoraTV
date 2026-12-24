/**
 * Artwork Diagnostics and User Customization Modal for Kinora.
 *
 * Provides users and operators with complete transparency and control over:
 * - Media Identity, Kind, and Source Integration provenance.
 * - Current Artwork Role and Assigned Aspect Ratio.
 * - Validation results, suitability scores, and rejection rationales.
 * - Candidate gallery: view alternative images across connected providers.
 * - Action controls: assign alternative, upload custom image, clear override, refresh.
 *
 * Strictly adheres to the zero em-dash typography standard.
 */

import { useEffect, useRef, useState } from 'react'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { Art } from './ui'
import { useToast } from './Toast'
import { getArtworkFailure, getArtworkFailureForItem, inNativeShell, loadCachedArtwork, retryArtworkForItem, type ArtworkFailureReason } from '../lib/native'
import { saveCustomArtwork, deleteCustomArtwork, getCustomArtwork, type CustomArtworkType } from '../state/customArtwork'
import { artworkEngine, type ArtworkRecord, type ArtworkType } from '../data/artworkEngine'
import { resolveArtwork, isArtworkRecordDisplayEligible, isSourceQualifiedArtworkIdentity } from '../lib/artworkResolver'
import { useArtworkRegistryRevision } from '../lib/useArtwork'
import { classifyMediaKind } from '../data/mediaAssetModel'
import './ArtworkDiagnosticsModal.css'

function artworkFailureLabel(reason: ArtworkFailureReason): string {
  switch (reason) {
    case 'blocked-address': return 'Source address was blocked by the network safety check.'
    case 'authentication-required': return 'The image host requires authentication.'
    case 'request-rejected': return 'The image host rejected the request.'
    case 'http-error': return 'The image host returned an error.'
    case 'timeout': return 'The image host did not respond in time.'
    case 'too-large': return 'The image exceeded the download limit.'
    case 'provider-unreachable': return 'The image host could not be reached.'
    case 'region-restricted': return 'The image is unavailable in this region.'
    case 'invalid-image': return 'The response was not a supported image.'
    case 'invalid-url': return 'The image address is invalid.'
  }
}

export interface ArtworkDiagnosticsModalProps {
  open: boolean
  onClose: () => void
  itemRef?: string
  title: string
  role?: ArtworkType
  channelId?: string
  currentUrl?: string | null
  year?: number | null
  inputScope?: 'live-guide-channel-context'
}

export function ArtworkDiagnosticsModal({
  open,
  onClose,
  itemRef,
  title,
  role = 'movie-poster',
  channelId,
  currentUrl,
  year,
  inputScope,
}: ArtworkDiagnosticsModalProps) {
  const toast = useToast()
  const [isRetryingArtwork, setIsRetryingArtwork] = useState(false)
  const [artworkRetry, setArtworkRetry] = useState(0)
  const [customInputUrl, setCustomInputUrl] = useState('')
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [refreshFeedback, setRefreshFeedback] = useState('')
  const refreshOwner = useRef(0)
  useEffect(() => {
    setIsRefreshing(false)
    setRefreshFeedback('')
    return () => { refreshOwner.current++ }
  }, [open, itemRef, title, role])
  useArtworkRegistryRevision()
  if (!open) return null

  const mediaKind = itemRef ? classifyMediaKind(itemRef) : 'programme'
  const customKey = itemRef || title
  const existingCustom = getCustomArtwork(customKey, role as CustomArtworkType)
  const failure = currentUrl
    ? getArtworkFailure(itemRef ? `art:${itemRef}:${currentUrl}` : `url:${currentUrl}`, currentUrl)
    : itemRef ? getArtworkFailureForItem(itemRef) : null

  const handleRetryArtwork = async () => {
    if (!failure || !inNativeShell()) return
    setIsRetryingArtwork(true)
    if (currentUrl) {
      await loadCachedArtwork(itemRef ? `art:${itemRef}:${currentUrl}` : `url:${currentUrl}`, currentUrl, true)
    } else if (itemRef) {
      await retryArtworkForItem(itemRef)
    }
    setIsRetryingArtwork(false)
    setArtworkRetry((value) => value + 1)
  }

  // Compute live resolution and diagnostics
  const resolution = resolveArtwork({
    contentId: itemRef,
    title,
    type: role,
    channelId,
    year,
    providerArt: currentUrl,
  })

  // Find candidate matches stored in the central artwork engine registry
  const candidates: ArtworkRecord[] = []
  if (itemRef) {
    const direct = artworkEngine.getArtwork(itemRef, role)
    if (isArtworkRecordDisplayEligible(direct) && direct.contentId === itemRef) candidates.push(direct)
  }
  const byTitle = isSourceQualifiedArtworkIdentity(itemRef) ? null : artworkEngine.findArtwork(title, role, year, channelId, isArtworkRecordDisplayEligible)
  if (isArtworkRecordDisplayEligible(byTitle) && !candidates.some((c) => c.sourceUrl === byTitle.sourceUrl)) {
    candidates.push(byTitle)
  }

  const handleApplyCustomUrl = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = customInputUrl.trim()
    if (!trimmed) return

    try {
      await saveCustomArtwork({
        contentId: customKey,
        title,
        artworkType: role as CustomArtworkType,
        aspectRatio: resolution.aspectRatio,
        dataUrl: trimmed,
        fileName: 'custom-url',
        fileSize: 0,
        width: 0,
        height: 0,
        mimeType: 'image/jpeg',
      })
      toast(`Custom artwork assigned for ${title}`)
      setCustomInputUrl('')
      onClose()
    } catch {
      toast('Could not save custom artwork. Check local storage and try again.')
    }
  }

  const handleClearCustom = async () => {
    if (!deleteCustomArtwork(customKey)) {
      toast('Could not clear custom artwork. Check local storage and try again.')
      return
    }
    toast(`Custom artwork cleared for ${title}`)
    onClose()
  }

  const handleSelectCandidate = async (candidate: ArtworkRecord) => {
    try {
      await saveCustomArtwork({
        contentId: customKey,
        title,
        artworkType: role as CustomArtworkType,
        aspectRatio: resolution.aspectRatio,
        dataUrl: candidate.sourceUrl,
        fileName: `provider-${candidate.sourceProvider}`,
        fileSize: 0,
        width: candidate.width || 0,
        height: candidate.height || 0,
        mimeType: 'image/jpeg',
      })
      toast(`Assigned ${candidate.sourceProvider.toUpperCase()} image for ${title}`)
      onClose()
    } catch {
      toast('Could not save custom artwork. Check local storage and try again.')
    }
  }

  const handleRefreshEnrichment = async () => {
    if (isSourceQualifiedArtworkIdentity(itemRef)) {
      const feedback = 'No verified external ID for this imported item. Assign artwork explicitly or verify its identity first.'
      setRefreshFeedback(feedback)
      toast(feedback)
      return
    }

    const operation = ++refreshOwner.current
    setIsRefreshing(true)
    setRefreshFeedback('')
    const id = itemRef || `${mediaKind}:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
    const before = artworkEngine.getArtwork(id, role)
    try {
      const enriched = await artworkEngine.requestEnrichment({
        id,
        title,
        year: typeof year === 'number' ? year : undefined,
        type: mediaKind === 'movie' ? 'movie' : 'series',
      })
      if (operation !== refreshOwner.current) return
      const exactRoleChanged = artworkEngine.getArtwork(id, role) !== before
      const feedback = enriched && exactRoleChanged
        ? `Artwork updated for ${title}`
        : enriched
          ? 'No new artwork was stored for this role.'
          : 'No artwork was added. Check metadata settings or try again later.'
      setRefreshFeedback(feedback)
      toast(feedback)
    } catch {
      if (operation !== refreshOwner.current) return
      const feedback = 'Artwork refresh failed. Check metadata settings or try again later.'
      setRefreshFeedback(feedback)
      toast(feedback)
    } finally {
      if (operation === refreshOwner.current) setIsRefreshing(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Artwork Diagnostics and Provenance"
      inputScope={inputScope}
      footer={
        <div className="art-diag-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      }
    >
      <div className="art-diag-container">
        <header className="art-diag-header">
          <h3 className="art-diag-title">{title}</h3>
          <span className="art-diag-kind-badge">{mediaKind.toUpperCase()}</span>
          <span className="art-diag-role-badge">{role}</span>
        </header>

        {/* Current Active Artwork Section */}
        <div className="art-diag-active-section">
          <div className="art-diag-preview-wrap">
            {resolution.src ? (
              <Art src={resolution.src} alt={title} contentId={customKey} artworkType={role as CustomArtworkType} fitMode="contain" eager className="art-diag-preview-img" fallbackIcon="film" />
            ) : (
              <div className="art-diag-missing-preview">
                <Icon name="film" size={32} />
                <span>No genuine image selected</span>
              </div>
            )}
          </div>
          <div className="art-diag-meta-grid">
            <div className="art-diag-meta-row">
              <span className="art-diag-label">Selected Provider:</span>
              <span className="art-diag-val art-diag-pill">{resolution.provider.toUpperCase()}</span>
            </div>
            {failure && (
              <div className="art-diag-meta-row" key={artworkRetry}>
                <span className="art-diag-label">Artwork fetch:</span>
                <span className="art-diag-val">
                  {artworkFailureLabel(failure.reason)}{failure.retryAfterMs > 0 ? ` · retry in ${Math.ceil(failure.retryAfterMs / 1000)}s` : ''}
                  {' '}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={handleRetryArtwork} disabled={isRetryingArtwork}>
                    <Icon name="refresh" size={14} /> {isRetryingArtwork ? 'Retrying...' : 'Retry now'}
                  </button>
                </span>
              </div>
            )}
            <div className="art-diag-meta-row">
              <span className="art-diag-label">Aspect Ratio:</span>
              <span className="art-diag-val">{resolution.aspectRatio}</span>
            </div>
            <div className="art-diag-meta-row">
              <span className="art-diag-label">Attribution:</span>
              <span className="art-diag-val">{resolution.attribution || 'Automatic Ambient Fallback'}</span>
            </div>
            <div className="art-diag-meta-row">
              <span className="art-diag-label">Selection Rationale:</span>
              <span className="art-diag-val muted">
                {resolution.diagnostics?.rationale || 'Selected via universal role priority'}
              </span>
            </div>
            {resolution.src && (
              <div className="art-diag-meta-row">
                <span className="art-diag-label">Asset URL:</span>
                <span className="art-diag-val tnum art-diag-url-truncate" title={resolution.src.split('?')[0]}>
                  {resolution.src.split('?')[0]}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* User Override Controls */}
        <div className="art-diag-controls-box">
          <h4 className="art-diag-section-sub">User Artwork Override</h4>
          {existingCustom ? (
            <div className="art-diag-custom-active">
              <span className="art-diag-val">Custom override is currently active for this role.</span>
              <button type="button" className="btn btn-ghost" onClick={handleClearCustom}>
                <Icon name="close" size={14} /> Clear Override
              </button>
            </div>
          ) : (
            <form className="art-diag-input-form" onSubmit={handleApplyCustomUrl}>
              <input
                className="input art-diag-url-input"
                placeholder="Paste custom image URL (https://...)"
                value={customInputUrl}
                onChange={(e) => setCustomInputUrl(e.target.value)}
              />
              <button type="submit" className="btn btn-ghost" disabled={!customInputUrl.trim()}>
                Assign URL
              </button>
            </form>
          )}
        </div>

        {/* Alternative Candidate Images Gallery */}
        <div className="art-diag-candidates-box">
          <div className="art-diag-candidates-head">
            <h4 className="art-diag-section-sub">Connected Provider Candidates</h4>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleRefreshEnrichment}
              disabled={isRefreshing}
            >
              <Icon name="refresh" size={14} /> {isRefreshing ? 'Refreshing...' : 'Re-enrich'}
            </button>
          </div>

          {refreshFeedback && <p role="status" className="faint">{refreshFeedback}</p>}
          {candidates.length === 0 ? (
            <p className="faint art-diag-empty-candidates">
              No alternate candidate records registered for this role. Click Re-enrich to query external metadata providers.
            </p>
          ) : (
            <div className="art-diag-candidates-grid">
              {candidates.map((cand, idx) => (
                <div key={idx} className="art-diag-candidate-card">
                  <Art src={cand.sourceUrl} alt={cand.title} contentId={`diagnostics:${customKey}:${cand.sourceUrl}`} className="art-diag-candidate-img" fallbackIcon="film" />
                  <div className="art-diag-candidate-info">
                    <span className="art-diag-candidate-provider">{cand.sourceProvider.toUpperCase()}</span>
                    <span className="art-diag-candidate-confidence">{(cand.confidence * 100).toFixed(0)}% Match</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm art-diag-candidate-apply-btn"
                    onClick={() => handleSelectCandidate(cand)}
                  >
                    Select Image
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  )
}
