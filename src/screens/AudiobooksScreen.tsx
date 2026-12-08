import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { isExternalItemKidSafe } from '../lib/kidsMode'
import { useStore } from '../state/store'

export function AudiobooksScreen() {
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
    const track = store.mediaLibrary.audioQueue.find((item) => item.id === requestedTrackId && item.mediaType === 'audiobook' && (!store.isKidsMode || isExternalItemKidSafe(item.name, null, item.provider)))
    if (!track) return
    openedTrackId.current = requestedTrackId
    store.mediaLibrary.playAudio(track)
    const next = new URLSearchParams(searchParams)
    next.delete('play')
    setSearchParams(next, { replace: true })
  }, [requestedTrackId, searchParams, setSearchParams, store.mediaLibrary])

  const customHero = (
    <div className="media-hero-banner audiobooks-hero">
      <div className="media-hero-content">
        <span className="media-hero-kicker">SPOKEN LITERATURE & NARRATION</span>
        <h2 className="media-hero-title">Audiobooks & Spoken Word</h2>
        <p className="media-hero-subtitle">
          Explore spoken-word catalogues. Titles, access terms and playback options vary by source.
        </p>
      </div>
    </div>
  )

  return <MediaCategoryPage categoryId="audiobooks" customBannerHero={customHero} cardVariant="compact" />
}
