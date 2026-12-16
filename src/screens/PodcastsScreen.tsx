import { useFeatureFlag } from '../lib/featureFlags'
import { nextOnboardingWorkflowStep } from '../lib/onboardingWorkflow'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { Icon } from '../components/Icon'
import { PodcastFeedModal } from '../components/PodcastFeedModal'
import { useToast } from '../components/Toast'
import { useStore } from '../state/store'
import { inNativeShell } from '../lib/native'
import { fetchPodcastFeed, type PodcastEpisode, type PodcastSubscription } from '../lib/podcast'
import { exportOpmlFeeds, parseOpmlFeeds } from '../lib/opml'
import {
  getEpisodePlaybackProgress,
  getPodcastEpisodes,
  getPodcastSubscriptions,
  removePodcastSubscription,
  saveEpisodePlaybackProgress,
  savePodcastSubscription,
} from '../state/podcastSubscriptions'
import type { MediaResource } from '../data/personalLibrary'

export function PodcastsScreen() {
  const store = useStore()
  const profileId = store.activeProfile.id
  const [searchParams, setSearchParams] = useSearchParams()
  const sourceDiscoveryEnabled = useFeatureFlag('sourceDiscovery')
  const fromOnboarding = searchParams.get('onboarding') === 'podcasts'
  const nativeFeedAvailable = inNativeShell()
  const setupProgressRef = useRef({ profileId, status: store.setupStatus, step: store.setupStep, path: store.setupPath, interests: store.setupInterests })
  const mountedRef = useRef(true)
  setupProgressRef.current = { profileId, status: store.setupStatus, step: store.setupStep, path: store.setupPath, interests: store.setupInterests }
  const toast = useToast()
  const opmlInputRef = useRef<HTMLInputElement>(null)
  const [feedUrl, setFeedUrl] = useState('')
  const [subscribing, setSubscribing] = useState(false)
  const [importingOpml, setImportingOpml] = useState(false)
  const [subscriptions, setSubscriptions] = useState<PodcastSubscription[]>(() => getPodcastSubscriptions(profileId))
  const [inboxVersion, setInboxVersion] = useState(0)
  const [episodeQuery, setEpisodeQuery] = useState('')
  const [activeSubResource, setActiveSubResource] = useState<MediaResource | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const completeOnboardingStep = (requestProfileId: string) => {
    const current = setupProgressRef.current
    if (fromOnboarding && mountedRef.current && current.profileId === requestProfileId && current.status === 'paused' && current.step === 'podcasts') {
      store.saveSetupStep(nextOnboardingWorkflowStep(current.path, current.interests, current.step), { completed: 'podcasts' })
    }
  }

  useEffect(() => {
    setSubscriptions(getPodcastSubscriptions(profileId))
    setEpisodeQuery('')
    setInboxVersion((version) => version + 1)
  }, [profileId])

  const unplayedInbox = useMemo(() => {
    void inboxVersion
    const needle = episodeQuery.trim().toLocaleLowerCase()
    const items: Array<{ sub: PodcastSubscription; ep: PodcastEpisode; dateMs: number }> = []
    for (const sub of subscriptions) {
      const eps = getPodcastEpisodes(sub.id, profileId)
      for (const ep of eps) {
        const prog = getEpisodePlaybackProgress(ep.id, profileId)
        if (prog?.isFinished) continue
        if (needle && ![ep.title, sub.title, sub.author].some((text) => text?.toLocaleLowerCase().includes(needle))) continue
        const parsedMs = ep.publishedDate ? Date.parse(ep.publishedDate) : 0
        items.push({ sub, ep, dateMs: Number.isFinite(parsedMs) ? parsedMs : 0 })
      }
    }
    items.sort((a, b) => b.dateMs - a.dateMs)
    return items.slice(0, 12)
  }, [subscriptions, inboxVersion, profileId, episodeQuery])

  const handleSubscribeUrl = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = feedUrl.trim()
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      toast('Enter a valid podcast RSS feed address starting with http:// or https://')
      return
    }
    setSubscribing(true)
    try {
      const result = await fetchPodcastFeed(trimmed)
      if (!await savePodcastSubscription(result.podcast, result.episodes, profileId)) throw new Error('Podcast subscription could not be saved. Check available storage and try again.')
      completeOnboardingStep(profileId)
      setSubscriptions(getPodcastSubscriptions(profileId))
      setInboxVersion((v) => v + 1)
      setFeedUrl('')
      toast(`Subscribed to ${result.podcast.title} (${result.episodes.length} episodes)`)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not fetch podcast feed.')
    } finally {
      setSubscribing(false)
    }
  }

  const handleImportOpml = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImportingOpml(true)
    try {
      const text = await file.text()
      const entries = parseOpmlFeeds(text)
      if (entries.length === 0) {
        toast('No valid http(s) podcast feeds found in that OPML file.')
        return
      }
      let added = 0
      let failed = 0
      let skipped = 0
      const feedIdentity = (url: string) => {
        const parsed = new URL(url)
        parsed.hash = ''
        return parsed.href
      }
      for (const entry of entries) {
        try {
          const existing = getPodcastSubscriptions(profileId)
          if (existing.some((subscription) => {
            try { return feedIdentity(subscription.feedUrl) === feedIdentity(entry.feedUrl) } catch { return false }
          })) {
            skipped++
            continue
          }
          const result = await fetchPodcastFeed(entry.feedUrl)
          if (getPodcastSubscriptions(profileId).some((subscription) => subscription.id === result.podcast.id)) {
            skipped++
          } else if (await savePodcastSubscription(result.podcast, result.episodes, profileId)) {
            added++
          } else {
            failed++
          }
        } catch {
          failed++
        }
      }
      setSubscriptions(getPodcastSubscriptions(profileId))
      setInboxVersion((v) => v + 1)
      if (added > 0) completeOnboardingStep(profileId)
      const results = [
        `Imported ${added} podcast ${added === 1 ? 'feed' : 'feeds'} from OPML`,
        skipped ? `${skipped} already subscribed` : '',
        failed ? `${failed} could not be imported` : '',
      ].filter(Boolean)
      toast(results.join('; ') + '.')
    } catch {
      toast('Could not read the selected OPML file.')
    } finally {
      setImportingOpml(false)
    }
  }

  const handleExportOpml = () => {
    if (subscriptions.length === 0) {
      toast('Subscribe to at least one podcast feed before exporting OPML.')
      return
    }
    const xml = exportOpmlFeeds(subscriptions.map((s) => ({ title: s.title, feedUrl: s.feedUrl })))
    const blob = new Blob([xml], { type: 'text/x-opml+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'kinora-podcasts.opml'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast(`Exported ${subscriptions.length} subscriptions to kinora-podcasts.opml`)
  }

  const playInboxEpisode = (sub: PodcastSubscription, ep: PodcastEpisode) => {
    store.mediaLibrary.playAudio({
      id: ep.id,
      name: ep.title,
      provider: sub.author || 'RSS Feed',
      collectionTitle: sub.title,
      streamUrl: ep.audioUrl,
      artworkUrl: ep.artworkUrl ?? sub.artworkUrl ?? undefined,
      mediaType: 'podcast',
    })
  }

  const requestedPlayRef = useRef<string | null>(null)
  useEffect(() => {
    const episodeId = searchParams.get('play')
    if (!episodeId) {
      requestedPlayRef.current = null
      return
    }
    if (requestedPlayRef.current === episodeId) return
    for (const sub of subscriptions) {
      const episode = getPodcastEpisodes(sub.id, profileId).find((item) => item.id === episodeId)
      if (!episode) continue
      requestedPlayRef.current = episodeId
      playInboxEpisode(sub, episode)
      const next = new URLSearchParams(searchParams)
      next.delete('play')
      setSearchParams(next, { replace: true })
      return
    }
  }, [profileId, playInboxEpisode, searchParams, setSearchParams, subscriptions])

  const queueInboxEpisode = (sub: PodcastSubscription, ep: PodcastEpisode) => {
    store.mediaLibrary.addToQueue({
      id: ep.id,
      name: ep.title,
      provider: sub.author || 'RSS Feed',
      collectionTitle: sub.title,
      streamUrl: ep.audioUrl,
      artworkUrl: ep.artworkUrl ?? sub.artworkUrl ?? undefined,
      mediaType: 'podcast',
    })
    toast(`Queued "${ep.title}"`)
  }

  const openSubscription = (sub: PodcastSubscription) => {
    const asResource: MediaResource = {
      id: sub.id,
      name: sub.title,
      description: `Subscribed RSS podcast feed (${sub.episodesCount} episodes).`,
      category: 'podcasts',
      subcategory: 'rss',
      provider: sub.author || 'RSS Feed',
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
      <input
        ref={opmlInputRef}
        type="file"
        accept=".opml,.xml"
        style={{ display: 'none' }}
        onChange={handleImportOpml}
      />
      <div className="media-hero-content">
        {fromOnboarding && <Link className="btn btn-secondary btn-small" to="/setup">{store.setupStep === 'done' ? 'Return to setup review' : 'Return to setup'}</Link>}
        <span className="media-hero-kicker">SPOKEN AUDIO &amp; FEEDS</span>
        <h2 className="media-hero-title">Podcasts &amp; Audio Series</h2>
        <p className="media-hero-subtitle">
          Subscribe to standard RSS and Atom podcast feeds directly through Kinora's guarded feed fetcher, import/export OPML, track played episodes, and queue audio across sessions.
        </p>
        {!nativeFeedAvailable && <p className="muted" role="note">External podcast feeds can be fetched in the Kinora desktop app. Browser preview cannot connect to feed addresses.</p>}

        <form onSubmit={handleSubscribeUrl} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '14px', maxWidth: '680px' }}>
          <input
            type="url"
            className="input-text"
            placeholder="Paste RSS or Atom podcast feed URL (https://...)"
            value={feedUrl}
            onChange={(e) => setFeedUrl(e.target.value)}
            aria-label="Podcast RSS feed URL"
            data-tour="podcast-feed"
            style={{ flex: 1, minWidth: '240px', padding: '7px 10px', fontSize: '0.875rem' }}
          />
          <button type="submit" className="btn btn-primary btn-small" disabled={subscribing || !feedUrl.trim()}>
            <Icon name="plus" size={14} />
            <span>{subscribing ? 'Fetching...' : 'Subscribe Feed'}</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            disabled={importingOpml}
            onClick={() => opmlInputRef.current?.click()}
          >
            <Icon name="folder" size={14} />
            <span>{importingOpml ? 'Importing OPML...' : 'Import OPML'}</span>
          </button>
          {subscriptions.length > 0 && (
            <button type="button" className="btn btn-ghost btn-small" onClick={handleExportOpml}>
              <Icon name="download" size={14} />
              <span>Export OPML</span>
            </button>
          )}
        </form>

        {subscriptions.length > 0 && (
          <div style={{ marginTop: '14px', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: '0.8125rem', color: 'var(--text-2)' }}>My Subscriptions ({subscriptions.length}):</span>
            {subscriptions.map((sub) => (
              <span key={sub.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() => openSubscription(sub)}
                >
                  {sub.title} ({sub.episodesCount})
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  aria-label={`Unsubscribe from ${sub.title}`}
                  onClick={async () => {
                    if (!await removePodcastSubscription(sub.id, profileId)) {
                      toast('Podcast subscription could not be removed. Check available storage and try again.')
                      return
                    }
                    setSubscriptions(getPodcastSubscriptions(profileId))
                    setInboxVersion((v) => v + 1)
                    toast(`Unsubscribed from ${sub.title}`)
                  }}
                >
                  x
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
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '210px', overflowY: 'auto' }}>
              {unplayedInbox.map(({ sub, ep }) => (
                <div
                  key={`${sub.id}:${ep.id}`}
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '6px 8px', borderRadius: '6px', background: 'var(--surface-2)' }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: '0.84rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ep.title}</div>
                    <div className="muted" style={{ fontSize: '0.74rem' }}>{sub.title}{ep.duration ? ` · ${ep.duration}` : ''}</div>
                  </div>
                  <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                    <button type="button" className="btn btn-primary btn-small" onClick={() => playInboxEpisode(sub, ep)} aria-label={`Play ${ep.title}`}>
                      <Icon name="play" size={12} />
                    </button>
                    <button type="button" className="btn btn-secondary btn-small" onClick={() => queueInboxEpisode(sub, ep)} aria-label={`Queue ${ep.title}`}>
                      <Icon name="plus" size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      aria-label={`Mark ${ep.title} as played`}
                      onClick={() => {
                        if (!saveEpisodePlaybackProgress(ep.id, 0, true, profileId)) {
                          toast('Could not mark this episode as played. Try again.')
                          return
                        }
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
            setSubscriptions(getPodcastSubscriptions(profileId))
            setInboxVersion((v) => v + 1)
          }}
          podcast={activeSubResource}
        />
      )}
    </>
  )
}
