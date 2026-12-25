import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'
import { Dialog } from '../components/Dialog'
import { Button } from '../components/design-system/Button'
import { Icon } from '../components/Icon'
import { refreshPodcastSubscription, getPodcastSubscriptions, removePodcastSubscription, savePodcastSubscription, usePodcastSourceReceipt } from '../state/podcastSubscriptions'
import { fetchPodcastFeed, type PodcastSubscription } from '../lib/podcast'
import { exportOpmlFeeds, parseOpmlFeeds } from '../lib/opml'
import { inNativeShell } from '../lib/native'

/** An RSS connection is a source, while its cached audio enclosures are catalogue items. */
export function PodcastSources({ profileId, onboarding = false, onConnected }: { profileId: string; onboarding?: boolean; onConnected?: () => void }) {
  const receipt=usePodcastSourceReceipt(profileId)
  const subscriptions=receipt.subscriptions
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ id: string; text: string; error?: boolean } | null>(null)
  const [toRemove, setToRemove] = useState<PodcastSubscription | null>(null)
  const inFlight = useRef(false)
  const mounted = useRef(false)
  const opmlFile = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const canReadFeed = inNativeShell()
  const onConnectedRef = useRef(onConnected)
  onConnectedRef.current = onConnected
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  const importOpml = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !canReadFeed || inFlight.current) return
    inFlight.current = true
    setImporting(true)
    setNotice(null)
    try {
      const entries = parseOpmlFeeds(await file.text())
      if (!mounted.current) return
      if (!entries.length) {
        setNotice({ id: '', text: 'No valid HTTP or HTTPS podcast feeds found in that OPML file.', error: true })
        return
      }
      const identity = (address: string) => { const url = new URL(address); url.hash = ''; return url.href }
      let added = 0, skipped = 0, failed = 0
      for (const entry of entries) {
        if (!mounted.current) return
        try {
          const alreadySaved = getPodcastSubscriptions(profileId).some(subscription => {
            try { return identity(subscription.feedUrl) === identity(entry.feedUrl) } catch { return false }
          })
          if (alreadySaved) { skipped++; continue }
          const result = await fetchPodcastFeed(entry.feedUrl)
          if (!mounted.current) return
          if (getPodcastSubscriptions(profileId).some(subscription => subscription.id === result.podcast.id)) skipped++
          else if (await savePodcastSubscription(result.podcast, result.episodes, profileId,()=>mounted.current)) added++
          else failed++
        } catch { failed++ }
      }
      if (!mounted.current) return
      if (added) onConnectedRef.current?.()
      setNotice({ id: '', text: [
        `Imported ${added} podcast ${added === 1 ? 'feed' : 'feeds'} from OPML`,
        skipped ? `${skipped} already subscribed` : '',
        failed ? `${failed} could not be imported` : '',
      ].filter(Boolean).join('; ') + '.' })
    } catch {
      if (mounted.current) setNotice({ id: '', text: 'Could not read the selected OPML file.', error: true })
    } finally {
      inFlight.current = false
      if (mounted.current) setImporting(false)
    }
  }

  const exportOpml = () => {
    const current = getPodcastSubscriptions(profileId)
    if (inFlight.current || current.length === 0) return
    const xml = exportOpmlFeeds(current.map(feed => ({ title: feed.title, feedUrl: feed.feedUrl })))
    const url = URL.createObjectURL(new Blob([xml], { type: 'text/x-opml+xml;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'kinora-podcasts.opml'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const dismissRemoval = () => { if (busyId === null) setToRemove(null) }

  const manage = async (subscription: PodcastSubscription, action: 'refresh' | 'remove') => {
    if (inFlight.current) return
    inFlight.current = true
    setBusyId(subscription.id)
    setNotice(null)
    try {
      if (action === 'remove') {
        if (!await removePodcastSubscription(subscription.id, profileId)) throw new Error('Could not confirm removal of this feed and its indexed episodes. Check storage and retry.')
        setToRemove(null)
        setNotice({ id: '', text: `Removed ${subscription.title} from this profile.` })
      } else {
        const episodes = await refreshPodcastSubscription(subscription.feedUrl, profileId,()=>mounted.current)
        setNotice({ id: subscription.id, text: `Feed refreshed. ${episodes.length} episodes indexed.` })
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : 'The source could not be updated.'
      setNotice({ id: subscription.id, text: action === 'refresh' ? `${text} Previously indexed episodes are still available.` : text, error: true })
    } finally {
      inFlight.current = false
      setBusyId(null)
    }
  }

  return (
    <section className="podcast-sources" aria-label="Podcast feeds">
      <div className="title-actions">
        <h2>Podcast feeds</h2>
        <Link to={`/sources/add?kind=podcast${onboarding ? '&onboarding=podcasts' : ''}`} className="btn btn-secondary btn-small">
          <Icon name="plus" size={16} /> Add podcast feed
        </Link>
        {canReadFeed && <button type="button" className="btn btn-secondary btn-small" disabled={importing || busyId !== null}
          onClick={() => opmlFile.current?.click()}><Icon name="folder" size={16} /> {importing ? 'Importing OPML…' : 'Import OPML'}</button>}
        {subscriptions.length > 0 && <button type="button" className="btn btn-secondary btn-small" disabled={importing || busyId !== null}
          onClick={exportOpml}><Icon name="download" size={16} /> Export OPML</button>}
        <input ref={opmlFile} type="file" aria-label="Podcast OPML file" accept=".opml,.xml" hidden onChange={(event) => void importOpml(event)} />

      </div>
      {!canReadFeed && <p className="muted" role="note">The desktop app can read external podcast feeds and import OPML.</p>}
      {subscriptions.length > 0 && <p className="muted">OPML exports include feed addresses. Keep the file private if your feeds are private.</p>}
      {receipt.status==='unavailable' && <p className="muted" role="status">Saved podcast feeds could not be verified. No feed count or availability is assumed.</p>}
      {receipt.status==='ready' && subscriptions.length === 0 && <p className="muted">Connect an RSS or Atom podcast feed to browse its episodes in Podcasts and Search.</p>}
      {subscriptions.length > 0 && (
        <ul className="podcast-sources-list">
          {subscriptions.map((subscription) => (
            <li key={subscription.id}>
              <div>
                <h3>{subscription.title}</h3>
                {subscription.author && <p className="muted">{subscription.author}</p>}
                <p className="muted">{subscription.episodesCount} episodes indexed</p>
                <p className="muted">Last indexed: {new Date(subscription.lastRefreshedAt).toLocaleString()}</p>
                {notice?.id === subscription.id && toRemove?.id !== subscription.id && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
              </div>
              <div className="title-actions">
                <Link to="/podcasts" className="btn btn-secondary btn-small">Open Podcasts</Link>
                <button type="button" className="btn btn-secondary btn-small" disabled={importing || busyId !== null} onClick={() => void manage(subscription, 'refresh')}>
                  {busyId === subscription.id && !toRemove ? 'Refreshing…' : 'Refresh feed'}
                </button>
                <button type="button" className="btn btn-secondary btn-small" disabled={importing || busyId !== null} onClick={() => setToRemove(subscription)}>Remove feed</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {notice?.id === '' && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
      <Dialog title="Remove podcast feed?" open={toRemove !== null} onClose={dismissRemoval} footer={toRemove && <>
        <Button variant="secondary" size="large" data-dialog-initial-focus disabled={importing || busyId !== null} onClick={dismissRemoval}>Cancel</Button>
        <Button variant="destructive" size="large" disabled={importing || busyId !== null} onClick={() => void manage(toRemove, 'remove')}>
          {busyId !== null ? 'Removing…' : 'Remove podcast feed'}
        </Button>
      </>}>
        {toRemove && <>
          <p>Remove {toRemove.title} and its indexed episodes from this profile? Your listening progress is kept.</p>
          {notice?.error && notice.id === toRemove.id && <p role="alert">{notice.text}</p>}
        </>}
      </Dialog>
    </section>
  )
}
