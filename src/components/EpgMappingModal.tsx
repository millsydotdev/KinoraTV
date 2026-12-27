// EpgMappingModal.tsx - Interactive EPG channel search and manual mapping dialog.
// Allows users to match playlist channels to XMLTV guide channels with live fuzzy ranking.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Channel } from '../data/types'
import type { SavedMapping, GuideChannel } from '../lib/native'
import { guideChannels } from '../lib/native'
import { validXtreamPublication } from '../lib/xtreamPlaybackRef'
import { useStore } from '../state/store'
import { rankGuideChannels, cleanChannelForMatching, type ScoredGuideChannel } from '../lib/epgFuzzy'
import { Icon } from './Icon'
import './EpgMappingModal.css'

export interface EpgMappingModalProps {
  open: boolean
  channel: Channel
  currentMapping?: SavedMapping | null
  onClose: () => void
  onSaveMapping: (channelId: string, guideId: string, xmltvId: string) => void
  onClearMapping: (channelId: string) => void
}

export function EpgMappingModal(props: EpgMappingModalProps) {
  if (!props.open) return null
  const { channel, currentMapping } = props
  const key = JSON.stringify([channel.id, channel.sourceId, channel.tvgId, currentMapping?.guide, currentMapping?.xmltvId])
  return <MappingSession key={key} {...props} />
}

function MappingSession({
  channel,
  currentMapping,
  onClose,
  onSaveMapping,
  onClearMapping,
}: EpgMappingModalProps) {
  const { guides } = useStore()
  const availableGuides = guides.filter((g) => g.status === 'ready' || g.summary)
  const [selectedGuideId, setSelectedGuideId] = useState(currentMapping?.guide ?? availableGuides[0]?.id)
  const activeGuide = availableGuides.find((g) => g.id === selectedGuideId) ?? availableGuides[0]
  const mappedGuide = guides.find((g) => g.id === currentMapping?.guide)
  const savedId = activeGuide && activeGuide === mappedGuide ? currentMapping?.xmltvId : undefined
  const [searchTerm, setSearchTerm] = useState(() => cleanChannelForMatching(channel.name))
  const [attempt, setAttempt] = useState(0)
  const publication = activeGuide?.summary?.publication
  const request = useMemo(() => ({ guide: activeGuide, publication, attempt }), [activeGuide, publication, attempt])
  const [index, setIndex] = useState<{
    request: typeof request; channels: GuideChannel[] | null; selected: string
  } | null>(null)

  const receipt = index?.request === request ? index : null
  const current = receipt?.channels ? receipt : null
  const selectedXmltvId = current?.selected
  const committed = useRef<typeof request | null>(null)
  const selection = useRef<typeof current>(null)

  // Retire the old controls immediately, even if React has yet to commit their replacements.
  useLayoutEffect(() => {
    committed.current = request
    return () => { committed.current = null }
  }, [request])
  useLayoutEffect(() => { selection.current = current }, [current])
  const retire = useCallback(() => {
    if (committed.current !== request) return false
    committed.current = null
    return true
  }, [request])
  const close = useCallback(() => {
    if (retire()) onClose()
  }, [retire, onClose])
  const readAgain = (guideId: string) => {
    if (!retire()) return
    setSelectedGuideId(guideId)
    setAttempt((n) => n + 1)
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [close])

  useEffect(() => {
    setIndex(null)
    if (!activeGuide || activeGuide.status === 'importing' || !validXtreamPublication(publication) ||
        committed.current !== request) return
    let active = true
    guideChannels(activeGuide.id, publication).catch(() => null).then((channels) => {
      if (!active || committed.current !== request) return
      if (!channels || (activeGuide.summary && channels.length !== activeGuide.summary.channels)) {
        setIndex({ request, channels: null, selected: '' })
        return
      }
      const selected = savedId && channels.some((c) => c.id === savedId) ? savedId : ''
      setIndex({ request, channels, selected })
    })
    return () => { active = false }
  }, [activeGuide, savedId, publication, request])

  const guideChannelList = current?.channels
  const rankedCandidates = useMemo<ScoredGuideChannel[]>(() => {
    if (!guideChannelList || !searchTerm.trim()) return []
    return rankGuideChannels(searchTerm, guideChannelList, 0.2, 50)
  }, [searchTerm, guideChannelList])

  const handleSave = () => {
    if (!activeGuide || !current || selection.current !== current || !selectedXmltvId ||
        !validXtreamPublication(publication) || !retire()) return
    onSaveMapping(channel.id, activeGuide.id, selectedXmltvId)
    onClose()
  }

  const handleClear = () => {
    if (!retire()) return
    onClearMapping(channel.id)
    onClose()
  }

  return (
    <div className="epg-mapping-overlay" onClick={close} role="presentation">
      <div
        className="epg-mapping-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="epg-mapping-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="epg-mapping-header">
          <div className="epg-mapping-title-wrap">
            <div className="epg-mapping-icon">
              <Icon name="guide" size={22} />
            </div>
            <div>
              <h2 id="epg-mapping-title">Map EPG Channel</h2>
              <div className="epg-mapping-channel-badge">
                {channel.name} {channel.number ? `(Ch. ${channel.number})` : ''}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={close}
            aria-label="Close dialog"
          >
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className="epg-mapping-body">
          {/* Current mapping banner */}
          <div className="epg-mapping-current-banner">
            <div className="epg-mapping-current-info">
              <span className="epg-mapping-current-label">Active Guide Mapping</span>
              <span className="epg-mapping-current-val">
                {currentMapping
                  ? `${currentMapping.xmltvId} (${mappedGuide?.name || 'Assigned Guide'})`
                  : 'No manual mapping assigned'}
              </span>
            </div>
            {currentMapping && (
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={handleClear}
                style={{ color: '#ef4444' }}
              >
                Clear
              </button>
            )}
          </div>

          {/* Guide source selector if multiple guides exist */}
          {availableGuides.length > 1 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label htmlFor="epg-guide-select" style={{ fontSize: '0.8125rem', color: 'var(--text-2)' }}>
                Target XMLTV Guide Source:
              </label>
              <select
                id="epg-guide-select"
                className="input"
                value={activeGuide?.id}
                onChange={(e) => readAgain(e.target.value)}
              >
                {availableGuides.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.summary?.channels ?? 0} channels)
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Live Search Input */}
          <div className="epg-mapping-controls-row">
            <div className="epg-mapping-search-box">
              <Icon name="search" size={16} className="epg-mapping-search-icon" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search XMLTV channels by title or ID..."
                autoFocus
              />
            </div>
          </div>

          {/* Results list */}
          <div className="epg-mapping-results-list">
            {!activeGuide ? (
              <div className="epg-mapping-empty-state" role="status">No guide is available.</div>
            ) : activeGuide.status !== 'importing' && !validXtreamPublication(publication) ? (
              <div className="epg-mapping-empty-state" role="status">
                {activeGuide.origin === 'file'
                  ? 'Guide channels are unavailable. Reimport this guide in Sources.'
                  : 'Guide channels are unavailable. Refresh this guide in Sources.'}
              </div>
            ) : !receipt ? (
              <div className="epg-mapping-empty-state" role="status">
                <Icon name="refresh" size={20} className="spin" />
                <span>Reading guide channel index...</span>
              </div>
            ) : !current ? (
              <div className="epg-mapping-empty-state">
                <span role="status">Could not load this guide’s channels.</span>
                <button type="button" className="btn btn-secondary btn-small" onClick={() => readAgain(activeGuide.id)}>
                  Retry
                </button>
              </div>
            ) : guideChannelList?.length === 0 ? (
              <div className="epg-mapping-empty-state" role="status">This guide has no channels.</div>
            ) : rankedCandidates.length === 0 ? (
              <div className="epg-mapping-empty-state">
                <Icon name="warning" size={20} />
                <span>
                  {searchTerm.trim()
                    ? 'No matching guide channels found for this query.'
                    : 'Type a channel name to search the guide.'}
                </span>
              </div>
            ) : (
              rankedCandidates.map((cand) => {
                const isSelected = selectedXmltvId === cand.id
                const scoreTier =
                  cand.score >= 0.95
                    ? 'exact'
                    : cand.score >= 0.75
                    ? 'high'
                    : 'partial'

                return (
                  <button
                    key={cand.id}
                    type="button"
                    className={`epg-mapping-result-item ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => {
                      if (!current || committed.current !== request || selection.current !== current) return
                      selection.current = null
                      setIndex({ ...current, selected: cand.id })
                    }}
                  >
                    <div className="epg-mapping-result-meta">
                      <span className="epg-mapping-result-name">{cand.name}</span>
                      <span className="epg-mapping-result-id">{cand.id}</span>
                    </div>
                    <span className={`epg-mapping-score-pill epg-mapping-score-${scoreTier}`}>
                      {cand.score >= 0.95
                        ? '100% Match'
                        : `${Math.round(cand.score * 100)}% Match`}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </div>

        <footer className="epg-mapping-footer">
          <div>
            {selectedXmltvId && (
              <span style={{ fontSize: '0.8125rem', color: 'var(--text-2)' }}>
                Selected: <code>{selectedXmltvId}</code>
              </span>
            )}
          </div>
          <div className="epg-mapping-footer-end">
            <button type="button" className="btn btn-secondary" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!selectedXmltvId}
              onClick={handleSave}
            >
              Save Mapping
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}
