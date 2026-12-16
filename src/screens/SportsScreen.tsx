import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { NewsFeedPanel } from './NewsFeedPanel'
import { SportsSchedulePanel } from './SportsSchedulePanel'

export function SportsScreen() {
  const customHero = (
    <div className="media-hero-banner sports-hero">
      <div className="media-hero-content">
        <span className="media-hero-kicker">SPORTS DIRECTORY</span>
        <h2 className="media-hero-title">Explore sports sources</h2>
        <p className="media-hero-subtitle">
          Browse publisher websites, broadcaster directories and archive listings. Each source sets its own availability and access terms.
        </p>
      </div>
    </div>
  )

  const featured = ['res-live-redbull-tv', 'res-spo-olympic-channel', 'res-spo-formula-e']

  return <MediaCategoryPage categoryId="sports" customBannerHero={<><SportsSchedulePanel /><NewsFeedPanel sports />{customHero}</>} featuredIds={featured} />
}
