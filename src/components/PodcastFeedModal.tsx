import { AudioQueuePersistenceNotice } from './AudioQueuePersistenceNotice'
import { useTrackedDownloadAdmission } from './useTrackedDownloadAdmission'
import { downloadAdmissionNotice, DownloadAdmissionBusyError } from '../lib/downloadAdmission'
import { canonicalPodcastAddress, verifiedPodcastAuthor } from '../lib/podcast/types'
import { isAudioEnclosure } from '../lib/podcast/parser'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MediaResource } from '../data/personalLibrary'
import { cataloguePublisherName } from '../data/cataloguePublisher'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { Art } from './ui'
import { useToast } from './Toast'
import { inNativeShell } from '../lib/native'
import { useStore } from '../state/store'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import { useProfiles } from '../state/profiles'
import { useCheckedClipboardWrite } from '../lib/useCheckedClipboardWrite'
import { fetchPodcastFeed, type PodcastEpisode, type PodcastParseResult, type PodcastSubscription } from '../lib/podcast'
import {
  canSavePodcastQueue,
  capturePodcastEpisodeReceipt,
  captureSavedPodcastResult,
  captureUnsavedPodcastSource,
  unsavedPodcastEpisodeAvailable,
  readPodcastSourceReceipt,
  usePodcastSourceReceipt,
  getEpisodePlaybackProgress,
  saveEpisodePlaybackProgress,
  savePodcastSubscription,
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
  const epoch=useProfiles().getProfileOwnershipSnapshot()?.epoch??null
  if (!props.isOpen) return null
  return <PodcastFeedContent key={JSON.stringify([profileId, epoch, props.podcast.id, props.podcast.url])} {...props} profileId={profileId} />
}

function PodcastFeedContent({ isOpen, onClose, podcast, profileId }: PodcastFeedModalProps & { profileId: string }) {
  const startDownload = useTrackedDownloadAdmission()
  const downloadHintPrefix = useId()
  const store = useStore()
  const toast = useToast()
  const captureProfileOwner=useProfileFeedbackOwner()
  const profileOwner=captureProfileOwner()
  const [searchQuery, setSearchQuery] = useState('')
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest')
  const [episodes, setEpisodes] = useState<PodcastEpisode[]>([])
  const [feed, setFeed] = useState<PodcastParseResult | null>(null)
  const [cachedSubscription, setCachedSubscription] = useState<PodcastSubscription | undefined>()
  const previewIdentity=useRef<string|null>(null)
  const savedOrigin = useRef(false)
  const savedReceipt = useRef<ReturnType<typeof capturePodcastEpisodeReceipt>>(null)
  const unsavedCurrent = useRef<()=>boolean>(()=>false)
  const alive = useRef(true)
  const downloadSurfaceOpen=useRef(false)
  const pendingDownloads=useRef(new Map<string,{token:symbol;current:()=>boolean}>())
  const [, refreshDownloadsStatus]=useState(0)
  useLayoutEffect(()=>{downloadSurfaceOpen.current=true;return()=>{downloadSurfaceOpen.current=false}},[])
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [feedError, setFeedError] = useState<string | null>(null)
  const [progressRev, setProgressRev] = useState(0)
  const [subscriptionBusy, setSubscriptionBusy] = useState(false)
  const [subscribed, setSubscribed] = useState(false)
  const [displayRetired, setDisplayRetired] = useState(false)
  // Admission exists before a feed has resolved or cached episodes exist.
  // Its epoch remains a boundary even when there is nothing to paint yet.
  const [admissionEstablished, setAdmissionEstablished] = useState(false)
  // Subscribe to the actual profile-scoped source receipt change event, not
  // just profile prop changes. Never silently bind a new owner at this URL.
  const sourceIndex = usePodcastSourceReceipt(profileId)
  const canonicalFeedUrl = canonicalPodcastAddress(podcast.url)
  const feedUrl = canonicalFeedUrl ?? podcast.url
  const resourceId = podcast.id
  const exactViewCurrent = admissionEstablished && profileOwner() && (savedReceipt.current ? savedReceipt.current.current() : unsavedCurrent.current())
  const staleDisplay = displayRetired || (admissionEstablished && !exactViewCurrent)
  const visibleSubscribed = !staleDisplay && subscribed
  const visibleEpisodes = staleDisplay ? [] : episodes
  const { copy: copyAddress, retire: retireCopy, status: clipboardStatus, available: copyAvailable } = useCheckedClipboardWrite({
    text: feedUrl, scope: sourceIndex, ownerHint: profileId, enabled: isOpen && exactViewCurrent && !staleDisplay,
  })
  const closeModal = () => { downloadSurfaceOpen.current=false;retireCopy(); onClose() }
  const displayedMetadata = !staleDisplay && exactViewCurrent ? (feed?.podcast ?? cachedSubscription) : undefined
  const feedAuthor = verifiedPodcastAuthor(displayedMetadata)
  const publishedSource = staleDisplay || subscribed || savedOrigin.current || !feed || !exactViewCurrent ? undefined : cataloguePublisherName(podcast)
  const creditSource = feedAuthor ? displayedMetadata?.authorSource : publishedSource ? 'catalogue' as const : undefined
  const playbackCredit = feedAuthor || publishedSource || 'RSS Feed'
  const feedCredit = feedAuthor ? `By ${feedAuthor}` : publishedSource ? `Source: ${publishedSource}` : 'Publisher not listed'
  const feedTitle = staleDisplay ? 'Podcast source changed' : displayedMetadata?.title || podcast.name
  const feedArt = staleDisplay ? undefined : displayedMetadata?.artworkUrl || podcast.artworkUrl
  const retiredNotice = 'Podcast source changed. Retry to load its current episodes.'

  // Paint is already fenced above; retire stale cached bytes and controls
  // before the next paint. A successful own write may publish its exact
  // new receipt later; external changes never auto-fetch or bind a replacement.
  useLayoutEffect(() => {
    if (!admissionEstablished || displayRetired) return
    // An exact own post-write receipt may have arrived after render but
    // before this layout effect. Never clear that newly confirmed owner.
    if (profileOwner() && (savedReceipt.current ? savedReceipt.current.current() : unsavedCurrent.current())) return
    retireCopy()
    savedReceipt.current = null
    unsavedCurrent.current = () => false
    previewIdentity.current = null
    setDisplayRetired(true)
    setCachedSubscription(undefined)
    setSubscribed(false)
    setFeed(null)
    setEpisodes([])
    setFeedError(retiredNotice)
    setIsRefreshing(false)
  }, [sourceIndex, admissionEstablished, exactViewCurrent, displayRetired, retiredNotice, retireCopy])

  useEffect(() => {
    if (!isOpen) return
    let active = true
    setDisplayRetired(false)
    setAdmissionEstablished(false)
    const index=readPodcastSourceReceipt(profileId)
    const saved=canonicalFeedUrl ? capturePodcastEpisodeReceipt(profileId,feedUrl) : null
    const hasSaved=index.status==='ready'&&index.subscriptions.some(row=>canonicalPodcastAddress(row.feedUrl)===canonicalFeedUrl)
    if(hasSaved)savedOrigin.current=true
    const absent=captureUnsavedPodcastSource(profileId,feedUrl)
    const showSaved=(receipt:ReturnType<typeof capturePodcastEpisodeReceipt>)=>{
      savedReceipt.current=receipt
      if(receipt?.current()){
        setAdmissionEstablished(true)
        setDisplayRetired(false)
        // The source event may have retired the previous cached view while
        // this exact own refresh was committing. Clear that warning only
        // after the replacement's verified current receipt is admitted.
        setFeedError(null)
      }
      setCachedSubscription(receipt?.subscription)
      setSubscribed(Boolean(receipt))
      setFeed(null)
      setEpisodes(receipt?.episodes??[])
    }
    unsavedCurrent.current=absent
    showSaved(saved)

    setFeedError(null)
    if (!canonicalFeedUrl) {
      setIsRefreshing(false)
      setFeedError('This feed address cannot be refreshed. Use an HTTP or HTTPS feed URL.')
      return
    }

    if(index.status!=='ready'||(hasSaved&&!saved)||!(saved?saved.current():absent())){
      setIsRefreshing(false)
      setFeedError('Podcast source or episode ownership is unavailable.')
      return
    }
    setAdmissionEstablished(true)
    setIsRefreshing(true)
    fetchPodcastFeed(feedUrl)
      .then(async (result) => {
        if (!active || !profileOwner()) return
        if (result.podcast.feedUrl !== feedUrl) {
          setFeedError('The returned podcast feed does not match this source.')
          return
        }
        if (result.episodes.length === 0) {
          setFeedError('This feed returned no playable episodes.')
          return
        }
        if (saved ? !saved.current() : !absent()) {
          showSaved(null)
          setFeedError('Podcast source changed during refresh. Retry to load its current episodes.')
          return
        }
        if (!saved) {
          setDisplayRetired(false)
          setFeed(result)
          setEpisodes(result.episodes)
          return
        }
        let committed:object|undefined
        const savedSuccessfully = await savePodcastSubscription(result.podcast,result.episodes,profileId,()=>active&&profileOwner()&&saved.current(),epoch=>{committed=epoch},()=>active&&profileOwner())
        if (!active || !profileOwner()) return
        if (!savedSuccessfully) {
          if(!saved.current())showSaved(null)
          setFeedError('Podcast cache could not be saved. Existing saved data was preserved.')
          return
        }
        const stored=captureSavedPodcastResult(profileId,result.podcast,result.episodes,saved,committed)
        showSaved(stored)
        if(!stored || !stored.current())setFeedError('Podcast source changed after refresh. Retry to load its current episodes.')
      })
      .catch((error) => {
        if (!active || !profileOwner()) return
        if (saved ? !saved.current() : !absent()) showSaved(null)
        setFeedError(error instanceof Error ? error.message : 'Could not load feed episodes.')

      })
      .finally(() => {
        if (active && profileOwner()) setIsRefreshing(false)
      })
    return () => { active = false }
  }, [isOpen, canonicalFeedUrl, feedUrl, resourceId, profileId, refreshVersion])

  const filteredEpisodes = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const matching = (staleDisplay ? [] : episodes).filter((episode) => !query || episode.title.toLowerCase().includes(query) || episode.description.toLowerCase().includes(query))
    return matching.sort((a, b) => {
      const aTime = Date.parse(a.publishedDate)
      const bTime = Date.parse(b.publishedDate)
      if (!Number.isFinite(aTime)) return Number.isFinite(bTime) ? 1 : 0
      if (!Number.isFinite(bTime)) return -1
      return sortOrder === 'newest' ? bTime - aTime : aTime - bTime
    })
  }, [episodes, staleDisplay, searchQuery, sortOrder])

  const handleToggleSubscribe = async () => {
    if(staleDisplay||!exactViewCurrent)return
    setSubscriptionBusy(true)
    try {
      if (subscribed) {
        const receipt=savedReceipt.current
        if(!profileOwner() || !receipt?.current() || !await removePodcastSubscription(feedUrl,profileId,()=>alive.current&&profileOwner()&&receipt.current(),()=>alive.current&&profileOwner()))throw new Error('Podcast subscription could not be removed.')
        if(!alive.current||!profileOwner())return
        savedReceipt.current=null
        const absent=captureUnsavedPodcastSource(profileId,feedUrl)
        unsavedCurrent.current=absent
        setSubscribed(false)
        setCachedSubscription(undefined)
        setFeed(null)
        setEpisodes([])
        if(!absent()){
          setDisplayRetired(true)
          setFeedError(retiredNotice)
          return
        }
        setAdmissionEstablished(true)
        setDisplayRetired(false)
        setFeedError(null)
        toast(`Unsubscribed from ${podcast.name}`)
      } else if (feed && feed.episodes.length > 0) {
        const absent=unsavedCurrent.current
        let committed:object|undefined
        if(!profileOwner() || !absent() || !await savePodcastSubscription(feed.podcast,feed.episodes,profileId,()=>alive.current&&profileOwner()&&absent(),epoch=>{committed=epoch},()=>alive.current&&profileOwner()))throw new Error('Podcast subscription could not be saved.')
        if(!alive.current||!profileOwner())return
        const stored=captureSavedPodcastResult(profileId,feed.podcast,feed.episodes,undefined,committed)
        if(!stored?.current())throw new Error('Saved podcast source could not be confirmed.')
        savedReceipt.current=stored
        setAdmissionEstablished(true)
        setDisplayRetired(false)
        setFeedError(null)
        setCachedSubscription(stored.subscription)
        setFeed(null)
        setEpisodes(stored.episodes)
        setSubscribed(true)
        toast(`Subscribed to ${stored.subscription.title}`)
      }
    } catch (error) {
      if(alive.current&&profileOwner())toast(error instanceof Error ? error.message : 'Could not update podcast subscription. Try again.')
    } finally {
      if(alive.current&&profileOwner())setSubscriptionBusy(false)
    }
  }

  const handleManualRefresh = () => setRefreshVersion((version) => version + 1)

  const captureEpisodeAction=(ep:PodcastEpisode)=>{
    const exact=JSON.stringify(ep)
    const receipt=savedReceipt.current
    const preview=feed
    const absent=unsavedCurrent.current
    return ()=>alive.current&&profileOwner()&&(receipt
      ?receipt.current()&&receipt.episodes.some(item=>JSON.stringify(item)===exact)
      :Boolean(preview&&absent()&&unsavedPodcastEpisodeAvailable(profileId,preview.podcast.id,preview.episodes,ep)))
  }
  const cachedEpisodeCurrent=(ep:PodcastEpisode)=>{
    const current=captureEpisodeAction(ep)()
    if(!current&&alive.current&&profileOwner())toast(savedReceipt.current?'Saved podcast source changed. Retry to load its current episodes.':'Podcast episode ownership is unavailable. Retry or subscribe to its current feed.')
    return current
  }

  const handlePlayEpisode = (ep: PodcastEpisode) => {
    if (!cachedEpisodeCurrent(ep)) return
    const saved=Boolean(savedReceipt.current)
    const prev=saved?getEpisodePlaybackProgress(ep.id,profileId):null
    if(!saved&&!previewIdentity.current)previewIdentity.current=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
    if (prev?.isFinished) {
      saveEpisodePlaybackProgress(ep.id, 0, false, profileId)
    }
    setProgressRev((n) => n + 1)
    store.mediaLibrary.playAudio({
      id: saved?ep.id:`podcast-preview:${previewIdentity.current}:${ep.id}`,
      ...(saved?{}:{podcastPreview:true as const}),
      name: ep.title,
      provider: playbackCredit,
      ...(creditSource ? {podcastCreditSource:creditSource} : {}),
      collectionTitle: feedTitle,
      streamUrl: ep.audioUrl,
      artworkUrl: ep.artworkUrl || feedArt,
      accentHue: podcast.accentHue ?? 25,
      mediaType: 'podcast',
    })
    toast(!saved?`Previewing: ${ep.title}`:prev && !prev.isFinished && prev.positionMs > 2000 ? `Resuming: ${ep.title}` : `Playing: ${ep.title}`)
  }

  const handleToggleEpisodeFinished = (ep: PodcastEpisode) => {
    if (!savedReceipt.current || !cachedEpisodeCurrent(ep)) return
    const prev = getEpisodePlaybackProgress(ep.id, profileId)
    const nextFinished = !prev?.isFinished
    if (!saveEpisodePlaybackProgress(ep.id, nextFinished ? 0 : (prev?.positionMs ?? 0), nextFinished, profileId)) {
      toast('Could not save the played status. Try again.')
      return
    }
    setProgressRev((n) => n + 1)
    toast(nextFinished ? `Marked "${ep.title}" as played` : `Marked "${ep.title}" as unplayed`)
  }

  const queuedToast = useRef<{ profile: string; title: string; id: string; url: string; count: number; current:()=>boolean } | null>(null)
  useEffect(() => {
    const pending = queuedToast.current
    if (!pending || pending.profile !== profileId || !pending.current()) { queuedToast.current = null; return }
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
    if (!savedReceipt.current || !cachedEpisodeCurrent(ep)) return
    const current=captureEpisodeAction(ep)
    const queued = store.mediaLibrary.addToQueue({
      id: ep.id,
      name: ep.title,
      provider: playbackCredit,
      ...(creditSource ? {podcastCreditSource:creditSource} : {}),
      collectionTitle: feedTitle,
      streamUrl: ep.audioUrl,
      artworkUrl: ep.artworkUrl || feedArt,
      accentHue: podcast.accentHue ?? 25,
      mediaType: 'podcast',
    })
    if (queued) queuedToast.current = { profile: profileId, title: ep.title, id: ep.id, url: ep.audioUrl,current,
      count: store.mediaLibrary.audioQueue.filter(track => track.id === ep.id && track.streamUrl === ep.audioUrl).length + 1 }
    else queuedToast.current = null
  }

  const downloadKey=(ep:PodcastEpisode)=>JSON.stringify([ep.id,ep.audioUrl])
  const handleDownloadEpisode = async (ep: PodcastEpisode) => {
    if (!cachedEpisodeCurrent(ep) || !ep.audioUrl || podcastDownloadNotice(ep)) return
    const episodeCurrent=captureEpisodeAction(ep)
    const current=()=>downloadSurfaceOpen.current&&episodeCurrent()
    const key=downloadKey(ep)
    if(!current()||pendingDownloads.current.has(key))return
    const token=Symbol('podcast-download')
    pendingDownloads.current.set(key,{token,current})
    refreshDownloadsStatus(value=>value+1)
    try {
      const extMatch = new URL(ep.audioUrl).pathname.match(/\.([a-z0-9]{2,5})$/i)
      const mime = ep.mimeType?.split(';', 1)[0]?.trim().toLowerCase()
      const declaredWave = mime === 'audio/wav' || mime === 'audio/x-wav' || mime === 'audio/wave' || mime === 'audio/vnd.wave'
      const ext = extMatch?.[1]?.toLowerCase() ?? (declaredWave ? 'wav' : 'mp3')
      const item = await startDownload('provider-file', ep.audioUrl, ep.title, 'audio', ext, ep.artworkUrl || feedArt,current)
      if(!current())return
      if (item) {
        const status=item.status==='queued'?'Download queued':item.status==='downloading'?'Download in progress':'Download complete'
        toast(`${status}: ${ep.title}`, {
          label: 'View Downloads',
          run: () => {if(current())window.dispatchEvent(new CustomEvent('kinora:open-downloads'))},
        })
      } else {
        toast(inNativeShell()?'The episode download request could not be confirmed. Check Downloads before retrying.':'Offline downloads require the Kinora desktop app.')
      }
    } catch (err) {
      if(current())toast(err instanceof DownloadAdmissionBusyError?err.message:'Could not confirm this episode download request. Check Downloads before retrying.')
    } finally {
      if(pendingDownloads.current.get(key)?.token===token){
        pendingDownloads.current.delete(key)
        if(downloadSurfaceOpen.current&&alive.current)refreshDownloadsStatus(value=>value+1)
      }
    }
  }

  const copyFeedUrl = () => {
    const receipt=savedReceipt.current
    const absent=unsavedCurrent.current
    const current=()=>alive.current&&profileOwner()&&(receipt?receipt.current():absent())
    if(!exactViewCurrent||staleDisplay||!current())return
    void copyAddress(success => {
      // The host write itself cannot be retracted. Suppress feedback even
      // before React processes a same-profile source receipt event.
      if(current())toast(success ? 'Copied RSS Feed URL' : 'Could not access clipboard')
    })
  }

  if (!isOpen) return null
  if(inNativeShell()&&!canSavePodcastQueue(profileId))return <Dialog open={isOpen} onClose={closeModal} title="Podcast storage unavailable">
    <p className="muted">Saved podcast data cannot be verified. Retry access before using saved episodes.</p>
    <AudioQueuePersistenceNotice status={store.mediaLibrary.audioQueueStatus==='unconfirmed'?'unconfirmed':'unavailable'} onRetry={store.mediaLibrary.retryAudioQueue} />
  </Dialog>

  return (
    <Dialog open={isOpen} onClose={closeModal} title={feedTitle} wide>
      <div className="podcast-feed-modal">
        {/* Header Bar */}
        <div className="podcast-feed-header">
          {feedArt ? (
            <Art src={feedArt} alt={feedTitle} contentId={`podcast:${podcast.id}`} artworkType="podcast-artwork" className="podcast-feed-cover" fallbackIcon="podcast" />
          ) : (
            <div className="podcast-feed-cover">
              <Icon name="podcast" size={36} />
            </div>
          )}

          <div className="podcast-feed-header-info">
            <h3 className="podcast-feed-title">{feedTitle}</h3>
            <span className="podcast-feed-host">{feedCredit}</span>
            <div className="podcast-feed-meta-row">
              <span className="podcast-feed-rss-badge">
                <Icon name="link" size={12} />
                <span>Podcast Feed</span>
              </span>
              <span>{visibleEpisodes.length} episodes available</span>
            </div>
          </div>

          <div className="podcast-feed-header-actions" role="group" aria-label="Podcast feed actions">
            <button
              type="button"
              className={`btn btn-sm ${visibleSubscribed ? 'btn-secondary' : 'btn-primary'}`}
              onClick={handleToggleSubscribe}
              disabled={staleDisplay || subscriptionBusy || isRefreshing || (!visibleSubscribed && !feed)}
            >
              <Icon name={visibleSubscribed ? 'check' : 'plus'} size={14} />
              <span>{visibleSubscribed ? 'Subscribed' : 'Subscribe'}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleManualRefresh}
              disabled={isRefreshing && !staleDisplay}
            >
              <Icon name="refresh" size={14} />
              <span>{isRefreshing && !staleDisplay ? 'Refreshing...' : 'Refresh Feed'}</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={copyFeedUrl}
              disabled={staleDisplay || !copyAvailable || clipboardStatus === 'pending' || clipboardStatus === 'blocked'}
              aria-busy={clipboardStatus === 'pending'}
              title="Copy podcast feed URL"
            >
              <Icon name="link" size={14} />
              <span>{clipboardStatus === 'blocked' ? 'Clipboard busy (wait)' : clipboardStatus === 'pending' ? 'Copying…' : clipboardStatus === 'copied' ? 'Copied' : !copyAvailable ? 'Copy unavailable' : 'Copy Feed Address'}</span>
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
        {(staleDisplay || feedError) && (
          <div style={{ padding: '10px 12px', marginBottom: '10px', borderRadius: '8px', border: '1px solid var(--red, #d44)', color: 'var(--red, #f66)', fontSize: '0.8125rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <span role="status">{staleDisplay ? retiredNotice : feedError}{visibleEpisodes.length > 0 ? ' Showing saved episodes.' : ''}</span>
            <button type="button" className="btn btn-secondary btn-small" onClick={handleManualRefresh} disabled={isRefreshing && !staleDisplay}>
              Retry
            </button>
          </div>
        )}
        {!staleDisplay&&!subscribed&&feed&&<p id={downloadHintPrefix+'-preview'} className="muted" role="note">Preview episodes without saving listening progress. Subscribe to resume listening, mark episodes played, and add them to your queue.</p>}
        <div className="podcast-episodes-list" role="feed" aria-label="Podcast Episodes" data-progress-rev={progressRev}>
          {filteredEpisodes.length > 0 ? (
            filteredEpisodes.map((ep, index) => {
              const admitted=captureEpisodeAction(ep)()
              const epProgress = admitted&&subscribed?getEpisodePlaybackProgress(ep.id, profileId):null
              const downloadNotice = podcastDownloadNotice(ep)
              const downloadPending=pendingDownloads.current.get(downloadKey(ep))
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
                      disabled={!admitted}
                      aria-label={`Play ${ep.title}`}
                      aria-describedby={!subscribed?downloadHintPrefix+'-preview':undefined}
                    >
                      <Icon name="play" size={14} />
                      <span>{!subscribed?'Preview':epProgress && !epProgress.isFinished && epProgress.positionMs > 0 ? 'Resume' : 'Play'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() => handleToggleEpisodeFinished(ep)}
                      disabled={!admitted||!subscribed}
                      aria-label={epProgress?.isFinished ? `Mark ${ep.title} unplayed` : `Mark ${ep.title} played`}
                      title={!subscribed?'Subscribe to track listening progress':epProgress?.isFinished ? 'Mark unplayed' : 'Mark played'}
                    >
                      <Icon name="check" size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={() => handleQueueEpisode(ep)}
                      disabled={!admitted||!subscribed}
                      aria-label={`Queue ${ep.title}`}
                      title={!subscribed?'Subscribe to add to queue':'Add to queue'}
                    >
                      <Icon name="plus" size={14} />
                    </button>
                    {ep.audioUrl && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={downloadNotice || downloadPending ? undefined : () => void handleDownloadEpisode(ep)}
                        disabled={!admitted||Boolean(downloadNotice)||Boolean(downloadPending)}
                        aria-busy={Boolean(downloadPending)}
                        aria-label={`Download ${ep.title}`}
                        aria-describedby={downloadNotice ? downloadHintId : undefined}
                        title={downloadNotice ? undefined : downloadPending ? 'Wait for the download request to settle' : 'Download episode for offline playback'}
                      >
                        <Icon name="download" size={14} />
                      </button>
                    )}
                  </div>
                </div>

                {downloadPending&&<p className="muted" role="status">{downloadPending.current()?'Requesting download…':'Previous download request is still pending. Wait before retrying.'}</p>}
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

