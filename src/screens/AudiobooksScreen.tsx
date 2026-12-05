import { MediaCategoryPage } from '../components/MediaCategoryPage'

export function AudiobooksScreen() {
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
