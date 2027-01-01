// SubtitleSearchModal.tsx - In-player subtitle search, downloader, and local file loader.
// Queries OpenSubtitles REST API through guarded Rust networking and injects WebVTT tracks.
// Strictly adheres to typography standards: zero em-dashes across all code and comments.

import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import {
  searchOpenSubtitles,
  downloadSubtitleText,
  formatSubtitleLanguage,
  type SubtitleSearchResult,
} from '../lib/openSubtitles'
import { loadMetadataConfig } from '../data/metadataProviders'
import {
  parseSubtitleText,
  cuesToVttBlobUrl,
} from '../lib/subtitles'
import { useFocusTrap } from '../lib/useFocusTrap'
import './SubtitleSearchModal.css'

export interface SubtitleSearchModalProps {
  open: boolean
  onClose: () => void
  mediaTitle: string
  mediaOwnerKey?: object | string
  season?: number
  episode?: number
  // The modal owns its blob until the callback accepts it. A false return
  // refuses ownership, keeps the modal open and lets the modal revoke it.
  // Void remains compatible with existing synchronous acceptance callbacks.
  onApplySubtitle: (vttBlobUrl: string, trackLabel: string) => boolean | void
}

const LANGUAGES = [
  { code: '', label: 'All Languages' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'nl', label: 'Dutch' },
  { code: 'pl', label: 'Polish' },
  { code: 'ru', label: 'Russian' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ar', label: 'Arabic' },
]

export function SubtitleSearchModal({
  open,
  onClose,
  mediaTitle,
  mediaOwnerKey,
  season,
  episode,
  onApplySubtitle,
}: SubtitleSearchModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dialogRef, open)
  const [query, setQuery] = useState(mediaTitle)
  const [language, setLanguage] = useState('en')
  const [hearingImpaired, setHearingImpaired] = useState(false)
  const [seasonNum, setSeasonNum] = useState<number | undefined>(season)
  const [episodeNum, setEpisodeNum] = useState<number | undefined>(episode)
  const [results, setResults] = useState<SubtitleSearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const searchGenerationRef = useRef(0)
  const downloadGenerationRef = useRef(0)
  const fileGenerationRef = useRef(0)
  const mediaKey = JSON.stringify([mediaTitle, season ?? null, episode ?? null])
  const mediaOwnerRef = useRef(mediaOwnerKey)
  const mediaKeyRef = useRef(mediaKey)
  const openRef = useRef(open)
  mediaKeyRef.current = mediaKey
  mediaOwnerRef.current = mediaOwnerKey
  openRef.current = open

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, onClose])

  useEffect(() => {
    if (open) {
      setSearching(false)
      setDownloadingId(null)
      setResults([])
      setQuery(mediaTitle)
      setSeasonNum(season)
      setEpisodeNum(episode)
      setError(null)
      setNotice(null)
      // Auto-trigger search for title
      if (mediaTitle.trim()) {
        void handleSearch(mediaTitle, language, season, episode, hearingImpaired)
      }
    }
    return () => {
      searchGenerationRef.current++
      downloadGenerationRef.current++
      fileGenerationRef.current++
    }
  }, [open, mediaKey, mediaOwnerKey])

  if (!open) return null

  async function handleSearch(
    searchQuery: string,
    lang: string,
    s?: number,
    ep?: number,
    hi?: boolean,
  ) {
    if (!searchQuery.trim()) return
    // A new search retires downloads and file reads belonging to the old results.
    ++downloadGenerationRef.current
    ++fileGenerationRef.current
    setDownloadingId(null)
    setResults([])
    setNotice(null)
    const generation = ++searchGenerationRef.current
    const requestedMedia = mediaKeyRef.current
    const requestedOwner = mediaOwnerRef.current
    setSearching(true)
    setError(null)
    const apiKey = loadMetadataConfig().opensubtitlesApiKey?.trim() || undefined
    try {
      const res = await searchOpenSubtitles(searchQuery, {
        language: lang || undefined,
        season: s,
        episode: ep,
        hearingImpaired: hi,
        apiKey,
      })
      if (!openRef.current || mediaKeyRef.current !== requestedMedia || mediaOwnerRef.current !== requestedOwner || searchGenerationRef.current !== generation) return
      setResults(res)
      if (res.length === 0) {
        setError(
          apiKey
            ? 'No subtitle tracks found for this title and language.'
            : 'No subtitle tracks found. Add your OpenSubtitles API key in Settings -> Metadata to authenticate requests.',
        )
      }
    } catch (err) {
      if (openRef.current && mediaKeyRef.current === requestedMedia && mediaOwnerRef.current === requestedOwner && searchGenerationRef.current === generation) {
        setError(
          err instanceof Error
            ? err.message
            : apiKey
            ? 'Unable to query subtitle provider. Check network connection.'
            : 'Unable to query OpenSubtitles. Configure an OpenSubtitles API key in Sources under Metadata providers.',
        )
      }
    } finally {
      if (searchGenerationRef.current === generation) setSearching(false)
    }
  }

  const handleDownloadAndApply = async (sub: SubtitleSearchResult) => {
    ++fileGenerationRef.current
    const generation = ++downloadGenerationRef.current
    const requestedMedia = mediaKeyRef.current
    const requestedOwner = mediaOwnerRef.current
    const isCurrent = () => openRef.current && mediaKeyRef.current === requestedMedia && mediaOwnerRef.current === requestedOwner && downloadGenerationRef.current === generation
    setDownloadingId(sub.id)
    setError(null)
    setNotice(null)
    let blobUrl: string | null = null
    let applied = false
    const apiKey = loadMetadataConfig().opensubtitlesApiKey?.trim() || undefined
    try {
      const text = sub.fileId !== undefined
        ? await downloadSubtitleText(sub.downloadUrl, apiKey, sub.fileId)
        : apiKey
          ? await downloadSubtitleText(sub.downloadUrl, apiKey)
          : await downloadSubtitleText(sub.downloadUrl)
      if (!isCurrent()) return
      if (!text) {
        setError(
          apiKey
            ? 'Failed to download subtitle file from OpenSubtitles. Check your API quota or network.'
            : 'An OpenSubtitles API key is required to download subtitles. Add one in Settings -> Metadata, or load a local .srt/.vtt file below.',
        )
        setDownloadingId(null)
        return
      }

      const cues = parseSubtitleText(text)
      if (!isCurrent()) return
      if (cues.length === 0) {
        setError('Downloaded subtitle file contained no parseable cues.')
        setDownloadingId(null)
        return
      }

      const createdUrl = cuesToVttBlobUrl(cues)
      blobUrl = createdUrl
      const label = `${formatSubtitleLanguage(sub.language)} (${sub.format.toUpperCase()}${sub.hearingImpaired ? ', CC' : ''})`
      if (onApplySubtitle(createdUrl, label) === false) {
        if (isCurrent()) setError('Could not apply the subtitle. Check the current captions and retry.')
        return
      }
      applied = true
      if (isCurrent()) onClose()
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : 'Could not download or apply the subtitle.')
    } finally {
      if (blobUrl && !applied) URL.revokeObjectURL(blobUrl)
      if (isCurrent()) setDownloadingId(null)
    }
  }

  const cancelSubtitleApplication = () => {
    ++downloadGenerationRef.current
    setDownloadingId(null)
    setError(null)
    setNotice('Subtitle application cancelled. The network request may still be finishing.')
  }

  const handleLocalFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    ++downloadGenerationRef.current
    setDownloadingId(null)
    setError(null)
    setNotice(null)
    const generation = ++fileGenerationRef.current
    const requestedMedia = mediaKeyRef.current
    const requestedOwner = mediaOwnerRef.current
    const isCurrent = () => openRef.current && mediaKeyRef.current === requestedMedia && mediaOwnerRef.current === requestedOwner && fileGenerationRef.current === generation
    const reader = new FileReader()
    reader.onerror = () => {
      if (isCurrent()) setError('Could not read the selected subtitle file. Try again.')
    }
    reader.onload = (event) => {
      if (!isCurrent()) return
      let blobUrl: string | null = null
      let applied = false
      try {
        const content = event.target?.result
        const cues = typeof content === 'string' ? parseSubtitleText(content) : []
        if (cues.length === 0) {
          setError('Selected file does not contain valid SRT or VTT subtitle cues.')
          return
        }
        blobUrl = cuesToVttBlobUrl(cues)
        const fileName = file.name.replace(/\.[^/.]+$/, '')
        if (onApplySubtitle(blobUrl, `Custom: ${fileName}`) === false) {
          if (isCurrent()) setError('Could not apply the subtitle. Check the current captions and retry.')
          return
        }
        applied = true
        if (isCurrent()) onClose()
      } catch (err) {
        if (isCurrent()) setError(err instanceof Error ? err.message : 'Could not apply the selected subtitle.')
      } finally {
        if (blobUrl && !applied) URL.revokeObjectURL(blobUrl)
      }
    }
    reader.readAsText(file)
  }

  return (
    <div
      className="subtitle-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Find & Download Subtitles"
    >
      <div ref={dialogRef} className="subtitle-modal-dialog material-surface" data-material-surface="dialog">
        {/* Header */}
        <header className="subtitle-modal-header">
          <div className="subtitle-modal-title-group">
            <Icon name="subtitles" size={24} className="subtitle-modal-title-icon" />
            <div>
              <h2 className="subtitle-modal-title">Subtitles & Captions</h2>
              <p className="subtitle-modal-subtitle">
                Search OpenSubtitles or load a local SRT/VTT file directly into player.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close subtitle search dialog"
          >
            <Icon name="close" size={18} />
          </button>
        </header>

        {/* Search controls */}
        <form
          className="subtitle-search-form"
          onSubmit={(e) => {
            e.preventDefault()
            void handleSearch(query, language, seasonNum, episodeNum, hearingImpaired)
          }}
        >
          <div className="subtitle-input-row">
            <input
              type="text"
              className="subtitle-input-query"
              placeholder="Search title, movie, or series name..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Subtitle search query"
            />
            <select
              className="subtitle-select"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              aria-label="Subtitle language filter"
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="btn btn-primary btn-small"
              disabled={searching || !query.trim()}
            >
              <Icon name="search" size={14} />
              <span>{searching ? 'Searching...' : 'Search'}</span>
            </button>
          </div>

          <div className="subtitle-options-row">
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              {seasonNum !== undefined && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span>S:</span>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={seasonNum || ''}
                    onChange={(e) => setSeasonNum(e.target.value ? parseInt(e.target.value) : undefined)}
                    style={{ width: 44, padding: '2px 4px', background: 'rgba(0,0,0,0.3)', border: '1px solid rgba(255,255,255,0.1)', color: '#fff', borderRadius: 4 }}
                  />
                </label>
              )}
              {episodeNum !== undefined && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span>Ep:</span>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={episodeNum || ''}
                    onChange={(e) => setEpisodeNum(e.target.value ? parseInt(e.target.value) : undefined)}
                    style={{ width: 48, padding: '2px 4px', background: 'rgba(0,0,0,0.3)', border: '1px solid rgba(255,255,255,0.1)', color: '#fff', borderRadius: 4 }}
                  />
                </label>
              )}
              <label className="subtitle-checkbox-label">
                <input
                  type="checkbox"
                  checked={hearingImpaired}
                  onChange={(e) => setHearingImpaired(e.target.checked)}
                />
                <span>Hearing Impaired (SDH / CC)</span>
              </label>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".srt,.vtt,text/vtt,text/plain"
              style={{ display: 'none' }}
              onChange={handleLocalFileUpload}
            />
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => fileInputRef.current?.click()}
            >
              <Icon name="upload" size={14} />
              <span>Load Local File</span>
            </button>
          </div>
        </form>

        {error && (
          <div
            role="alert"
            style={{
              padding: '10px 24px',
              background: 'rgba(239, 68, 68, 0.15)',
              borderBottom: '1px solid rgba(239, 68, 68, 0.3)',
              color: '#ef4444',
              fontSize: '0.8125rem',
            }}
          >
            {error}
          </div>
        )}

        {downloadingId && (
          <button type="button" className="btn btn-small" onClick={cancelSubtitleApplication}>
            Cancel subtitle application
          </button>
        )}
        {notice && <div role="status">{notice}</div>}

        {/* Results List */}
        <div className="subtitle-results-container">
          {searching ? (
            <div className="subtitle-empty-state">
              <Icon name="refresh" size={32} />
              <span>Querying OpenSubtitles catalogue...</span>
            </div>
          ) : results.length === 0 ? (
            <div className="subtitle-empty-state">
              <Icon name="subtitles" size={36} />
              <span>Search for subtitles or load a local file to display captions.</span>
            </div>
          ) : (
            results.map((sub) => {
              const isDownloading = downloadingId === sub.id

              return (
                <div key={sub.id} className="subtitle-card">
                  <div className="subtitle-card-info">
                    <span className="subtitle-file-name" title={sub.fileName}>
                      {sub.fileName}
                    </span>
                    <div className="subtitle-card-badges">
                      <span className="subtitle-lang-pill">
                        {formatSubtitleLanguage(sub.language)}
                      </span>
                      <span className="subtitle-format-pill">{sub.format}</span>
                      {sub.hearingImpaired && (
                        <span className="subtitle-cc-pill">SDH</span>
                      )}
                      {sub.downloadCount > 0 && (
                        <span className="subtitle-downloads-count">
                          {sub.downloadCount.toLocaleString()} downloads
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary btn-small"
                    disabled={isDownloading}
                    onClick={() => void handleDownloadAndApply(sub)}
                  >
                    <Icon name={isDownloading ? 'refresh' : 'download'} size={14} />
                    <span>{isDownloading ? 'Applying...' : 'Apply'}</span>
                  </button>
                </div>
              )
            })
          )}
        </div>

        {/* Footer */}
        <footer className="subtitle-modal-footer">
          <span style={{ fontSize: '0.75rem', opacity: 0.6 }}>
            Subtitles are streamed securely via native guarded networking.
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={onClose}
          >
            Cancel
          </button>
        </footer>
      </div>
    </div>
  )
}
