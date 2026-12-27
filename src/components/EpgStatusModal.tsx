import { useCallback, useEffect, useLayoutEffect, useRef, useState, useMemo } from 'react'
import { Icon } from './Icon'
import type { Channel } from '../data/types'
import type { GuideSource, Mapping, GuideMatch } from '../state/guides'
import { guideChannels, type GuideChannel } from '../lib/native'
import { validXtreamPublication } from '../lib/xtreamPlaybackRef'
import { useFocusTrap } from '../lib/useFocusTrap'
import './EpgStatusModal.css'

export interface BulkMappingProposal {
  channelId: string
  channelName: string
  guideId: string
  guideChannelId: string
  guideChannelName: string
}

export function normalizeMatchName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(uhd|fhd|hd|sd|4k|8k|hevc|h\.?265|50fps|60fps|vip|raw|backup|uk|us|ca|eu)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '')
}

function autoMatchIndex(unmatchedChannels: Channel[]) {
  const wanted = new Set<string>()
  const targets = unmatchedChannels.map((ch) => {
    const keys = [normalizeMatchName(ch.name)]
    if (ch.tvgId) keys.push(normalizeMatchName(ch.tvgId))
    for (const key of keys) if (key.length >= 3) wanted.add(key)
    return { channelId: ch.id, channelName: ch.name, keys }
  })
  const hits = new Map<string, { guideId: string; channel: GuideChannel }>()
  function add(guideId: string, channels: GuideChannel[]) {
    for (const gc of channels) {
      if (!wanted.size) break
      for (const label of [gc.name, gc.id]) {
        const key = normalizeMatchName(label)
        if (wanted.delete(key)) hits.set(key, { guideId, channel: gc })
      }
    }
  }
  function finish() {
    const proposals: BulkMappingProposal[] = []
    for (const { channelId, channelName, keys } of targets) {
      // A later guide's name match still outranks an earlier ID fallback.
      for (const key of keys) {
        const hit = hits.get(key)
        if (!hit) continue
        proposals.push({
          channelId,
          channelName,
          guideId: hit.guideId,
          guideChannelId: hit.channel.id,
          guideChannelName: hit.channel.name,
        })
        break
      }
    }
    return proposals
  }
  return { add, finish, complete: () => wanted.size === 0 }
}

export function computeAutoMatchProposals(
  unmatchedChannels: Channel[],
  guideChannelLists: Array<{ guideId: string; channels: GuideChannel[] }>,
): BulkMappingProposal[] {
  const index = autoMatchIndex(unmatchedChannels)
  for (const { guideId, channels } of guideChannelLists) index.add(guideId, channels)
  return index.finish()
}

function canAutoMatch(match: GuideMatch | undefined) {
  return match?.state === 'no-id' || match?.state === 'unmatched' || match?.state === 'match-lost'
}

export interface EpgStatusModalProps {
  open: boolean
  onClose: () => void
  channels: Channel[]
  guides: GuideSource[]
  mappings: Mapping[]
  getMatch: (channel: Channel) => GuideMatch | undefined
  onOpenManualMap?: (channel: Channel) => void
  onClearMapping?: (channelId: string) => void
  onApplyBulkMappings?: (pairs: Array<{ channelId: string; guideId: string; guideChannelId: string }>) => void
}

type FilterTab = 'all' | 'matched' | 'unmatched' | 'manual'

export function EpgStatusModal({
  open,
  onClose,
  channels,
  guides,
  mappings,
  getMatch,
  onOpenManualMap,
  onClearMapping,
  onApplyBulkMappings,
}: EpgStatusModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dialogRef, open)
  const [activeTab, setActiveTab] = useState<FilterTab>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [matchingBusy, setMatchingBusy] = useState(false)
  const [preview, setPreview] = useState<BulkMappingProposal[] | null>(null)
  const [matchNotice, setMatchNotice] = useState<string | null>(null)
  const scan = useRef<symbol | null>(null)
  const canApply = Boolean(onApplyBulkMappings)
  const reviewed = useRef<BulkMappingProposal[] | null>(null)
  const dismiss = useCallback(() => {
    reviewed.current = null
    setPreview(null)
  }, [])
  const close = useCallback(() => {
    scan.current = null
    setMatchingBusy(false)
    dismiss()
    onClose()
  }, [dismiss, onClose])

  useLayoutEffect(() => {
    setPreview(null)
    setMatchingBusy(false)
    setMatchNotice(null)
    return () => { scan.current = null }
  }, [open, channels, guides, mappings, canApply])

  const proposals = useMemo(() => {
    if (!preview?.length || !open || !canApply) return null
    const eligible = new Set<string>()
    for (const ch of channels) if (canAutoMatch(getMatch(ch))) eligible.add(ch.id)
    return preview.filter((p) => eligible.has(p.channelId))
  }, [preview, channels, getMatch, open, canApply])

  useLayoutEffect(() => {
    reviewed.current = proposals
    return () => { reviewed.current = null }
  }, [proposals])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, close])

  // Compute stats across all channels
  const stats = useMemo(() => {
    let matchedCount = 0
    let manualCount = 0
    let noIdCount = 0
    let unmatchedCount = 0
    let noGuideCount = 0

    for (const ch of channels) {
      const match = getMatch(ch)
      if (match?.state === 'matched') {
        matchedCount++
        if (match.manual) {
          manualCount++
        }
      } else if (match?.state === 'no-id') {
        noIdCount++
        unmatchedCount++
      } else if (match?.state === 'unmatched' || match?.state === 'match-lost') {
        unmatchedCount++
      } else if (match?.state === 'no-guide') {
        noGuideCount++
      }
    }

    const total = channels.length
    const matchPercentage = total > 0 ? Math.round((matchedCount / total) * 100) : 0

    return {
      total,
      matchedCount,
      manualCount,
      noIdCount,
      unmatchedCount,
      noGuideCount,
      matchPercentage,
    }
  }, [channels, getMatch])

  // Filter channels based on tab and query
  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return channels.filter((ch) => {
      const match = getMatch(ch)
      const isMatched = match?.state === 'matched'
      const isManual = isMatched && match?.manual

      if (activeTab === 'matched' && !isMatched) return false
      if (activeTab === 'unmatched' && isMatched) return false
      if (activeTab === 'manual' && !isManual) return false

      if (q) {
        const nameMatch = ch.name.toLowerCase().includes(q)
        const numMatch = String(ch.number).includes(q)
        const tvgMatch = ch.tvgId ? ch.tvgId.toLowerCase().includes(q) : false
        if (!nameMatch && !numMatch && !tvgMatch) return false
      }

      return true
    })
  }, [channels, getMatch, activeTab, searchQuery])

  if (!open) return null

  const handlePreviewAutoMatch = async () => {
    if (!canApply || scan.current) return
    const unmatched = channels.filter((ch) => canAutoMatch(getMatch(ch)))
    const loaded = guides.filter((guide) => guide.summary && guide.status !== 'importing')
    dismiss()
    if (unmatched.length === 0 || loaded.length === 0) {
      setMatchNotice('All channels are already matched or no active guides are loaded.')
      return
    }
    const owner = Symbol()
    scan.current = owner
    setMatchingBusy(true)
    setMatchNotice(null)
    try {
      const index = autoMatchIndex(unmatched)
      let incomplete = false
      for (const guide of loaded) {
        if (index.complete()) break
        const publication = guide.summary?.publication
        if (!validXtreamPublication(publication)) {
          incomplete = true
          continue
        }
        const rows = await guideChannels(guide.id, publication).catch(() => null)
        if (scan.current !== owner) return
        if (!rows || rows.length !== guide.summary?.channels) {
          incomplete = true
          continue
        }
        index.add(guide.id, rows)
      }
      const computed = index.finish()
      setPreview(computed)
      if (incomplete) {
        setMatchNotice(computed.length
          ? 'Scan incomplete. Review matches from the guides Kinora could read.'
          : 'Scan incomplete. Check your guides in Sources and try Auto-Match again.')
      } else if (computed.length === 0) {
        setMatchNotice('No additional high-confidence name matches were found in the loaded guides.')
      }
    } finally {
      if (scan.current === owner) {
        scan.current = null
        setMatchingBusy(false)
      }
    }
  }

  const handleApplyProposals = () => {
    if (!proposals?.length || reviewed.current !== proposals || !onApplyBulkMappings) return
    dismiss()
    onApplyBulkMappings(
      proposals.map((p) => ({
        channelId: p.channelId,
        guideId: p.guideId,
        guideChannelId: p.guideChannelId,
      })),
    )
    setMatchNotice(null)
  }

  return (
    <div
      className="epg-status-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="EPG Guide Health and Match Diagnostics"
      onClick={close}
    >
      <div
        ref={dialogRef}
        className="epg-status-card"
        onClick={(e) => e.stopPropagation()}
        data-nav-boundary="epg-status"
      >
        <div className="epg-status-header">
          <div className="epg-status-title">
            <Icon name="calendar" size={20} className="epg-status-title-icon" />
            <span>EPG Guide Health & Diagnostics</span>
          </div>
          <button
            type="button"
            className="epg-status-close-btn"
            onClick={close}
            aria-label="Close EPG diagnostics"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        {/* Metrics Grid */}
        <div className="epg-status-metrics-grid">
          <div className="epg-metric-card">
            <div className="epg-metric-label">Match Coverage</div>
            <div className="epg-metric-value">{stats.matchPercentage}%</div>
            <div className="epg-metric-sub">
              {stats.matchedCount} of {stats.total} channels
            </div>
          </div>

          <div className="epg-metric-card">
            <div className="epg-metric-label">Active Guides</div>
            <div className="epg-metric-value">{guides.length}</div>
            <div className="epg-metric-sub">
              {guides.reduce((acc, g) => acc + (g.summary?.channels ?? 0), 0)} listings indexed
            </div>
          </div>

          <div className="epg-metric-card">
            <div className="epg-metric-label">Unmatched Channels</div>
            <div className="epg-metric-value text-amber">{stats.unmatchedCount}</div>
            <div className="epg-metric-sub">Missing schedule data</div>
          </div>

          <div className="epg-metric-card">
            <div className="epg-metric-label">Hand Mappings</div>
            <div className="epg-metric-value text-blue">{mappings.length}</div>
            <div className="epg-metric-sub">Custom mapped pairs</div>
          </div>
        </div>

        {/* Guides Overview List */}
        {guides.length > 0 && (
          <div className="epg-status-guides-section">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
              <h4 className="epg-section-heading" style={{ margin: 0 }}>Configured Guide Sources</h4>
              {onApplyBulkMappings && stats.unmatchedCount > 0 && (
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  disabled={matchingBusy}
                  onClick={() => void handlePreviewAutoMatch()}
                >
                  <Icon name="sparkles" size={14} />
                  <span>{matchingBusy ? 'Scanning guides...' : `Preview Auto-Match (${stats.unmatchedCount})`}</span>
                </button>
              )}
            </div>
            <div className="epg-guides-pills">
              {guides.map((g) => (
                <div key={g.id} className="epg-guide-pill">
                  <span className="epg-guide-pill-name">{g.name}</span>
                  <span className="epg-guide-pill-badge">
                    {g.summary?.channels ?? 0} channels
                  </span>
                </div>
              ))}
            </div>

            {matchNotice && (
              <p role="status" className="muted" style={{ margin: '8px 0 0', fontSize: '0.82rem' }}>{matchNotice}</p>
            )}

            {proposals && proposals.length > 0 && (
              <div style={{ marginTop: '10px', padding: '10px 12px', borderRadius: '8px', background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
                  <strong style={{ fontSize: '0.85rem' }}>
                    Found {proposals.length} suggested {proposals.length === 1 ? 'match' : 'matches'}
                  </strong>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button type="button" className="btn btn-primary btn-small" onClick={handleApplyProposals}>
                      Apply All ({proposals.length})
                    </button>
                    <button type="button" className="btn btn-ghost btn-small" onClick={dismiss}>
                      Dismiss
                    </button>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '140px', overflowY: 'auto', fontSize: '0.8rem' }}>
                  {proposals.slice(0, 25).map((p) => (
                    <div key={p.channelId} style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                      <span>{p.channelName}</span>
                      <span className="muted">{p.guideChannelName} ({p.guideChannelId})</span>
                    </div>
                  ))}
                  {proposals.length > 25 && (
                    <div className="muted">...and {proposals.length - 25} more matches</div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Filter Tabs and Search Bar */}
        <div className="epg-status-controls">
          <div className="epg-status-tabs">
            <button
              type="button"
              className={`epg-tab-btn ${activeTab === 'all' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('all')}
            >
              All ({channels.length})
            </button>
            <button
              type="button"
              className={`epg-tab-btn ${activeTab === 'matched' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('matched')}
            >
              Matched ({stats.matchedCount})
            </button>
            <button
              type="button"
              className={`epg-tab-btn ${activeTab === 'unmatched' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('unmatched')}
            >
              Unmatched ({stats.unmatchedCount})
            </button>
            <button
              type="button"
              className={`epg-tab-btn ${activeTab === 'manual' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('manual')}
            >
              Manual ({stats.manualCount})
            </button>
          </div>

          <div className="epg-search-box">
            <Icon name="search" size={14} className="epg-search-icon" />
            <input
              type="text"
              className="epg-search-input"
              placeholder="Filter channels by name, number, or tvg-id..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        {/* Channels Table / List */}
        <div className="epg-channels-table-container">
          {filteredChannels.length === 0 ? (
            <div className="epg-empty-state">No channels match current filter.</div>
          ) : (
            <div className="epg-channels-list">
              {filteredChannels.slice(0, 150).map((ch) => {
                const match = getMatch(ch)
                const isMatched = match?.state === 'matched'
                const isManual = isMatched && match.manual

                return (
                  <div key={ch.id} className="epg-channel-row" data-testid={`epg-row-${ch.id}`}>
                    <div className="epg-channel-info">
                      <span className="epg-channel-num">#{ch.number}</span>
                      <span className="epg-channel-name">{ch.name}</span>
                      {ch.tvgId && (
                        <span className="epg-channel-tvgid" title="M3U tvg-id tag">
                          {ch.tvgId}
                        </span>
                      )}
                    </div>

                    <div className="epg-channel-status-col">
                      {isMatched ? (
                        <span className="epg-badge badge-matched">
                          <Icon name="check" size={12} />
                          {isManual ? 'Manual Match' : 'Matched'}
                        </span>
                      ) : match?.state === 'no-id' ? (
                        <span className="epg-badge badge-no-id">Missing tvg-id</span>
                      ) : (
                        <span className="epg-badge badge-unmatched">Unmatched</span>
                      )}
                    </div>

                    <div className="epg-channel-actions">
                      {onOpenManualMap && (
                        <button
                          type="button"
                          className="epg-row-action-btn"
                          onClick={() => onOpenManualMap(ch)}
                          title="Map or edit XMLTV match"
                        >
                          <Icon name="edit" size={13} />
                          <span>{isMatched ? 'Change' : 'Map'}</span>
                        </button>
                      )}
                      {isManual && onClearMapping && (
                        <button
                          type="button"
                          className="epg-row-action-btn btn-danger"
                          onClick={() => onClearMapping(ch.id)}
                          title="Clear manual mapping"
                        >
                          <Icon name="trash" size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
              {filteredChannels.length > 150 && (
                <div className="epg-list-truncated-note">
                  Showing first 150 of {filteredChannels.length} channels. Use search to find specific items.
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
