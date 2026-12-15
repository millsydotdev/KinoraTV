import { MediaCategoryPage } from '../components/MediaCategoryPage'
import { NewsFeedPanel } from './NewsFeedPanel'

export function NewsScreen() {
  const featured = ['res-new-reuters', 'res-new-ap-news', 'res-live-france24-en', 'res-live-dw-en', 'res-live-euronews-en']

  return <MediaCategoryPage categoryId="news" featuredIds={featured} customBannerHero={<>
    <header className="news-route-intro">
      <h2>News &amp; Current Affairs</h2>
      <p className="faint">Read your connected feeds first, or browse sources to add to your desk.</p>
    </header>
    <NewsFeedPanel />
    <section className="news-route-directory" aria-labelledby="news-source-directory">
      <h2 id="news-source-directory">Explore news sources</h2>
      <p className="faint">Publisher websites, feed directories and broadcaster listings are separate from your headlines. Each source sets its own access and privacy terms.</p>
    </section>
  </>} />
}
