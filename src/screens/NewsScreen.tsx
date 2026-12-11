import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { NewsFeedPanel } from './NewsFeedPanel'
import { Icon } from '../components/Icon'

export function NewsScreen() {
  const customHero = (
    <div className="media-hero-banner news-hero">
      <div className="media-hero-content">
        <span className="media-hero-kicker">GLOBAL JOURNALISM & WIRE FEEDS</span>
        <h2 className="media-hero-title">News & Current Affairs</h2>
        <p className="media-hero-subtitle">
          Browse news organisations, external articles, feeds and broadcaster media. Each source sets its own access and privacy terms.
        </p>

        <div className="media-hero-stats">
          <span className="media-stat-item">
            <Icon name="info" size={14} /> <strong>Reuters & AP</strong> Wire Feeds
          </span>
          <span className="media-stat-separator" aria-hidden="true">·</span>
          <span className="media-stat-item">
            <Icon name="live" size={14} /> <strong>Articles &</strong> Video Sources
          </span>
          <span className="media-stat-separator" aria-hidden="true">·</span>
          <span className="media-stat-item">
            <Icon name="check" size={14} /> <strong>Source</strong> Details Shown
          </span>
        </div>
      </div>
    </div>
  )

  const featured = ['res-new-reuters', 'res-new-ap-news', 'res-live-france24-en', 'res-live-dw-en', 'res-live-euronews-en']

  return <MediaCategoryPage categoryId="news" customBannerHero={<>{customHero}<NewsFeedPanel /></>} featuredIds={featured} />
}
