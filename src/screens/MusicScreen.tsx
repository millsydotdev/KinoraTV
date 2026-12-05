import { MediaCategoryPage } from '../components/MediaCategoryPage'

export function MusicScreen() {
  const customHero = (
    <div className="media-hero-banner music-hero">
      <div className="media-hero-content">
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
