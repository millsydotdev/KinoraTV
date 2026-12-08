import { useEffect, useMemo, useState } from 'react'
import type { MediaResource } from '../data/personalLibrary'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { Art } from './ui'
import { useToast } from './Toast'
import { useStore } from '../state/store'
import { startDownload } from '../lib/native'
import { writeClipboardText } from '../lib/clipboard'
import { fetchPodcastFeed, type PodcastEpisode as RealPodcastEpisode } from '../lib/podcast'
import {
  getEpisodePlaybackProgress,
  getPodcastEpisodes,
  saveEpisodePlaybackProgress,
  savePodcastSubscription,
  isPodcastSubscribed,
  removePodcastSubscription,
} from '../state/podcastSubscriptions'
import './PodcastFeedModal.css'

export interface PodcastFeedModalProps {
  isOpen: boolean
  onClose: () => void
  podcast: MediaResource
}

interface DisplayEpisode {
  id: string
  number: number
  title: string
  description: string
  duration: string
  publishedDate: string
  audioUrl: string
}

export function PodcastFeedModal({ isOpen, onClose, podcast }: PodcastFeedModalProps) {
  const store = useStore()
  const profileId = store.activeProfile.id
  const toast = useToast()
  const [searchQuery, setSearchQuery] = useState('')
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest')
  const [realEpisodes, setRealEpisodes] = useState<DisplayEpisode[]>([])
  const [feedAuthor, setFeedAuthor] = useState(podcast.provider || 'RSS Feed')
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [feedError, setFeedError] = useState<string | null>(null)
  const [progressRev, setProgressRev] = useState(0)
  const [isSubscribed, setIsSubscribed] = useState(() => isPodcastSubscribed(podcast.id, profileId) || isPodcastSubscribed(podcast.url, profileId))

  useEffect(() => {
    if (!isOpen) return
    let active = true
    setFeedError(null)
    setFeedAuthor(podcast.provider || 'RSS Feed')
    setIsSubscribed(isPodcastSubscribed(podcast.id, profileId) || isPodcastSubscribed(podcast.url, profileId))

    // Use only this feed's saved episodes while its refresh is in flight.
    const cached = getPodcastEpisodes(podcast.id, profileId)
    setRealEpisodes(cached.map((ep, idx) => ({
      id: ep.id,
      number: ep.episodeNumber || idx + 1,
      title: ep.title,
      description: ep.description,
      duration: ep.duration,
      publishedDate: ep.publishedDate || 'Recently published',
      audioUrl: ep.audioUrl,
    })))

    if (podcast.url.startsWith('http://') || podcast.url.startsWith('https://')) {
      setIsRefreshing(true)
      fetchPodcastFeed(podcast.url)
        .then(async (result) => {
          if (!active) return
          setFeedAuthor(result.podcast.author || podcast.provider || 'RSS Feed')
          if (result.episodes.length > 0) {
            const mapped = result.episodes.map((ep, idx) => ({
              id: ep.id,
              number: ep.episodeNumber || idx + 1,
              title: ep.title,
              description: ep.description,
              duration: ep.duration,
              publishedDate: ep.publishedDate || 'Recently published',
              audioUrl: ep.audioUrl,
            }))
            setRealEpisodes(mapped)
            setFeedError(null)
            if (isPodcastSubscribed(result.podcast.id, profileId) || isPodcastSubscribed(result.podcast.feedUrl, profileId)) {
              if (!await savePodcastSubscription(result.podcast, result.episodes, profileId)) {
                setFeedError('Podcast cache could not be saved securely. Existing saved data was preserved.')
              }
            }
          } else {
            setFeedError('This feed returned no episodes.')
          }
        })
        .catch((err) => {
          if (active) setFeedError(err instanceof Error ? err.message : 'Could not load feed episodes.')
        })
        .finally(() => {
          if (active) setIsRefreshing(false)
        })
    }
    return () => { active = false }
  }, [isOpen, podcast, profileId])

  const episodes = realEpisodes

  const filteredEpisodes = useMemo(() => {
    let list = [...episodes]
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      list = list.filter((e) => e.title.toLowerCase().includes(q) || e.description.toLowerCase().includes(q))
    }
    if (sortOrder === 'oldest') {
      list.reverse()
    }
    return list
  }, [episodes, searchQuery, sortOrder])

  const handleToggleSubscribe = async () => {
    if (isSubscribed) {
      if (!await removePodcastSubscription(podcast.id, profileId)) {
        toast('Podcast subscription could not be removed. Check available storage and try again.')
        return
      }
      setIsSubscribed(false)
      toast(`Unsubscribed from ${podcast.name}`)
    } else {
      const feedToSave = {
        id: podcast.id,
        feedUrl: podcast.url,
        title: podcast.name,
        description: podcast.description || '',
        author: feedAuthor,
        artworkUrl: podcast.artworkUrl,
        categories: ['Podcast'],
        episodesCount: episodes.length,
      }
      const rawEpisodes: RealPodcastEpisode[] = episodes.map((ep) => ({
        id: ep.id,
        podcastId: podcast.id,
        guid: ep.id,
        title: ep.title,
        description: ep.description,
        publishedDate: ep.publishedDate,
        duration: ep.duration,
        audioUrl: ep.audioUrl,
        mimeType: 'audio/mpeg',
      }))
      if (!await savePodcastSubscription(feedToSave, rawEpisodes, profileId)) {
        toast('Podcast subscription could not be saved. Check available storage and try again.')
        return
      }
      setIsSubscribed(true)
      toast(`Subscribed to ${podcast.name}`)
    }
  }

  const handleManualRefresh = async () => {
    if (!podcast.url.startsWith('http://') && !podcast.url.startsWith('https://')) {
      setFeedError('This feed address cannot be refreshed. Use an HTTP or HTTPS feed URL.')
      return
    }

    setIsRefreshing(true)
    try {
      const res = await fetchPodcastFeed(podcast.url)
      setFeedAuthor(res.podcast.author || podcast.provider || 'RSS Feed')
      const mapped = res.episodes.map((ep, idx) => ({
        id: ep.id,
        number: ep.episodeNumber || idx + 1,
        title: ep.title,
        description: ep.description,
        duration: ep.duration,
        publishedDate: ep.publishedDate || 'Recently published',
        audioUrl: ep.audioUrl,
      }))
      if (mapped.length === 0) {
        setFeedError('This feed returned no episodes.')
        return
      }
      setRealEpisodes(mapped)
      setFeedError(null)
      if (isPodcastSubscribed(res.podcast.id, profileId) || isPodcastSubscribed(res.podcast.feedUrl, profileId)) {
        if (!await savePodcastSubscription(res.podcast, res.episodes, profileId)) {
          throw new Error('Podcast cache could not be saved securely. Existing saved data was preserved.')
        }
      }
      toast(`Feed refreshed: ${mapped.length} episodes found.`)
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Feed refresh failed.'
      setFeedError(message)
      toast(message)
    } finally {
      setIsRefreshing(false)
    }
  }

  const handlePlayEpisode = (ep: DisplayEpisode) => {
    const prev = getEpisodePlaybackProgress(ep.id, profileId)
    if (prev?.isFinished) {
      saveEpisodePlaybackProgress(ep.id, 0, false, profileId)
    }
    setProgressRev((n) => n + 1)
    store.mediaLibrary.playAudio({
      id: ep.id,
      name: ep.title,
      provider: feedAuthor,
      streamUrl: ep.audioUrl,
      artworkUrl: podcast.artworkUrl,
      accentHue: podcast.accentHue ?? 25,
      mediaType: 'podcast',
    })
    toast(prev && !prev.isFinished && prev.positionMs > 2000 ? `Resuming: ${ep.title}` : `Playing: ${ep.title}`)
  }

  const handleToggleEpisodeFinished = (ep: DisplayEpisode) => {
    const prev = getEpisodePlaybackProgress(ep.id, profileId)
    const nextFinished = !prev?.isFinished
    saveEpisodePlaybackProgress(ep.id, nextFinished ? 0 : (prev?.positionMs ?? 0), nextFinished, profileId)
    setProgressRev((n) => n + 1)
    toast(nextFinished ? `Marked "${ep.title}" as played` : `Marked "${ep.title}" as unplayed`)
  }

  const handleQueueEpisode = (ep: DisplayEpisode) => {
    store.mediaLibrary.addToQueue({
      id: ep.id,
      name: ep.title,
      provider: feedAuthor,
      streamUrl: ep.audioUrl,
      artworkUrl: podcast.artworkUrl,
      accentHue: podcast.accentHue ?? 25,
      mediaType: 'podcast',
    })
    toast(`Added to queue: ${ep.title}`)
  }

  const handleDownloadEpisode = async (ep: DisplayEpisode) => {
    if (!ep.audioUrl) return
    try {
      const extMatch = ep.audioUrl.split('?')[0]?.match(/\.([a-z0-9]{2,5})$/i)
      const ext = extMatch?.[1]?.toLowerCase() ?? 'mp3'
      const item = await startDownload(ep.audioUrl, ep.title, 'audio', ext, podcast.artworkUrl)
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

  const copyFeedUrl = async () => {
    const copied = await writeClipboardText(podcast.url)
    toast(copied ? 'Copied RSS Feed URL' : 'Could not access clipboard')
  }

  if (!isOpen) return null

  return (
    <Dialog open={isOpen} onClose={onClose} title={podcast.name} wide>
      <div className="podcast-feed-modal">
        {/* Header Bar */}
        <div className="podcast-feed-header">
          {podcast.artworkUrl ? (
            <Art src={podcast.artworkUrl} alt={podcast.name} contentId={`podcast:${podcast.id}`} artworkType="podcast-artwork" className="podcast-feed-cover" fallbackIcon="podcast" />
          ) : (
            <div className="podcast-feed-cover">
              <Icon name="podcast" size={36} />
            </div>
          )}

          <div className="podcast-feed-header-info">
            <h3 className="podcast-feed-title">{podcast.name}</h3>
          <span className="podcast-feed-host">Hosted by {feedAuthor}</span>
            <div className="podcast-feed-meta-row">
              <span className="podcast-feed-rss-badge">
                <Icon name="link" size={12} />
                <span>RSS 2.0</span>
              </span>
              <span>·</span>
              <span>{episodes.length} episodes available</span>
              <span>·</span>
              <button
                type="button"
                className="text-btn"
                onClick={copyFeedUrl}
                title="Copy podcast feed URL"
              >
                Copy Feed Address
              </button>
            </div>

            <div className="podcast-feed-header-actions" style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
              <button
                type="button"
                className={`btn btn-sm ${isSubscribed ? 'btn-secondary' : 'btn-primary'}`}
                onClick={handleToggleSubscribe}
              >
                <Icon name={isSubscribed ? 'check' : 'plus'} size={14} />
                <span>{isSubscribed ? 'Subscribed' : 'Subscribe'}</span>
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
            </div>
          </div>
        </div>

        {/* Toolbar: Search and Sort */}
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
            <span>{feedError}</span>
            <button type="button" className="btn btn-secondary btn-small" onClick={handleManualRefresh} disabled={isRefreshing}>
              Retry
            </button>
          </div>
        )}
        <div className="podcast-episodes-list" role="feed" aria-label="Podcast Episodes" data-progress-rev={progressRev}>
          {filteredEpisodes.length > 0 ? (
            filteredEpisodes.map((ep) => {
              const epProgress = getEpisodePlaybackProgress(ep.id, profileId)
              return (
              <article key={ep.id} className="podcast-episode-card" tabIndex={0}>
                <div className="podcast-episode-top">
                  <div className="podcast-episode-title-group">
                    <span className="podcast-episode-num">
                      Episode {ep.number}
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
                        onClick={() => void handleDownloadEpisode(ep)}
                        aria-label={`Download ${ep.title}`}
                        title="Download episode for offline playback"
                      >
                        <Icon name="download" size={14} />
                      </button>
                    )}
                  </div>
                </div>

                <p className="podcast-episode-desc">{ep.description}</p>

                <div className="podcast-episode-foot">
                  <span>{ep.publishedDate}</span>
                  <span>·</span>
                  <span>{ep.duration}</span>
                  <span>·</span>
                  <span>Audio Enclosure</span>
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

