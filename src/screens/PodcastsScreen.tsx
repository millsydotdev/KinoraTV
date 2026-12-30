import { useProfiles } from '../state/profiles'
import { AudioQueuePersistenceNotice } from '../components/AudioQueuePersistenceNotice'
import { useFeatureFlag } from '../lib/featureFlags'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router-dom'
import { getLastInputSource } from '../lib/inputManager'
import { getTopOverlay } from '../lib/overlayFocus'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { Icon } from '../components/Icon'
import { PodcastFeedModal } from '../components/PodcastFeedModal'
import { useToast } from '../components/Toast'
import { useStore } from '../state/store'
import { inNativeShell } from '../lib/native'
import { useProfileFeedbackOwner } from '../lib/useProfileFeedbackOwner'
import { isExternalItemKidSafe } from '../lib/kidsMode'
import { verifiedPodcastAuthor, type PodcastEpisode, type PodcastSubscription } from '../lib/podcast/types'
import {
  canSavePodcastQueue,
  getEpisodePlaybackProgress,
  usePodcastSourceReceipt,
  saveEpisodePlaybackProgress,
  capturePodcastEpisodeReceipt,
  podcastEpisodeRouteCurrent,
} from '../state/podcastSubscriptions'
import type { MediaResource } from '../data/personalLibrary'

// One one-shot return intent for this launcher, not pathname-wide focus memory.
let podcastSourcesReturn: { entry: string; profileId: string } | null = null

export function PodcastsScreen() {
  const store = useStore()
  const profileId = store.activeProfile.id
  const profileEpoch=useProfiles().getProfileOwnershipSnapshot()?.epoch??null
  const [searchParams, setSearchParams] = useSearchParams()
  const { key: historyEntry } = useLocation()
  const navigationType = useNavigationType()
  const manageFeeds = useRef<HTMLAnchorElement>(null)
  useLayoutEffect(() => {
    if (navigationType !== 'POP' || podcastSourcesReturn?.entry !== historyEntry) return
    const requested = podcastSourcesReturn
    podcastSourcesReturn = null
    if (requested.profileId !== profileId || getTopOverlay() || document.querySelector('[data-material-surface="tourGuidance"]')) return
    const source = getLastInputSource()
    if (source === 'pointer' || source === 'touch') return
    manageFeeds.current?.focus({ preventScroll: true })
  }, [historyEntry, navigationType, profileId])
  const sourceDiscoveryEnabled = useFeatureFlag('sourceDiscovery')
  const fromOnboarding = searchParams.get('onboarding') === 'podcasts'
  const toast = useToast()
  const indexReceipt=usePodcastSourceReceipt(profileId)
  const captureProfileOwner=useProfileFeedbackOwner()
  const profileOwner=captureProfileOwner()
  const subscriptions=(inNativeShell()&&!canSavePodcastQueue(profileId)||indexReceipt.status!=='ready'||!indexReceipt.current()?[]:indexReceipt.subscriptions)
  const ownerRows=subscriptions.flatMap(sub=>{
    const receipt=capturePodcastEpisodeReceipt(profileId,sub.feedUrl)
    return receipt&&indexReceipt.status==='ready'&&indexReceipt.current()&&JSON.stringify(receipt.subscription)===JSON.stringify(sub)?[{sub,receipt:{...receipt,current:()=>indexReceipt.current()&&receipt.current()}}]:[]
  })
  const [inboxVersion,setInboxVersion]=useState(0)
  const [episodeQuery,setEpisodeQuery]=useState('')
  const [activeSubResource,setActiveSubResource]=useState<MediaResource|null>(null)
  useEffect(()=>{
    setEpisodeQuery('')
    setInboxVersion(version=>version+1)
    setActiveSubResource(null)
  },[profileId])
  useEffect(()=>{setInboxVersion(version=>version+1)},[profileId,store.mediaLibrary.audioQueueStatus])

  const needle=episodeQuery.trim().toLocaleLowerCase()
  const unplayedInbox=ownerRows.flatMap(({sub,receipt})=>receipt.episodes.flatMap(ep=>{
    if(store.isKidsMode&&!isExternalItemKidSafe(ep.title,null,ep.description))return []
    const prog=getEpisodePlaybackProgress(ep.id,profileId)
    if(prog?.isFinished||needle&&![ep.title,sub.title,verifiedPodcastAuthor(sub)].some(text=>text?.toLocaleLowerCase().includes(needle)))return []
    const parsedMs=ep.publishedDate?Date.parse(ep.publishedDate):0
    return [{sub,ep,receipt,dateMs:Number.isFinite(parsedMs)?parsedMs:0}]
  })).sort((a,b)=>b.dateMs-a.dateMs).slice(0,12)

  const inboxList = useRef<HTMLDivElement>(null)
  const inboxHeading = useRef<HTMLHeadingElement>(null)
  const markFocus = useRef<{ profileId: string; index: number } | null>(null)
  useLayoutEffect(() => {
    const pending = markFocus.current
    markFocus.current = null
    if (pending?.profileId !== profileId) return
    const remaining = inboxList.current?.querySelectorAll<HTMLButtonElement>('[data-podcast-inbox-mark]')
    const next = remaining?.[Math.min(pending.index, remaining.length - 1)]
    ;(next ?? inboxHeading.current)?.focus()
  }, [inboxVersion, profileId])

  type Receipt=NonNullable<ReturnType<typeof capturePodcastEpisodeReceipt>>
  const inboxOwnerCurrent=(receipt:Receipt,ep:PodcastEpisode)=>{
    if(store.isKidsMode&&!isExternalItemKidSafe(ep.title,null,ep.description)){
      toast('This podcast episode is not eligible in Kids Mode.')
      return false
    }
    const valid=profileOwner()&&receipt.current()&&receipt.episodes.some(item=>JSON.stringify(item)===JSON.stringify(ep))
    if(!valid)toast('Saved podcast source changed. Refresh to load its current episodes.')
    return valid
  }
  const playInboxEpisode=(sub:PodcastSubscription,ep:PodcastEpisode,receipt:Receipt)=>{
    if(!inboxOwnerCurrent(receipt,ep))return
    store.mediaLibrary.playAudio({
      id:ep.id,name:ep.title,provider:verifiedPodcastAuthor(sub)||'RSS Feed',
      ...(verifiedPodcastAuthor(sub)&&sub.authorSource?{podcastCreditSource:sub.authorSource}:{}),
      collectionTitle:sub.title,streamUrl:ep.audioUrl,artworkUrl:ep.artworkUrl??sub.artworkUrl??undefined,mediaType:'podcast',
    })
  }
  const requestedPlayRef=useRef<string|null>(null)
  useEffect(()=>{
    const episodeId=searchParams.get('play')
    if(!episodeId){requestedPlayRef.current=null;return}
    const requestedProfile=searchParams.get('profile'), requestedSubscription=searchParams.get('subscription')
    const key=JSON.stringify([requestedProfile,requestedSubscription,episodeId,searchParams.get('profileEpoch'),searchParams.get('sourceEpoch')])
    if(requestedPlayRef.current===key)return
    if(requestedProfile!==profileId||!requestedSubscription||!profileOwner()||!podcastEpisodeRouteCurrent(profileId,profileEpoch,searchParams)){
      requestedPlayRef.current=key
    }else{
      const matches=ownerRows.filter(row=>row.sub.id===requestedSubscription)
      const candidates=matches.length===1?matches[0]!.receipt.episodes.filter(ep=>ep.id===episodeId):[]
      if(candidates.length!==1)return
      requestedPlayRef.current=key
      playInboxEpisode(matches[0]!.sub,candidates[0]!,matches[0]!.receipt)
    }
    const next=new URLSearchParams(searchParams)
    next.delete('play');next.delete('profile');next.delete('subscription');next.delete('profileEpoch');next.delete('sourceEpoch')
    setSearchParams(next,{replace:true})
  },[profileId,profileEpoch,searchParams,setSearchParams,indexReceipt,store.mediaLibrary.audioQueueStatus])

  const queuedToast = useRef<{ profile: string; title: string; id: string; url: string; count: number;current:()=>boolean } | null>(null)
  useEffect(() => {
    const pending = queuedToast.current
    if (!pending || pending.profile !== profileId || !pending.current()) { queuedToast.current = null; return }
    if (store.mediaLibrary.audioQueueStatus === 'saved') {
      const count = store.mediaLibrary.audioQueue.filter(track => track.id === pending.id && track.streamUrl === pending.url).length
      if (count < pending.count) { queuedToast.current = null; return }
      queuedToast.current = null
      toast('Queued "' + pending.title + '"')
    } else if (store.mediaLibrary.audioQueueStatus === 'unconfirmed' || store.mediaLibrary.audioQueueStatus === 'session-only' || store.mediaLibrary.audioQueueStatus === 'unavailable' || store.mediaLibrary.audioQueueStatus === 'conflict') {
      queuedToast.current = null
    }
  }, [profileId, store.mediaLibrary.audioQueueStatus, store.mediaLibrary.audioQueue, toast])
  const queueInboxEpisode = (sub: PodcastSubscription, ep: PodcastEpisode, receipt:Receipt) => {
    if(!inboxOwnerCurrent(receipt,ep))return
    const queued = store.mediaLibrary.addToQueue({
      id: ep.id,
      name: ep.title,
      provider: verifiedPodcastAuthor(sub) || 'RSS Feed',
      ...(verifiedPodcastAuthor(sub) && sub.authorSource ? {podcastCreditSource:sub.authorSource} : {}),
      collectionTitle: sub.title,
      streamUrl: ep.audioUrl,
      artworkUrl: ep.artworkUrl ?? sub.artworkUrl ?? undefined,
      mediaType: 'podcast',
    })
    if (queued) queuedToast.current = { profile: profileId, title: ep.title, id: ep.id, url: ep.audioUrl,current:()=>profileOwner()&&receipt.current(),
      count: store.mediaLibrary.audioQueue.filter(track => track.id === ep.id && track.streamUrl === ep.audioUrl).length + 1 }
    else queuedToast.current = null
  }

  const openSubscription = (sub: PodcastSubscription,receipt:Receipt) => {
    if(!profileOwner()||!receipt.current())return
    const asResource: MediaResource = {
      id: sub.id,
      name: sub.title,
      description: `Subscribed RSS podcast feed (${sub.episodesCount} episodes).`,
      category: 'podcasts',
      subcategory: 'rss',
      provider: verifiedPodcastAuthor(sub) || 'RSS Feed',
      url: sub.feedUrl,
      discoveryUrl: sub.feedUrl,
      resourceType: 'rss',
      artworkUrl: sub.artworkUrl ?? undefined,
      tags: ['podcast', 'rss'],
      verificationStatus: 'working',
      dateDiscovered: sub.subscribedAt,
      lastVerified: sub.lastRefreshedAt ?? sub.subscribedAt,
      provides: 'Podcast RSS Episodes',
      supportedByKinora: true,
    }
    setActiveSubResource(asResource)
  }

  const customHero = (
    <div className="media-hero-banner podcasts-hero">
      <div className="media-hero-content">
        {fromOnboarding && <Link className="btn btn-secondary btn-small" to="/setup">{store.setupStep === 'done' ? 'Return to setup review' : 'Return to setup'}</Link>}
        <span className="media-hero-kicker">SPOKEN AUDIO &amp; FEEDS</span>
        <h2 ref={inboxHeading} tabIndex={-1} className="media-hero-title">Podcasts &amp; Audio Series</h2>
        <p className="media-hero-subtitle">
          Browse shows, continue unplayed episodes and queue audio across sessions. Manage podcast feeds and OPML in Sources.
        </p>
        <AudioQueuePersistenceNotice status={store.mediaLibrary.audioQueueStatus} onRetry={store.mediaLibrary.retryAudioQueue} />
        {!inNativeShell() && <p className="muted" role="note">External podcast feeds can be fetched in the Kinora desktop app. Browser preview cannot connect to feed addresses.</p>}
        <div className="title-actions">
          <Link to={`/sources?tab=my-sources${fromOnboarding ? '&onboarding=podcasts' : ''}`} className="btn btn-secondary podcast-manage-feeds"
            ref={manageFeeds} data-preserve-route-focus
            onClick={(event) => {
              if (event.defaultPrevented || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
              // A trusted keyboard/assistive activation, not a pointer click, owns Back focus.
              podcastSourcesReturn = event.detail === 0 && event.nativeEvent.isTrusted
                ? { entry: historyEntry, profileId } : null
            }}
            data-tour="podcast-feed">Manage podcast feeds in Sources</Link>
        </div>

        {subscriptions.length > 0 && (
          <div style={{ marginTop: '14px', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: '0.8125rem', color: 'var(--text-2)' }}>My Subscriptions ({subscriptions.length}):</span>
            {ownerRows.map(({sub,receipt}) => (
              <span key={sub.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() => openSubscription(sub,receipt)}
                >
                  {sub.title} ({sub.episodesCount})
                </button>
              </span>
            ))}
          </div>
        )}

        {sourceDiscoveryEnabled && subscriptions.length > 0 && (
          <label className="field">
            <span>Find an unplayed episode</span>
            <input type="search" className="input" value={episodeQuery} onChange={(event) => setEpisodeQuery(event.target.value)} />
          </label>
        )}
        {sourceDiscoveryEnabled && episodeQuery.trim() && unplayedInbox.length === 0 && (
          <p role="status">No unplayed episodes match your search.</p>
        )}
        {unplayedInbox.length > 0 && (
          <div style={{ marginTop: '16px', padding: '12px 14px', borderRadius: '10px', background: 'var(--surface)', border: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <strong style={{ fontSize: '0.875rem' }}>{episodeQuery.trim() ? 'Matching Unplayed Episodes' : 'Latest Unplayed Episodes'} ({unplayedInbox.length})</strong>
              <span className="muted" style={{ fontSize: '0.75rem' }}>Across your subscribed shows</span>
            </div>
            <div ref={inboxList} style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '210px', overflowY: 'auto' }}>
              {unplayedInbox.map(({ sub, ep, receipt }, index) => (
                <div
                  key={`${sub.id}:${ep.id}`}
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '6px 8px', borderRadius: '6px', background: 'var(--surface-2)' }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: '0.84rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ep.title}</div>
                    <div className="muted" style={{ fontSize: '0.74rem' }}>{sub.title}{ep.duration ? ` · ${ep.duration}` : ''}</div>
                  </div>
                  <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                    <button type="button" className="btn btn-primary btn-small" onClick={() => playInboxEpisode(sub, ep, receipt)} aria-label={`Play ${ep.title}`}>
                      <Icon name="play" size={12} />
                    </button>
                    <button type="button" className="btn btn-secondary btn-small" onClick={() => queueInboxEpisode(sub, ep, receipt)} aria-label={`Queue ${ep.title}`}>
                      <Icon name="plus" size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      data-podcast-inbox-mark
                      aria-label={`Mark ${ep.title} as played`}
                      onClick={() => {
                        if(!inboxOwnerCurrent(receipt,ep))return
                        if (!saveEpisodePlaybackProgress(ep.id, 0, true, profileId)) {
                          toast('Could not mark this episode as played. Try again.')
                          return
                        }
                        markFocus.current = { profileId, index }
                        setInboxVersion((v) => v + 1)
                        toast(`Marked "${ep.title}" as played`)
                      }}
                    >
                      <Icon name="check" size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )

  const featured = ['res-pod-podcast-index', 'res-pod-in-our-time', 'res-pod-hardcore-history', 'res-pod-radiolab']

  return (
    <>
      <MediaCategoryPage categoryId="podcasts" customBannerHero={customHero} featuredIds={sourceDiscoveryEnabled ? undefined : featured} discoveryHref={sourceDiscoveryEnabled ?
        `/sources?${new URLSearchParams({ tab: 'discovery', media: 'podcasts', from: fromOnboarding ? 'podcasts-setup' : 'podcasts' })}` : undefined} />
      {activeSubResource && (
        <PodcastFeedModal
          isOpen={true}
          onClose={() => {
            setActiveSubResource(null)
            setInboxVersion((v) => v + 1)
          }}
          podcast={activeSubResource}
        />
      )}
    </>
  )
}
