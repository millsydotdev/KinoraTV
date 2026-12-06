import { Link, useSearchParams } from 'react-router-dom'
import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { useStore } from '../state/store'

export function MusicScreen() {
  const store = useStore()
  const [searchParams] = useSearchParams()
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
