import { useEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { isExternalItemKidSafe } from '../lib/kidsMode'
import { useStore } from '../state/store'

export function MusicScreen() {
  const store = useStore()
  const [searchParams, setSearchParams] = useSearchParams()
  const openedTrackId = useRef<string | null>(null)
  const requestedTrackId = searchParams.get('play')
  useEffect(() => {
    if (!requestedTrackId) {
      openedTrackId.current = null
      return
    }
    if (openedTrackId.current === requestedTrackId) return
    const track = store.mediaLibrary.audioQueue.find((item) => item.id === requestedTrackId && item.mediaType === 'music' && (!store.isKidsMode || isExternalItemKidSafe(item.name, null, item.provider)))
    if (!track) return
    openedTrackId.current = requestedTrackId
    store.mediaLibrary.playAudio(track)
    const next = new URLSearchParams(searchParams)
    next.delete('play')
    setSearchParams(next, { replace: true })
  }, [requestedTrackId, searchParams, setSearchParams, store.mediaLibrary])
  const fromOnboarding = searchParams.get('onboarding') === 'music'
  const customHero = (
    <div className="media-hero-banner music-hero">
      <div className="media-hero-content">
        {fromOnboarding && <Link className="btn btn-secondary btn-small" to="/setup">{store.setupCompletedSteps.includes('music') ? 'Return to setup review' : 'Return to setup'}</Link>}
        <span className="media-hero-kicker">MUSIC CATALOGUES & ARCHIVES</span>
        <h2 className="media-hero-title">Music Discovery & Archives</h2>
        <p className="media-hero-subtitle">
          Browse music catalogues, audio archives and sources that list Creative Commons material. Playback support and usage terms depend on each source.
        </p>

      </div>
    </div>
  )

  return <MediaCategoryPage categoryId="music" customBannerHero={customHero} cardVariant="compact" />
}
