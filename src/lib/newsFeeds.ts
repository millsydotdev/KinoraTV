// Retain the established News API and bounded RSS/Atom behavior for current callers.
export {
  publisherFeedUrl as newsUrl,
  parsePublisherFeed as parseNewsFeed,
  loadPublisherFeed as loadNewsFeed,
  type PublisherArticle as NewsArticle,
  type PublisherFeed as NewsFeed,
} from './publisherFeeds'
