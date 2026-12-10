import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Dialog } from '../components/Dialog'
import { Icon } from '../components/Icon'
import { refreshPodcastSubscription, getPodcastSubscriptions, removePodcastSubscription } from '../state/podcastSubscriptions'
import type { PodcastSubscription } from '../lib/podcast'

/** An RSS connection is a source, while its cached audio enclosures are catalogue items. */
export function PodcastSources({ profileId }: { profileId: string }) {
  const [subscriptions, setSubscriptions] = useState(() => getPodcastSubscriptions(profileId))
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ id: string; text: string; error?: boolean } | null>(null)
  const [toRemove, setToRemove] = useState<PodcastSubscription | null>(null)
  const inFlight = useRef(false)

  const manage = async (subscription: PodcastSubscription, action: 'refresh' | 'remove') => {
    if (inFlight.current) return
    inFlight.current = true
    setBusyId(subscription.id)
    setNotice(null)
    try {
      if (action === 'remove') {
        if (!await removePodcastSubscription(subscription.id, profileId)) throw new Error('The source could not be removed.')
        setToRemove(null)
        setNotice({ id: '', text: `Removed ${subscription.title} from this profile.` })
      } else {
        const episodes = await refreshPodcastSubscription(subscription.feedUrl, profileId)
        setNotice({ id: subscription.id, text: `Feed refreshed. ${episodes.length} episodes indexed.` })
      }
      setSubscriptions(getPodcastSubscriptions(profileId))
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
        <Link to="/sources/add?kind=podcast" className="btn btn-secondary btn-small">
          <Icon name="plus" size={16} /> Add podcast feed
        </Link>
      </div>
      {subscriptions.length === 0 && <p className="muted">Connect an RSS or Atom podcast feed to browse its episodes in Podcasts and Search.</p>}
      {subscriptions.length > 0 && (
        <ul className="podcast-sources-list">
          {subscriptions.map((subscription) => (
            <li key={subscription.id}>
              <div>
                <h3>{subscription.title}</h3>
                {subscription.author && <p className="muted">{subscription.author}</p>}
                <p className="muted">{subscription.episodesCount} episodes indexed</p>
                <p className="muted">Last indexed: {new Date(subscription.lastRefreshedAt).toLocaleString()}</p>
                {notice?.id === subscription.id && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
              </div>
              <div className="title-actions">
                <Link to="/podcasts" className="btn btn-secondary btn-small">Open Podcasts</Link>
                <button type="button" className="btn btn-secondary btn-small" disabled={busyId !== null} onClick={() => void manage(subscription, 'refresh')}>
                  {busyId === subscription.id && !toRemove ? 'Refreshing…' : 'Refresh feed'}
                </button>
                <button type="button" className="btn btn-secondary btn-small" disabled={busyId !== null} onClick={() => setToRemove(subscription)}>Remove feed</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {notice?.id === '' && <p role="status">{notice.text}</p>}
      <Dialog title="Remove podcast feed?" open={toRemove !== null} onClose={() => { if (busyId === null) setToRemove(null) }}>
        {toRemove && <>
          <p>Remove {toRemove.title} and its indexed episodes from this profile? Your listening progress is kept.</p>
          {notice?.error && notice.id === toRemove.id && <p role="alert">{notice.text}</p>}
          <div className="title-actions">
            <button type="button" className="btn btn-secondary" disabled={busyId !== null} onClick={() => setToRemove(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busyId !== null} onClick={() => void manage(toRemove, 'remove')}>
              {busyId !== null ? 'Removing…' : 'Remove podcast feed'}
            </button>
          </div>
        </>}
      </Dialog>
    </section>
  )
}
