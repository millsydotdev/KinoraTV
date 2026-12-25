import { AudioQueuePersistenceNotice } from './AudioQueuePersistenceNotice'
import { useTrackedDownloadAdmission } from './useTrackedDownloadAdmission'
import { downloadAdmissionNotice } from '../lib/downloadAdmission'
import { isAudioEnclosure } from '../lib/podcast/parser'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { MediaResource } from '../data/personalLibrary'
import { cataloguePublisherName } from '../data/cataloguePublisher'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { Art } from './ui'
import { useToast } from './Toast'
import { inNativeShell } from '../lib/native'
import { useStore } from '../state/store'
import { useCheckedClipboardWrite } from '../lib/useCheckedClipboardWrite'
import { fetchPodcastFeed, type PodcastEpisode, type PodcastParseResult } from '../lib/podcast'
import {
  canSavePodcastQueue,
  capturePodcastSourceOwner,
  getEpisodePlaybackProgress,
  getPodcastEpisodes,
  saveEpisodePlaybackProgress,
  savePodcastSubscription,
  getPodcastSubscriptions,
  removePodcastSubscription,
} from '../state/podcastSubscriptions'
import './PodcastFeedModal.css'

const PODCAST_PLAYLIST_TYPES = new Set([
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
  'application/dash+xml',
])
const PODCAST_PLAYLIST_DOWNLOAD_HINT = 'Offline download unavailable for this playlist.'
function podcastDownloadNotice(episode: PodcastEpisode): string | null {
  if (isKnownPodcastPlaylist(episode)) return PODCAST_PLAYLIST_DOWNLOAD_HINT
  return downloadAdmissionNotice(episode.audioUrl, isAudioEnclosure(episode.mimeType || '', episode.audioUrl) ? 'provider-file' : 'unknown', episode.mimeType)
}

function isKnownPodcastPlaylist(episode: PodcastEpisode): boolean {
  const mime = episode.mimeType?.split(';', 1)[0]?.trim().toLowerCase()
  if (mime && PODCAST_PLAYLIST_TYPES.has(mime)) return true
  try {
    return /\.(m3u8?|mpd)$/i.test(new URL(episode.audioUrl).pathname)
  } catch {
    return false
  }
}

export interface PodcastFeedModalProps {
  isOpen: boolean
  onClose: () => void
  podcast: MediaResource
}

export function PodcastFeedModal(props: PodcastFeedModalProps) {
  const profileId = useStore().activeProfile.id
  if (!props.isOpen) return null
  return <PodcastFeedContent key={JSON.stringify([profileId, props.podcast.id, props.podcast.url])} {...props} profileId={profileId} />
}

function PodcastFeedContent({ isOpen, onClose, podcast, profileId }: PodcastFeedModalProps & { profileId: string }) {
  const startDownload = useTrackedDownloadAdmission()
  const downloadHintPrefix = useId()
  const store = useStore()
  const toast = useToast()
  const [searchQuery, setSearchQuery] = useState('')
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest')
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>([])
  const [feed, setFeed] = useState<PodcastParseResult | null>(null)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [feedError, setFeedError] = useState<string | null>(null)
  const [progressRev, setProgressRev] = useState(0)
  const [subscriptionBusy, setSubscriptionBusy] = useState(false)
  const [subscribed, setSubscribed] = useState(false)
  const feedUrl = podcast.url
  const resourceId = podcast.id
  const { copy: copyAddress, retire: retireCopy, status: clipboardStatus, available: copyAvailable } = useCheckedClipboardWrite({
    text: feedUrl, scope: resourceId, ownerHint: profileId, enabled: isOpen,
  })
  const closeModal = () => { retireCopy(); onClose() }
  const feedAuthor = feed?.podcast.author?.trim()
  const publishedSource = cataloguePublisherName(podcast)
  const playbackCredit = feedAuthor || publishedSource || 'RSS Feed'
  const feedCredit = feedAuthor ? `By ${feedAuthor}` : publishedSource ? `Source: ${publishedSource}` : 'Publisher not listed'
  const feedArt = feed?.podcast.artworkUrl || podcast.artworkUrl

  useEffect(() => {
    if (!isOpen) return
    let active = true
    const saved = getPodcastSubscriptions(profileId).find((item) => item.feedUrl === feedUrl || item.id === resourceId)
    const sourceCurrent=capturePodcastSourceOwner(profileId,feedUrl)
    setSubscribed(Boolean(saved))
    setFeed(null)
    setEpisodes(saved ? getPodcastEpisodes(saved.id, profileId) : [])
    setFeedError(null)
    if (!/^https?:\/\//i.test(feedUrl)) {
      setIsRefreshing(false)
      setFeedError('This feed address cannot be refreshed. Use an HTTP or HTTPS feed URL.')
      return
    }

    setIsRefreshing(true)
    fetchPodcastFeed(feedUrl)
      .then(async (result) => {
        if (!active) return
        if (result.episodes.length === 0) {
          setFeedError('This feed returned no playable episodes.')
          return
        }
        setFeed(result)
        // Re-read after fetching so a removed subscription is never silently added back.
        const latest = getPodcastSubscriptions(profileId).find((item) => item.feedUrl === feedUrl || item.id === resourceId)
        if (!latest || !sourceCurrent()) {
          setEpisodes(result.episodes)
          return
        }
        const savedSuccessfully = await savePodcastSubscription(result.podcast, result.episodes, profileId,()=>active&&sourceCurrent())
        if (!active) return
        if (!savedSuccessfully) {
          setFeedError('Podcast cache could not be saved. Existing saved data was preserved.')
          return
        }
        const stored = getPodcastSubscriptions(profileId).find((item) => item.feedUrl === result.podcast.feedUrl)
        setEpisodes(stored ? getPodcastEpisodes(stored.id, profileId) : result.episodes)
      })
      .catch((error) => {
        if (active) setFeedError(error instanceof Error ? error.message : 'Could not load feed episodes.')
      })
      .finally(() => {
        if (active) setIsRefreshing(false)
      })
    return () => { active = false }
  }, [isOpen, feedUrl, resourceId, profileId, refreshVersion])

  const filteredEpisodes = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const matching = episodes.filter((episode) => !query || episode.title.toLowerCase().includes(query) || episode.description.toLowerCase().includes(query))
    return matching.sort((a, b) => {
      const aTime = Date.parse(a.publishedDate)
      const bTime = Date.parse(b.publishedDate)
      if (!Number.isFinite(aTime)) return Number.isFinite(bTime) ? 1 : 0
      if (!Number.isFinite(bTime)) return -1
      return sortOrder === 'newest' ? bTime - aTime : aTime - bTime
    })
  }, [episodes, searchQuery, sortOrder])

  const handleToggleSubscribe = async () => {
    setSubscriptionBusy(true)
    try {
      if (subscribed) {
        if (!await removePodcastSubscription(feedUrl, profileId)) throw new Error('Podcast subscription could not be removed.')
        setSubscribed(false)
        toast(`Unsubscribed from ${podcast.name}`)
      } else if (feed && feed.episodes.length > 0) {
        if (!await savePodcastSubscription(feed.podcast, feed.episodes, profileId)) throw new Error('Podcast subscription could not be saved.')
        const stored = getPodcastSubscriptions(profileId).find((item) => item.feedUrl === feed.podcast.feedUrl)
        if (stored) setEpisodes(getPodcastEpisodes(stored.id, profileId))
        setSubscribed(true)
        toast(`Subscribed to ${feed.podcast.title}`)
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not update podcast subscription. Try again.')
    } finally {
      setSubscriptionBusy(false)
    }
  }

  const handleManualRefresh = () => setRefreshVersion((version) => version + 1)

  const handlePlayEpisode = (ep: PodcastEpisode) => {
    const prev = getEpisodePlaybackProgress(ep.id, profileId)
    if (prev?.isFinished) {
      saveEpisodePlaybackProgress(ep.id, 0, false, profileId)
    }
    setProgressRev((n) => n + 1)
    store.mediaLibrary.playAudio({
      id: ep.id,
      name: ep.title,
      provider: playbackCredit,
      collectionTitle: feed?.podcast.title || podcast.name,
      streamUrl: ep.audioUrl,
      artworkUrl: ep.artworkUrl || feedArt,
      accentHue: podcast.accentHue ?? 25,
      mediaType: 'podcast',
    })
    toast(prev && !prev.isFinished && prev.positionMs > 2000 ? `Resuming: ${ep.title}` : `Playing: ${ep.title}`)
  }

  const handleToggleEpisodeFinished = (ep: PodcastEpisode) => {
    const prev = getEpisodePlaybackProgress(ep.id, profileId)
    const nextFinished = !prev?.isFinished
    if (!saveEpisodePlaybackProgress(ep.id, nextFinished ? 0 : (prev?.positionMs ?? 0), nextFinished, profileId)) {
      toast('Could not save the played status. Try again.')
      return
    }
    setProgressRev((n) => n + 1)
    toast(nextFinished ? `Marked "${ep.title}" as played` : `Marked "${ep.title}" as unplayed`)
  }

  const queuedToast = useRef<{ profile: string; title: string; id: string; url: string; count: number } | null>(null)
  useEffect(() => {
    const pending = queuedToast.current
    if (!pending || pending.profile !== profileId) { queuedToast.current = null; return }
    if (store.mediaLibrary.audioQueueStatus === 'saved') {
      const count = store.mediaLibrary.audioQueue.filter(track => track.id === pending.id && track.streamUrl === pending.url).length
      if (count < pending.count) { queuedToast.current = null; return }
      queuedToast.current = null
      toast('Added to queue: ' + pending.title)
    } else if (store.mediaLibrary.audioQueueStatus === 'unconfirmed' || store.mediaLibrary.audioQueueStatus === 'session-only' || store.mediaLibrary.audioQueueStatus === 'unavailable' || store.mediaLibrary.audioQueueStatus === 'conflict') {
      queuedToast.current = null
    }
  }, [profileId, store.mediaLibrary.audioQueueStatus, store.mediaLibrary.audioQueue, toast])
  const handleQueueEpisode = (ep: PodcastEpisode) => {
    const queued = store.mediaLibrary.addToQueue({
      id: ep.id,
      name: ep.title,
      provider: playbackCredit,
      collectionTitle: feed?.podcast.title || podcast.name,
      streamUrl: ep.audioUrl,
      artworkUrl: ep.artworkUrl || feedArt,
      accentHue: podcast.accentHue ?? 25,
      mediaType: 'podcast',
    })
    if (queued) queuedToast.current = { profile: profileId, title: ep.title, id: ep.id, url: ep.audioUrl,
      count: store.mediaLibrary.audioQueue.filter(track => track.id === ep.id && track.streamUrl === ep.audioUrl).length + 1 }
    else queuedToast.current = null
  }

  const handleDownloadEpisode = async (ep: PodcastEpisode) => {
    if (!ep.audioUrl || podcastDownloadNotice(ep)) return
    try {
      const extMatch = new URL(ep.audioUrl).pathname.match(/\.([a-z0-9]{2,5})$/i)
      const mime = ep.mimeType?.split(';', 1)[0]?.trim().toLowerCase()
      const declaredWave = mime === 'audio/wav' || mime === 'audio/x-wav' || mime === 'audio/wave' || mime === 'audio/vnd.wave'
      const ext = extMatch?.[1]?.toLowerCase() ?? (declaredWave ? 'wav' : 'mp3')
      const item = await startDownload('provider-file', ep.audioUrl, ep.title, 'audio', ext, ep.artworkUrl || feedArt)
      if (item) {
        toast(`Downloading episode: ${ep.title}`, {
          label: 'View Downloads',
          run: () => window.dispatchEvent(new CustomEvent('kinora:open-downloads')),
        })
      } else {
        toast('Offline downloads require the Kinora desktop app.')
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not start episode download.')
    }
  }

  const copyFeedUrl = () => {
    void copyAddress(success => toast(success ? 'Copied RSS Feed URL' : 'Could not access clipboard'))
  }

  if (!isOpen) return null
  if(inNativeShell()&&!canSavePodcastQueue(profileId))return <Dialog open={isOpen} onClose={closeModal} title="Podcast storage unavailable">
    <p className="muted">Saved podcast data cannot be verified. Retry access before using saved episodes.</p>
    <AudioQueuePersistenceNotice status={store.mediaLibrary.audioQueueStatus==='unconfirmed'?'unconfirmed':'unavailable'} onRetry={store.mediaLibrary.retryAudioQueue} />
  </Dialog>

  return (
    <Dialog open={isOpen} onClose={closeModal} title={podcast.name} wide>
      <div className="podcast-feed-modal">
        {/* Header Bar */}
        <div className="podcast-feed-header">
          {feedArt ? (
            <Art src={feedArt} alt={podcast.name} contentId={`podcast:${podcast.id}`} artworkType="podcast-artwork" className="podcast-feed-cover" fallbackIcon="podcast" />
          ) : (
            <div className="podcast-feed-cover">
              <Icon name="podcast" size={36} />
            </div>
          )}

          <div className="podcast-feed-header-info">
            <h3 className="podcast-feed-title">{podcast.name}</h3>
            <span className="podcast-feed-host">{feedCredit}</span>
            <div className="podcast-feed-meta-row">
              <span className="podcast-feed-rss-badge">
                <Icon name="link" size={12} />
                <span>Podcast Feed</span>
              </span>
              <span>{episodes.length} episodes available</span>
            </div>
          </div>

          <div className="podcast-feed-header-actions" role="group" aria-label="Podcast feed actions">
            <button
              type="button"
              className={`btn btn-sm ${subscribed ? 'btn-secondary' : 'btn-primary'}`}
              onClick={handleToggleSubscribe}
              disabled={subscriptionBusy || isRefreshing || (!subscribed && !feed)}
            >
              <Icon name={subscribed ? 'check' : 'plus'} size={14} />
              <span>{subscribed ? 'Subscribed' : 'Subscribe'}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
            >
              <Icon name="refresh" size={14} />
              <span>{isRefreshing ? 'Refreshing...' : 'Refresh Feed'}</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={copyFeedUrl}
              disabled={!copyAvailable || clipboardStatus === 'pending'}
              aria-busy={clipboardStatus === 'pending'}
              title="Copy podcast feed URL"
            >
              <Icon name="link" size={14} />
              <span>{clipboardStatus === 'pending' ? 'Copying…' : clipboardStatus === 'copied' ? 'Copied' : !copyAvailable ? 'Copy unavailable' : 'Copy Feed Address'}</span>
            </button>
          </div>
        </div>

        {/* Toolbar: Search and Sort */}
        <AudioQueuePersistenceNotice status={store.mediaLibrary.audioQueueStatus} onRetry={store.mediaLibrary.retryAudioQueue} />
        <div className="podcast-feed-toolbar">
          <div className="podcast-search-wrap">
            <Icon name="search" size={14} />
            <input
              type="search"
              className="podcast-search-input"
              placeholder="Search episodes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search podcast episodes"
            />
          </div>

          <select
            className="podcast-sort-select"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as 'newest' | 'oldest')}
            aria-label="Sort episodes"
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
          </select>
        </div>

        {/* Episodes List */}
        {feedError && (
          <div style={{ padding: '10px 12px', marginBottom: '10px', borderRadius: '8px', border: '1px solid var(--red, #d44)', color: 'var(--red, #f66)', fontSize: '0.8125rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <span role="status">{feedError}{episodes.length > 0 ? ' Showing saved episodes.' : ''}</span>
            <button type="button" className="btn btn-secondary btn-small" onClick={handleManualRefresh} disabled={isRefreshing}>
              Retry
            </button>
          </div>
        )}
        <div className="podcast-episodes-list" role="feed" aria-label="Podcast Episodes" data-progress-rev={progressRev}>
          {filteredEpisodes.length > 0 ? (
            filteredEpisodes.map((ep, index) => {
              const epProgress = getEpisodePlaybackProgress(ep.id, profileId)
              const downloadNotice = podcastDownloadNotice(ep)
              const downloadHintId = `${downloadHintPrefix}-playlist-${index}`
              return (
              <article key={ep.id} className="podcast-episode-card" tabIndex={0}>
                <div className="podcast-episode-top">
                  <div className="podcast-episode-title-group">
                    <span className="podcast-episode-num">
                      Episode {ep.episodeNumber ?? index + 1}
                      {epProgress?.isFinished ? ' (Played)' : epProgress && epProgress.positionMs > 0 ? ' (In Progress)' : ''}
                    </span>
                    <strong className="podcast-episode-title">{ep.title}</strong>
                  </div>

                  <div className="podcast-episode-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-small"
                      onClick={() => handlePlayEpisode(ep)}
                      aria-label={`Play ${ep.title}`}
                    >
                      <Icon name="play" size={14} />
                      <span>{epProgress && !epProgress.isFinished && epProgress.positionMs > 0 ? 'Resume' : 'Play'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() => handleToggleEpisodeFinished(ep)}
                      aria-label={epProgress?.isFinished ? `Mark ${ep.title} unplayed` : `Mark ${ep.title} played`}
                      title={epProgress?.isFinished ? 'Mark unplayed' : 'Mark played'}
                    >
                      <Icon name="check" size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={() => handleQueueEpisode(ep)}
                      aria-label={`Queue ${ep.title}`}
                      title="Add to queue"
                    >
                      <Icon name="plus" size={14} />
                    </button>
                    {ep.audioUrl && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={downloadNotice ? undefined : () => void handleDownloadEpisode(ep)}
                        disabled={Boolean(downloadNotice)}
                        aria-label={`Download ${ep.title}`}
                        aria-describedby={downloadNotice ? downloadHintId : undefined}
                        title={downloadNotice ? undefined : 'Download episode for offline playback'}
                      >
                        <Icon name="download" size={14} />
                      </button>
                    )}
                  </div>
                </div>

                <p className="podcast-episode-desc">{ep.description}</p>

                <div className="podcast-episode-foot">
                  <span>{ep.publishedDate || 'Date unavailable'}</span>
                  <span>·</span>
                  <span>{ep.duration}</span>
                  <span>·</span>
                  {downloadNotice ? <span id={downloadHintId}>{downloadNotice}</span> : <span>Audio Enclosure</span>}
                </div>
              </article>
              )
            })
          ) : (
            <p className="faint" style={{ textAlign: 'center', padding: '32px 0' }}>
              {isRefreshing
                ? 'Loading podcast feed episodes...'
                : searchQuery.trim()
                ? `No episodes found matching "${searchQuery}".`
                : feedError
                ? 'No episodes are available. Correct the feed address or retry.'
                : 'No RSS episodes loaded yet. Click Refresh Feed to fetch the latest episodes from this feed address.'}
            </p>
          )}
        </div>
      </div>
    </Dialog>
  )
}

